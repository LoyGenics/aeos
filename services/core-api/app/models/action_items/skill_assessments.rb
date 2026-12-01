module ActionItems
  # Candidate, assessed and suspended skills awaiting an independent person's
  # held-out assessment (ADR-0029). Skills of a transfer pending assessment are
  # listed as transfer assessments instead.
  module SkillAssessments
    KIND = "skill_assessment".freeze
    INCLUDES = [ :agent, :company, { practice_assignment: :work_order, transfer: %i[package recipient_company] } ].freeze

    module_function

    def collect(context, limit:)
      pending = Capabilities::Transfer.where(enterprise_id: context.enterprise_id, status: "pending_assessment").select(:recipient_skill_id)
      scope = context.scope(Capabilities::AgentSkill).where(status: Aeos::CapabilityGates::ASSESSABLE_STATUSES).where.not(id: pending)
      skills = scope.includes(INCLUDES).order(:updated_at, :id).limit(limit).to_a
      total = context.total(scope, skills, limit)
      return [ total, [] ] if skills.empty?

      assessments = Capabilities::Assessment.where(agent_skill_id: skills.map(&:id)).group(:agent_skill_id).count
      quarantined = SkillItems.quarantined(context, skills.filter_map(&:transfer))
      [ total, skills.map { item(context, _1, assessments.fetch(_1.id, 0), quarantined) } ]
    end

    def item(context, skill, assessment_count, quarantined)
      action =
        case skill.status
        when "candidate"
          "Assess the candidate skill on held-out Work Orders the agent authored (agent page, Verified skills)."
        when "assessed"
          "Its last held-out assessment did not pass: assess it again on new held-out work, or revoke it (agent page, Verified skills)."
        else
          "It is suspended (#{skill.status_reason}): re-assess it on new held-out work to restore it, or revoke it (agent page, Verified skills)."
        end
      evidence = [ Evidence.agent(skill.agent), Evidence.skill(skill, "Skill #{skill.skill_key} (#{skill.status}, #{assessment_count} assessment(s))") ]
      evidence << Evidence.work_order(skill.practice_assignment.work_order) if skill.practice_assignment
      Item.new(
        kind: KIND, step: "assess_skill", subject_type: "agent_skill", subject_id: skill.id, subject_key: skill.skill_key,
        title: "#{skill.skill_key} for #{skill.agent.display_name}", company: skill.company, agent: skill.agent,
        waiting_since: skill.updated_at, action:, acceptance_rule: SkillItems.assessment_rule(skill.company), evidence:,
        blocker: SkillItems.quarantine_blocker(skill.transfer, quarantined),
        ineligibility_reason: SkillItems.ineligibility(context, skill)
      )
    end
  end
end
