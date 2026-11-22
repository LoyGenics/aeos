module Api
  module V1
    class EnterprisesController < BaseController
      def show
        authorize :organization, :show?
        enterprise = current_principal.enterprise
        company_ids = visibility.company_ids
        units = Organizations::OrgUnit.current.where(enterprise:, company_id: company_ids)
        positions = Workforce::Position.current.where(enterprise:).joins(:org_unit).merge(units)
        roles = Workforce::Role.where(enterprise:)

        render json: { data: {
          id: enterprise.id, key: enterprise.key, name: enterprise.name,
          blueprint: OrganizationSerializer.blueprint_ref(enterprise.latest_applied_import),
          counts: {
            companies: company_ids.size,
            subsidiaries: visibility.companies.subsidiary.count,
            executive_domains: units.executive_domain.count,
            offices: units.office.count,
            departments: units.department.count,
            positions: positions.count,
            agents: Workforce::AgentPolicy::Scope.new(current_principal, Workforce::Agent).resolve.status_active.count,
            vacant_positions: positions.where.not(id: Workforce::PositionAssignment.current.select(:position_id)).count,
            capabilities: Capabilities::CapabilityPolicy::Scope.new(current_principal, Capabilities::Capability).resolve.count,
            roles: roles.count,
            critical_role_gaps: Workforce::RoleCoverage.new(enterprise:, company_ids:).critical_gaps.size
          }
        } }
      end
    end
  end
end
