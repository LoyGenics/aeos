module OperationsNetwork
  # Root-cause investigation material for one Work Order (ADR-0026,
  # STD-GEN-006). It gathers what was recorded — the outcome, failed runs,
  # sealed predictions, and from each experience episode the QA verification,
  # prediction assessments, regressions, evidence and relations — and copies
  # every evidence level exactly as recorded (observation, hypothesis,
  # supported, refuted, inconclusive). It never derives a cause: the only
  # causal flag is whether an episode recorded a `supported_cause_of` relation
  # at evidence level `supported`.
  class Investigation
    OUTCOME_STATES = %w[failed rejected rework_required blocked cancelled].freeze
    EVIDENCE_LEVELS = %w[observation hypothesis supported refuted inconclusive].freeze
    MAX_EPISODES = 20

    def self.build(...) = new(...).build

    def initialize(work_order:, episode_scope:, lesson_scope:)
      @work_order = work_order
      @episode_scope = episode_scope
      @lesson_scope = lesson_scope
    end

    def build
      runs = @work_order.agent_runs.includes(:agent).order(:created_at, :id).to_a
      predictions = Experience::ImpactPrediction.where(enterprise_id: @work_order.enterprise_id, agent_run_id: runs.map(&:id))
                                                .order(:received_at, :id).to_a
      episodes = @episode_scope.where(work_order_id: @work_order.id).order(recorded_at: :desc, id: :desc).limit(MAX_EPISODES).to_a
      episode_ids = episodes.map(&:id)
      lessons = @lesson_scope.where(source_episode_id: episode_ids)
                             .or(@lesson_scope.where(id: Experience::LessonSource.where(episode_id: episode_ids).select(:lesson_id)))
                             .order(:key, :version).to_a
      relations = episodes.flat_map { relations_of(_1) }

      {
        "outcome" => outcome(runs),
        "predictions" => predictions.map { prediction(_1, runs, predictions) },
        "episodes" => episodes.map { episode(_1) },
        "lessons" => lessons.map { lesson(_1) },
        "evidence_level_counts" => EVIDENCE_LEVELS.index_with { |level| relations.count { _1["evidence_level"] == level } },
        "causal_support_recorded" => relations.any? { _1["type"] == "supported_cause_of" && _1["evidence_level"] == "supported" }
      }
    end

    private

    def outcome(runs)
      transitions = @work_order.transitions.order(:occurred_at, :id).to_a
      last_outcome = transitions.reverse.find { OUTCOME_STATES.include?(_1.to_state) }
      {
        "state" => @work_order.state,
        "investigable" => OUTCOME_STATES.include?(@work_order.state) || last_outcome.present?,
        "outcome_transition" => last_outcome && {
          "id" => last_outcome.id,
          "from_state" => last_outcome.from_state,
          "to_state" => last_outcome.to_state,
          "event" => last_outcome.event,
          "reason" => last_outcome.reason,
          "actor_display" => last_outcome.actor_display,
          "occurred_at" => Graph.iso(last_outcome.occurred_at)
        },
        "unsuccessful_runs" => unsuccessful_runs(runs)
      }
    end

    # Failure details come from the run's result payload when the runner sent
    # one, otherwise from the persisted `agent_run.failed` event (code and
    # retryable only — no message was recorded there).
    def unsuccessful_runs(runs)
      unsuccessful = runs.reject { %w[completed queued running].include?(_1.status) }
      failed_events = Governance::OutboxEvent.where(enterprise_id: @work_order.enterprise_id, event_type: "agent_run.failed",
                                                    aggregate_id: unsuccessful.map(&:id)).index_by(&:aggregate_id)
      unsuccessful.map do |run|
        failure =
          if run.result_payload["failure"].is_a?(Hash)
            pick(run.result_payload["failure"], "code", "message", "retryable")
          elsif (event = failed_events[run.id])
            data = event.envelope["data"] || {}
            { "code" => data["failure_code"], "message" => nil, "retryable" => data["retryable"] }
          end
        {
          "agent_run_id" => run.id,
          "agent" => { "id" => run.agent.id, "handle" => run.agent.handle, "display_name" => run.agent.display_name, "status" => run.agent.status },
          "status" => run.status,
          "ended_at" => Graph.iso(run.ended_at),
          "failure" => failure,
          "cancellation_reason" => run.result_payload["cancellation_reason"]
        }
      end
    end

    def prediction(record, runs, predictions)
      payload = record.payload
      run = runs.find { _1.id == record.agent_run_id }
      superseded_by = predictions.find { _1.supersedes_prediction_id == record.prediction_id }
      {
        "prediction_id" => record.prediction_id,
        "agent_run_id" => record.agent_run_id,
        "agent_handle" => run&.agent&.handle,
        "risk_level" => record.risk_level,
        "depth" => record.depth,
        "digest" => record.digest,
        "recorded_at" => Graph.iso(record.recorded_at),
        "received_at" => Graph.iso(record.received_at),
        "supersedes_prediction_id" => record.supersedes_prediction_id,
        "superseded_by_prediction_id" => superseded_by&.prediction_id,
        "change_summary" => payload["change_summary"],
        "uncertainty" => payload["uncertainty"],
        "predicted_effects" => hashes(payload["predicted_effects"]).map do |effect|
          pick(effect, "id", "effect", "category", "likelihood", "confidence").merge("target" => target_text(effect["target"]))
        end,
        "invariants_at_risk" => hashes(payload["invariants_at_risk"]).map { pick(_1, "id", "statement", "source") },
        "missing_tests" => hashes(payload["missing_tests"]).map { { "description" => _1["description"], "would_detect" => Array(_1["would_detect"]) } }
      }
    end

    def episode(record)
      payload = record.payload
      outcome = payload["outcome"].is_a?(Hash) ? payload["outcome"] : {}
      {
        "id" => record.id,
        "episode_id" => record.episode_id,
        "data_origin" => record.data_origin,
        "recorded_at" => Graph.iso(record.recorded_at),
        "outcome_status" => record.outcome_status,
        "verified_by" => outcome["verified_by"],
        "verification" => hashes(outcome["verification"]).map do |criterion|
          { "criterion_ref" => criterion["criterion_ref"], "result" => criterion["result"], "evidence_refs" => Array(criterion["evidence_refs"]) }
        end,
        "prediction_assessments" => hashes(payload["prediction_assessments"]).map do |assessment|
          {
            "id" => assessment["id"], "ref" => assessment["ref"], "result" => assessment["result"],
            "regression_refs" => Array(assessment["regression_refs"]), "evidence_refs" => Array(assessment["evidence_refs"])
          }
        end,
        "regressions" => hashes(payload["regressions"]).map do |regression|
          pick(regression, "id", "description", "detected_by", "status").merge("related_relations" => Array(regression["related_relations"]))
        end,
        "relations" => relations_of(record),
        "evidence" => hashes(payload["evidence"]).map do |item|
          produced_by = item["produced_by"].is_a?(Hash) ? item["produced_by"] : {}
          pick(item, "id", "kind", "ref", "command", "exit_code", "summary", "captured_at")
              .merge("produced_by_type" => produced_by["type"], "produced_by_tool" => produced_by["tool"])
        end,
        "known_limitations" => Array(payload["known_limitations"]).grep(String)
      }
    end

    def relations_of(record)
      hashes(record.payload["relations"]).map do |relation|
        asserted_by = relation["asserted_by"].is_a?(Hash) ? relation["asserted_by"] : {}
        {
          "id" => relation["id"],
          "type" => relation["type"],
          "from" => node_text(relation["from"]),
          "to" => node_text(relation["to"]),
          "evidence_level" => relation["evidence_level"],
          "evidence_refs" => Array(relation["evidence_refs"]),
          "rationale" => relation["rationale"],
          "asserted_by_type" => asserted_by["type"],
          "asserted_by_id" => asserted_by["id"]
        }
      end
    end

    def lesson(record)
      {
        "id" => record.id,
        "key" => record.key,
        "version" => record.version,
        "title" => record.title,
        "status" => record.status,
        "evidence_level" => record.evidence_level,
        "source_episode_id" => record.source_episode_id
      }
    end

    def pick(hash, *keys)
      keys.index_with { hash[_1] }
    end

    def hashes(value)
      Array(value).select { _1.is_a?(Hash) }
    end

    def node_text(node)
      return { "kind" => nil, "ref" => nil } unless node.is_a?(Hash)

      { "kind" => node["kind"], "ref" => node["ref"] }
    end

    def target_text(target)
      return nil unless target.is_a?(Hash)

      [ target["kind"], target["ref"] ].compact.join(" ")
    end
  end
end
