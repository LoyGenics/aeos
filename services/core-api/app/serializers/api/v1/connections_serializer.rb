module Api
  module V1
    # JSON serializer for AI connections (ADR-0022). `credential_ref` is a
    # reference (env:NAME, keychain:label, cli:binary); no secret is ever stored.
    module ConnectionsSerializer
      module_function

      def ai_connection(connection, performance: {})
        {
          id: connection.id,
          key: connection.key,
          display_name: connection.display_name,
          provider: connection.provider,
          auth_method: connection.auth_method,
          credential_ref: connection.credential_ref,
          execution_backend_key: connection.execution_backend&.key,
          capabilities: connection.capabilities,
          model_defaults: connection.model_defaults,
          data_residency: connection.data_residency,
          max_data_classification: connection.max_data_classification,
          max_risk: connection.max_risk,
          billing_mode: connection.billing_mode,
          pricing: {
            input_per_mtok_usd: connection.pricing["input_per_mtok_usd"],
            output_per_mtok_usd: connection.pricing["output_per_mtok_usd"]
          },
          cost_company: OrganizationSerializer.company_ref(connection.cost_company),
          health_status: connection.health_status,
          health_detail: connection.health_detail,
          health_checked_at: connection.health_checked_at&.utc&.iso8601,
          quota_status: connection.quota_status,
          quota_detail: connection.quota_detail,
          quota_resets_at: connection.quota_resets_at&.utc&.iso8601,
          status: connection.status,
          retired_at: connection.retired_at&.utc&.iso8601,
          retired_by_principal_id: connection.retired_by_principal_id,
          retirement_reason: connection.retirement_reason,
          created_by_principal_id: connection.created_by_principal_id,
          backend_performance: connection.execution_backend_id && performance[connection.execution_backend_id],
          created_at: connection.created_at.utc.iso8601,
          updated_at: connection.updated_at.utc.iso8601
        }
      end
    end
  end
end
