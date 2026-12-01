module Academy
  # Everyone who sees a company reads its briefs and study queues; people and
  # services with manage rights on the company rebuild them (ADR-0028). AI
  # principals never build briefs: material about the workforce is not
  # produced by the workforce it is for.
  class BriefPolicy < ApplicationPolicy
    def index? = principal.any_access?

    def show?
      same_enterprise? && visibility.company_ids.include?(record.company_id)
    end

    def build?
      return (principal.human? || principal.service?) && can_manage_any_company? if record.is_a?(Class)

      (principal.human? || principal.service?) && same_enterprise? && can_manage_company?(record.company_id)
    end

    def assign_practice?
      principal.human? && same_enterprise? && can_manage_company?(record.company_id)
    end

    class Scope < ApplicationPolicy::Scope
      def resolve
        scope.where(enterprise_id: principal.enterprise_id, company_id: visibility.company_ids)
      end
    end
  end
end
