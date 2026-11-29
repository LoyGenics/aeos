module Api
  module V1
    # Explicit dependency edges of a Work Order (ADR-0025). Edges whose other
    # Work Order the principal cannot see are left out.
    class WorkOrderDependenciesController < BaseController
      EDGE_INCLUDES = [ { work_order: :company }, { depends_on: :company } ].freeze

      rescue_from WorkManagement::Dependencies::Error do |error|
        render_problem(:unprocessable_content, "work-order-dependency-rejected", "Dependency rejected", detail: error.message)
      end

      def index
        wo = find_work_order
        authorize wo, :show?
        visible = visibility.company_ids
        depends_on = WorkManagement::WorkOrderDependency.where(work_order_id: wo.id).includes(EDGE_INCLUDES).order(:created_at)
                                                        .select { visible.include?(_1.depends_on.company_id) }
        dependents = WorkManagement::WorkOrderDependency.where(depends_on_work_order_id: wo.id).includes(EDGE_INCLUDES).order(:created_at)
                                                        .select { visible.include?(_1.work_order.company_id) }
        render json: { data: { depends_on: depends_on.map { CustomerIntakeSerializer.dependency(_1) },
                               dependents: dependents.map { CustomerIntakeSerializer.dependency(_1) } } }
      end

      def create
        wo = find_work_order
        authorize wo, :transition?
        body = json_body
        depends_on = policy_scope(WorkManagement::WorkOrder).find_by(key: body["depends_on_key"].to_s)
        return render_problem(:unprocessable_content, "invalid-parameters", "Unknown depends_on_key") unless depends_on

        edge, created = WorkManagement::Dependencies.add!(work_order: wo, depends_on:, kind: body["kind"].presence || "blocks",
                                                          actor: current_actor, origin: "api", visible_company_ids: visibility.company_ids)
        render json: { data: CustomerIntakeSerializer.dependency(edge) }, status: created ? :created : :ok
      end

      private

      def find_work_order
        policy_scope(WorkManagement::WorkOrder).includes(:company).find_by!(key: params[:work_order_key])
      end
    end
  end
end
