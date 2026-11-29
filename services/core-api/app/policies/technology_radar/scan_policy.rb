module TechnologyRadar
  # Scans are recorded only by workflow-worker service principals with manage
  # rights on the company (they fetched the evidence); people read them.
  class ScanPolicy < ApplicationPolicy
    def index? = principal.any_access?

    def show?
      same_enterprise? && visibility.company_ids.include?(record.company_id)
    end

    def create?
      return principal.service? && can_manage_any_company? if record.is_a?(Class)

      principal.service? && same_enterprise? && can_manage_company?(record.company_id)
    end

    class Scope < ApplicationPolicy::Scope
      def resolve
        scope.where(enterprise_id: principal.enterprise_id, company_id: visibility.company_ids)
      end
    end
  end
end
