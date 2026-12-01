module WorkManagement
  class WorkOrderPolicy < ApplicationPolicy
    def index? = principal.any_access?

    def show?
      same_enterprise? && visibility.company_ids.include?(record.company_id)
    end

    def create?
      return can_manage_any_company? if record.is_a?(Class)

      same_enterprise? && can_manage_company?(record.company_id)
    end

    def transition?
      same_enterprise? && can_manage_company?(record.company_id)
    end

    # Clarification questions (ADR-0032) are recorded only by the workflow worker
    # that ran the analyst; a person never records a question an agent did not ask.
    def record_clarifications?
      principal.service? && transition?
    end

    # Only people answer; services and AI principals never speak for the requester.
    def answer_clarification?
      principal.human? && transition?
    end

    # Changing the data classification is a person's decision (ADR-0040): agents
    # and services keep their transitions but never reclassify work.
    def classify?
      principal.human? && transition?
    end

    class Scope < ApplicationPolicy::Scope
      def resolve
        scope.where(enterprise_id: principal.enterprise_id, company_id: visibility.company_ids)
      end
    end
  end
end
