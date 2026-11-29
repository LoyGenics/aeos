module Api
  module V1
    module Evolution
      class CapabilityGapsController < BaseController
        def index
          authorize ::Evolution::CapabilityGapDetector, :index?, policy_class: ::Evolution::CapabilityGapPolicy

          company_ids = visibility.company_ids
          if params[:company].present?
            company_ids = Organizations::Company.where(enterprise: current_principal.enterprise, id: company_ids, key: params[:company]).pluck(:id)
          end
          report = ::Evolution::CapabilityGapDetector.call(enterprise: current_principal.enterprise, company_ids:)
          render json: { data: report[:gaps], meta: report[:meta] }
        end
      end
    end
  end
end
