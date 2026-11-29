module Api
  module V1
    class ApprovalsController < BaseController
      rescue_from Governance::ApprovalResolver::Error do |error|
        render_problem(:unprocessable_content, "approval-resolution-failed", "Approval cannot be resolved", detail: error.message)
      end

      def index
        authorize Governance::Approval
        scope = policy_scope(Governance::Approval).includes(:work_order).newest_first
        scope = scope.where(status: params[:status]) if params[:status].present?
        if params[:work_order_key].present?
          wo_ids = WorkManagement::WorkOrder.where(enterprise: current_principal.enterprise, key: params[:work_order_key]).select(:id)
          scope = scope.where(work_order_id: wo_ids)
        end

        render json: { data: scope.map { OperationsSerializer.approval(_1) } }
      end

      def resolve
        approval = policy_scope(Governance::Approval).includes(:work_order).find(params[:id])
        authorize approval, :resolve?

        body = json_body
        status = body["status"].to_s.strip
        if status.blank?
          return render_problem(:unprocessable_content, "invalid-parameters", "status is required")
        end

        resolved = Governance::Approval.transaction do
          Governance::ApprovalResolver.resolve!(
            approval:,
            status:,
            principal: current_principal,
            resolution_note: body["resolution_note"]
          ).tap do |result|
            WorkManagement::Lifecycle.advance_after_approval!(approval: result, actor: Governance::Actor.for_principal(current_principal))
          end
        end
        render json: { data: OperationsSerializer.approval(resolved) }
      end
    end
  end
end
