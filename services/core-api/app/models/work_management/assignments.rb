module WorkManagement
  # Sets the responsible org unit and agent of a Work Order that has not started
  # executing (ADR-0025). The org unit must belong to the Work Order's company and
  # the agent must hold a current position there; work for another subsidiary is
  # routed by a plan revision, not reassignment.
  module Assignments
    class Error < StandardError; end

    ASSIGNABLE_STATES = %w[draft clarifying ready approved blocked failed rework_required].freeze

    module_function

    def assign!(work_order:, org_unit:, agent:, actor:)
      raise Error, "an org unit or an agent is required" if org_unit.nil? && agent.nil?

      WorkOrder.transaction do
        work_order.lock!
        unless ASSIGNABLE_STATES.include?(work_order.state)
          raise Error, "#{work_order.key} is #{work_order.state}; only work orders that are not executing or closed can be reassigned"
        end
        if org_unit && org_unit.company_id != work_order.company_id
          raise Error, "#{org_unit.key} belongs to another company; route the work there with a plan revision"
        end
        raise Error, "agent #{agent.handle} is #{agent.status}" if agent && !agent.status_active?
        if agent && agent.current_company_ids.exclude?(work_order.company_id)
          raise Error, "agent #{agent.handle} holds no position in #{work_order.company.key}; route the work there with a plan revision"
        end

        now = Time.current
        work_order.update!(responsible_org_unit: org_unit || work_order.responsible_org_unit, responsible_agent: agent || work_order.responsible_agent)
        Governance::AuditEvent.record!(enterprise: work_order.enterprise, action: "work_order.assigned", actor:, subject: work_order,
                                       data: { responsible_org_unit_key: work_order.responsible_org_unit&.key,
                                               responsible_agent_handle: work_order.responsible_agent&.handle }, occurred_at: now)
        Governance::Events.publish!(
          event_type: "work_order.assigned", enterprise: work_order.enterprise, subject: work_order,
          company_id: work_order.company_id, work_order_id: work_order.id, actor:, occurred_at: now,
          data: { work_order_id: work_order.id, work_order_key: work_order.key,
                  responsible_org_unit_id: work_order.responsible_org_unit_id, responsible_agent_id: work_order.responsible_agent_id }
        )
        work_order
      end
    end
  end
end
