module Scheduling
  # Anyone who sees the company sees its schedules; only people with manage
  # rights on the company create, pause, resume, cancel or run them (ADR-0023).
  # Schedules of core-api operations act on the whole enterprise (the expiry
  # sweep, ADR-0024), so only enterprise admins manage those. Services and AI
  # principals never schedule work.
  class SchedulePolicy < ApplicationPolicy
    def index? = principal.any_access?

    def show?
      same_enterprise? && visibility.company_ids.include?(record.company_id)
    end

    def create?
      return principal.human? && can_manage_any_company? if record.is_a?(Class)

      manage?
    end

    def manage?
      return false unless principal.human? && same_enterprise? && can_manage_company?(record.company_id)

      !record.core_operation? || enterprise_admin?
    end

    class Scope < ApplicationPolicy::Scope
      def resolve
        scope.where(enterprise_id: principal.enterprise_id, company_id: visibility.company_ids)
      end
    end
  end
end
