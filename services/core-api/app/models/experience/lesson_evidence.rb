module Experience
  # Builds Aeos::LessonGates facts from persisted records only (ADR-0020):
  # episodes, agent runs (and their finalized execution metadata), usage events,
  # audit events and Standards registry versions. Every lookup is scoped to the
  # lesson's enterprise, so a foreign-tenant id resolves exactly like a
  # fabricated one: not found. Nothing a client claims reaches a gate.
  module LessonEvidence
    UUID_FORMAT = /\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z/
    CHANGE_STEP_KINDS = %w[action repair].freeze
    LEARNING_PHASES = %w[validation learning].freeze

    module_function

    def principal_facts(principal)
      { "principal_id" => principal.id, "kind" => principal.kind, "agent_handle" => principal.agent&.handle }
    end

    def lesson_source_facts(lesson)
      sources = lesson.source_episodes.to_a
      {
        "enterprise_id" => lesson.enterprise_id,
        "company_id" => lesson.company_id,
        "data_origin" => lesson.data_origin,
        "author_principal_id" => lesson.author_principal_id,
        "content_author_principal_ids" => lesson.content_author_principal_ids,
        "source_episode_ids" => sources.map(&:id),
        "source_work_order_ids" => sources.filter_map(&:work_order_id).uniq,
        "source_agent_handles" => sources.flat_map { participant_handles(_1) }.uniq,
        "source_recorder_principal_ids" => recorder_principal_ids(lesson.enterprise_id, sources.map(&:id)).values.compact.uniq
      }
    end

    def held_out_cases(lesson, episode_ids)
      refs = Array(episode_ids).map(&:to_s)
      episodes = Episode.where(enterprise_id: lesson.enterprise_id, id: refs.grep(UUID_FORMAT)).index_by(&:id)
      runs = Execution::AgentRun.where(enterprise_id: lesson.enterprise_id, id: episodes.values.flat_map { execution_ids(_1) })
                                .includes(:agent).index_by(&:id)
      recorders = recorder_principal_ids(lesson.enterprise_id, episodes.keys)

      refs.map do |ref|
        episode = episodes[ref]
        next { "ref" => ref, "found" => false } unless episode

        case_runs = execution_ids(episode).map { |id| run_facts(id, runs[id]) }
        {
          "ref" => ref,
          "found" => true,
          "enterprise_id" => episode.enterprise_id,
          "company_id" => episode.company_id,
          "data_origin" => episode.data_origin,
          "work_order_id" => episode.work_order_id,
          "outcome_status" => episode.outcome_status,
          "verified_by" => episode.payload.dig("outcome", "verified_by"),
          "verification_results" => Array(episode.payload.dig("outcome", "verification")).map { _1["result"] },
          "reviewer_handles" => Array(episode.payload["agents"]).select { _1["participation"] == "reviewer" }.map { _1["handle"] },
          "actor_handles" => Array(episode.payload["timeline"]).select { CHANGE_STEP_KINDS.include?(_1["kind"]) }.map { _1["actor"] }.uniq,
          "participant_handles" => participant_handles(episode),
          "runs" => case_runs,
          "recorder_principal_id" => recorders[episode.id],
          "regression_count" => Array(episode.payload["regressions"]).size,
          "lesson_applied" => execution_ids(episode).any? { |id| pins_version?(runs[id], lesson, lesson.version, lesson.digest) }
        }
      end
    end

    def run_facts(id, run)
      return { "id" => id, "found" => false, "status" => nil, "agent_handle" => nil, "work_order_id" => nil } unless run

      { "id" => id, "found" => true, "status" => run.status, "agent_handle" => run.agent.handle, "work_order_id" => run.work_order_id }
    end

    # Usage of the independent verification runs plus episode-level
    # validation/learning usage of the held-out episodes (ADR-0012 §10).
    def learning_cost_entries(lesson, case_results)
      episodes = Episode.where(enterprise_id: lesson.enterprise_id, id: case_results.map { _1["ref"] }).to_a
      verifier_runs = episodes.flat_map do |episode|
        verifier = episode.payload.dig("outcome", "verified_by")
        Execution::AgentRun.joins(:agent).where(enterprise_id: lesson.enterprise_id, id: execution_ids(episode), agents: { handle: verifier }).pluck(:id)
      end
      run_usage = Finance::UsageEvent.where(enterprise_id: lesson.enterprise_id, agent_run_id: verifier_runs).map do |event|
        { "kind" => event.kind, "unit" => event.unit, "measurement" => event.measurement, "amount" => event.amount && Aeos::LessonGates.normalize_decimal(event.amount.to_s("F")) }
      end
      episode_usage = episodes.flat_map { Array(_1.payload["usage"]) }.select { LEARNING_PHASES.include?(_1["phase"]) }
      run_usage + episode_usage.map { _1.slice("kind", "unit", "measurement", "amount") }
    end

    def registry_resolution(enterprise_id, ref)
      return nil unless ref.is_a?(Hash) && %w[item_type key version].all? { ref[_1].present? }

      version = Standards::RegistryItemVersion.joins(:registry_item).includes(:registry_item)
                                              .find_by(enterprise_id:, version: ref["version"].to_s,
                                                       registry_items: { item_type: ref["item_type"].to_s, key: ref["key"].to_s })
      return nil unless version

      {
        "id" => version.id,
        "item_type" => version.registry_item.item_type,
        "key" => version.registry_item.key,
        "version" => version.version,
        "digest" => version.digest,
        "item_retired" => version.registry_item.retired_at.present?
      }
    end

    def outcome_facts(lesson, agent_run_id:, episode_id:)
      run = agent_run_id.to_s.match?(UUID_FORMAT) ? Execution::AgentRun.find_by(enterprise_id: lesson.enterprise_id, id: agent_run_id) : nil
      episode = episode_id.to_s.match?(UUID_FORMAT) ? Episode.find_by(enterprise_id: lesson.enterprise_id, id: episode_id) : nil
      facts = {
        "lesson" => {
          "id" => lesson.id, "status" => lesson.status, "company_id" => lesson.company_id, "data_origin" => lesson.data_origin,
          "versions" => lesson.versions.map { { "version" => _1.version, "digest" => _1.digest } }
        },
        "run" => run && {
          "id" => run.id, "found" => true, "status" => run.status, "company_id" => run.company_id,
          "experience_refs" => experience_refs(run)
        },
        "episode" => episode && {
          "found" => true, "data_origin" => episode.data_origin, "execution_ids" => execution_ids(episode),
          "regression_count" => Array(episode.payload["regressions"]).size, "applied_refs" => applied_refs(episode)
        },
        "already_recorded" => run.present? && LessonOutcome.exists?(lesson_id: lesson.id, agent_run_id: run.id)
      }
      [ facts, run, episode ]
    end

    def contradiction_facts(lesson)
      {
        "id" => lesson.id,
        "status" => lesson.status,
        "enterprise_id" => lesson.enterprise_id,
        "company_id" => lesson.company_id,
        "data_origin" => lesson.data_origin,
        "technologies" => Array(lesson.applicability["technologies"]),
        "recommendation" => lesson.recommendation,
        "consequence_chain" => lesson.applicability["consequence_chain"]
      }
    end

    # What the episode's applied_experience says each execution received: { execution_id => refs }.
    def applied_refs(episode)
      Array(episode.payload["applied_experience"]).to_h { [ _1["execution_id"], Array(_1["refs"]) ] }
    end

    # The supplied context recorded in the run's finalized metadata (packet and digest of the text).
    def context_supply(run)
      run&.execution_metadata&.dig("harness", "context_supply")
    end

    def experience_refs(run)
      Array(run&.execution_metadata&.dig("harness", "experience_refs"))
    end

    def pins_version?(run, lesson, version, digest)
      experience_refs(run).any? { _1["kind"] == "lesson" && _1["id"] == lesson.id && _1["version"] == version && _1["digest"] == digest }
    end

    def execution_ids(episode)
      Array(episode.payload["executions"]).map { _1["execution_id"] }
    end

    def participant_handles(episode)
      Array(episode.payload["agents"]).map { _1["handle"] }.uniq
    end

    # Who recorded each episode, from the append-only audit log.
    def recorder_principal_ids(enterprise_id, episode_ids)
      return {} if episode_ids.empty?

      Governance::AuditEvent.where(enterprise_id:, action: "experience.episode_recorded", subject_type: "Experience::Episode", subject_id: episode_ids)
                            .pluck(:subject_id, :actor_principal_id).to_h
    end
  end
end
