module Api
  module V1
    class WorldController < BaseController
      def scene
        authorize :world, :show?
        level = params[:level].presence || "enterprise_world"
        scene_doc = World::ProjectionBuilder.build_scene(
          enterprise: current_principal.enterprise,
          level:,
          visible_company_ids: visibility.company_ids,
          company_key: params[:company_key].presence,
          org_unit_key: params[:org_unit_key].presence
        )
        render json: { data: scene_doc }
      rescue ArgumentError => error
        render_problem(:unprocessable_content, "invalid-parameters", "Invalid scene parameters", detail: error.message)
      end

      def projection
        authorize :world, :show?
        threshold =
          if params[:staleness_threshold_seconds].present?
            Integer(params[:staleness_threshold_seconds], 10)
          else
            120
          end
        if threshold < 5
          return render_problem(:unprocessable_content, "invalid-parameters", "staleness_threshold_seconds must be at least 5")
        end

        projection_doc = World::ProjectionBuilder.build_projection(
          enterprise: current_principal.enterprise,
          visible_company_ids: visibility.company_ids,
          staleness_threshold_seconds: threshold
        )
        render json: { data: projection_doc }
      rescue ArgumentError
        render_problem(:unprocessable_content, "invalid-parameters", "staleness_threshold_seconds must be an integer")
      end
    end
  end
end
