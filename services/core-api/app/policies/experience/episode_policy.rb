module Experience
  class EpisodePolicy < ApplicationPolicy
    def index? = principal.any_access?

    def create?
      return can_manage_any_company? if record.is_a?(Class)
      return enterprise_admin? if record.company_id.nil?

      same_enterprise? && can_manage_company?(record.company_id)
    end

    # Reuse consent is a person's data-rights decision (ADR-0040).
    def decide_reuse_consent?
      return false unless principal.human? && same_enterprise?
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
