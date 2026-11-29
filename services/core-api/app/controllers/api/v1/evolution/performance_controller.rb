module Api
  module V1
    module Evolution
      # Verified contributions of agents that have recorded runs in the visible
      # companies. Listed by handle: agents are never ranked by a combined score.
      class PerformanceController < BaseController
        MAX_AGENTS = 200

        def index
          authorize Workforce::Agent, :index?

          company_ids = visibility.company_ids
          if params[:company].present?
            company_ids = Organizations::Company.where(enterprise: current_principal.enterprise, id: company_ids, key: params[:company]).pluck(:id)
          end
          contributors = Execution::AgentRun.where(enterprise: current_principal.enterprise, company_id: company_ids).select(:agent_id)
          agents = policy_scope(Workforce::Agent).where(id: contributors).includes(AgentsController::SUMMARY_INCLUDES)
                                                 .order(:handle).limit(MAX_AGENTS).to_a
          reports = Workforce::PerformanceReport.for_agents(enterprise: current_principal.enterprise, agents:, company_ids:)

          render json: {
            data: agents.map { { agent: WorkforceSerializer.agent_summary(_1), performance: reports.fetch(_1.id) } },
            meta: { agent_count: agents.size, data_origin: "production", ranking: "none" }
          }
        end
      end
    end
  end
end
