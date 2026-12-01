module Api
  module V1
    # Evidence-backed agent skills and capability profiles (ADR-0029). Rules
    # live in Capabilities::SkillManager and Aeos::CapabilityGates; refusals
    # return their problem codes in `errors.problems`.
    class AgentSkillsController < BaseController
      SKILL_INCLUDES = [ :agent, :company, :registry_item_version, :evidence, :transfer, { practice_assignment: :work_order },
                         { assessments: :cases } ].freeze

      rescue_from ::Capabilities::SkillManager::Error do |error|
        render_problem(:unprocessable_content, "capability-rejected", "Capability operation rejected",
                       detail: error.message, errors: error.problems.any? ? { "problems" => error.problems } : nil)
      end

      def profile
        agent = find_agent(params[:handle])
        skills = skill_scope(agent).live.includes(SKILL_INCLUDES).order(:skill_key, :id).to_a
        # One more than shown: each version's reason is judged with its predecessor.
        loaded = ::Capabilities::ProfileVersion.where(enterprise_id: agent.enterprise_id, agent_id: agent.id).order(version: :desc).limit(101).to_a
        visible = visibility.company_ids
        versions = loaded.first(100).each_with_index.map do |version, index|
          CapabilitiesSerializer.profile_version(version, visible_company_ids: visible, previous: loaded[index + 1])
        end
        render json: {
          data: {
            agent: OrganizationSerializer.agent_ref(agent),
            current_version: versions.first,
            skills: skills.map { CapabilitiesSerializer.skill(_1) },
            versions:
          }
        }
      end

      def index
        agent = find_agent(params[:agent_handle])
        scope = skill_scope(agent)
        scope = scope.live unless ActiveModel::Type::Boolean.new.cast(params[:include_revoked])
        render json: { data: scope.includes(SKILL_INCLUDES).order(:skill_key, :created_at).map { CapabilitiesSerializer.skill(_1) } }
      end

      def show
        skill = find_skill(:show?)
        render json: { data: CapabilitiesSerializer.skill_detail(skill) }
      end

      # Opens a candidate skill from an accepted Academy practice Work Order.
      def create
        authorize ::Capabilities::AgentSkill, :create?
        agent = find_agent(params[:agent_handle], authorize_agent: false)
        body = json_body
        work_order = policy_scope(WorkManagement::WorkOrder).find_by(key: body["practice_work_order_key"].to_s)
        if work_order
          authorize ::Capabilities::AgentSkill.new(enterprise: current_principal.enterprise, agent:, company_id: work_order.company_id), :create?
        end
        skill = ::Capabilities::SkillManager.open_from_practice!(agent:, skill_key: body["skill_key"], work_order:, principal: current_principal)
        render json: { data: CapabilitiesSerializer.skill_detail(reload(skill)) }, status: :created
      end

      def assessments
        skill = find_skill(:assess?)
        ::Capabilities::SkillManager.assess!(skill:, principal: current_principal, held_out_work_order_keys: json_body["held_out_work_order_keys"])
        render json: { data: CapabilitiesSerializer.skill_detail(reload(skill)) }, status: :created
      end

      def evidence
        skill = find_skill(:record_evidence?)
        body = json_body
        record, = ::Capabilities::SkillManager.record_evidence!(
          skill:, principal: current_principal, kind: body["kind"], agent_run_id: body["agent_run_id"], episode_id: body["episode_id"],
          lesson_id: body["lesson_id"], lesson_version: body["lesson_version"]
        )
        render json: { data: { evidence: CapabilitiesSerializer.evidence(record), skill: CapabilitiesSerializer.skill(reload(skill)) } }, status: :created
      end

      def transitions
        skill = find_skill(:transition?)
        body = json_body
        ::Capabilities::SkillManager.transition!(skill:, to_status: body["to_status"], principal: current_principal, reason: body["reason"])
        render json: { data: CapabilitiesSerializer.skill(reload(skill)) }
      end

      private

      def find_agent(handle, authorize_agent: true)
        agent = policy_scope(Workforce::Agent).find_by!(handle:)
        authorize agent, :show? if authorize_agent
        agent
      end

      def skill_scope(agent)
        policy_scope(::Capabilities::AgentSkill).where(agent_id: agent.id)
      end

      def find_skill(permission)
        agent = policy_scope(Workforce::Agent).find_by!(handle: params[:agent_handle])
        skill = skill_scope(agent).includes(SKILL_INCLUDES).find(params[:id])
        authorize skill, permission
        skill
      end

      def reload(skill)
        ::Capabilities::AgentSkill.includes(SKILL_INCLUDES, :events).find(skill.id)
      end
    end
  end
end
