module Capabilities
  class CapabilityPolicy < ApplicationPolicy
    def index? = principal.any_access?

    class Scope < ApplicationPolicy::Scope
      def resolve
        base = scope.where(enterprise_id: principal.enterprise_id)
        return base if visibility.enterprise_wide?
        return scope.none if visibility.company_ids.empty?

        base.where(id: Ownership.current.joins(:org_unit).where(org_units: { company_id: visibility.company_ids }).select(:capability_id))
      end
    end
  end
end
