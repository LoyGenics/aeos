module Api
  module V1
    class ExecutionBackendsController < BaseController
      def index
        authorize Execution::Backend
        backends = policy_scope(Execution::Backend).order(:key)
        render json: { data: backends.map { OperationsSerializer.execution_backend(_1) } }
      end

      def create
        authorize Execution::Backend, :create?
        body = json_body
        descriptor = body["descriptor"]
        unless descriptor.is_a?(Hash)
          return render_problem(:unprocessable_content, "invalid-parameters", "descriptor object is required")
        end

        backend = Execution::Backend.create!(
          enterprise: current_principal.enterprise,
          descriptor:
        )

        Governance::AuditEvent.record!(
          enterprise: current_principal.enterprise,
          action: "execution_backend.registered",
          actor: current_actor,
          subject: backend,
          subject_key: backend.key,
          data: { contract: backend.contract, provider: backend.provider, availability_status: backend.availability_status }
        )

        render json: { data: OperationsSerializer.execution_backend(backend) }, status: :created
      end
    end
  end
end
