module Api
  module V1
    module TechnologyRadar
      # Security advisories recorded from authorized advisory sources (ADR-0028).
      class AdvisoriesController < BaseController
        def index
          authorize ::TechnologyRadar::Advisory
          scope = policy_scope(::TechnologyRadar::Advisory).includes(:company, :source)
          scope = scope.current unless ActiveModel::Type::Boolean.new.cast(params[:include_retired])
          if params[:company].present?
            scope = scope.where(company_id: Organizations::Company.where(enterprise: current_principal.enterprise, key: params[:company]).select(:id))
          end
          scope = scope.where(repository_key: params[:repository_key]) if params[:repository_key].present?
          scope = scope.where(severity: params[:severity]) if ::TechnologyRadar::AdvisoryEvaluation::SEVERITIES.include?(params[:severity])
          now = Time.current
          render json: { data: scope.most_severe_first.limit(500).map { SchedulingSerializer.radar_advisory(_1, now:) } }
        end
      end
    end
  end
end
