module Workforce
  # Agents are visible when their current primary position is in a visible
  # company. Unassigned agents are visible only to enterprise-wide principals.
  class AgentPolicy < ApplicationPolicy
    def index? = principal.any_access?

    def show?
      same_enterprise? && Scope.new(principal, Agent).resolve.exists?(id: record.id)
    end

    class Scope < ApplicationPolicy::Scope
      def resolve
        base = scope.where(enterprise_id: principal.enterprise_id)
        return base if visibility.enterprise_wide?
        return scope.none if visibility.company_ids.empty?

        base.where(id: PositionAssignment.current.where(primary: true)
                                          .joins(position: :org_unit)
                                          .where(org_units: { company_id: visibility.company_ids })
                                          .select(:agent_id))
      end
    end
  end
end
