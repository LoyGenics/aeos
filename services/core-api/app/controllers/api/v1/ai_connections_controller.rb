module Api
  module V1
    # AI connections (ADR-0022): how AEOS reaches each provider, with a
    # credential reference (never the secret), capabilities, health, quota,
    # model defaults and cost attribution. Retired, never deleted.
    class AiConnectionsController < BaseController
      INCLUDES = %i[cost_company execution_backend].freeze
      PERFORMANCE_WINDOW_DAYS = 90

      rescue_from Execution::AiConnections::Error do |error|
        render_problem(:unprocessable_content, "ai-connection-error", "AI connection rejected", detail: error.message)
      end

      def index
        authorize Execution::AiConnection
        scope = policy_scope(Execution::AiConnection).includes(INCLUDES).ordered
        scope = scope.where(status: params[:status]) if Execution::AiConnection.statuses.key?(params[:status].to_s)
        connections = scope.limit(500).to_a
        performance = backend_performance(connections)
        render json: { data: connections.map { ConnectionsSerializer.ai_connection(_1, performance:) } }
      end

      def show
        connection = find_connection
        authorize connection
        render_connection(connection)
      end

      def create
        authorize Execution::AiConnection, :create?
        attrs = connection_params
        company = Organizations::Company.find_by(enterprise: current_principal.enterprise, key: attrs["cost_company_key"].to_s)
        return render_problem(:unprocessable_content, "invalid-parameters", "Unknown cost_company_key") unless company

        authorize Execution::AiConnection.new(enterprise: current_principal.enterprise, cost_company: company), :create?
        connection = Execution::AiConnections.create!(enterprise: current_principal.enterprise, principal: current_principal,
                                                      actor: current_actor, attributes: attrs)
        render_connection(connection, status: :created)
      end

      def update
        connection = find_connection
        authorize connection
        attrs = connection_params.except("key", "auth_method", "provider")
        if attrs.key?("cost_company_key")
          company = Organizations::Company.find_by(enterprise: current_principal.enterprise, key: attrs["cost_company_key"].to_s)
          return render_problem(:unprocessable_content, "invalid-parameters", "Unknown cost_company_key") unless company

          # Moving the cost to another company needs management rights there too.
          authorize Execution::AiConnection.new(enterprise: current_principal.enterprise, cost_company: company), :create?
        end
        render_connection(Execution::AiConnections.update!(connection:, actor: current_actor, attributes: attrs))
      end

      def health
        connection = find_connection
        authorize connection, :report_health?
        report = params.permit(:health_status, :detail, :quota_status, :quota_detail, :quota_resets_at).to_h
        render_connection(Execution::AiConnections.report_health!(connection:, actor: current_actor, attributes: report))
      end

      def retire
        connection = find_connection
        authorize connection, :retire?
        retired = Execution::AiConnections.retire!(connection:, principal: current_principal, actor: current_actor, reason: params[:reason])
        render_connection(retired)
      end

      private

      def find_connection
        policy_scope(Execution::AiConnection).includes(INCLUDES).find_by!(key: params[:key].to_s)
      end

      def connection_params
        params.permit(
          :key, :display_name, :provider, :auth_method, :credential_ref, :execution_backend_key, :data_residency,
          :max_data_classification, :max_risk, :billing_mode, :cost_company_key,
          capabilities: [], model_defaults: Execution::AiConnection::CAPABILITIES.map(&:to_sym),
          pricing: %i[input_per_mtok_usd output_per_mtok_usd]
        ).to_h.to_hash
      end

      def render_connection(connection, status: :ok)
        render json: { data: ConnectionsSerializer.ai_connection(connection, performance: backend_performance([ connection ])) }, status:
      end

      # Recorded run outcomes per backend over the window: completed vs failed or timed out.
      def backend_performance(connections)
        backend_ids = connections.filter_map(&:execution_backend_id).uniq
        return {} if backend_ids.empty?

        counts = Execution::AgentRun.where(enterprise_id: current_principal.enterprise_id, execution_backend_id: backend_ids)
                                    .where(created_at: PERFORMANCE_WINDOW_DAYS.days.ago..)
                                    .where(status: %w[completed failed timed_out])
                                    .group(:execution_backend_id, :status).count
        backend_ids.index_with do |id|
          { window_days: PERFORMANCE_WINDOW_DAYS, completed: counts.fetch([ id, "completed" ], 0),
            unsuccessful: counts.fetch([ id, "failed" ], 0) + counts.fetch([ id, "timed_out" ], 0) }
        end
      end
    end
  end
end
