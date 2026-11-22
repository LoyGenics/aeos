module Organizations
  class CompanyPolicy < ApplicationPolicy
    def index? = principal.any_access?
    def show? = same_enterprise? && visibility.company?(record)

    class Scope < ApplicationPolicy::Scope
      def resolve = scope.where(enterprise_id: principal.enterprise_id, id: visibility.company_ids)
    end
  end
end
