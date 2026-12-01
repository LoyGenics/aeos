module Api
  module V1
    class AgentRunsController < BaseController
      SUMMARY_INCLUDES = %i[company work_order agent execution_backend].freeze

      rescue_from Execution::RunOrchestrator::Error do |error|
        errors = error.details ? { invariants: error.details.map { "#{_1[:code]}: #{_1[:message]}" } } : nil
        render_problem(:unprocessable_content, "agent-run-error", "Agent run operation rejected", detail: error.message, errors:)
      end

      def index
        authorize Execution::AgentRun
        scope = policy_scope(Execution::AgentRun).includes(SUMMARY_INCLUDES).newest_first
        scope = scope.where(status: params[:status]) if params[:status].present?
        if params[:work_order_key].present?
          wo_ids = WorkManagement::WorkOrder.where(enterprise: current_principal.enterprise, key: params[:work_order_key]).select(:id)
          scope = scope.where(work_order_id: wo_ids)
        end
        if params[:agent_handle].present?
          agent_ids = Workforce::Agent.where(enterprise: current_principal.enterprise, handle: params[:agent_handle]).select(:id)
          scope = scope.where(agent_id: agent_ids)
        end

        render json: { data: scope.map { OperationsSerializer.agent_run_summary(_1) } }
      end

      def show
        run = policy_scope(Execution::AgentRun).includes(SUMMARY_INCLUDES).find(params[:id])
        authorize run

        predictions = run.impact_predictions.order(received_at: :asc)
        render json: { data: OperationsSerializer.agent_run_detail(run, predictions:) }
      end

      def create
        authorize Execution::AgentRun, :create?
        body = json_body
        wo_key = body["work_order_key"].to_s.strip
        agent_handle = body["agent_handle"].to_s.strip
        backend_key = body["backend_key"].to_s.strip

        if wo_key.blank? || agent_handle.blank? || backend_key.blank?
          return render_problem(:unprocessable_content, "invalid-parameters", "work_order_key, agent_handle, and backend_key are required")
        end

        work_order = WorkManagement::WorkOrder.find_by(enterprise: current_principal.enterprise, key: wo_key)
        unless work_order
          return render_problem(:unprocessable_content, "invalid-parameters", "Unknown work_order_key '#{wo_key}'")
        end

        authorize Execution::AgentRun.new(enterprise: current_principal.enterprise, company: work_order.company), :create?

        agent = Workforce::Agent.find_by(enterprise: current_principal.enterprise, handle: agent_handle)
        unless agent
          return render_problem(:unprocessable_content, "invalid-parameters", "Unknown agent_handle '#{agent_handle}'")
        end

        backend = Execution::Backend.find_by(enterprise: current_principal.enterprise, key: backend_key)
        unless backend
          return render_problem(:unprocessable_content, "invalid-parameters", "Unknown backend_key '#{backend_key}'")
        end

        run = Execution::RunOrchestrator.start!(
          enterprise: current_principal.enterprise,
          work_order:,
          agent:,
          execution_backend: backend,
          actor: current_actor,
          governing_risk: body["governing_risk"],
          standards_lock_digest: body["standards_lock_digest"],
          context_packet: body["context_packet"],
          request_payload: body["request_payload"],
          id: body["id"]
        )

        render json: { data: OperationsSerializer.agent_run_summary(run) }, status: :created
      end

      def impact_predictions
        run = policy_scope(Execution::AgentRun).find(params[:id])
        authorize run, :mutate?

        body = json_body
        payload = body["prediction"]
        unless payload.is_a?(Hash)
          return render_problem(:unprocessable_content, "invalid-parameters", "prediction object is required")
        end

        prediction = Execution::RunOrchestrator.record_impact_prediction!(
          agent_run: run,
          payload:,
          actor: current_actor
        )

        render json: { data: OperationsSerializer.impact_prediction(prediction) }, status: :created
      end

      # Records that a completed run's output was passed to this run (ADR-0026 amendment).
      def interactions
        run = policy_scope(Execution::AgentRun).includes(:work_order).find(params[:id])
        authorize run, :interactions?

        body = json_body
        source = policy_scope(Execution::AgentRun).find_by(id: body["source_agent_run_id"].to_s)
        unless source
          return render_problem(:unprocessable_content, "invalid-parameters", "source_agent_run_id must identify a visible agent run")
        end

        interaction, created = Execution::InteractionRecorder.record!(
          target_run: run, source_run: source, kind: body["kind"], artifact_digests: body["artifact_digests"], actor: current_actor
        )
        render json: { data: OperationsSerializer.agent_interaction(interaction) }, status: created ? :created : :ok
      rescue Execution::InteractionRecorder::Conflict => e
        render_problem(:unprocessable_content, "interaction-conflict", "Interaction already recorded differently", detail: e.message)
      rescue Execution::InteractionRecorder::Error => e
        render_problem(:unprocessable_content, "interaction-rejected", "Interaction rejected", detail: e.message)
      end

      def complete
        run = policy_scope(Execution::AgentRun).includes(SUMMARY_INCLUDES).find(params[:id])
        authorize run, :mutate?

        body = json_body
        status = body["status"].to_s.strip
        execution_metadata = body["execution_metadata"]
        if status.blank? || !execution_metadata.is_a?(Hash)
          return render_problem(:unprocessable_content, "invalid-parameters", "status and execution_metadata object are required")
        end

        completed = Execution::RunOrchestrator.complete!(
          agent_run: run,
          status:,
          execution_metadata:,
          actor: current_actor,
          result_payload: body["result_payload"],
          failure: body["failure"]
        )
        predictions = completed.impact_predictions.order(received_at: :asc)
        render json: { data: OperationsSerializer.agent_run_detail(completed, predictions:) }
      end

      def heartbeat
        run = policy_scope(Execution::AgentRun).includes(SUMMARY_INCLUDES).find(params[:id])
        authorize run, :heartbeat?

        render json: { data: OperationsSerializer.agent_run_summary(Execution::RunOrchestrator.heartbeat!(agent_run: run)) }
      end

      def cancel
        run = policy_scope(Execution::AgentRun).includes(SUMMARY_INCLUDES).find(params[:id])
        authorize run, :mutate?

        body = json_body
        cancelled = Execution::RunOrchestrator.cancel!(
          agent_run: run,
          actor: current_actor,
          reason: body["reason"]
        )
        render json: { data: OperationsSerializer.agent_run_summary(cancelled) }
      end
    end
  end
end
