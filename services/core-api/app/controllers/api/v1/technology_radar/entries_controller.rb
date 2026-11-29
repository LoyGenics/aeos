module Api
  module V1
    module TechnologyRadar
      # Radar entries with their evidence, ring and freshness (ADR-0023).
      class EntriesController < BaseController
        def index
          authorize ::TechnologyRadar::Entry
          scope = policy_scope(::TechnologyRadar::Entry).includes(:company, :source, :advisories)
          scope = scope.current unless ActiveModel::Type::Boolean.new.cast(params[:include_retired])
          if params[:company].present?
            scope = scope.where(company_id: Organizations::Company.where(enterprise: current_principal.enterprise, key: params[:company]).select(:id))
          end
          scope = scope.where(repository_key: params[:repository_key]) if params[:repository_key].present?
          scope = scope.where(ring: params[:ring]) if ::TechnologyRadar::Entry::RINGS.include?(params[:ring])
          now = Time.current
          entries = scope.order(:ring, :ecosystem, :package_name, created_at: :desc).limit(500)
          render json: { data: entries.map { SchedulingSerializer.radar_entry(_1, now:) } }
        end
      end
    end
  end
end
