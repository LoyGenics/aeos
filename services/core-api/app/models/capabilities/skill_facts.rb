module Capabilities
  # Builds Aeos::CapabilityGates facts and evidence documents from persisted
  # records only (ADR-0029): Work Orders, their transitions, agent runs and
  # their finalized execution metadata, sealed episodes, lesson versions and
  # usage events. Every lookup is scoped to the skill's enterprise, so a
  # foreign-tenant reference resolves exactly like a fabricated one.
  module SkillFacts
    UUID_FORMAT = Experience::LessonEvidence::UUID_FORMAT

    module_function

    def data_origin(run)
      run.execution_metadata.is_a?(Hash) ? run.execution_metadata.dig("research", "data_origin") || "unknown" : "unknown"
    end

    def completed_runs(agent, work_order_ids)
      Execution::AgentRun.where(enterprise_id: agent.enterprise_id, agent_id: agent.id, work_order_id: work_order_ids, status: "completed")
                         .includes(:execution_backend, :company).order(:created_at, :id).to_a
    end

    def episodes_for(enterprise_id, work_order_ids)
      Experience::Episode.where(enterprise_id:, work_order_id: work_order_ids).order(:recorded_at, :id).to_a
    end

    # Principals who may not assess a skill: whoever opened it, assigned its
    # practice, imported it, or exported the package it came from.
    def excluded_principal_ids(skill)
      ids = [ skill.opened_by_principal_id ]
      ids << skill.practice_assignment.work_order.requester_principal_id if skill.practice_assignment
      if (transfer = skill.transfer)
        ids << transfer.imported_by_principal_id
        ids << transfer.package.created_by_principal_id
        ids << transfer.package.document.dig("provenance", "exported_by_principal_id")
      end
      ids.compact.uniq
    end

    # Held-out work must be new to the agent and the skill (ADR-0029 QA2
    # amendment): practice is every Academy practice Work Order of this learner;
    # evidence and earlier assessment cases are those of every record of this
    # agent and skill key, revoked ones included. A transfer's quarantine is that
    # of any package sharing its identity in the recipient company.
    def skill_facts(skill)
      enterprise_id = skill.enterprise_id
      transfer = skill.transfer
      records = AgentSkill.where(enterprise_id:, agent_id: skill.agent_id, skill_key: skill.skill_key).select(:id)
      assessments = Assessment.where(enterprise_id:, agent_skill_id: records).select(:id)
      {
        "status" => skill.status,
        "company_id" => skill.company_id,
        "practice_work_order_ids" => (Academy::PracticeAssignment.where(enterprise_id:, learner_id: skill.agent_id).pluck(:work_order_id) +
                                      [ skill.practice_assignment&.work_order_id ]).compact.uniq,
        "evidence_work_order_ids" => Evidence.where(enterprise_id:, agent_skill_id: records).where.not(work_order_id: nil).distinct.pluck(:work_order_id),
        "assessed_work_order_ids" => AssessmentCase.where(enterprise_id:, assessment_id: assessments).distinct.pluck(:work_order_id),
        "excluded_principal_ids" => excluded_principal_ids(skill),
        "transfer" => transfer && {
          "status" => transfer.status,
          "quarantined" => transfer.quarantined? ||
            Transfer.quarantined_for?(enterprise_id:, company_id: transfer.recipient_company_id, document: transfer.package.document),
          "imported_at" => time(transfer.created_at.utc.change(usec: 0)),
          # Recorded at import (ADR-0034); nil for transfers imported before it.
          "compatibility_class" => transfer.compatibility_class,
          "recipient_technologies" => Array(transfer.compatibility["recipient_technologies"])
        }
      }
    end

    # Runtime families a run recorded in its finalized execution metadata.
    def run_technologies(run)
      Aeos::CapabilityGates.families(runtimes([ run ]).map { _1["name"] })
    end

    # Facts for Aeos::CapabilityGates.classify_compatibility (ADR-0034): the
    # package's requirements, their resolution in this enterprise's registry,
    # the recipient's recent completed production runs in the company and the
    # standards locks the company's recent production runs were compiled with.
    def compatibility_facts(document:, agent:, company:, reference:)
      enterprise_id = agent.enterprise_id
      recipient_runs = production_runs(Execution::AgentRun.where(enterprise_id:, agent_id: agent.id, company_id: company.id),
                                       Aeos::CapabilityGates::RECIPIENT_RUN_WINDOW)
      company_runs = production_runs(Execution::AgentRun.where(enterprise_id:, company_id: company.id), Aeos::CapabilityGates::COMPANY_RUN_WINDOW)
      {
        "package" => {
          "runtimes" => Array(document.dig("dependencies", "runtimes")),
          "tools" => Array(document.dig("dependencies", "tools")),
          "environments" => Array(document.dig("compatibility", "environments")),
          "standards_lock_digests" => Array(document.dig("required_standards", "standards_lock_digests")),
          "skill" => document["skill"].slice("source", "registry_digest"),
          "lessons" => Array(document["lessons"]).each_with_index.map do |lesson, index|
            technologies = lesson.dig("content", "applicability", "technologies")
            { "index" => index, "lesson_key" => lesson["lesson_key"],
              "technologies" => Array(technologies).filter_map { _1.is_a?(Hash) ? _1["name"] : _1 }.map(&:to_s) }
          end
        },
        "registry" => {
          "refs" => Array(document.dig("required_standards", "registry_refs")).each_with_index.map { |ref, index| registry_ref_facts(enterprise_id, ref, index) },
          "skill_digest" => reference[:registry_item_version]&.digest
        },
        "recipient" => {
          "runs" => recipient_runs.map { { "id" => _1.id, "fingerprint" => fingerprint(_1), "runtimes" => runtimes([ _1 ]) } }
        },
        "company" => { "standards_lock_digests" => company_runs.filter_map { fingerprint(_1)["standards_lock_digest"] }.uniq.sort }
      }
    end

    # Newest completed production runs of a scope, at most `limit`.
    def production_runs(scope, limit)
      scope.where(status: "completed").includes(:execution_backend, :company).order(created_at: :desc, id: :desc)
           .limit(limit * 3).to_a.select { data_origin(_1) == "production" }.first(limit)
    end

    # How a required registry ref resolves in this enterprise: whether the item
    # exists, is retired or deprecated, whether the ref is its current version,
    # and the technologies its content applies to.
    def registry_ref_facts(enterprise_id, ref, index)
      item = Standards::RegistryItem.find_by(enterprise_id:, item_type: ref["item_type"].to_s, key: ref["key"].to_s)
      base = { "index" => index, "item_type" => ref["item_type"], "key" => ref["key"], "version" => ref["version"] }
      return base.merge("found" => false, "retired" => false, "deprecated" => false, "current" => false, "technologies" => []) unless item

      current = item.current_version
      matched = item.versions.find_by(digest: ref["digest"].to_s)
      content = (matched || current)&.content || {}
      base.merge(
        "found" => true, "retired" => item.retired_at.present?,
        "deprecated" => item.item_type_standard? && current&.content.is_a?(Hash) && current.content["deprecated"] == true,
        "current" => current.present? && current.digest == ref["digest"],
        "technologies" => registry_technologies(item.item_type, content)
      )
    end

    def registry_technologies(item_type, content)
      technologies = case item_type
      when "standard" then content.dig("applies_when", "technologies")
      when "skill" then content.dig("manifest", "applies_when", "technologies")
      else content.dig("manifest", "technologies")
      end
      Array(technologies).filter_map { _1.is_a?(Hash) ? _1["name"] : _1 }.map(&:to_s)
    end

    def time(value) = value&.utc&.iso8601

    def principal_facts(principal)
      { "principal_id" => principal.id, "kind" => principal.kind }
    end

    # Cases resolve only inside the skill's company, so a key of another
    # company is reported exactly like an unknown one (existence is not revealed).
    def held_out_cases(skill, work_order_keys)
      refs = Array(work_order_keys).map(&:to_s)
      orders = WorkManagement::WorkOrder.where(enterprise_id: skill.enterprise_id, company_id: skill.company_id, key: refs).index_by(&:key)
      runs = Execution::AgentRun.where(enterprise_id: skill.enterprise_id, agent_id: skill.agent_id, work_order_id: orders.values.map(&:id))
                                .order(:created_at, :id).group_by(&:work_order_id)
      episodes = episodes_for(skill.enterprise_id, orders.values.map(&:id)).group_by(&:work_order_id)
      decided = WorkManagement::WorkOrderTransition.where(enterprise_id: skill.enterprise_id, work_order_id: orders.values.map(&:id),
                                                          to_state: Aeos::CapabilityGates::PASS_STATES + Aeos::CapabilityGates::FAIL_STATES)
                                                   .group(:work_order_id).minimum(:occurred_at)

      refs.map do |ref|
        order = orders[ref]
        next { "ref" => ref, "found" => false } unless order

        # Only episodes the agent authored count: one of its completed runs is among the episode's
        # executions and the episode lists the agent as author or repairer. Reviewing or analysing
        # someone else's work never assesses the agent's skill.
        completed = Array(runs[order.id]).select { _1.status == "completed" }
        authored = Array(episodes[order.id]).select { |episode| authored_by?(episode, skill.agent, completed.map(&:id)) }
        execution_ids = authored.flat_map { |episode| Array(episode.payload["executions"]).map { _1["execution_id"] } }
        {
          "ref" => ref, "found" => true, "work_order_id" => order.id, "company_id" => order.company_id, "state" => order.state,
          "decided_at" => time(decided[order.id]),
          "agent_runs" => Array(runs[order.id]).map { { "id" => _1.id, "status" => _1.status, "data_origin" => data_origin(_1) } },
          "authored_runs" => completed.select { execution_ids.include?(_1.id) }.map do |run|
            { "id" => run.id, "started_at" => time(run.started_at || run.created_at), "technologies" => run_technologies(run) }
          end,
          "episodes" => authored.map { episode_facts(_1) }
        }
      end
    end

    AUTHOR_PARTICIPATION = %w[author repairer].freeze

    def authored_by?(episode, agent, run_ids)
      Array(episode.payload["executions"]).any? { run_ids.include?(_1["execution_id"]) } &&
        Array(episode.payload["agents"]).any? do |entry|
          (entry["agent_id"] == agent.id || entry["handle"] == agent.handle) && AUTHOR_PARTICIPATION.include?(entry["participation"])
        end
    end

    def episode_facts(episode)
      {
        "id" => episode.id, "data_origin" => episode.data_origin, "outcome_status" => episode.outcome_status,
        "verification_results" => Array(episode.payload.dig("outcome", "verification")).map { _1["result"] },
        "regression_count" => Array(episode.payload["regressions"]).size
      }
    end

    # What a run was exercised under (backend, model, tool set, standards lock,
    # domain), read from its finalized execution metadata.
    def fingerprint(run)
      meta = run.execution_metadata.is_a?(Hash) ? run.execution_metadata : {}
      model = meta["model"].is_a?(Hash) ? [ meta.dig("model", "provider"), meta.dig("model", "resolved") || meta.dig("model", "requested") ].compact.join("/") : nil
      {
        "backend_key" => meta.dig("backend", "key") || run.execution_backend&.key,
        "model" => model.presence,
        "tools" => Array(meta.dig("harness", "tools")).map(&:to_s).uniq.sort,
        "standards_lock_digest" => meta.dig("harness", "standards_lock_digest") || run.standards_lock_digest,
        "domain" => run.company.category.presence || run.company.key
      }
    end

    def fingerprints(runs)
      runs.map { fingerprint(_1) }.uniq.sort_by { Aeos::CanonicalJson.generate(_1) }
    end

    def runtimes(runs)
      runs.flat_map { _1.execution_metadata.is_a?(Hash) ? Array(_1.execution_metadata.dig("environment", "runtimes")) : [] }
          .map { { "name" => _1["name"].to_s, "version" => _1["version"].to_s } }.uniq.sort_by { [ _1["name"], _1["version"] ] }
    end

    # Usage of the given runs summed per (kind, unit, measurement); `unknown`
    # when nothing was recorded.
    def cost(enterprise_id, run_ids)
      entries = Finance::UsageEvent.where(enterprise_id:, agent_run_id: run_ids).map do |event|
        { "kind" => event.kind, "unit" => event.unit, "measurement" => event.measurement,
          "amount" => event.amount && Aeos::LessonGates.normalize_decimal(event.amount.to_s("F")) }
      end
      entries.empty? ? "unknown" : Aeos::LessonGates.summarize_usage(entries)
    end

    # ----------------------------------------------------------- evidence facts

    def practice_work_order_facts(assignment)
      work_order = assignment.work_order
      accepted = work_order.transitions.where(to_state: "accepted").order(:occurred_at).last
      {
        "kind" => "practice_work_order", "work_order_id" => work_order.id, "work_order_key" => work_order.key,
        "company_id" => work_order.company_id, "state" => work_order.state,
        "acceptance_criteria" => acceptance_criteria(work_order),
        "accepted_by_principal_id" => accepted&.actor_principal_id, "accepted_at" => accepted&.occurred_at&.utc&.iso8601,
        "practice_assignment_id" => assignment.id, "brief_id" => assignment.brief_id, "brief_digest" => assignment.brief.digest
      }
    end

    def run_facts(run)
      {
        "kind" => "agent_run", "agent_run_id" => run.id, "work_order_id" => run.work_order_id, "agent_id" => run.agent_id,
        "status" => run.status, "execution_metadata_digest" => run.execution_metadata_digest,
        "standards_lock_digest" => run.standards_lock_digest, "data_origin" => data_origin(run)
      }
    end

    def episode_evidence_facts(episode)
      {
        "kind" => "episode", "episode_id" => episode.id, "work_order_id" => episode.work_order_id, "digest" => episode.digest,
        "outcome_status" => episode.outcome_status, "regression_count" => Array(episode.payload["regressions"]).size
      }
    end

    def outcome_facts(run, episode)
      regressions = Array(episode.payload["regressions"]).size
      {
        "kind" => regressions.positive? ? "regression" : "outcome", "agent_run_id" => run.id, "work_order_id" => run.work_order_id,
        "execution_metadata_digest" => run.execution_metadata_digest, "episode_id" => episode.id, "episode_digest" => episode.digest,
        "outcome_status" => episode.outcome_status, "regression_count" => regressions
      }
    end

    def lesson_version_facts(lesson, version)
      {
        "kind" => "lesson_version", "lesson_id" => lesson.id, "lesson_key" => lesson.key, "version" => version.version,
        "digest" => version.digest, "distillation_level" => version.distillation_level, "status" => lesson.status
      }
    end

    def acceptance_criteria(work_order)
      Array(work_order.acceptance_criteria).map { { "id" => _1["id"].to_s, "statement" => _1["statement"].to_s } }
    end
  end
end
