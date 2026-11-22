module Standards
  # The standards & skills registry is enterprise reference data: readable by
  # any principal with access. Imports run only through system tasks.
  class RegistryItemPolicy < ApplicationPolicy
    def index? = principal.any_access?

    class Scope < ApplicationPolicy::Scope
      def resolve
        return scope.none unless principal.any_access?

        scope.where(enterprise_id: principal.enterprise_id)
      end
    end
  end
end
