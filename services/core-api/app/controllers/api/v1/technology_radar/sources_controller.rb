module Api
  module V1
    module TechnologyRadar
      # The authorized source registry: the only endpoints a radar scan may fetch (ADR-0023).
      class SourcesController < BaseController
        INCLUDES = %i[company authorized_by].freeze

        rescue_from ::TechnologyRadar::Sources::Error do |error|
          render_problem(:unprocessable_content, "radar-source-error", "Radar source change rejected", detail: error.message)
        end

        def index
          authorize ::TechnologyRadar::Source
          scope = policy_scope(::TechnologyRadar::Source).includes(INCLUDES).active_first
          scope = scope.where(company_id: company_ids_for(params[:company])) if params[:company].present?
          render json: { data: scope.limit(200).map { SchedulingSerializer.radar_source(_1) } }
        end

        def create
          authorize ::TechnologyRadar::Source, :create?
          body = json_body
          company = Organizations::Company.find_by(enterprise: current_principal.enterprise, key: body["company_key"].to_s)
          return render_problem(:unprocessable_content, "invalid-parameters", "Unknown company_key '#{body['company_key']}'") unless company

          authorize ::TechnologyRadar::Source.new(enterprise: current_principal.enterprise, company:), :create?
          source = ::TechnologyRadar::Sources.authorize!(company:, principal: current_principal, attributes: body, actor: current_actor)
          render json: { data: SchedulingSerializer.radar_source(source) }, status: :created
        end

        def retire
          source = policy_scope(::TechnologyRadar::Source).includes(INCLUDES).find(params[:id])
          authorize source, :retire?
          render json: { data: SchedulingSerializer.radar_source(::TechnologyRadar::Sources.retire!(source:, principal: current_principal, actor: current_actor)) }
        end

        private

        def company_ids_for(key)
          Organizations::Company.where(enterprise: current_principal.enterprise, key:).select(:id)
        end
      end
    end
  end
end
