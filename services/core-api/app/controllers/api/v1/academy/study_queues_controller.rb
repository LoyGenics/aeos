module Api
  module V1
    module Academy
      # Study queues per agent role, derived on read from capability gaps,
      # radar changes and brief targets (ADR-0028).
      class StudyQueuesController < BaseController
        def index
          authorize ::Academy::Brief, :index?
          company_ids = visibility.company_ids
          if params[:company].present?
            company_ids = Organizations::Company.where(enterprise: current_principal.enterprise, id: company_ids, key: params[:company]).pluck(:id)
          end
          render json: ::Academy::StudyQueue.call(enterprise: current_principal.enterprise, company_ids:)
        end
      end
    end
  end
end
