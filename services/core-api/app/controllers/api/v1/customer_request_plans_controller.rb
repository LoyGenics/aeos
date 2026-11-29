module Api
  module V1
    # Plan versions of a customer request (ADR-0025): people and analysis agents
    # submit drafts; a different person approves or rejects them.
    class CustomerRequestPlansController < BaseController
      PLAN_FIELDS = %w[summary items revision_reason trigger_work_order_key].freeze

      rescue_from CustomerIntake::Planning::Error, WorkManagement::Lifecycle::TransitionError, CustomerIntake::Lifecycle::Error do |error|
        render_problem(:unprocessable_content, "customer-request-plan-rejected", "Plan rejected", detail: error.message)
      end
      rescue_from CustomerIntake::Planning::NotPermitted do |error|
        render_problem(:forbidden, "forbidden", "You are not permitted to perform this action", detail: error.message)
      end

      def create
        req = find_request
        authorize req, :contribute?
        plan = CustomerIntake::Planning.submit!(request: req, principal: current_principal, document: json_body.slice(*PLAN_FIELDS),
                                                actor: current_actor)
        render json: { data: serialize(plan) }, status: :created
      end

      def decision
        req = find_request
        authorize req, :decide?
        plan = req.plans.find_by!(version: Integer(params[:version], exception: false))
        body = json_body
        CustomerIntake::Planning.decide!(plan:, principal: current_principal, decision: body["decision"], note: body["note"], actor: current_actor)
        render json: { data: serialize(plan.reload) }
      end

      private

      def find_request
        policy_scope(CustomerIntake::CustomerRequest).find_by!(key: params[:customer_request_key])
      end

      def serialize(plan)
        keys = WorkManagement::WorkOrder.where(id: plan.work_order_map.values).pluck(:id, :key).to_h
        CustomerIntakeSerializer.plan(plan, work_order_keys: keys)
      end
    end
  end
end
