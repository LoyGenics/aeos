module Api
  module V1
    # Pending human actions for the signed-in principal (directive v5.1 §3):
    # what to do, the rule the performing endpoint enforces, evidence, and
    # whether this principal is eligible. Read-only; nothing is performed here.
    class ActionItemsController < BaseController
      def index
        authorize :action_item, :index?
        kinds = requested_kinds
        unless kinds
          return render_problem(:unprocessable_content, "invalid-parameters", "Unknown action item kind",
                                detail: "kind must be a comma-separated list of: #{::ActionItems::Catalog.kinds.join(', ')}")
        end

        groups = ::ActionItems::Catalog.collect(principal: current_principal, kinds:)
        render json: ActionItemsSerializer.index(groups, limit_per_kind: ::ActionItems::Catalog::LIMIT_PER_KIND)
      end

      private

      def requested_kinds
        return ::ActionItems::Catalog.kinds if params[:kind].blank?

        kinds = params[:kind].to_s.split(",").map(&:strip).compact_blank.uniq
        kinds if kinds.any? && (kinds - ::ActionItems::Catalog.kinds).empty?
      end
    end
  end
end
