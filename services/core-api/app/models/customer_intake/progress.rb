module CustomerIntake
  # Progress of a customer request computed from persisted records only
  # (ADR-0025): the approved plan's items in dependency order with their Work
  # Orders, a roll-up of child states to the parent and the request, and the
  # blockers people need to act on. Nothing is estimated or simulated; with no
  # approved plan there is no progress to report.
  class Progress
    SATISFIED_STATES = %w[accepted delivered].freeze
    # Dependents in these states would proceed if their dependencies allowed it.
    WAITING_STATES = %w[ready approved queued blocked].freeze
    DEFAULT_STALE_RUN_MINUTES = 15
    DEFAULT_APPROVAL_PENDING_HOURS = 24
    SUMMARY_INCLUDES = %i[company requesting_company responsible_org_unit responsible_agent].freeze

    Entry = Data.define(:ref, :position, :level, :item, :work_order, :dependencies)

    attr_reader :request, :plan, :now, :stale_run_minutes, :approval_pending_hours

    # visible_company_ids: the companies the reader can see (nil = all). Items whose
    # Work Order lives elsewhere still report their state for the roll-up, but
    # their transition reasons and run details are withheld, and dependency edges
    # to Work Orders the reader cannot see are left out (ADR-0025 amendment 2026-11-29).
    def initialize(request, now: Time.current, stale_run_minutes: DEFAULT_STALE_RUN_MINUTES, approval_pending_hours: DEFAULT_APPROVAL_PENDING_HOURS,
                   visible_company_ids: nil)
      @request = request
      @plan = request.plans.find(&:status_approved?)
      @now = now
      @stale_run_minutes = stale_run_minutes
      @approval_pending_hours = approval_pending_hours
      @visible_company_ids = visible_company_ids&.to_set
    end

    def visible?(work_order)
      @visible_company_ids.nil? || @visible_company_ids.include?(work_order.company_id)
    end

    # Dependency edges of an entry whose other Work Order the reader can see.
    def visible_dependencies(entry)
      entry.dependencies.select { visible?(_1.depends_on) }
    end

    def entries
      @entries ||= build_entries
    end

    def rollup
      @rollup ||= begin
        required = entries.select { _1.item["required"] }
        accepted_required = required.count { SATISFIED_STATES.include?(_1.work_order.state) }
        ready = plan.present? && required.any? && accepted_required == required.size && Delivery::DELIVERABLE_STATES.include?(request.state)
        {
          total: entries.size,
          required: required.size,
          accepted_required:,
          delivered: entries.count { _1.work_order.state_delivered? },
          by_state: entries.map { _1.work_order.state }.tally.sort.to_h,
          progress_percent: required.empty? ? nil : (accepted_required * 100) / required.size,
          ready_for_delivery: ready,
          derived_status: derived_status(ready)
        }
      end
    end

    def blockers
      @blockers ||= begin
        list = entries.flat_map { work_order_blockers(_1) } + run_blockers + approval_blockers + plan_blockers
        list.sort_by { [ _1[:severity] == "critical" ? 0 : 1, _1[:since] || now, _1[:work_order_key].to_s ] }
      end
    end

    private

    def build_entries
      return [] unless plan

      map = plan.work_order_map
      work_orders = WorkManagement::WorkOrder.where(id: map.values).includes(SUMMARY_INCLUDES).index_by(&:id)
      edges = WorkManagement::WorkOrderDependency.active.where(work_order_id: work_orders.keys).includes(:depends_on).group_by(&:work_order_id)
      items = plan.items_list.index_by { _1["ref"] }
      levels = plan_levels(items)
      ordered = plan.items_list.each_with_index.sort_by { |item, index| [ levels.fetch(item["ref"]), index ] }.map(&:first)
      ordered.each_with_index.map do |item, index|
        work_order = work_orders.fetch(map.fetch(item["ref"]))
        Entry.new(ref: item["ref"], position: index + 1, level: levels.fetch(item["ref"]), item:, work_order:,
                  dependencies: edges.fetch(work_order.id, []))
      end
    end

    # Longest chain of plan dependencies before each item; sorting by it yields a
    # dependency order (dependencies first). Plans are acyclic by validation.
    def plan_levels(items)
      levels = {}
      level = lambda do |ref|
        levels[ref] ||= (items.fetch(ref)["depends_on"].map { level.call(_1) + 1 }.max || 0)
      end
      items.each_key { level.call(_1) }
      levels
    end

    def derived_status(ready)
      return "delivered" if request.state_delivered?
      return "no_plan" unless plan
      return "attention_needed" if blockers.any? { _1[:severity] == "critical" }
      return "ready_for_delivery" if ready
      return "not_started" if entries.all? { _1.work_order.state_draft? }

      "in_progress"
    end

    def work_order_blockers(entry)
      wo = entry.work_order
      required = entry.item["required"]
      list = []
      case wo.state
      when "blocked"
        list << blocker("work_order_blocked", "critical", wo, "#{wo.key} is blocked#{reason_suffix(wo) if visible?(wo)}", entered_at(wo))
      when "failed"
        list << blocker("work_order_failed", "critical", wo,
                        "#{wo.key} failed (retries used #{wo.retries_used} of #{wo.max_retries}); retry it or revise the plan", entered_at(wo))
      when "rejected"
        list << blocker("work_order_rejected", required ? "critical" : "warning", wo,
                        "#{wo.key} was rejected#{required ? '; the plan needs a revision before delivery' : ' (optional item)'}", entered_at(wo))
      when "cancelled"
        if required
          list << blocker("work_order_cancelled", "critical", wo, "#{wo.key} was cancelled but the plan still requires it; revise the plan", entered_at(wo))
        end
      end
      if WAITING_STATES.include?(wo.state)
        entry.dependencies.select(&:kind_blocks?).map(&:depends_on).reject { SATISFIED_STATES.include?(_1.state) }.each do |dep|
          severity = %w[failed rejected cancelled].include?(dep.state) ? "critical" : "warning"
          detail = visible?(dep) ? "#{wo.key} waits for #{dep.key} (#{dep.state})" : "#{wo.key} waits for a dependency in a company you cannot see"
          list << blocker("dependency_not_delivered", severity, wo, detail, nil)
        end
      end
      list
    end

    def run_blockers
      ids = entries.map { _1.work_order.id }
      return [] if ids.empty?

      threshold = now - stale_run_minutes.minutes
      by_id = entries.to_h { [ _1.work_order.id, _1.work_order ] }
      Execution::AgentRun.active.where(work_order_id: ids).includes(:agent).filter_map do |run|
        evidence_at = run.heartbeat_at || run.started_at || run.created_at
        next if evidence_at > threshold

        minutes = ((now - evidence_at) / 60).floor
        wo = by_id.fetch(run.work_order_id)
        subject = visible?(wo) ? "Run #{run.id.first(8)} of #{run.agent.handle}" : "A run of #{wo.key}"
        blocker("run_stale", "warning", wo, "#{subject} has recorded no evidence for #{minutes} minutes", evidence_at)
      end
    end

    def approval_blockers
      ids = entries.map { _1.work_order.id }
      return [] if ids.empty?

      threshold = now - approval_pending_hours.hours
      by_id = entries.to_h { [ _1.work_order.id, _1.work_order ] }
      Governance::Approval.status_pending.where(work_order_id: ids).where(requested_at: ..threshold).map do |approval|
        hours = ((now - approval.requested_at) / 3600).floor
        wo = by_id.fetch(approval.work_order_id)
        blocker("approval_pending_too_long", "warning", wo, "#{approval.kind.tr('_', ' ')} approval for #{wo.key} pending for #{hours} hours",
                approval.requested_at)
      end
    end

    def plan_blockers
      draft = request.plans.find(&:status_draft?)
      return [] unless draft && draft.created_at <= now - approval_pending_hours.hours

      hours = ((now - draft.created_at) / 3600).floor
      [ { kind: "plan_decision_pending", severity: "warning", work_order_key: nil,
          detail: "Plan v#{draft.version} has waited #{hours} hours for a decision", since: draft.created_at } ]
    end

    def blocker(kind, severity, work_order, detail, since)
      { kind:, severity:, work_order_key: work_order.key, detail:, since: }
    end

    def last_transition(work_order)
      @last_transitions ||= WorkManagement::WorkOrderTransition.where(work_order_id: entries.map { _1.work_order.id })
                                                               .order(:occurred_at).group_by(&:work_order_id).transform_values(&:last)
      @last_transitions[work_order.id]
    end

    def entered_at(work_order)
      transition = last_transition(work_order)
      transition&.to_state == work_order.state ? transition.occurred_at : nil
    end

    def reason_suffix(work_order)
      transition = last_transition(work_order)
      transition&.to_state == work_order.state && transition.reason.present? ? ": #{transition.reason}" : ""
    end
  end
end
