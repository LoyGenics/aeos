module Api
  module V1
    # JSON shapes for Operations Network history endpoints (ADR-0026). Graph,
    # trace and investigation documents are built as plain hashes by
    # OperationsNetwork::* and rendered as-is.
    module OperationsNetworkSerializer
      module_function

      def organization_change(event)
        {
          id: event.id,
          change_type: event.change_type,
          subject_type: event.subject_type,
          subject_id: event.subject_id,
          subject_key: event.subject_key,
          before: event.before,
          after: event.after,
          blueprint_import_id: event.blueprint_import_id,
          organization_change_proposal_id: event.organization_change_proposal_id,
          organization_change_application_id: event.organization_change_application_id,
          correlation_id: event.correlation_id,
          occurred_at: event.occurred_at.utc.iso8601
        }
      end
    end
  end
end
