module Api
  module V1
    module WorkforceSerializer
      module_function

      # Requires preloaded: primary_assignment.position.{role, org_unit.company}
      def agent_summary(agent)
        position = agent.primary_assignment&.position
        unit = position&.org_unit
        {
          id: agent.id, handle: agent.handle, display_name: agent.display_name, status: agent.status, kind: agent.kind,
          origin: agent.origin,
          role: position && OrganizationSerializer.role_ref(position.role),
          company: unit && OrganizationSerializer.company_ref(unit.company),
          org_unit: unit && OrganizationSerializer.org_unit_ref(unit),
          position: position && { key: position.key, title: position.title },
          activity: OrganizationSerializer::NO_ACTIVITY
        }
      end

      def agent_detail(agent, assignments:, reporting_chain:, capabilities:)
        agent_summary(agent).merge(
          created_at: agent.created_at.iso8601,
          positions: assignments.map { agent_position(_1) },
          reporting_chain: reporting_chain.map do |position|
            { position_key: position.key, title: position.title,
              occupant: position.current_assignment&.agent&.then { OrganizationSerializer.agent_ref(_1) } }
          end,
          capabilities: capabilities.map { OrganizationSerializer.capability_ref(_1) }
        )
      end

      def agent_position(assignment)
        position = assignment.position
        unit = position.org_unit
        {
          position: OrganizationSerializer.position_summary(position, head: unit.head_position_id == position.id),
          org_unit: OrganizationSerializer.org_unit_ref(unit),
          company: OrganizationSerializer.company_ref(unit.company),
          primary: assignment.primary,
          started_at: assignment.started_at.iso8601,
          ended_at: assignment.ended_at&.iso8601
        }
      end

      def role(role, position_count:, staffed_count:)
        {
          key: role.key, title: role.title, family: role.family, critical: role.critical, aliases: role.aliases,
          description: role.description, responsibilities: role.responsibilities,
          position_count:, staffed_count:
        }
      end
    end
  end
end
