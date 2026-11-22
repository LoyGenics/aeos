module Api
  module V1
    # JSON shapes for the v1 API (packages/contracts/openapi/core-api.v1.yaml).
    # Serializers never query the database themselves except through
    # associations the controller preloaded; contract tests validate every shape.
    module OrganizationSerializer
      module_function

      # Milestone 1 has no execution backend: report the absence of evidence
      # rather than an invented status (master prompt §9.2).
      NO_ACTIVITY = {
        state: "no_activity_recorded",
        last_verified_activity_at: nil,
        execution_backend: nil,
        model: nil
      }.freeze

      def company_ref(company)
        { key: company.key, name: company.name, short_name: company.short_name, kind: company.kind, color: company.color }
      end

      def company_summary(company, ceo:, counts:)
        {
          id: company.id, key: company.key, kind: company.kind, number: company.number, name: company.name,
          short_name: company.short_name, category: company.category, color: company.color,
          lifecycle_state: company.lifecycle_state, localized_names: company.localized_names,
          ceo: ceo && position_summary(ceo, head: true),
          counts: { units: 0, departments: 0, positions: 0, agents: 0 }.merge(counts)
        }
      end

      def org_unit_ref(unit)
        { key: unit.key, kind: unit.kind, name: unit.name }
      end

      def agent_ref(agent)
        { id: agent.id, handle: agent.handle, display_name: agent.display_name, status: agent.status }
      end

      def role_ref(role)
        { key: role.key, title: role.title }
      end

      def capability_ref(capability)
        { key: capability.key, name: capability.name }
      end

      # Requires preloaded: role, current_assignment.agent, current_reporting_line.manager_position
      def position_summary(position, head:)
        manager = position.current_reporting_line&.manager_position
        {
          key: position.key, title: position.title, role: role_ref(position.role), is_head: head,
          lifecycle_state: position.lifecycle_state,
          occupant: position.current_assignment&.agent&.then { agent_ref(_1) },
          reports_to: manager && { key: manager.key, title: manager.title }
        }
      end

      # units_by_parent: { parent_id => [OrgUnit] }, positions_by_unit: { unit_id => [Position] }
      def org_unit_node(unit, units_by_parent:, positions_by_unit:)
        {
          key: unit.key, kind: unit.kind, code: unit.code, number: unit.number, name: unit.name, mandate: unit.mandate,
          color: unit.color, lifecycle_state: unit.lifecycle_state,
          positions: positions_by_unit.fetch(unit.id, []).map { position_summary(_1, head: _1.id == unit.head_position_id) },
          children: units_by_parent.fetch(unit.id, []).map { org_unit_node(_1, units_by_parent:, positions_by_unit:) }
        }
      end

      def org_unit_detail(unit, ancestors:, head:, positions:, children:, capabilities:)
        {
          key: unit.key, kind: unit.kind, code: unit.code, number: unit.number, name: unit.name, mandate: unit.mandate,
          color: unit.color, lifecycle_state: unit.lifecycle_state, company: company_ref(unit.company),
          ancestors: ancestors.map { org_unit_ref(_1) },
          head: head && position_summary(head, head: true),
          positions: positions.map { position_summary(_1, head: _1.id == unit.head_position_id) },
          children: children.map { org_unit_ref(_1) },
          capabilities: capabilities.map { capability_ref(_1) }
        }
      end

      def blueprint_ref(import)
        return nil unless import

        { key: import.blueprint_key, version: import.version, status: import.status,
          source_sha256: import.source_sha256, imported_at: import.created_at.iso8601 }
      end
    end
  end
end
