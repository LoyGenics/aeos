module Governance
  class ApprovalPolicy < ApplicationPolicy
    def index? = principal.any_access?

    def show?
      return false unless same_enterprise?
      return visibility.enterprise_wide? if record.company_id.nil?

      visibility.company_ids.include?(record.company_id)
    end

    # Only people resolve approvals (ADR-0012, ADR-0018): services and AI
    # principals never approve or reject. Standing approval policies resolve
    # through Governance::ApprovalResolver.resolve_by_policy!, not this action.
    def resolve?
      return false unless same_enterprise? && principal.human?
      return enterprise_admin? if record.company_id.nil?

      can_manage_company?(record.company_id)
    end

    class Scope < ApplicationPolicy::Scope
      def resolve
        base = scope.where(enterprise_id: principal.enterprise_id)
        return base if visibility.enterprise_wide?

        base.where(company_id: visibility.company_ids)
      end
    end
  end
end
