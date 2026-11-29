module Evolution
  # Ends temporary structure created by organization change (ADR-0024) once its
  # expiry has passed: assignments end, temporary positions and teams are
  # retired, temporary agents created for them are retired, and open Work
  # Orders of an expired team go back to its parent unit. Rows are retired,
  # never deleted, and each change is recorded. Idempotent. Runs from
  # `bin/rails aeos:evolution:expire_temporary` or a schedule targeting
  # `evolution_expire_temporary` (ADR-0024 amendment); `context` (e.g. the
  # schedule occurrence) is added to the audit record.
  class ExpirySweeper
    Result = Data.define(:assignments_ended, :positions_retired, :units_retired, :agents_retired)

    def self.call(enterprise:, actor:, now: Time.current, context: {})
      new(enterprise:, actor:, now:, context:).call
    end

    def initialize(enterprise:, actor:, now:, context: {})
      @enterprise = enterprise
      @actor = actor
      @now = now
      @context = context.to_h.stringify_keys
      @counts = Hash.new(0)
      @changes = []
    end

    def call
      Current.correlation_id ||= SecureRandom.uuid
      ApplicationRecord.transaction do
        expired(Organizations::OrgUnit).find_each { retire_unit(_1) }
        expired(Workforce::Position).find_each { retire_position(_1) }
        Workforce::PositionAssignment.current.where(enterprise: @enterprise).where(expires_at: ..@now).includes(:agent, :position).find_each do |assignment|
          end_assignment(assignment)
        end

        if @changes.any?
          Organizations::ChangeEvent.insert_all!(@changes)
          Governance::AuditEvent.record!(enterprise: @enterprise, action: "organization.temporary_structure_expired", actor: @actor,
                                         subject_key: @enterprise.key, data: @counts.merge("change_events" => @changes.size).merge(@context), occurred_at: @now)
        end
      end
      Result.new(assignments_ended: @counts["assignments_ended"], positions_retired: @counts["positions_retired"],
                 units_retired: @counts["units_retired"], agents_retired: @counts["agents_retired"])
    end

    private

    def expired(model)
      model.current.where(enterprise: @enterprise).where(expires_at: ..@now)
    end

    def retire_unit(unit)
      Workforce::Position.current.where(org_unit: unit).find_each { retire_position(_1) }
      Capabilities::Ownership.current.where(org_unit: unit).includes(:capability).find_each do |ownership|
        ownership.update!(valid_to: @now)
        record("capability.ownership_closed", ownership, "#{ownership.capability.key}@#{unit.key}", { "valid_to" => iso(@now) })
      end
      if unit.parent
        WorkManagement::WorkOrder.where(enterprise: @enterprise, responsible_org_unit_id: unit.id)
                                 .where.not(state: InterventionApplier::CLOSED_WORK_ORDER_STATES).find_each do |work_order|
          work_order.update!(responsible_org_unit_id: unit.parent_id)
          record("work_order.responsibility_transferred", work_order, work_order.key, { "responsible_org_unit_key" => unit.parent.key })
        end
      end
      unit.update!(lifecycle_state: "retired", retired_at: @now, head_position_id: nil)
      record("org_unit.expired", unit, unit.key, { "lifecycle_state" => "retired", "expires_at" => iso(unit.expires_at) })
      @counts["units_retired"] += 1
    end

    def retire_position(position)
      return if position.ended?

      Workforce::PositionAssignment.current.where(position:).includes(:agent).find_each { end_assignment(_1) }
      Workforce::ReportingLine.current.where(position:).includes(:manager_position).find_each do |line|
        line.update!(valid_to: @now)
        record("reporting_line.closed", line, "#{position.key}->#{line.manager_position.key}", { "valid_to" => iso(@now) })
      end
      Organizations::OrgUnit.current.where(head_position: position).find_each do |unit|
        unit.update!(head_position_id: nil)
        record("org_unit.head_changed", unit, unit.key, { "head_position_id" => nil })
      end
      position.update!(lifecycle_state: "retired", retired_at: @now)
      record("position.expired", position, position.key, { "lifecycle_state" => "retired", "expires_at" => iso(position.expires_at) })
      @counts["positions_retired"] += 1
    end

    def end_assignment(assignment)
      return unless assignment.ended_at.nil?

      assignment.update!(ended_at: @now)
      record("position_assignment.expired", assignment, "#{assignment.agent.handle}@#{assignment.position.key}", { "ended_at" => iso(@now) })
      @counts["assignments_ended"] += 1
      retire_temporary_agent(assignment.agent)
    end

    # Temporary specialists created by an organization change keep their
    # identity and history; the identity is retired when its last assignment ends.
    def retire_temporary_agent(agent)
      return unless agent.origin_org_change? && agent.profile["temporary"] == true && agent.status_active?
      return if agent.assignments.current.exists?

      agent.update!(status: "retired", retired_at: @now)
      record("agent.retired", agent, agent.handle, { "status" => "retired", "reason" => "temporary assignment expired" })
      @counts["agents_retired"] += 1
    end

    def record(change_type, subject, key, after)
      @changes << {
        enterprise_id: @enterprise.id, change_type:, subject_type: subject.class.name, subject_id: subject.id, subject_key: key,
        before: nil, after:, correlation_id: Current.correlation_id, occurred_at: @now
      }
    end

    def iso(time)
      time&.utc&.iso8601
    end
  end
end
