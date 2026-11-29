module Api
  module V1
    module TechnologyRadar
      # Recorded radar scans and their reports (ADR-0023). Only workflow-worker
      # service principals record scans; people read them.
      class ScansController < BaseController
        INCLUDES = %i[company].freeze

        rescue_from ::TechnologyRadar::ScanRecorder::Error do |error|
          render_problem(:unprocessable_content, "radar-scan-rejected", "Radar scan rejected", detail: error.message)
        end

        def index
          authorize ::TechnologyRadar::Scan
          scope = policy_scope(::TechnologyRadar::Scan).includes(INCLUDES).newest_first
          if params[:company].present?
            scope = scope.where(company_id: Organizations::Company.where(enterprise: current_principal.enterprise, key: params[:company]).select(:id))
          end
          render json: { data: scope.limit(100).map { SchedulingSerializer.radar_scan(_1) } }
        end

        def show
          scan = policy_scope(::TechnologyRadar::Scan).includes(INCLUDES).find(params[:id])
          authorize scan
          render json: { data: SchedulingSerializer.radar_scan_detail(scan) }
        end

        def create
          authorize ::TechnologyRadar::Scan, :create?
          body = json_body
          company = Organizations::Company.find_by(enterprise: current_principal.enterprise, key: body["company_key"].to_s)
          return render_problem(:unprocessable_content, "invalid-parameters", "Unknown company_key '#{body['company_key']}'") unless company

          authorize ::TechnologyRadar::Scan.new(enterprise: current_principal.enterprise, company:), :create?
          unless body["scan"].is_a?(Hash)
            return render_problem(:unprocessable_content, "invalid-parameters", "scan must be an aeos.technology-radar-scan/v1 document")
          end

          result = ::TechnologyRadar::ScanRecorder.record!(company:, principal: current_principal, document: body["scan"], actor: current_actor)
          render json: { data: SchedulingSerializer.radar_scan_detail(result.scan) }, status: result.created ? :created : :ok
        end
      end
    end
  end
end
