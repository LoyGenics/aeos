module Api
  module V1
    # FinOps: usage and cost summary with department and agent breakdowns,
    # company monthly budgets and budget alerts (ADR-0037).
    class FinopsController < BaseController
      ALERT_INCLUDES = %i[company work_order schedule].freeze

      rescue_from Finance::CompanyBudgets::Error do |error|
        render_problem(:unprocessable_content, "invalid-parameters", "Invalid company budget", detail: error.message)
      end

      def summary
        authorize Finance::UsageEvent, :index?
        data = Finance::CostSummary.call(
          enterprise: current_principal.enterprise,
          company_ids: visibility.company_ids,
          company_key: params[:company],
          work_order_key: params[:work_order_key],
          agent_scope: policy_scope(Workforce::Agent)
        )
        render json: { data: FinanceSerializer.summary(data) }
      end

      def company_budgets
        authorize Finance::CompanyBudget, :index?
        companies = visibility.companies.order(:kind, :number, :key)
        companies = companies.where(key: params[:company]) if params[:company].present?
        render json: { data: companies.map { FinanceSerializer.budget_status(Finance::CompanyBudgets.status(_1)) } }
      end

      def company_budget
        company = find_company
        authorize Finance::CompanyBudget.new(enterprise: current_principal.enterprise, company:), :show?
        render json: { data: budget_detail(company) }
      end

      def set_company_budget
        company = find_company
        authorize Finance::CompanyBudget.new(enterprise: current_principal.enterprise, company:), :create?

        body = json_body
        unless body.key?("monthly_limit_usd")
          return render_problem(:unprocessable_content, "invalid-parameters", "Invalid company budget",
                                detail: "monthly_limit_usd is required (a decimal string in USD, or null to clear the budget)")
        end

        Finance::CompanyBudgets.set!(company:, monthly_limit_usd: body["monthly_limit_usd"], reason: body["reason"],
                                     principal: current_principal, actor: current_actor)
        render json: { data: budget_detail(company) }, status: :created
      end

      def budget_alerts
        authorize Finance::BudgetAlert, :index?
        scope = policy_scope(Finance::BudgetAlert).includes(ALERT_INCLUDES).newest_first
        if params[:company].present?
          scope = scope.where(company_id: Organizations::Company.where(enterprise: current_principal.enterprise, key: params[:company]).select(:id))
        end
        scope = scope.where(kind: params[:kind]) if params[:kind].present?
        render json: { data: scope.limit(200).map { FinanceSerializer.budget_alert(_1) } }
      end

      private

      def find_company
        visibility.companies.find_by!(key: params[:company_key])
      end

      def budget_detail(company)
        history = Finance::CompanyBudget.where(enterprise: current_principal.enterprise, company:).includes(:set_by).newest_first.limit(100)
        FinanceSerializer.budget_detail(Finance::CompanyBudgets.status(company), history:)
      end
    end
  end
end
