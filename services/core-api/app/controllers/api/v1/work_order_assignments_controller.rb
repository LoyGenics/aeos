module Api
  module V1
    # Sets the responsible org unit and agent of a Work Order (ADR-0025), for
    # example from an allocation suggestion.
    class WorkOrderAssignmentsController < BaseController
      SUMMARY_INCLUDES = %i[company requesting_company responsible_org_unit responsible_agent].freeze

      rescue_from WorkManagement::Assignments::Error do |error|
        render_problem(:unprocessable_content, "work-order-assignment-rejected", "Assignment rejected", detail: error.message)
      end

      def create
        wo = policy_scope(WorkManagement::WorkOrder).includes(SUMMARY_INCLUDES).find_by!(key: params[:work_order_key])
        authorize wo, :transition?
        body = json_body
        enterprise = current_principal.enterprise

        org_unit = nil
        if body["responsible_org_unit_key"].present?
          org_unit = Organizations::OrgUnit.current.find_by(enterprise:, key: body["responsible_org_unit_key"])
          return render_problem(:unprocessable_content, "invalid-parameters", "Unknown responsible_org_unit_key") unless org_unit
        end
        agent = nil
        if body["responsible_agent_handle"].present?
          # Agents the principal cannot see are unknown here (ADR-0004).
          agent = policy_scope(Workforce::Agent).find_by(enterprise:, handle: body["responsible_agent_handle"])
          return render_problem(:unprocessable_content, "invalid-parameters", "Unknown responsible_agent_handle") unless agent
        end

        updated = WorkManagement::Assignments.assign!(work_order: wo, org_unit:, agent:, actor: current_actor)
        render json: { data: OperationsSerializer.work_order_summary(updated) }
      end
    end
  end
end
