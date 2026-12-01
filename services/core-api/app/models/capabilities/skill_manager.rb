module Capabilities
  # Evidence-backed agent skill lifecycle (ADR-0029):
  #
  #   accepted Academy practice → candidate (practice evidence attached)
  #   held-out assessment by an independent person → assessed | verified
  #   person: verified → operational; verified/operational → suspended; any → revoked
  #   operational outcome evidence; a regression suspends a verified/operational skill
  #
  # Gates are Aeos::CapabilityGates over Capabilities::SkillFacts. Every status
  # change appends a skill event, an agent capability profile version, an audit
  # event and an outbox event in the same transaction.
  module SkillManager
    class Error < StandardError
      attr_reader :problems, :details

      # details: further machine-readable lists for the problem document's
      # `errors` (e.g. "compatibility_reasons" => [codes]).
      def initialize(message, problems: [], details: {})
        @problems = problems
        @details = details
        super(message)
      end

      def errors
        return nil if problems.empty? && details.empty?

        { "problems" => problems }.merge(details)
      end
    end

    PRACTICE_DONE_STATES = %w[accepted delivered].freeze
    RETRIEVABLE_LESSON_STATUSES = Aeos::LessonGates::RETRIEVABLE_STATUSES

    module_function

    # -------------------------------------------------------------- open skill

    def open_from_practice!(agent:, skill_key:, work_order:, principal:)
      actor = Governance::Actor.for_principal(principal)
      now = Time.current.utc.change(usec: 0)
      assignment = work_order && Academy::PracticeAssignment.for_work_order(work_order)
      raise error("practice Work Order not found", "skill.practice_not_found") unless work_order
      raise error("#{work_order.key} is not an Academy practice Work Order", "skill.not_practice_work") unless assignment
      raise error("#{agent.handle} is not the learner of #{work_order.key}", "skill.not_learner") unless assignment.learner_id == agent.id
      unless PRACTICE_DONE_STATES.include?(work_order.state)
        raise error("practice #{work_order.key} is #{work_order.state}; only accepted practice opens a skill", "skill.practice_not_accepted")
      end
      raise error("#{agent.handle} is not active", "skill.agent_inactive") unless agent.status_active?

      reference = resolve_skill_key!(agent.enterprise, skill_key)
      runs = SkillFacts.completed_runs(agent, [ work_order.id ])
      admissible, ignored = runs.partition { SkillFacts.data_origin(_1) == "production" }
      if admissible.empty?
        raise error("#{agent.handle} has no completed production run on #{work_order.key}; synthetic_fixture and research runs never count",
                    "skill.no_practice_evidence")
      end
      episodes = SkillFacts.episodes_for(agent.enterprise_id, [ work_order.id ]).select { _1.data_origin == "production" }

      AgentSkill.transaction do
        ensure_not_held!(agent, reference[:key])
        skill = AgentSkill.create!(
          enterprise_id: agent.enterprise_id, agent:, company_id: work_order.company_id, skill_key: reference[:key],
          skill_source: reference[:source], registry_item_version: reference[:registry_item_version], capability: reference[:capability],
          status: "candidate", origin: "practice", practice_assignment: assignment, opened_by_principal: principal,
          status_reason: "opened from accepted practice #{work_order.key}"
        )
        add_evidence!(skill, kind: "practice_work_order", purpose: "practice", facts: SkillFacts.practice_work_order_facts(assignment),
                             work_order:, principal:, now:)
        admissible.each do |run|
          add_evidence!(skill, kind: "agent_run", purpose: "practice", facts: SkillFacts.run_facts(run), work_order:, agent_run: run, principal:, now:)
        end
        episodes.each do |episode|
          add_evidence!(skill, kind: "episode", purpose: "practice", facts: SkillFacts.episode_evidence_facts(episode), work_order:, episode:, principal:, now:)
        end
        SkillEvent.record!(skill:, event_type: "opened", actor:, occurred_at: now, to_status: "candidate", reason: skill.status_reason,
                           data: { "practice_work_order_id" => work_order.id, "practice_assignment_id" => assignment.id,
                                   "evidence_count" => skill.evidence.reload.size, "ignored_non_production_runs" => ignored.map(&:id) })
        changed!(skill, from: nil, to: "candidate", reason: skill.status_reason, actor:, principal:, now:,
                        audit_action: "capabilities.skill_opened", audit_data: { practice_work_order_id: work_order.id, origin: "practice" })
        skill
      end
    rescue ActiveRecord::RecordNotUnique
      # A concurrent open of the same key committed first (one live skill per agent and key); nothing was recorded.
      raise error("#{agent.handle} already holds #{skill_key} (opened concurrently); add evidence to it or revoke it first", "skill.already_held")
    end

    def resolve_skill_key!(enterprise, skill_key)
      key = skill_key.to_s
      item = Standards::RegistryItem.find_by(enterprise:, item_type: "skill", key:, retired_at: nil)
      if item&.current_version
        return { key:, source: "registry_skill", registry_item_version: item.current_version, capability: nil }
      end

      capability = Capabilities::Capability.find_by(enterprise:, key:)
      return { key:, source: "capability", registry_item_version: nil, capability: } if capability

      raise error("#{key.presence || '(blank)'} is neither a released registry skill nor a capability of this enterprise", "skill.unknown_key")
    end

    def ensure_not_held!(agent, key)
      return unless AgentSkill.where(enterprise_id: agent.enterprise_id, agent_id: agent.id, skill_key: key).live.lock.exists?

      raise error("#{agent.handle} already holds #{key}; add evidence to it or revoke it first", "skill.already_held")
    end

    # ---------------------------------------------------------------- evidence

    def record_evidence!(skill:, principal:, kind:, agent_run_id: nil, episode_id: nil, lesson_id: nil, lesson_version: nil)
      actor = Governance::Actor.for_principal(principal)
      now = Time.current.utc.change(usec: 0)
      AgentSkill.transaction do
        skill.lock!
        raise error("a revoked skill takes no evidence", "evidence.skill_revoked") if skill.status_revoked?

        case kind.to_s
        when "outcome" then record_outcome!(skill, principal, actor, now, agent_run_id, episode_id)
        when "lesson_version" then record_lesson_version!(skill, principal, actor, now, lesson_id, lesson_version)
        else raise error("kind must be outcome or lesson_version", "evidence.kind_invalid")
        end
      end
    end

    def record_outcome!(skill, principal, actor, now, agent_run_id, episode_id)
      # Runs of other companies resolve like unknown ones (existence is not revealed).
      run = agent_run_id.to_s.match?(SkillFacts::UUID_FORMAT) ? Execution::AgentRun.find_by(enterprise_id: skill.enterprise_id, company_id: skill.company_id, id: agent_run_id) : nil
      raise error("agent run #{agent_run_id} is not a run of this skill's company", "evidence.run_not_found") unless run
      raise error("run #{run.id} was not executed by #{skill.agent.handle}", "evidence.not_agent_run") unless run.agent_id == skill.agent_id
      raise error("run #{run.id} is #{run.status}; only completed runs are outcomes", "evidence.run_not_completed") unless run.status_completed?

      origin = SkillFacts.data_origin(run)
      raise error("run #{run.id} is a synthetic_fixture and never counts as evidence", "evidence.synthetic_fixture") if origin == "synthetic_fixture"
      raise error("run #{run.id} is #{origin} data; only production work counts", "evidence.not_production") unless origin == "production"

      episode = episode_id.to_s.match?(SkillFacts::UUID_FORMAT) ? Experience::Episode.find_by(enterprise_id: skill.enterprise_id, id: episode_id) : nil
      raise error("episode #{episode_id} is not an episode of this enterprise", "evidence.episode_not_found") unless episode
      unless Array(episode.payload["executions"]).any? { _1["execution_id"] == run.id }
        raise error("episode #{episode.id} does not include run #{run.id}", "evidence.episode_mismatch")
      end
      raise error("episode #{episode.id} is #{episode.data_origin} data; only production work counts", "evidence.not_production") unless episode.data_origin == "production"

      facts = SkillFacts.outcome_facts(run, episode)
      evidence = add_evidence!(skill, kind: facts["kind"], purpose: "operational", facts:, work_order: run.work_order, agent_run: run, episode:,
                                      regression_count: facts["regression_count"], principal:, now:)
      SkillEvent.record!(skill:, event_type: "evidence_recorded", actor:, occurred_at: now,
                         data: { "evidence_id" => evidence.id, "kind" => evidence.kind, "regression_count" => evidence.regression_count })
      audit!(skill, "capabilities.evidence_recorded", actor, now, evidence_id: evidence.id, kind: evidence.kind, digest: evidence.digest)

      if evidence.kind == "regression" && Aeos::CapabilityGates::MONITORED_STATUSES.include?(skill.status)
        from = skill.status
        reason = "regression evidence #{evidence.id} (run #{run.id})"
        skill.update!(status: "suspended", status_reason: reason)
        SkillEvent.record!(skill:, event_type: "transitioned", actor:, occurred_at: now, from_status: from, to_status: "suspended", reason:,
                           data: { "evidence_id" => evidence.id })
        transfer = skill.transfer
        transfer.update!(regressed_at: now) if transfer&.status_recognized? && transfer.regressed_at.nil?
        changed!(skill, from:, to: "suspended", reason:, actor:, principal:, now:, audit_action: "capabilities.skill_suspended",
                        audit_data: { evidence_id: evidence.id, transfer_id: transfer&.id })
      end
      # Outcomes of a transferred skill are also compared with the recipient's pre-transfer baseline (ADR-0034).
      TransferMonitor.observe!(skill.transfer, now:) if skill.origin_transfer? && skill.transfer
      [ evidence, skill.reload ]
    end

    def record_lesson_version!(skill, principal, actor, now, lesson_id, lesson_version)
      lesson = if lesson_id.to_s.match?(SkillFacts::UUID_FORMAT)
        Experience::Lesson.find_by(enterprise_id: skill.enterprise_id, company_id: [ nil, skill.company_id ], id: lesson_id)
      end
      raise error("lesson #{lesson_id} is not a lesson of this skill's company or enterprise-wide", "evidence.lesson_not_found") unless lesson
      raise error("lesson #{lesson.key} is #{lesson.data_origin} data; only production lessons count", "evidence.not_production") unless lesson.data_origin == "production"
      unless RETRIEVABLE_LESSON_STATUSES.include?(lesson.status)
        raise error("lesson #{lesson.key} is #{lesson.status}; only verified, promoted or monitored lessons are capability knowledge", "evidence.lesson_not_verified")
      end
      # Evaluated at read (ADR-0031): a lesson past its review date is stale before the sweep records it.
      raise error("lesson #{lesson.key} is past its review date and needs re-verification", "evidence.lesson_stale") if lesson.stale?

      version = lesson.versions.find_by(version: lesson_version.presence || lesson.version)
      raise error("lesson #{lesson.key} has no version #{lesson_version}", "evidence.lesson_not_found") unless version
      if version.distillation_level == "L0"
        raise error("an L0 lesson version is a raw pointer, not knowledge", "evidence.lesson_not_verified")
      end

      facts = SkillFacts.lesson_version_facts(lesson, version)
      evidence = add_evidence!(skill, kind: "lesson_version", purpose: "knowledge", facts:, lesson_version: version, principal:, now:)
      SkillEvent.record!(skill:, event_type: "evidence_recorded", actor:, occurred_at: now,
                         data: { "evidence_id" => evidence.id, "kind" => "lesson_version", "lesson_id" => lesson.id, "version" => version.version })
      audit!(skill, "capabilities.evidence_recorded", actor, now, evidence_id: evidence.id, kind: evidence.kind, digest: evidence.digest)
      [ evidence, skill ]
    end

    def add_evidence!(skill, kind:, purpose:, facts:, principal:, now:, work_order: nil, agent_run: nil, episode: nil, lesson_version: nil, regression_count: 0)
      digest = Aeos::CanonicalJson.digest(facts)
      if Evidence.exists?(agent_skill_id: skill.id, digest:)
        raise error("this evidence is already recorded for the skill", "evidence.already_recorded")
      end

      Evidence.create!(enterprise_id: skill.enterprise_id, agent_skill: skill, kind:, purpose:, work_order:, agent_run:, episode:, lesson_version:,
                       data_origin: "production", regression_count:, facts:, digest:, recorded_by_principal: principal, recorded_at: now, created_at: now)
    end

    # -------------------------------------------------------------- assessment

    def assess!(skill:, principal:, held_out_work_order_keys:)
      unless held_out_work_order_keys.is_a?(Array) && held_out_work_order_keys.all?(String)
        raise error("held_out_work_order_keys must list the keys of recorded Work Orders the agent did after its practice", "assessment.no_cases")
      end
      if held_out_work_order_keys.size > Aeos::CapabilityGates::MAX_HELD_OUT_CASES
        raise error("at most #{Aeos::CapabilityGates::MAX_HELD_OUT_CASES} held-out Work Orders per assessment", "assessment.too_many_cases")
      end

      actor = Governance::Actor.for_principal(principal)
      now = Time.current.utc.change(usec: 0)
      AgentSkill.transaction do
        skill.lock!
        result = Aeos::CapabilityGates.check_assessment(
          "skill" => SkillFacts.skill_facts(skill), "assessor" => SkillFacts.principal_facts(principal),
          "cases" => SkillFacts.held_out_cases(skill, held_out_work_order_keys)
        )
        raise gate_error("assessment rejected", result["problems"]) if result["problems"].any?

        runs = Execution::AgentRun.where(enterprise_id: skill.enterprise_id, id: result["cases"].flat_map { _1["agent_run_ids"] })
                                  .includes(:execution_backend, :company).to_a
        fingerprints = SkillFacts.fingerprints(runs)
        cost = SkillFacts.cost(skill.enterprise_id, runs.map(&:id))
        transfer = skill.transfer
        pending_transfer = transfer if transfer&.status_pending_assessment?
        outcome_codes = result["outcome_problems"].map(&:code)
        report = {
          "skill_id" => skill.id, "agent_id" => skill.agent_id, "skill_key" => skill.skill_key, "assessor_principal_id" => principal.id,
          "transfer_id" => pending_transfer&.id, "passed" => result["passed"], "case_count" => result["case_count"],
          "passed_case_count" => result["passed_case_count"], "regression_count" => result["regression_count"],
          "acceptance_rule" => result["acceptance_rule"],
          "outcome_problems" => outcome_codes, "cases" => result["cases"], "environment_fingerprints" => fingerprints,
          "cost" => cost, "assessed_at" => now.iso8601
        }
        assessment = Assessment.create!(
          enterprise_id: skill.enterprise_id, agent_skill: skill, capability_transfer: pending_transfer, assessor_principal: principal,
          passed: result["passed"], case_count: result["case_count"], passed_case_count: result["passed_case_count"],
          regression_count: result["regression_count"], outcome_problems: outcome_codes, environment_fingerprints: fingerprints,
          acceptance_rule: result["acceptance_rule"], cost:, digest: Aeos::CanonicalJson.digest(report), assessed_at: now, created_at: now
        )
        result["cases"].each do |kase|
          AssessmentCase.create!(enterprise_id: skill.enterprise_id, assessment:, work_order_id: kase["work_order_id"], result: kase["result"],
                                 failure_codes: kase["failure_codes"], regression_count: kase["regression_count"],
                                 agent_run_ids: kase["agent_run_ids"], episode_ids: kase["episode_ids"], created_at: now)
        end

        from = skill.status
        to = if assessment.passed then "verified"
        elsif from == "suspended" then "suspended"
        else "assessed"
        end
        reason = assessment.passed ? "independent held-out assessment passed" : "held-out assessment failed: #{outcome_codes.join(', ')}"
        updates = { status: to, status_reason: reason }
        updates.merge!(verified_by_principal: principal, verified_at: now) if assessment.passed
        skill.update!(updates)
        SkillEvent.record!(skill:, event_type: "assessed", actor:, occurred_at: now, from_status: from, to_status: to, reason:,
                           data: { "assessment_id" => assessment.id, "passed" => assessment.passed, "case_count" => assessment.case_count,
                                   "passed_case_count" => assessment.passed_case_count, "regression_count" => assessment.regression_count,
                                   "acceptance_rule" => assessment.acceptance_rule })
        Governance::Events.publish!(
          event_type: "capability_assessment.recorded", enterprise: skill.enterprise, subject: assessment, actor:, company_id: skill.company_id,
          data: { assessment_id: assessment.id, skill_id: skill.id, agent_id: skill.agent_id, skill_key: skill.skill_key, passed: assessment.passed,
                  case_count: assessment.case_count, passed_case_count: assessment.passed_case_count, regression_count: assessment.regression_count,
                  transfer_id: pending_transfer&.id, digest: assessment.digest }
        )
        audit!(skill, "capabilities.assessment_recorded", actor, now, assessment_id: assessment.id, passed: assessment.passed, digest: assessment.digest)

        if pending_transfer
          Transfers.decide!(transfer: pending_transfer, assessment:, actor:, principal:, now:, from_status: from)
        elsif from != to
          changed!(skill, from:, to:, reason:, actor:, principal:, now:, audit_action: nil)
        end
        assessment
      end
    end

    # -------------------------------------------------------------- transition

    def transition!(skill:, to_status:, principal:, reason: nil)
      actor = Governance::Actor.for_principal(principal)
      now = Time.current.utc.change(usec: 0)
      AgentSkill.transaction do
        skill.lock!
        target = to_status.to_s
        problems = Aeos::CapabilityGates.check_transition(from: skill.status, to: target, actor_kind: principal.kind, reason:)
        raise gate_error("transition rejected", problems) if problems.any?

        from = skill.status
        text = reason.presence || (target == "operational" ? "put into operation" : target)
        skill.update!(status: target, status_reason: text)
        SkillEvent.record!(skill:, event_type: "transitioned", actor:, occurred_at: now, from_status: from, to_status: target, reason: text)
        changed!(skill, from:, to: target, reason: text, actor:, principal:, now:, audit_action: "capabilities.skill_transitioned")
        skill
      end
    end

    # ------------------------------------------------------------------ shared

    # Appends the profile version and publishes the status change. Call after
    # the skill row holds its new status.
    def changed!(skill, from:, to:, reason:, actor:, principal:, now:, audit_action:, audit_data: {})
      profile = Profile.append!(agent: skill.agent, reason: "#{skill.skill_key}: #{from || 'opened'} → #{to}".first(200), principal:, now:)
      Governance::Events.publish!(
        event_type: "agent_skill.status_changed", enterprise: skill.enterprise, subject: skill, actor:, company_id: skill.company_id,
        data: { skill_id: skill.id, agent_id: skill.agent_id, agent_handle: skill.agent.handle, skill_key: skill.skill_key, origin: skill.origin,
                from_status: from, to_status: to, reason: reason.to_s.first(2000), profile_version: profile.version, profile_digest: profile.digest }
      )
      if audit_action
        audit!(skill, audit_action, actor, now, **audit_data, from_status: from, to_status: to, profile_version: profile.version, profile_digest: profile.digest)
      end
      profile
    end

    def audit!(skill, action, actor, now, **data)
      Governance::AuditEvent.record!(enterprise: skill.enterprise, action:, actor:, subject: skill, subject_key: skill.audit_key, data:, occurred_at: now)
    end

    def error(message, code)
      Error.new(message, problems: [ code ])
    end

    def gate_error(context, problems)
      Error.new("#{context}: #{problems.map(&:message).join('; ')}", problems: problems.map(&:code).uniq)
    end
  end
end
