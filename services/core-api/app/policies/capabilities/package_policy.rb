module Capabilities
  # An exported package is visible with its source skill's company; an
  # imported one with any company it was imported into.
  class PackagePolicy < ApplicationPolicy
    def import? = principal.human? && principal.any_access?

    def show?
      same_enterprise? && Scope.new(principal, Package).resolve.exists?(id: record.id)
    end

    class Scope < ApplicationPolicy::Scope
      def resolve
        base = scope.where(enterprise_id: principal.enterprise_id)
        exported = base.where(source_agent_skill_id: AgentSkill.where(enterprise_id: principal.enterprise_id, company_id: visibility.company_ids).select(:id))
        imported = base.where(id: Transfer.where(enterprise_id: principal.enterprise_id, recipient_company_id: visibility.company_ids)
                                          .select(:capability_package_id))
        exported.or(imported)
      end
    end
  end
end
