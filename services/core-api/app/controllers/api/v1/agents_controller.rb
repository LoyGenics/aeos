module Api
  module V1
    class AgentsController < BaseController
      SUMMARY_INCLUDES = { primary_assignment: { position: [ :role, { org_unit: :company } ] } }.freeze
      MAX_CHAIN = 12

      def index
        authorize Workforce::Agent
        page, per_page = page_params
        scope = filtered(policy_scope(Workforce::Agent))
        total = scope.count
        agents = scope.includes(SUMMARY_INCLUDES).order(:handle).offset((page - 1) * per_page).limit(per_page)

        render json: { data: agents.map { WorkforceSerializer.agent_summary(_1) }, meta: { page:, per_page:, total: } }
      end

      def show
        agent = policy_scope(Workforce::Agent).includes(SUMMARY_INCLUDES).find_by!(handle: params[:handle])
        authorize agent

        assignments = agent.assignments.includes(position: [ :role, { org_unit: :company }, { current_assignment: :agent },
                                                             { current_reporting_line: :manager_position } ])
                                       .order(started_at: :desc)
        position = agent.primary_assignment&.position
        render json: { data: WorkforceSerializer.agent_detail(
          agent, assignments:, reporting_chain: reporting_chain(position), capabilities: capabilities_for(position)
        ) }
      end

      private

      def filtered(scope)
        if params[:company].present? || params[:org_unit].present? || params[:role].present?
          positions = Workforce::Position.joins(:org_unit, :role)
          positions = positions.where(org_units: { company_id: Organizations::Company.where(enterprise: current_principal.enterprise, key: params[:company]).select(:id) }) if params[:company].present?
          positions = positions.where(org_units: { key: params[:org_unit] }) if params[:org_unit].present?
          positions = positions.where(roles: { key: params[:role] }) if params[:role].present?
          scope = scope.where(id: Workforce::PositionAssignment.current.where(primary: true, position_id: positions.select(:id)).select(:agent_id))
        end
        if params[:q].present?
          term = "%#{ActiveRecord::Base.sanitize_sql_like(params[:q].to_s.strip.first(100))}%"
          role_match = Workforce::PositionAssignment.current.where(primary: true)
                                                    .joins(position: :role)
                                                    .where("roles.title ILIKE :t OR positions.title ILIKE :t", t: term)
                                                    .select(:agent_id)
          scope = scope.where("agents.handle ILIKE :t OR agents.display_name ILIKE :t", t: term).or(scope.where(id: role_match))
        end
        scope
      end

      def reporting_chain(position)
        chain = []
        current = position
        while current && chain.size < MAX_CHAIN
          manager = current.current_reporting_line&.manager_position
          break unless manager

          chain << Workforce::Position.includes(current_assignment: :agent, current_reporting_line: :manager_position).find(manager.id)
          current = chain.last
        end
        chain
      end

      def capabilities_for(position)
        return [] unless position

        Capabilities::Capability.where(id: Capabilities::Ownership.current.where(org_unit_id: position.org_unit_id).select(:capability_id)).order(:name)
      end
    end
  end
end
