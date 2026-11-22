module Governance
  # Audit records: enterprise admins and auditors only.
  class AuditEventPolicy < ApplicationPolicy
    def index? = principal.has_role?(:enterprise_admin) || principal.has_role?(:auditor)

    class Scope < ApplicationPolicy::Scope
      def resolve
        return scope.none unless principal.has_role?(:enterprise_admin) || principal.has_role?(:auditor)

        scope.where(enterprise_id: principal.enterprise_id)
      end
    end
  end
end
