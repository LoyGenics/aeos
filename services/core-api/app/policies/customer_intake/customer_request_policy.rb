module CustomerIntake
  # Customer requests are visible with their receiving company. Anyone who
  # manages that company may take in requests, start analysis and submit plans
  # (people, services and analysis agents alike). Decisions stay with people:
  # deciding on plans, declining, starting delivery, delivering and recording the
  # customer's answer (ADR-0025). Agents never approve or accept.
  class CustomerRequestPolicy < ApplicationPolicy
    def index? = principal.any_access?

    def show?
      same_enterprise? && visibility.company_ids.include?(record.company_id)
    end

    def create?
      return can_manage_any_company? if record.is_a?(Class)

      same_enterprise? && can_manage_company?(record.company_id)
    end

    def contribute?
      same_enterprise? && can_manage_company?(record.company_id)
    end

    def decide?
      principal.human? && contribute?
    end

    class Scope < ApplicationPolicy::Scope
      def resolve
        scope.where(enterprise_id: principal.enterprise_id, company_id: visibility.company_ids)
      end
    end
  end
end
