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
        agents = scope.includes(SUMMARY_INCLUDES).order(:handle).offset((page - 1) * per_page).limit(per_page).to_a
        runs_by_agent = latest_runs_by_agent(agents.map(&:id))

        render json: { data: agents.map { WorkforceSerializer.agent_summary(_1, latest_run: runs_by_agent[_1.id]) }, meta: { page:, per_page:, total: } }
      end

      def show
        agent = policy_scope(Workforce::Agent).includes(SUMMARY_INCLUDES).find_by!(handle: params[:handle])
        authorize agent

        assignments = agent.assignments.includes(position: [ :role, { org_unit: :company }, { current_assignment: :agent },
                                                             { current_reporting_line: :manager_position } ])
                                       .order(started_at: :desc)
        position = agent.primary_assignment&.position
        latest_run = latest_runs_by_agent([ agent.id ])[agent.id]
        render json: { data: WorkforceSerializer.agent_detail(
          agent, assignments:, reporting_chain: reporting_chain(position), capabilities: capabilities_for(position), latest_run:
        ) }
      end

      # Verified contributions only (Workforce::PerformanceReport), counted in the
      # companies the principal can see.
      def performance
        agent = policy_scope(Workforce::Agent).find_by!(handle: params[:handle])
        authorize agent, :show?

        report = Workforce::PerformanceReport.for_agents(enterprise: current_principal.enterprise, agents: [ agent ],
                                                         company_ids: visibility.company_ids).fetch(agent.id)
        render json: { data: report.merge(agent: OrganizationSerializer.agent_ref(agent), data_origin: "production") }
      end

      # Agent Inspector (ADR-0014 §3): backend, model, tools, recorded usage and
      # served lessons of the agent's newest run in a company the principal can
      # see, read from agent_runs, usage_events and the run's execution metadata.
      # Without a run the state is no_activity_recorded; nothing is inferred.
      def latest_run
        agent = policy_scope(Workforce::Agent).find_by!(handle: params[:handle])
        authorize agent, :show?

        run = policy_scope(Execution::AgentRun).where(agent_id: agent.id).includes(:execution_backend, :work_order, :company).newest_first.first
        usage = run ? Finance::UsageEvent.where(enterprise_id: run.enterprise_id, agent_run_id: run.id).order(:occurred_at, :id).to_a : []
        lesson_ids = run ? OperationsSerializer.served_lesson_refs(run).map { _1["id"] } : []
        lessons = lesson_ids.any? ? policy_scope(::Experience::Lesson).where(id: lesson_ids).index_by(&:id) : {}
        render json: { data: OperationsSerializer.agent_latest_run(agent, run, usage:, visible_lessons: lessons) }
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

      def latest_runs_by_agent(agent_ids)
        return {} if agent_ids.empty?

        Execution::AgentRun.where(enterprise: current_principal.enterprise, agent_id: agent_ids)
                           .includes(:execution_backend, :work_order)
                           .order(created_at: :desc)
                           .each_with_object({}) do |run, acc|
          acc[run.agent_id] ||= run
        end
      end
    end
  end
end
