module Organizations
  # Blueprint history describes the whole enterprise: enterprise-wide grants only.
  class BlueprintImportPolicy < ApplicationPolicy
    def index? = principal.enterprise_wide_access?

    class Scope < ApplicationPolicy::Scope
      def resolve
        return scope.none unless principal.enterprise_wide_access?

        scope.where(enterprise_id: principal.enterprise_id)
      end
    end
  end
end
