module Scheduling
  # Occurrences are visible with their schedule; only workflow-worker service
  # principals with manage rights on the company claim and report them.
  class OccurrencePolicy < ApplicationPolicy
    def index? = principal.any_access?

    def claim?
      principal.service? && can_manage_any_company?
    end

    def process?
      principal.service? && same_enterprise? && can_manage_company?(record.company_id)
    end

    class Scope < ApplicationPolicy::Scope
      def resolve
        scope.where(enterprise_id: principal.enterprise_id, company_id: visibility.company_ids)
      end
    end
  end
end
