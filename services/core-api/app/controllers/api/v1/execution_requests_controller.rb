module Api
  module V1
    # Execution requests (ADR-0017): people ask for an approved Work Order to be
    # executed; the workflow worker claims, starts or rejects the request.
    class ExecutionRequestsController < BaseController
      INCLUDES = %i[company work_order].freeze

      rescue_from Execution::ExecutionRequests::Error do |error|
        render_problem(:unprocessable_content, "execution-request-error", "Execution request rejected", detail: error.message)
      end
      rescue_from Finance::CompanyBudgets::Exceeded do |error|
        render_problem(:unprocessable_content, "company-budget-exceeded", "Company monthly budget exceeded", detail: error.message)
      end

      def index
        authorize Execution::ExecutionRequest
        scope = policy_scope(Execution::ExecutionRequest).includes(INCLUDES).newest_first
        scope = scope.where(status: params[:status]) if params[:status].present?
        if params[:work_order_key].present?
          scope = scope.where(work_order_id: WorkManagement::WorkOrder.where(enterprise: current_principal.enterprise, key: params[:work_order_key]).select(:id))
        end
        render json: { data: scope.limit(200).map { OperationsSerializer.execution_request(_1) } }
      end

      def create
        work_order = policy_scope(WorkManagement::WorkOrder).find_by!(key: params[:work_order_key])
        authorize Execution::ExecutionRequest.new(enterprise: current_principal.enterprise, company: work_order.company), :create?

        body = json_body
        agents = body["agents"].is_a?(Hash) ? body["agents"] : {}
        skip_experience = body.fetch("skip_experience", false)
        unless [ true, false ].include?(skip_experience)
          return render_problem(:unprocessable_content, "invalid-parameters", "Invalid execution request", detail: "skip_experience must be a boolean")
        end

        request = Execution::ExecutionRequests.request!(
          work_order:, principal: current_principal, repository_key: body["repository_key"].to_s,
          agents:, model: body["model"], skip_experience:, actor: current_actor
        )
        render json: { data: OperationsSerializer.execution_request(request) }, status: :created
      rescue ActiveRecord::RecordInvalid => error
        render_problem(:unprocessable_content, "invalid-parameters", "Invalid execution request", detail: error.record.errors.full_messages.to_sentence)
      end

      def claim
        request = find_request
        authorize request, :process?
        render json: { data: OperationsSerializer.execution_request(Execution::ExecutionRequests.claim!(request:, principal: current_principal, actor: current_actor)) }
      end

      def start
        request = find_request
        authorize request, :process?
        render json: { data: OperationsSerializer.execution_request(Execution::ExecutionRequests.start!(request:, principal: current_principal, actor: current_actor)) }
      end

      def reject
        request = find_request
        authorize request, :process?
        reason = json_body["reason"].to_s.strip
        return render_problem(:unprocessable_content, "invalid-parameters", "reason is required") if reason.blank?

        render json: { data: OperationsSerializer.execution_request(Execution::ExecutionRequests.reject!(request:, reason:, actor: current_actor)) }
      end

      private

      def find_request
        policy_scope(Execution::ExecutionRequest).includes(INCLUDES).find(params[:id])
      end
    end
  end
end
