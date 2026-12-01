module Scheduling
  # Turns due run times and matching domain events into occurrences and leases
  # them to workflow workers (ADR-0023). core-api is the system of record:
  #
  # - Exactly once: an occurrence key is unique per schedule (`at:<UTC time>`,
  #   `event:<event id>`, `manual:<uuid>`), so a run time or event fires at most
  #   once; its effect is idempotent on the occurrence (Work Order idempotency key,
  #   one radar scan per occurrence) and recorded in the same transaction that
  #   completes it.
  # - Crash-safe: a claim is a lease with a fencing attempt number. An expired
  #   lease is retried with exponential backoff, or failed once max_attempts is
  #   used; reports from a stale attempt are refused.
  # - Overlap: skip records a new occurrence as skipped while another one is in
  #   flight; queue keeps it pending until the earlier one finishes; allow runs
  #   them side by side. Claims lock the schedule row, so concurrent workers
  #   cannot break the policy.
  # - Budget: each claim commits the occurrence's cost ceiling (a Work Order's
  #   template budget limit; 0 for deterministic operations); an occurrence that
  #   would exceed the schedule's budget for the current period is skipped
  #   (and raises a schedule_budget_exhausted alert), as is a Work Order the
  #   company's monthly budget cannot cover (ADR-0037).
  # - Missed run times (no worker was polling) are not replayed one by one: the
  #   latest due time fires and the owner is notified how many were missed.
  module Dispatcher
    class Error < StandardError; end

    MAX_CATCH_UP = 1000
    EVENT_BATCH = 200
    EVENT_SETTLE = 5.seconds
    MAX_BACKOFF_SECONDS = 6 * 3600
    FINISH_NOTIFY_KEY = { "succeeded" => "succeeded", "failed" => "failed", "skipped" => "skipped" }.freeze

    module_function

    # Materializes due occurrences for the companies the worker manages, expires
    # stale leases and leases up to `limit` claimable occurrences to `principal`.
    def claim!(principal:, limit:, lease_seconds:, actor:, now: Time.current)
      company_ids = manageable_company_ids(principal)
      return [] if company_ids.empty?

      materialize!(principal.enterprise_id, company_ids, actor:, now:)
      expire_leases!(principal.enterprise_id, company_ids, actor:, now:)
      claim_pending!(principal:, company_ids:, limit:, lease_seconds:, actor:, now:)
    end

    # Creates the Work Order of a leased work_order_template occurrence exactly
    # once and completes the occurrence in the same transaction. The Work Order is
    # requested by the schedule's owner; marking it ready requests its
    # before-execution approval, which only a person or a standing approval
    # policy can grant (ADR-0018).
    #
    # The schedule and its owner are checked again at firing time, not only at
    # claim time: an occurrence of a schedule that stopped being active, or whose
    # owner is no longer active or able to manage the company, is finished
    # without a Work Order and the report is refused.
    def fire_work_order!(occurrence:, principal:, attempt:, actor:, now: Time.current)
      refusal = nil
      fired = Occurrence.transaction do
        occurrence.lock!
        verify_lease!(occurrence, principal:, attempt:)
        schedule = Schedule.find(occurrence.schedule_id)
        raise Error, "occurrence target is #{schedule.target_kind}, not a Work Order template" unless schedule.target_work_order_template?

        if (refusal = firing_refusal(schedule))
          finish!(occurrence, status: refusal[:status], actor:, now:, reason: refusal[:reason], notification_kind: refusal[:kind])
          next occurrence
        end

        work_order = create_work_order!(schedule, occurrence, actor:)
        occurrence.update!(work_order:, result: { "work_order_key" => work_order.key, "work_order_state" => work_order.state })
        finish!(occurrence, status: "succeeded", actor:, now:)
        occurrence
      end
      raise Error, refusal[:reason] if refusal

      fired
    end

    # Runs the deterministic core-api operation of a leased occurrence (today the
    # enterprise-wide expiry sweep, ADR-0024) in the transaction that completes
    # it, on behalf of the schedule's owner. Idempotent: the lease holder
    # repeating the same attempt gets the recorded occurrence back, and the sweep
    # itself never retires anything twice. Like a Work Order, the schedule and
    # its owner (still an enterprise admin) are checked again at run time.
    def run_operation!(occurrence:, principal:, attempt:, actor:, now: Time.current)
      refusal = nil
      done = Occurrence.transaction do
        occurrence.lock!
        next occurrence if recorded_operation?(occurrence, principal:, attempt:)

        verify_lease!(occurrence, principal:, attempt:)
        schedule = Schedule.find(occurrence.schedule_id)
        raise Error, "occurrence target is #{schedule.target_kind}, not a core-api operation" unless schedule.core_operation?

        if (refusal = firing_refusal(schedule))
          finish!(occurrence, status: refusal[:status], actor:, now:, reason: refusal[:reason], notification_kind: refusal[:kind])
          next occurrence
        end

        result = execute_operation!(schedule, occurrence, actor:, now:)
        occurrence.update!(result:)
        audit!(occurrence, "schedule.operation_executed", actor, result.merge(requested_for_principal_id: schedule.created_by_principal_id))
        finish!(occurrence, status: "succeeded", actor:, now:)
        occurrence
      end
      raise Error, refusal[:reason] if refusal

      done
    end

    # A failed attempt reported by the leasing worker.
    def fail!(occurrence:, principal:, attempt:, error:, actor:, now: Time.current)
      Occurrence.transaction do
        occurrence.lock!
        verify_lease!(occurrence, principal:, attempt:)
        retry_or_fail!(occurrence, error: "Attempt #{attempt} failed: #{error.to_s.first(1900)}", actor:, now:)
        occurrence
      end
    end

    # Raises unless `principal` holds the lease of `occurrence` for `attempt`.
    def verify_lease!(occurrence, principal:, attempt:)
      unless occurrence.status_claimed?
        raise Error, "occurrence is #{occurrence.status}; it is not leased (attempt #{attempt} is stale or already reported)"
      end
      raise Error, "occurrence is leased by another worker" unless occurrence.claimed_by_principal_id == principal.id
      raise Error, "attempt #{attempt} is stale; the current attempt is #{occurrence.attempts}" unless attempt.to_i == occurrence.attempts
    end

    # Moves an occurrence to a terminal status and publishes the outcome
    # (integration event, audit record and, per notify_on, a notification).
    def finish!(occurrence, status:, actor:, now: Time.current, reason: nil, notification_kind: nil)
      attrs = { status:, finished_at: now, lease_expires_at: nil, next_attempt_at: nil }
      attrs[:skip_reason] = reason.to_s.first(2000) if status == "skipped"
      attrs[:last_error] = reason.to_s.first(2000) if status == "failed"
      occurrence.update!(attrs)
      audit!(occurrence, "schedule.occurrence_#{status}", actor, { reason:, attempts: occurrence.attempts })

      Governance::Events.publish!(
        event_type: "schedule.occurrence_finished", enterprise: occurrence.enterprise, subject: occurrence.schedule,
        company_id: occurrence.company_id, work_order_id: occurrence.work_order_id, actor:, occurred_at: now,
        data: {
          schedule_id: occurrence.schedule_id, occurrence_id: occurrence.id, occurrence_key: occurrence.occurrence_key,
          trigger: occurrence.trigger, status:, attempts: occurrence.attempts, work_order_id: occurrence.work_order_id,
          radar_scan_id: occurrence.radar_scan_id, reason: reason&.to_s&.first(2000)
        }
      )

      schedule = occurrence.schedule
      kind = notification_kind || "occurrence_#{status}"
      always = %w[budget_exhausted company_budget_exhausted owner_unauthorized].include?(kind)
      if always || (FINISH_NOTIFY_KEY[status] && Array(schedule.notify_on).include?(FINISH_NOTIFY_KEY[status]))
        level = status == "failed" ? "error" : (status == "skipped" ? "warning" : "info")
        notify!(schedule, occurrence, kind:, level:, actor:, now:, message: notification_message(schedule, occurrence, status, reason))
      end
      complete_one_time_schedule!(schedule, actor:) if schedule.trigger_once?
      occurrence
    end

    def notify!(schedule, occurrence, kind:, level:, message:, actor:, now: Time.current)
      data = {
        schedule_id: schedule.id, occurrence_id: occurrence&.id, recipient_principal_id: schedule.created_by_principal_id,
        level:, kind:, message: message.to_s.first(1000)
      }
      Governance::Events.publish!(event_type: "schedule.notification_raised", enterprise: schedule.enterprise, subject: schedule,
                                  company_id: schedule.company_id, actor:, occurred_at: now, data:)
      Governance::AuditEvent.record!(enterprise: schedule.enterprise, action: "schedule.notification_raised", actor:, subject: schedule,
                                     subject_key: schedule.company.key, data:, occurred_at: now)
    end

    def audit!(occurrence, action, actor, data)
      Governance::AuditEvent.record!(enterprise: occurrence.enterprise, action:, actor:, subject: occurrence,
                                     subject_key: occurrence.occurrence_key,
                                     data: data.merge(schedule_id: occurrence.schedule_id, trigger: occurrence.trigger).compact)
    end

    # --- internals -----------------------------------------------------------

    def manageable_company_ids(principal)
      if principal.has_role?(:enterprise_admin)
        Organizations::Company.where(enterprise_id: principal.enterprise_id).pluck(:id)
      else
        principal.grant_roles.select { _1.role == "company_manager" && _1.company_id }.map(&:company_id).uniq
      end
    end

    def materialize!(enterprise_id, company_ids, actor:, now:)
      scope = Schedule.where(enterprise_id:, company_id: company_ids, status: "active")
      scope.where(trigger_kind: %w[once cron]).where(next_run_at: ..now).pluck(:id).each { materialize_run_time!(_1, actor:, now:) }
      scope.where(trigger_kind: "event").pluck(:id).each { materialize_events!(_1, actor:, now:) }
    end

    def materialize_run_time!(schedule_id, actor:, now:)
      Schedule.transaction do
        schedule = Schedule.lock("FOR UPDATE SKIP LOCKED").find_by(id: schedule_id, status: "active")
        due = schedule&.next_run_at
        next if due.nil? || due > now

        latest = due
        missed = 0
        following = nil
        if schedule.trigger_cron?
          following = schedule.cron.next_after(due)
          while following && following <= now && missed < MAX_CATCH_UP
            missed += 1
            latest = following
            following = schedule.cron.next_after(following)
          end
          following = schedule.cron.next_after(now) if following && following <= now
        end

        occurrence = create_occurrence!(schedule, key: "at:#{latest.utc.iso8601}", trigger: "schedule", scheduled_for: latest, actor:, now:)
        schedule.update!(next_run_at: following, last_occurrence_at: latest)
        if missed.positive?
          notify!(schedule, occurrence, kind: "runs_missed", level: "warning", actor:, now:,
                  message: "#{missed} run time(s) between #{due.utc.iso8601} and #{latest.utc.iso8601} passed while no scheduler " \
                           "was polling; only the latest one fires.")
        end
      end
    end

    def materialize_events!(schedule_id, actor:, now:)
      Schedule.transaction do
        schedule = Schedule.lock("FOR UPDATE SKIP LOCKED").find_by(id: schedule_id, status: "active")
        next unless schedule

        # The cursor follows when events were recorded (created_at), not when they
        # say they happened: agent_run.completed carries the worker-reported end
        # time, which is earlier than its report, so an occurred_at cursor skipped
        # runs reported after it had advanced. Events recorded in the last
        # EVENT_SETTLE are left for the next claim, so a transaction that commits
        # shortly after writing its event is not passed over either.
        cursor = schedule.event_cursor_at || schedule.created_at
        events = Governance::OutboxEvent.where(enterprise_id: schedule.enterprise_id, event_type: schedule.event_type)
                                        .where(created_at: cursor..(now - EVENT_SETTLE)).order(:created_at, :id).limit(EVENT_BATCH).to_a
        next if events.empty?

        events.each do |event|
          envelope = event.envelope || {}
          next unless envelope["company_id"] == schedule.company_id
          next unless filter_matches?(schedule.event_filter, envelope["data"])
          next if caused_by_schedule?(schedule, envelope)

          if create_occurrence!(schedule, key: "event:#{event.id}", trigger: "event", scheduled_for: event.occurred_at,
                                          trigger_event_id: event.id, actor:, now:)
            schedule.last_occurrence_at = event.occurred_at
          end
        end
        schedule.event_cursor_at = events.last.created_at
        schedule.save!
      end
    end

    def filter_matches?(filter, data)
      return true if filter.blank?
      return false unless data.is_a?(Hash)

      filter.all? { |key, value| data.key?(key) && data[key] == value }
    end

    # Never react to events about Work Orders this schedule created (no loops).
    def caused_by_schedule?(schedule, envelope)
      work_order_id = envelope["work_order_id"].presence || envelope.dig("data", "work_order_id").presence
      return false unless work_order_id

      prefix = "#{ActiveRecord::Base.sanitize_sql_like("schedule:#{schedule.id}:")}%"
      WorkManagement::WorkOrder.where(id: work_order_id).where("idempotency_key LIKE ?", prefix).exists?
    end

    # Returns the new occurrence, or nil when this key was already materialized.
    def create_occurrence!(schedule, key:, trigger:, scheduled_for:, actor:, now:, trigger_event_id: nil)
      return nil if Occurrence.exists?(schedule_id: schedule.id, occurrence_key: key)

      in_flight = schedule.occurrences.in_flight.order(:scheduled_for).first
      occurrence = Occurrence.transaction(requires_new: true) do
        Occurrence.create!(enterprise_id: schedule.enterprise_id, company_id: schedule.company_id, schedule:, occurrence_key: key,
                           trigger:, scheduled_for:, trigger_event_id:, next_attempt_at: now)
      end
      audit!(occurrence, "schedule.occurrence_created", actor, { scheduled_for: scheduled_for.utc.iso8601, trigger_event_id: })
      if schedule.overlap_skip? && in_flight
        finish!(occurrence, status: "skipped", actor:, now:,
                            reason: "Overlap policy skip: occurrence #{in_flight.occurrence_key} is still #{in_flight.status}.")
      end
      occurrence
    rescue ActiveRecord::RecordNotUnique
      nil
    end

    def expire_leases!(enterprise_id, company_ids, actor:, now:)
      ids = Occurrence.where(enterprise_id:, company_id: company_ids, status: "claimed").where(lease_expires_at: ...now).pluck(:id)
      ids.each do |id|
        Occurrence.transaction do
          occurrence = Occurrence.lock("FOR UPDATE SKIP LOCKED").find_by(id:, status: "claimed")
          next unless occurrence && occurrence.lease_expires_at < now

          retry_or_fail!(occurrence, actor:, now:,
                                     error: "Lease expired: attempt #{occurrence.attempts} reported no outcome before #{occurrence.lease_expires_at.utc.iso8601}.")
        end
      end
    end

    def retry_or_fail!(occurrence, error:, actor:, now:)
      schedule = occurrence.schedule
      if occurrence.attempts >= schedule.max_attempts
        finish!(occurrence, status: "failed", actor:, now:, reason: "#{error} No attempts left (#{occurrence.attempts}/#{schedule.max_attempts}).")
      else
        delay = [ schedule.retry_backoff_seconds * (2**(occurrence.attempts - 1)), MAX_BACKOFF_SECONDS ].min
        occurrence.update!(status: "pending", next_attempt_at: now + delay.seconds, lease_expires_at: nil, last_error: error.first(2000))
        audit!(occurrence, "schedule.occurrence_retry_scheduled", actor,
               { error: error.first(500), attempts: occurrence.attempts, next_attempt_at: occurrence.next_attempt_at.utc.iso8601 })
      end
    end

    def claim_pending!(principal:, company_ids:, limit:, lease_seconds:, actor:, now:)
      candidate_ids = Occurrence.joins(:schedule)
                                .where(enterprise_id: principal.enterprise_id, company_id: company_ids, status: "pending")
                                .where(next_attempt_at: ..now).where(schedules: { status: "active" })
                                .order(:scheduled_for, :created_at).limit(limit * 5).pluck(:id)
      claimed = []
      candidate_ids.each do |id|
        break if claimed.size >= limit

        Occurrence.transaction do
          occurrence = Occurrence.lock("FOR UPDATE SKIP LOCKED").find_by(id:, status: "pending")
          next unless occurrence

          schedule = Schedule.lock("FOR UPDATE SKIP LOCKED").find_by(id: occurrence.schedule_id, status: "active")
          next if schedule.nil? || waits_for_overlap?(schedule, occurrence)

          if (refusal = owner_refusal(schedule))
            finish!(occurrence, status: "skipped", actor:, now:, reason: refusal, notification_kind: "owner_unauthorized")
            next
          end

          committed = schedule.committed_cost_per_occurrence
          spent = schedule.budget_committed_usd(now)
          if spent + committed > schedule.budget_limit_usd
            finish!(occurrence, status: "skipped", actor:, now:, notification_kind: "budget_exhausted",
                                reason: "Budget exhausted: #{spent.to_s('F')} of #{schedule.budget_limit_usd.to_s('F')} USD committed this " \
                                        "#{schedule.budget_period}; this occurrence would commit #{committed.to_s('F')} USD.")
            Finance::BudgetAlerts.schedule_exhausted!(schedule:, committed:, spent:, actor:, now:)
            next
          end
          # A Work Order the company's monthly budget cannot cover is not created (ADR-0037).
          if committed.positive? && (refusal = Finance::CompanyBudgets.refusal_for(company: schedule.company, amount: committed, now:))
            finish!(occurrence, status: "skipped", actor:, now:, notification_kind: "company_budget_exhausted", reason: refusal)
            next
          end

          occurrence.update!(status: "claimed", attempts: occurrence.attempts + 1, claimed_by: principal, claimed_at: now,
                             lease_expires_at: now + lease_seconds.seconds, committed_cost_usd: committed, next_attempt_at: nil)
          audit!(occurrence, "schedule.occurrence_claimed", actor, { attempts: occurrence.attempts, lease_expires_at: occurrence.lease_expires_at.utc.iso8601 })
          claimed << occurrence
        end
      end
      claimed
    end

    # skip and queue run one occurrence of a schedule at a time; queue also keeps
    # them in order. allow never waits.
    def waits_for_overlap?(schedule, occurrence)
      return false if schedule.overlap_allow?

      others = schedule.occurrences.where.not(id: occurrence.id)
      return true if others.status_claimed.exists?
      return false unless schedule.overlap_queue?

      others.status_pending.where("scheduled_for < :at OR (scheduled_for = :at AND created_at < :created)",
                                  at: occurrence.scheduled_for, created: occurrence.created_at).exists?
    end

    # Why a leased occurrence may no longer fire: the schedule was cancelled,
    # paused or completed, or its owner lost the right to have work run.
    def firing_refusal(schedule)
      unless schedule.status_active?
        status = schedule.status_cancelled? ? "cancelled" : "skipped"
        return { status:, kind: nil, reason: "Schedule is #{schedule.status}; the occurrence no longer fires." }
      end
      reason = owner_refusal(schedule)
      reason && { status: "skipped", kind: "owner_unauthorized", reason: }
    end

    # Why the schedule's owner may no longer have work run on their behalf.
    def owner_refusal(schedule)
      owner = schedule.created_by
      return "Schedule owner #{owner.display_name} is no longer active." unless owner.status_active?
      return nil if SchedulePolicy.new(owner, schedule).manage?
      return "Schedule owner #{owner.display_name} is no longer an enterprise admin." if schedule.core_operation?

      "Schedule owner #{owner.display_name} can no longer manage #{schedule.company.name}."
    end

    def recorded_operation?(occurrence, principal:, attempt:)
      occurrence.status_succeeded? && occurrence.claimed_by_principal_id == principal.id &&
        occurrence.attempts == attempt.to_i && occurrence.result["operation"].present?
    end

    def execute_operation!(schedule, occurrence, actor:, now:)
      case schedule.target_kind
      when "evolution_expire_temporary"
        context = { "schedule_id" => schedule.id, "occurrence_id" => occurrence.id }
        swept = Evolution::ExpirySweeper.call(enterprise: occurrence.enterprise, actor:, now:, context:)
        # The same daily sweep records lessons whose review date passed (ADR-0031).
        stale = Experience::LessonReviewSweeper.call(enterprise: occurrence.enterprise, actor:, now:, context:)
        # And episodes whose retention date passed (ADR-0040).
        expired = Experience::RetentionSweeper.call(enterprise: occurrence.enterprise, actor:, now:, context:)
        { "operation" => schedule.target_kind }.merge(swept.to_h.stringify_keys).merge("lessons_marked_stale" => stale)
                                               .merge(expired.to_h.stringify_keys)
      else
        raise Error, "no core-api operation for target #{schedule.target_kind}"
      end
    end

    def create_work_order!(schedule, occurrence, actor:)
      template = schedule.target
      local_date = occurrence.scheduled_for.in_time_zone(schedule.zone).to_date.iso8601
      origin = "Created by schedule \"#{schedule.name}\" (occurrence #{occurrence.occurrence_key})."
      attributes = {
        "title" => template["title"].to_s.gsub("{{date}}", local_date).strip,
        "description" => [ template["description"].presence, origin ].compact.join("\n\n"),
        "requirements" => template["requirements"] || [],
        "acceptance_criteria" => template["acceptance_criteria"] || [],
        "required_capabilities" => template["required_capabilities"] || [],
        "budget" => template["budget"] || {},
        "risk" => template["risk"] || {},
        "idempotency_key" => "schedule:#{schedule.id}:#{occurrence.occurrence_key}"
      }
      work_order, = WorkManagement::Lifecycle.create!(enterprise: schedule.enterprise, company: schedule.company,
                                                      requester_principal: schedule.created_by, attributes:, actor:)
      if template["submit_for_approval"] != false && work_order.state_draft?
        work_order, = WorkManagement::Lifecycle.transition!(work_order:, event: "mark_ready", actor:,
                                                            reason: "#{origin} Before-execution approval requested.")
      end
      work_order.reload
    end

    def complete_one_time_schedule!(schedule, actor:)
      schedule.reload
      return unless schedule.status_active? && schedule.next_run_at.nil? && !schedule.occurrences.in_flight.exists?

      schedule.update!(status: "completed")
      Governance::AuditEvent.record!(enterprise: schedule.enterprise, action: "schedule.completed", actor:, subject: schedule,
                                     subject_key: schedule.company.key, data: { schedule_name: schedule.name })
    end

    def notification_message(schedule, occurrence, status, reason)
      base = "\"#{schedule.name}\" occurrence #{occurrence.occurrence_key}"
      case status
      when "succeeded"
        detail =
          if occurrence.work_order then "created #{occurrence.work_order.key}"
          elsif occurrence.radar_scan_id then "recorded radar scan #{occurrence.radar_scan_id}"
          elsif occurrence.result["operation"] == "evolution_expire_temporary"
            counts = occurrence.result.slice("units_retired", "positions_retired", "assignments_ended", "agents_retired", "lessons_marked_stale",
                                             "episodes_marked_expired", "lesson_briefs_retired")
            "expired temporary structure (#{counts.map { |key, value| "#{key.tr('_', ' ')}: #{value}" }.join(', ')})"
          else "succeeded"
          end
        "#{base} #{detail}."
      when "failed" then "#{base} failed: #{reason}"
      when "skipped" then "#{base} was skipped: #{reason}"
      else "#{base} was #{status}."
      end
    end

    private_class_method :manageable_company_ids, :materialize!, :materialize_run_time!, :materialize_events!, :filter_matches?,
                         :caused_by_schedule?, :create_occurrence!, :expire_leases!, :claim_pending!,
                         :waits_for_overlap?, :firing_refusal, :owner_refusal, :create_work_order!, :complete_one_time_schedule!, :notification_message,
                         :recorded_operation?, :execute_operation!
  end
end
