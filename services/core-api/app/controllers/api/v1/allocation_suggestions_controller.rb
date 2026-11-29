module Api
  module V1
    # Who could do work needing these capabilities, ranked by in-house fit and
    # current workload (ADR-0025). Advice only; nothing is assigned.
    class AllocationSuggestionsController < BaseController
      def index
        authorize Capabilities::Capability, :index?
        raw = params[:capabilities]
        keys = (raw.is_a?(Array) ? raw : raw.to_s.split(",")).map { _1.to_s.strip }.reject(&:blank?).uniq
        return render_problem(:unprocessable_content, "invalid-parameters", "capabilities query parameter is required") if keys.empty?

        company = nil
        if params[:company].present?
          company = visibility.companies.find_by(key: params[:company].to_s)
          return render_problem(:unprocessable_content, "invalid-parameters", "Unknown company") unless company
        end

        result = WorkManagement::AllocationAdvisor.suggest(enterprise: current_principal.enterprise, capability_keys: keys,
                                                           visible_company_ids: visibility.company_ids, company:)
        render json: { data: result }
      end
    end
  end
end
