module Governance
  # People who can approve for a company may pre-authorize low-risk approvals for
  # it; the author or an enterprise admin may revoke. Services and AI never can.
  class StandingApprovalPolicyPolicy < ApplicationPolicy
    def index? = principal.any_access?

    def create?
      return principal.human? && can_manage_any_company? if record.is_a?(Class)

      principal.human? && same_enterprise? && can_manage_company?(record.company_id)
    end

    def revoke?
      principal.human? && same_enterprise? && (record.created_by_principal_id == principal.id || enterprise_admin?)
    end

    class Scope < ApplicationPolicy::Scope
      def resolve
        scope.where(enterprise_id: principal.enterprise_id, company_id: visibility.company_ids)
      end
    end
  end
end
