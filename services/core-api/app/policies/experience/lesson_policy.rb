module Experience
  # Who may act on a lesson at all. Whether an act is allowed for this
  # principal (independence, person-only decisions) is decided by
  # Aeos::LessonGates in Experience::LessonManager, with stable problem codes.
  class LessonPolicy < ApplicationPolicy
    def index? = principal.any_access?

    def show? = principal.any_access? && same_enterprise?

    def create?
      return can_manage_any_company? if record.is_a?(Class)
      return enterprise_admin? if record.company_id.nil?

      same_enterprise? && can_manage_company?(record.company_id)
    end

    def transition?
      return false unless same_enterprise?
      return enterprise_admin? if record.company_id.nil?

      can_manage_company?(record.company_id)
    end

    alias revise? transition?
    alias rollback? transition?
    alias record_outcome? transition?
    alias resolve_contradiction? transition?

    class Scope < ApplicationPolicy::Scope
      def resolve
        base = scope.where(enterprise_id: principal.enterprise_id)
        return base if visibility.enterprise_wide?

        base.where(company_id: visibility.company_ids)
      end
    end
  end
end
