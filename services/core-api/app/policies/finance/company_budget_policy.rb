module Finance
  # Company budgets (ADR-0037): anyone with access reads the budgets of the
  # companies they can see. Setting, raising or clearing one is a governance
  # decision of a person with enterprise-wide administration: company managers
  # (who request the executions the budget limits), AI agents and services
  # (workflow workers) never can.
  class CompanyBudgetPolicy < ApplicationPolicy
    def index? = principal.any_access?

    def show?
      same_enterprise? && visibility.company_ids.include?(record.company_id)
    end

    def create?
      principal.human? && enterprise_admin? && show?
    end

    class Scope < ApplicationPolicy::Scope
      def resolve
        scope.where(enterprise_id: principal.enterprise_id, company_id: visibility.company_ids)
      end
    end
  end
end
