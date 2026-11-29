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

    # The only path by which a service principal runs a core-api operation such
    # as the expiry sweep: through an occurrence it leased (the lease and the
    # target kind are checked by Scheduling::Dispatcher.run_operation!).
    alias run_operation? process?

    class Scope < ApplicationPolicy::Scope
      def resolve
        scope.where(enterprise_id: principal.enterprise_id, company_id: visibility.company_ids)
      end
    end
  end
end
