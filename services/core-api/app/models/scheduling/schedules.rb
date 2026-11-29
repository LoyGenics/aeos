module Scheduling
  # Application service for the schedule lifecycle (ADR-0023): people create,
  # pause, resume, cancel and run schedules now. Every change is audited.
  module Schedules
    class Error < StandardError; end

    CREATE_ATTRIBUTES = %w[
      name description trigger_kind run_at cron_expression timezone event_type event_filter
      target_kind target overlap_policy max_attempts retry_backoff_seconds budget_limit_usd budget_period notify_on
    ].freeze

    module_function

    def create!(company:, principal:, attributes:, actor:, now: Time.current)
      attrs = attributes.to_h.stringify_keys.slice(*CREATE_ATTRIBUTES)
      attrs["timezone"] = attrs["timezone"].presence || "UTC"
      attrs["event_filter"] ||= {}
      attrs["notify_on"] = Schedule::NOTIFY_ON & Array(attrs["notify_on"]) if attrs.key?("notify_on")
      attrs.compact!

      Schedule.transaction do
        schedule = Schedule.new(attrs.merge(enterprise: company.enterprise, company:, created_by: principal, status: "active"))
        raise ActiveRecord::RecordInvalid, schedule unless schedule.valid?
        raise Error, "run_at must be in the future" if schedule.trigger_once? && schedule.run_at <= now

        schedule.next_run_at = schedule.trigger_event? ? nil : schedule.run_time_after(now)
        schedule.event_cursor_at = now if schedule.trigger_event?
        schedule.save!
        audit!(schedule, "schedule.created", actor, {
          trigger_kind: schedule.trigger_kind, cron_expression: schedule.cron_expression, timezone: schedule.timezone,
          run_at: schedule.run_at&.utc&.iso8601, event_type: schedule.event_type, target_kind: schedule.target_kind,
          overlap_policy: schedule.overlap_policy, budget_limit_usd: schedule.budget_limit_usd.to_s("F"), budget_period: schedule.budget_period
        })
        schedule
      end
    end

    def pause!(schedule:, actor:, now: Time.current)
      transition!(schedule, from: %w[active], action: "schedule.paused", actor:) do
        schedule.update!(status: "paused", paused_at: now)
      end
    end

    # Run times missed while paused are not backfilled; events that occurred while
    # paused are ignored.
    def resume!(schedule:, actor:, now: Time.current)
      transition!(schedule, from: %w[paused], action: "schedule.resumed", actor:) do
        attrs = { status: "active", paused_at: nil }
        case schedule.trigger_kind
        when "cron" then attrs[:next_run_at] = schedule.run_time_after(now)
        when "event" then attrs[:event_cursor_at] = now
        end
        schedule.update!(attrs)
      end
    end

    def cancel!(schedule:, reason:, actor:, now: Time.current)
      transition!(schedule, from: %w[active paused], action: "schedule.cancelled", actor:, data: { reason: reason.presence }) do
        schedule.update!(status: "cancelled", cancelled_at: now, next_run_at: nil, status_reason: reason.presence)
        # Pending and leased occurrences end with the schedule; a worker still
        # holding a lease has its report refused (the occurrence is no longer leased).
        schedule.occurrences.in_flight.lock.each do |occurrence|
          Dispatcher.finish!(occurrence, status: "cancelled", actor:, now:, reason: "Schedule cancelled#{reason.present? ? ": #{reason}" : ''}")
        end
      end
    end

    def run_now!(schedule:, principal:, actor:, now: Time.current)
      Schedule.transaction do
        schedule.lock!
        raise Error, "schedule is #{schedule.status}; only active schedules can run" unless schedule.status_active?

        occurrence = Occurrence.create!(
          enterprise: schedule.enterprise, company: schedule.company, schedule:, occurrence_key: "manual:#{SecureRandom.uuid_v7}",
          trigger: "manual", scheduled_for: now, next_attempt_at: now, requested_by: principal
        )
        schedule.update!(last_occurrence_at: now)
        Dispatcher.audit!(occurrence, "schedule.occurrence_requested", actor, {})
        occurrence
      end
    end

    def transition!(schedule, from:, action:, actor:, data: {})
      Schedule.transaction do
        schedule.lock!
        raise Error, "schedule is #{schedule.status}; expected #{from.join(' or ')}" unless from.include?(schedule.status)

        yield
        audit!(schedule, action, actor, data)
        schedule
      end
    end

    def audit!(schedule, action, actor, data)
      Governance::AuditEvent.record!(enterprise: schedule.enterprise, action:, actor:, subject: schedule,
                                     subject_key: schedule.company.key, data: data.merge(schedule_name: schedule.name))
    end
    private_class_method :transition!, :audit!
  end
end
