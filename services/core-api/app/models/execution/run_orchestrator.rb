module Execution
  # Coordinates AgentRun lifecycle on the Control Plane: starting runs,
  # sealing & timestamping pre-action impact predictions (trust anchor per
  # ADR-0012), recording verified execution metadata + FinOps usage events,
  # and cancelling active runs.
  module RunOrchestrator
    class Error < StandardError
      attr_reader :details

      def initialize(message, details: nil)
        @details = details
        super(message)
      end
    end

    module_function

    def start!(enterprise:, work_order:, agent:, execution_backend:, actor:, governing_risk: nil, standards_lock_digest: nil, context_packet: nil, request_payload: nil, id: nil)
      raise Error, "work order does not belong to enterprise" unless work_order.enterprise_id == enterprise.id
      raise Error, "agent does not belong to enterprise" unless agent.enterprise_id == enterprise.id
      raise Error, "execution backend does not belong to enterprise" unless execution_backend.enterprise_id == enterprise.id

      resolved_lock_digest = standards_lock_digest.presence ||
                             Standards::RegistryImport.where(enterprise:).order(created_at: :desc).pick(:digest)
      if resolved_lock_digest.blank?
        raise Error, "standards_lock_digest is required when no standards registry snapshot has been imported"
      end

      normalized_context = {}
      context_packet_digest = nil
      if context_packet.present?
        normalized_context = Aeos::Contracts.validate!("context/context-packet.v1.schema.json", context_packet)
        context_packet_digest = Aeos::CanonicalJson.digest(normalized_context)
      end

      normalized_request = {}
      if request_payload.present?
        normalized_request = Aeos::Contracts.validate!("execution/agent-run-request.v1.schema.json", request_payload)
      end

      risk = governing_risk.presence || work_order.risk_classification
      now = Time.current.utc.change(usec: 0)

      AgentRun.transaction do
        attrs = {
          enterprise:,
          company: work_order.company,
          work_order:,
          agent:,
          execution_backend:,
          status: "running",
          governing_risk: risk,
          standards_lock_digest: resolved_lock_digest,
          context_packet_digest:,
          context_packet: normalized_context,
          request_payload: normalized_request,
          started_at: now,
          heartbeat_at: now
        }
        attrs[:id] = id if id.present?
        agent_run = AgentRun.create!(attrs)

        outbox_event = Governance::Events.publish!(
          event_type: "agent_run.started",
          enterprise:,
          subject: agent_run,
          company_id: agent_run.company_id,
          work_order_id: work_order.id,
          actor:,
          occurred_at: now,
          data: {
            agent_run_id: agent_run.id,
            work_order_id: work_order.id,
            agent_id: agent.id,
            backend_key: execution_backend.key,
            governing_risk: agent_run.governing_risk,
            standards_lock_digest: agent_run.standards_lock_digest,
            context_packet_digest: agent_run.context_packet_digest
          }
        )
        agent_run.update!(last_evidence_event_id: outbox_event.id)

        Governance::AuditEvent.record!(
          enterprise:,
          action: "agent_run.started",
          actor:,
          subject: agent_run,
          subject_key: work_order.key,
          data: { backend_key: execution_backend.key, agent_handle: agent.handle, governing_risk: agent_run.governing_risk },
          occurred_at: now
        )

        agent_run
      end
    end

    def record_impact_prediction!(agent_run:, payload:, actor:, received_at: Time.current)
      normalized = Aeos::Contracts.validate!("experience/impact-prediction.v1.schema.json", payload)

      problems = Aeos::ExperienceInvariants.check_prediction(normalized)
      if problems.any?
        raise Error.new(
          "impact prediction failed invariants: #{problems.map(&:code).uniq.join(', ')}",
          details: problems.map { |p| { code: p.code, message: p.message } }
        )
      end

      verify_prediction_binding!(agent_run, normalized)

      risk_order = Aeos::ExperienceInvariants::RISK_ORDER
      if (risk_order.index(normalized["risk_level"]) || -1) < (risk_order.index(agent_run.governing_risk) || -1)
        raise Error, "prediction risk_level (#{normalized['risk_level']}) cannot be below agent_run governing_risk (#{agent_run.governing_risk})"
      end

      receipt_time = received_at.utc.change(usec: 0)
      recorded_time = Time.iso8601(normalized["recorded_at"]).utc

      AgentRun.transaction do
        agent_run.lock!
        raise Error, "cannot record impact prediction on a terminal agent run (#{agent_run.status})" if agent_run.terminal?

        if agent_run.first_mutation_at.present? && receipt_time >= agent_run.first_mutation_at.utc
          raise Error, "late impact prediction rejected: control-plane received_at (#{receipt_time.iso8601}) must precede first_mutation_at (#{agent_run.first_mutation_at.utc.iso8601})"
        end
        if receipt_time < recorded_time
          raise Error, "impact prediction received_at (#{receipt_time.iso8601}) precedes recorded_at (#{recorded_time.iso8601})"
        end

        prediction = Experience::ImpactPrediction.create!(
          enterprise: agent_run.enterprise,
          company: agent_run.company,
          work_order: agent_run.work_order,
          agent_run:,
          prediction_id: normalized["id"],
          risk_level: normalized["risk_level"],
          depth: normalized["depth"],
          digest: normalized.dig("seal", "digest"),
          supersedes_prediction_id: normalized.dig("supersedes", "id"),
          recorded_at: recorded_time,
          received_at: receipt_time,
          payload: normalized,
          created_at: receipt_time
        )

        outbox_event = Governance::Events.publish!(
          event_type: "agent_run.impact_predicted",
          enterprise: agent_run.enterprise,
          subject: agent_run,
          company_id: agent_run.company_id,
          work_order_id: agent_run.work_order_id,
          actor:,
          occurred_at: receipt_time,
          data: {
            agent_run_id: agent_run.id,
            prediction_id: prediction.prediction_id,
            digest: prediction.digest,
            risk_level: prediction.risk_level,
            recorded_at: normalized["recorded_at"],
            received_at: receipt_time.iso8601
          }
        )

        agent_run.update!(heartbeat_at: receipt_time, last_evidence_event_id: outbox_event.id)

        Governance::AuditEvent.record!(
          enterprise: agent_run.enterprise,
          action: "agent_run.impact_predicted",
          actor:,
          subject: prediction,
          subject_key: agent_run.work_order.key,
          data: { agent_run_id: agent_run.id, prediction_id: prediction.prediction_id, digest: prediction.digest, received_at: receipt_time.iso8601 },
          occurred_at: receipt_time
        )

        prediction
      end
    end

    def complete!(agent_run:, status:, execution_metadata:, actor:, result_payload: nil, failure: nil)
      status = status.to_s
      raise Error, "invalid completion status '#{status}'" unless AgentRun::TERMINAL_STATUSES.include?(status)

      normalized_meta = Aeos::Contracts.validate!("experience/execution-metadata.v1.schema.json", execution_metadata)
      problems = Aeos::ExperienceInvariants.check_execution_metadata(normalized_meta)
      if problems.any?
        raise Error.new(
          "execution metadata failed invariants: #{problems.map(&:code).uniq.join(', ')}",
          details: problems.map { |p| { code: p.code, message: p.message } }
        )
      end

      unless normalized_meta["execution_id"] == agent_run.id
        raise Error, "execution_metadata.execution_id must match agent_run.id"
      end
      unless normalized_meta.dig("scope", "enterprise_id") == agent_run.enterprise_id
        raise Error, "execution_metadata.scope.enterprise_id must match agent_run.enterprise_id"
      end

      metadata_digest = Aeos::CanonicalJson.digest(normalized_meta)
      normalized_result = {}
      if result_payload.present?
        normalized_result = Aeos::Contracts.validate!("execution/agent-run-result.v1.schema.json", result_payload)
        raise Error, "result_payload.execution_id must match agent_run.id" unless normalized_result["execution_id"] == agent_run.id
        raise Error, "result_payload.status must match completion status" unless normalized_result["status"] == status
        unless normalized_result["execution_metadata_digest"] == metadata_digest
          raise Error, "result_payload.execution_metadata_digest does not match canonical digest of execution_metadata"
        end
      end

      ended_at = normalized_meta["ended_at"].present? ? Time.iso8601(normalized_meta["ended_at"]).utc : Time.current.utc.change(usec: 0)

      AgentRun.transaction do
        agent_run.lock!
        raise Error, "agent run is already terminal (#{agent_run.status})" if agent_run.terminal?

        record_usage_events!(agent_run, normalized_meta, ended_at)
        # Budget alerts (ADR-0037) are evaluated once this transaction commits, so
        # concurrent completions cannot both miss a threshold crossing.
        ActiveRecord.after_all_transactions_commit { evaluate_budget_alerts(agent_run, actor) }

        outbox_event =
          if status == "failed"
            failure_info = (failure.is_a?(Hash) ? failure.deep_stringify_keys : nil) || normalized_result["failure"] || {}
            Governance::Events.publish!(
              event_type: "agent_run.failed",
              enterprise: agent_run.enterprise,
              subject: agent_run,
              company_id: agent_run.company_id,
              work_order_id: agent_run.work_order_id,
              actor:,
              occurred_at: ended_at,
              data: {
                agent_run_id: agent_run.id,
                work_order_id: agent_run.work_order_id,
                agent_id: agent_run.agent_id,
                failure_code: failure_info["code"].presence || "execution_failed",
                retryable: failure_info.key?("retryable") ? !!failure_info["retryable"] : true
              }
            )
          else
            Governance::Events.publish!(
              event_type: "agent_run.completed",
              enterprise: agent_run.enterprise,
              subject: agent_run,
              company_id: agent_run.company_id,
              work_order_id: agent_run.work_order_id,
              actor:,
              occurred_at: ended_at,
              data: {
                agent_run_id: agent_run.id,
                work_order_id: agent_run.work_order_id,
                agent_id: agent_run.agent_id,
                status:,
                execution_metadata_digest: metadata_digest
              }
            )
          end

        agent_run.update!(
          status:,
          execution_metadata: normalized_meta,
          execution_metadata_digest: metadata_digest,
          result_payload: normalized_result,
          ended_at:,
          heartbeat_at: ended_at,
          last_evidence_event_id: outbox_event.id
        )
        InteractionRecorder.close_for!(agent_run)

        Governance::AuditEvent.record!(
          enterprise: agent_run.enterprise,
          action: status == "failed" ? "agent_run.failed" : "agent_run.completed",
          actor:,
          subject: agent_run,
          subject_key: agent_run.work_order.key,
          data: { status:, execution_metadata_digest: metadata_digest },
          occurred_at: ended_at
        )

        agent_run
      end
    end

    # Liveness from the worker executing an active run: moves heartbeat_at, the
    # evidence time the world projection and activity snapshots read, so a long
    # run is `stale` only when heartbeats stop. Beats closer together than
    # HEARTBEAT_MIN_INTERVAL are coalesced (bounded write rate). Not an outbox
    # or audit event: it records no output, only that the executor is alive.
    HEARTBEAT_MIN_INTERVAL = 5.seconds

    def heartbeat!(agent_run:, now: Time.current)
      now = now.utc.change(usec: 0)
      AgentRun.transaction do
        agent_run.lock!
        raise Error, "agent run is already terminal (#{agent_run.status}); heartbeats are only accepted for active runs" if agent_run.terminal?

        if agent_run.heartbeat_at.nil? || agent_run.heartbeat_at <= now - HEARTBEAT_MIN_INTERVAL
          agent_run.update!(heartbeat_at: now)
        end
        agent_run
      end
    end

    def cancel!(agent_run:, actor:, reason: nil)
      now = Time.current.utc.change(usec: 0)
      AgentRun.transaction do
        agent_run.lock!
        raise Error, "agent run is already terminal (#{agent_run.status})" if agent_run.terminal?

        updated_result = agent_run.result_payload.merge("cancellation_reason" => reason.presence).compact
        agent_run.update!(
          status: "cancelled",
          ended_at: now,
          heartbeat_at: now,
          result_payload: updated_result
        )
        InteractionRecorder.close_for!(agent_run)

        Governance::AuditEvent.record!(
          enterprise: agent_run.enterprise,
          action: "agent_run.cancelled",
          actor:,
          subject: agent_run,
          subject_key: agent_run.work_order.key,
          data: { reason: reason.presence },
          occurred_at: now
        )

        agent_run
      end
    end

    def verify_prediction_binding!(agent_run, normalized)
      scope = normalized["scope"]
      raise Error, "prediction scope.enterprise_id must match agent_run.enterprise_id" unless scope["enterprise_id"] == agent_run.enterprise_id
      raise Error, "prediction scope.execution_id must match agent_run.id" unless scope["execution_id"] == agent_run.id

      if scope["work_order_id"].present? && scope["work_order_id"] != agent_run.work_order_id
        raise Error, "prediction scope.work_order_id does not match agent_run.work_order_id"
      end
      if scope["company_id"].present? && scope["company_id"] != agent_run.company_id
        raise Error, "prediction scope.company_id does not match agent_run.company_id"
      end
    end
    private_class_method :verify_prediction_binding!

    def record_usage_events!(agent_run, normalized_meta, occurred_at)
      org_unit = agent_run.agent.primary_position&.org_unit
      budget_currency = normalized_meta.dig("budgets", "currency")

      normalized_meta.fetch("usage", []).each do |entry|
        currency =
          if entry["kind"] == "cost"
            entry["unit"].match?(/\A[A-Z]{3}\z/) ? entry["unit"] : budget_currency
          end

        Finance::UsageEvent.create!(
          enterprise: agent_run.enterprise,
          company: agent_run.company,
          org_unit:,
          agent: agent_run.agent,
          work_order: agent_run.work_order,
          agent_run:,
          kind: entry["kind"],
          amount: entry["amount"].nil? ? nil : BigDecimal(entry["amount"]),
          unit: entry["unit"],
          measurement: entry["measurement"],
          source: entry["source"],
          phase: entry["phase"],
          rate_card_ref: entry["rate_card_ref"],
          currency:,
          internal_chargeback: false,
          occurred_at:,
          created_at: occurred_at
        )
      end
    end
    private_class_method :record_usage_events!

    # An alert that cannot be evaluated never undoes a recorded completion; the
    # error is reported and the next completion or budget change evaluates again.
    def evaluate_budget_alerts(agent_run, actor)
      Finance::BudgetAlerts.evaluate_run!(agent_run: agent_run.reload, actor:)
    rescue StandardError => error
      Rails.error.report(error, handled: true, context: { agent_run_id: agent_run.id, operation: "budget_alerts" })
    end
    private_class_method :evaluate_budget_alerts
  end
end
