module Execution
  # People with manage rights on the company request executions; only service
  # principals (workflow workers) with those rights claim, start or reject them.
  class ExecutionRequestPolicy < ApplicationPolicy
    def index? = principal.any_access?

    def show?
      same_enterprise? && visibility.company_ids.include?(record.company_id)
    end

    def create?
      return principal.human? && can_manage_any_company? if record.is_a?(Class)

      principal.human? && same_enterprise? && can_manage_company?(record.company_id)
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
