module Api
  module V1
    module GovernanceSerializer
      module_function

      def blueprint_import(import, actor_display: nil)
        {
          id: import.id, blueprint_key: import.blueprint_key, version: import.version, status: import.status,
          source_sha256: import.source_sha256, outcome: import.outcome, stats: import.stats,
          imported_at: import.created_at.iso8601,
          imported_by: import.imported_by&.display_name || actor_display
        }
      end

      def audit_event(event)
        {
          id: event.id, action: event.action,
          actor: { type: event.actor_type, display_name: event.actor_display },
          subject_type: event.subject_type, subject_key: event.subject_key, data: event.data,
          correlation_id: event.correlation_id, occurred_at: event.occurred_at.iso8601(6)
        }
      end

      def capability(capability, owners:)
        {
          key: capability.key, name: capability.name, description: capability.description,
          taxonomy_status: capability.taxonomy_status, source: capability.source,
          owners: owners.map do |ownership|
            { org_unit: OrganizationSerializer.org_unit_ref(ownership.org_unit),
              company: OrganizationSerializer.company_ref(ownership.org_unit.company),
              accountability: ownership.accountability }
          end
        }
      end

      def session(principal, csrf_token:)
        {
          principal: { id: principal.id, kind: principal.kind, display_name: principal.display_name, email: principal.email },
          enterprise: { id: principal.enterprise.id, key: principal.enterprise.key, name: principal.enterprise.name },
          grants: principal.active_grants.includes(:company).map do |grant|
            { role: grant.role, scope_type: grant.scope_type, scope_key: grant.company&.key || principal.enterprise.key }
          end,
          csrf_token:
        }
      end
    end
  end
end
