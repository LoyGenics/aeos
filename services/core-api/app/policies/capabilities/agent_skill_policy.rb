module Capabilities
  # Agent skills are visible when both the skill's company and the agent are
  # visible. Acting on a skill needs manage rights on its company; whether a
  # principal may assess, verify, put into operation or export (people only,
  # independence) is decided by Aeos::CapabilityGates with problem codes.
  class AgentSkillPolicy < ApplicationPolicy
    def show?
      same_enterprise? && visibility.company_ids.include?(record.company_id) &&
        Workforce::AgentPolicy::Scope.new(principal, Workforce::Agent).resolve.exists?(id: record.agent_id)
    end

    # Opening a candidate from accepted practice: people and services (the
    # worker) with manage rights; an AI principal never opens its own skills.
    def create?
      return false if principal.ai?
      return can_manage_any_company? if record.is_a?(Class)

      same_enterprise? && can_manage_company?(record.company_id)
    end

    def manage?
      same_enterprise? && can_manage_company?(record.company_id)
    end

    alias record_evidence? manage?
    alias assess? manage?
    alias transition? manage?
    alias export? manage?

    class Scope < ApplicationPolicy::Scope
      def resolve
        scope.where(enterprise_id: principal.enterprise_id, company_id: visibility.company_ids,
                    agent_id: Workforce::AgentPolicy::Scope.new(principal, Workforce::Agent).resolve.select(:id))
      end
    end
  end
end
