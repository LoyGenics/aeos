module OperationsNetwork
  # Ordered execution trace of one Work Order (ADR-0026), built from:
  #
  # - work_order_transitions (the authoritative state ledger);
  # - outbox events whose aggregate is the Work Order, one of its agent runs,
  #   approvals or experience episodes (run evidence events, prediction
  #   receipts, approvals, episode recordings) — `work_order.state_changed` is
  #   skipped because it repeats a transition row;
  # - run cancellations, which are recorded on the run itself (no event).
  #
  # `work_order_state` on each entry is the state after that step, replayed
  # from the transitions, so a client can step through history without
  # deriving state itself. Liveness reuses the Living World staleness rule: an
  # active run whose latest evidence is older than the threshold is `stale`.
  class WorkOrderTrace
    MAX_ENTRIES = 1000
    TERMINAL_STATES = %w[accepted delivered failed rejected cancelled].freeze
    EVENT_KINDS = {
      "work_order.created" => "work_order_created",
      "work_order.assigned" => "work_order_assigned",
      "work_order.blocked" => "work_order_blocked",
      "approval.requested" => "approval_requested",
      "approval.resolved" => "approval_resolved",
      "agent_run.started" => "run_started",
      "agent_run.impact_predicted" => "impact_prediction_received",
      "agent_run.completed" => "run_completed",
      "agent_run.failed" => "run_failed",
      "experience.episode_recorded" => "episode_recorded"
    }.freeze
    SKIPPED_EVENTS = %w[work_order.state_changed].freeze
    # Display order for entries recorded in the same instant.
    KIND_RANK = {
      "work_order_created" => 0, "work_order_assigned" => 1, "approval_resolved" => 2, "transition" => 3,
      "work_order_blocked" => 4, "approval_requested" => 5, "run_started" => 6, "impact_prediction_received" => 7,
      "run_completed" => 8, "run_failed" => 8, "run_cancelled" => 8, "episode_recorded" => 9, "event" => 10
    }.freeze

    def self.build(...) = new(...).build

    def initialize(work_order:, episode_scope:, staleness_threshold_seconds: 120, now: Time.current)
      @work_order = work_order
      @episode_scope = episode_scope
      @threshold = staleness_threshold_seconds
      @now = now.utc.change(usec: 0)
    end

    attr_reader :runs

    def build
      @runs = @work_order.agent_runs.includes(:company, :work_order, :agent, :execution_backend).order(:created_at, :id).to_a
      runs_by_id = @runs.index_by(&:id)
      approvals = @work_order.approvals.to_a
      episodes = @episode_scope.where(work_order_id: @work_order.id).order(:recorded_at, :id).to_a
      predictions = Experience::ImpactPrediction.where(enterprise_id: @work_order.enterprise_id, agent_run_id: runs_by_id.keys).index_by(&:prediction_id)

      raw = transition_entries + run_cancellation_entries
      aggregate_ids = [ @work_order.id ] + runs_by_id.keys + approvals.map(&:id) + episodes.map(&:id)
      events = Governance::OutboxEvent.where(enterprise_id: @work_order.enterprise_id, aggregate_id: aggregate_ids)
                                      .where.not(event_type: SKIPPED_EVENTS)
                                      .order(:occurred_at, :id)
                                      .limit(MAX_ENTRIES + 1)
                                      .to_a
      raw += events.map { event_entry(_1, runs_by_id, predictions) }

      ordered = raw.sort_by { [ _1[:time], KIND_RANK.fetch(_1["kind"], 10), _1["id"] ] }
      truncated = ordered.size > MAX_ENTRIES || events.size > MAX_ENTRIES
      ordered = ordered.first(MAX_ENTRIES)

      state = initial_state
      entries = ordered.each_with_index.map do |entry, index|
        state = entry["attributes"]["to_state"] if entry["kind"] == "transition"
        entry.except(:time).merge("sequence" => index + 1, "work_order_state" => state)
      end

      {
        "generated_at" => Graph.iso(@now),
        "liveness" => liveness,
        "qa_verdict" => qa_verdict(episodes.last),
        "entries" => entries,
        "truncated" => truncated,
        "stream_cursor" => events.last&.id
      }
    end

    private

    def initial_state
      first = @work_order.transitions.order(:occurred_at, :id).first
      first&.from_state || @work_order.state
    end

    def transition_entries
      @work_order.transitions.order(:occurred_at, :id).map do |transition|
        {
          :time => transition.occurred_at,
          "id" => "transition:#{transition.id}",
          "occurred_at" => Graph.iso(transition.occurred_at),
          "kind" => "transition",
          "source" => { "record_type" => "work_order_transition", "record_id" => transition.id },
          "actor_display" => transition.actor_display,
          "summary" => "#{transition.from_state} → #{transition.to_state} (#{transition.event})",
          "agent_run_id" => nil,
          "agent" => nil,
          "attributes" => {
            "from_state" => transition.from_state,
            "to_state" => transition.to_state,
            "event" => transition.event,
            "reason" => transition.reason
          }
        }
      end
    end

    def run_cancellation_entries
      @runs.select { _1.status_cancelled? && _1.ended_at }.map do |run|
        {
          :time => run.ended_at,
          "id" => "run_cancelled:#{run.id}",
          "occurred_at" => Graph.iso(run.ended_at),
          "kind" => "run_cancelled",
          "source" => { "record_type" => "agent_run", "record_id" => run.id },
          "actor_display" => nil,
          "summary" => "#{run.agent.display_name} run cancelled",
          "agent_run_id" => run.id,
          "agent" => agent_ref(run.agent),
          "attributes" => { "status" => "cancelled", "reason" => run.result_payload["cancellation_reason"] }
        }
      end
    end

    def event_entry(event, runs_by_id, predictions)
      envelope = event.envelope
      data = envelope["data"].is_a?(Hash) ? envelope["data"] : {}
      kind = EVENT_KINDS.fetch(event.event_type, "event")
      run = runs_by_id[data["agent_run_id"]] || runs_by_id[event.aggregate_id]
      attributes = data.select { |_, value| value.nil? || value.is_a?(String) || value.is_a?(Numeric) || value == true || value == false }
      attributes = attributes.merge("event_type" => event.event_type)

      if kind == "impact_prediction_received" && (prediction = predictions[data["prediction_id"]])
        attributes = attributes.merge(
          "depth" => prediction.depth,
          "predicted_effects" => Array(prediction.payload["predicted_effects"]).size,
          "invariants_at_risk" => Array(prediction.payload["invariants_at_risk"]).size
        )
      end

      {
        :time => event.occurred_at,
        "id" => "event:#{event.id}",
        "occurred_at" => Graph.iso(event.occurred_at),
        "kind" => kind,
        "source" => { "record_type" => "outbox_event", "record_id" => event.id },
        "actor_display" => envelope.dig("actor", "display_name"),
        "summary" => summarize(kind, event, data, run),
        "agent_run_id" => run&.id,
        "agent" => run && agent_ref(run.agent),
        "attributes" => attributes
      }
    end

    def summarize(kind, event, data, run)
      agent = run&.agent&.display_name || "Agent"
      case kind
      when "work_order_created" then "Work Order created in state #{data['state']}"
      when "work_order_assigned" then "Responsibility assigned"
      when "work_order_blocked" then "Blocked: #{data['reason']}"
      when "approval_requested" then "#{data['kind'].to_s.humanize} approval requested"
      when "approval_resolved" then "Approval #{data['status']}"
      when "run_started" then "#{agent} run started on #{data['backend_key']}"
      when "impact_prediction_received" then "Sealed impact prediction received (#{data['risk_level']} risk)"
      when "run_completed" then "#{agent} run ended #{data['status']}"
      when "run_failed" then "#{agent} run failed (#{data['failure_code']})"
      when "episode_recorded" then "Experience episode recorded — outcome #{data['outcome_status']}"
      else event.event_type
      end
    end

    def agent_ref(agent)
      { "id" => agent.id, "handle" => agent.handle, "display_name" => agent.display_name, "status" => agent.status }
    end

    def evidence_time(run)
      (run.heartbeat_at || run.ended_at || run.started_at || run.created_at)&.utc&.change(usec: 0)
    end

    def liveness
      active = @runs.select(&:active?)
      latest = @runs.max_by { evidence_time(_1) || Time.at(0) }
      last_evidence_at = latest && evidence_time(latest)

      state =
        if TERMINAL_STATES.include?(@work_order.state)
          "terminal"
        elsif @runs.empty?
          "no_activity_recorded"
        elsif active.any?
          freshest = active.max_by { evidence_time(_1) || Time.at(0) }
          time = evidence_time(freshest)
          stale = time.nil? || freshest.last_evidence_event_id.nil? || (@now - time) > @threshold
          stale ? "stale" : "live"
        else
          "idle"
        end

      {
        "state" => state,
        "active_run_ids" => active.map(&:id),
        "last_evidence_at" => Graph.iso(last_evidence_at),
        "last_evidence_event_id" => latest&.last_evidence_event_id,
        "staleness_threshold_seconds" => @threshold,
        "evaluated_at" => Graph.iso(@now)
      }
    end

    # The QA verdict as recorded by the latest experience episode for this
    # Work Order: outcome status, the independent reviewer and per-criterion
    # results. Nothing is inferred when no episode exists.
    def qa_verdict(episode)
      return nil unless episode

      outcome = episode.payload["outcome"].is_a?(Hash) ? episode.payload["outcome"] : {}
      {
        "source" => "experience_episode",
        "episode_record_id" => episode.id,
        "episode_id" => episode.episode_id,
        "data_origin" => episode.data_origin,
        "outcome_status" => episode.outcome_status,
        "verified_by" => outcome["verified_by"],
        "recorded_at" => Graph.iso(episode.recorded_at),
        "criteria" => Array(outcome["verification"]).select { _1.is_a?(Hash) }.map do |criterion|
          { "criterion_ref" => criterion["criterion_ref"], "result" => criterion["result"], "evidence_refs" => Array(criterion["evidence_refs"]) }
        end
      }
    end
  end
end
