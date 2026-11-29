module Api
  module V1
    class FinopsController < BaseController
      def summary
        authorize Finance::UsageEvent, :index?
        data = Finance::CostSummary.call(
          enterprise: current_principal.enterprise,
          company_ids: visibility.company_ids,
          company_key: params[:company],
          work_order_key: params[:work_order_key]
        )
        render json: { data: }
      end
    end
  end
end
