module Api
  module V1
    class OrgUnitsController < BaseController
      def show
        unit = policy_scope(Organizations::OrgUnit).includes(:company).find_by!(key: params[:key])
        authorize unit

        includes = CompaniesController::POSITION_INCLUDES
        positions = unit.positions.current.includes(includes).ordered.to_a
        head = unit.head_position && Workforce::Position.includes(includes).find(unit.head_position_id)
        capabilities = Capabilities::Capability.where(id: unit.capability_ownerships.current.select(:capability_id)).order(:name)

        render json: { data: OrganizationSerializer.org_unit_detail(
          unit, ancestors: unit.ancestors, head:, positions:,
          children: unit.children.current.ordered, capabilities:
        ) }
      end
    end
  end
end
