module Workforce
  # The role catalog is enterprise reference data, readable by any principal
  # with access. Coverage counts are computed within the principal's visibility.
  class RolePolicy < ApplicationPolicy
    def index? = principal.any_access?

    class Scope < ApplicationPolicy::Scope
      def resolve
        return scope.none unless principal.any_access?

        scope.where(enterprise_id: principal.enterprise_id)
      end
    end
  end
end
