module Organizations
  class OrgUnitPolicy < ApplicationPolicy
    def show? = same_enterprise? && visibility.company_ids.include?(record.company_id)

    class Scope < ApplicationPolicy::Scope
      def resolve = scope.where(enterprise_id: principal.enterprise_id, company_id: visibility.company_ids)
    end
  end
end
