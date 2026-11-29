module Execution
  # Anyone with access sees the connections attributed to companies they can
  # see (references only, never secrets). People who manage the cost company —
  # or enterprise admins — configure and retire them. Health and quota reports
  # may also come from service principals (the workflow worker's probes) that
  # manage that company; AI principals never change connections.
  class AiConnectionPolicy < ApplicationPolicy
    def index? = principal.any_access?
    def show? = principal.any_access? && same_enterprise?

    def create?
      return principal.human? && can_manage_any_company? if record.is_a?(Class)

      principal.human? && same_enterprise? && can_manage_company?(record.cost_company_id)
    end

    def update? = principal.human? && same_enterprise? && can_manage_company?(record.cost_company_id)
    def retire? = update?
    def report_health? = !principal.ai? && same_enterprise? && can_manage_company?(record.cost_company_id)

    class Scope < ApplicationPolicy::Scope
      def resolve
        return scope.none unless principal.any_access?

        scope.where(enterprise_id: principal.enterprise_id, cost_company_id: visibility.company_ids)
      end
    end
  end
end
