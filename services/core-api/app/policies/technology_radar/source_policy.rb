module TechnologyRadar
  # People with manage rights authorize and retire a company's radar sources;
  # everyone who sees the company sees them (ADR-0023).
  class SourcePolicy < ApplicationPolicy
    def index? = principal.any_access?

    def create?
      return principal.human? && can_manage_any_company? if record.is_a?(Class)

      principal.human? && same_enterprise? && can_manage_company?(record.company_id)
    end

    def retire? = create?

    class Scope < ApplicationPolicy::Scope
      def resolve
        scope.where(enterprise_id: principal.enterprise_id, company_id: visibility.company_ids)
      end
    end
  end
end
