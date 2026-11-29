module Research
  class ExperimentPolicy < ApplicationPolicy
    def index? = principal.any_access?
    def create? = enterprise_admin?
    def record_results? = enterprise_admin?

    class Scope < ApplicationPolicy::Scope
      def resolve
        return scope.none unless principal.any_access?

        scope.where(enterprise_id: principal.enterprise_id)
      end
    end
  end
end
