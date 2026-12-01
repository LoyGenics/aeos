module Capabilities
  # Builds and appends aeos.agent-capability-profile/v1 versions (ADR-0029).
  # A version is a snapshot of the agent's live skills with their status,
  # derived proficiency, evidence and assessment ids, the environments they
  # were assessed under and known weaknesses. Timestamps are kept out of the
  # document so its digest depends on content only.
  module Profile
    module_function

    def skills_for(agent)
      AgentSkill.where(enterprise_id: agent.enterprise_id, agent_id: agent.id).live
                .includes(:registry_item_version, :evidence, assessments: :cases).order(:skill_key, :id).to_a
    end

    def skill_entry(skill)
      latest_passed = skill.latest_passed_assessment
      {
        "skill_id" => skill.id,
        "skill_key" => skill.skill_key,
        "skill_source" => skill.skill_source,
        "registry_version" => skill.registry_version,
        "registry_digest" => skill.registry_digest,
        "company_id" => skill.company_id,
        "status" => skill.status,
        "origin" => skill.origin,
        "proficiency" => skill.proficiency,
        "evidence_ids" => skill.evidence.map(&:id).sort,
        "assessment_ids" => skill.assessments.map(&:id).sort,
        "environment_fingerprints" => latest_passed ? Array(latest_passed.environment_fingerprints) : [],
        "known_weaknesses" => skill.known_weaknesses
      }
    end

    def snapshot(agent, version:, reason:)
      {
        "schema" => "aeos.agent-capability-profile/v1",
        "enterprise_id" => agent.enterprise_id,
        "agent_id" => agent.id,
        "agent_handle" => agent.handle,
        "version" => version,
        "reason" => reason,
        "skills" => skills_for(agent).map { skill_entry(_1) }
      }
    end

    # Call inside the transaction that changed a skill's status. The agent row
    # is locked so concurrent changes get consecutive versions.
    def append!(agent:, reason:, principal:, now:)
      Workforce::Agent.where(id: agent.id).lock.pick(:id)
      version = ProfileVersion.where(enterprise_id: agent.enterprise_id, agent_id: agent.id).maximum(:version).to_i + 1
      document = Aeos::Contracts.validate!(ProfileVersion::SCHEMA, snapshot(agent, version:, reason:))
      ProfileVersion.create!(enterprise_id: agent.enterprise_id, agent:, version:, reason:, snapshot: document,
                             digest: Aeos::CanonicalJson.digest(document), created_by_principal: principal, created_at: now)
    end

    def latest(agent)
      ProfileVersion.where(enterprise_id: agent.enterprise_id, agent_id: agent.id).order(version: :desc).first
    end
  end
end
