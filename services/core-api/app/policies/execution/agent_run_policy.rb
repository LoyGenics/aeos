module Execution
  class AgentRunPolicy < ApplicationPolicy
    def index? = principal.any_access?

    def show?
      same_enterprise? && visibility.company_ids.include?(record.company_id)
    end

    def create?
      return can_manage_any_company? if record.is_a?(Class)

      same_enterprise? && can_manage_company?(record.company_id)
    end

    def mutate?
      same_enterprise? && can_manage_company?(record.company_id)
    end

    # Only the executing workflow worker (a service principal) reports liveness;
    # a person's browser never keeps a run looking alive.
    def heartbeat?
      principal.service? && mutate?
    end

    # Interactions are reported by the worker that passed the output on; a
    # person never records collaboration that a run did not perform.
    def interactions?
      principal.service? && mutate?
    end

    class Scope < ApplicationPolicy::Scope
      def resolve
        scope.where(enterprise_id: principal.enterprise_id, company_id: visibility.company_ids)
      end
    end
  end
end
