module Api
  module V1
    # FinOps summary breakdowns, company budgets and budget alerts (ADR-0037).
    # Amounts are decimal strings in USD; a figure that cannot be bounded is null.
    module FinanceSerializer
      module_function

      def summary(data)
        data.merge(
          by_org_unit: data[:by_org_unit].map do |entry|
            entry.merge(org_unit: entry[:org_unit] && OrganizationSerializer.org_unit_ref(entry[:org_unit]),
                        company: entry[:org_unit] && OrganizationSerializer.company_ref(entry[:org_unit].company))
          end,
          by_agent: data[:by_agent].map { |entry| entry.merge(agent: entry[:agent] && OrganizationSerializer.agent_ref(entry[:agent])) }
        )
      end

      def budget_status(status)
        {
          company: OrganizationSerializer.company_ref(status.company),
          budget: status.budget && budget_version(status.budget),
          month_start: status.month_start.utc.iso8601,
          monthly_limit_usd: usd(status.monthly_limit_usd),
          recorded_known_usd: usd(status.recorded_known_usd),
          unknown_cost_run_count: status.unknown_cost_run_count,
          unknown_cost_charge_usd: usd(status.unknown_cost_charge_usd),
          recorded_usd: usd(status.recorded_usd),
          committed_usd: usd(status.committed_usd),
          open_request_count: status.open_request_count,
          exposure_usd: usd(status.exposure_usd),
          available_usd: usd(status.available_usd),
          percent_used: usd(status.percent_used),
          unbounded_reason: status.unbounded_reason
        }
      end

      def budget_detail(status, history:)
        budget_status(status).merge(history: history.map { budget_version(_1) })
      end

      def budget_version(budget)
        {
          id: budget.id,
          monthly_limit_usd: usd(budget.monthly_limit_usd),
          reason: budget.reason,
          set_by_principal_id: budget.set_by_principal_id,
          set_by_display_name: budget.set_by.display_name,
          created_at: budget.created_at.utc.iso8601
        }
      end

      def budget_alert(alert)
        {
          id: alert.id,
          kind: alert.kind,
          company: OrganizationSerializer.company_ref(alert.company),
          threshold_percent: alert.threshold_percent,
          period_start: alert.period_start&.utc&.iso8601,
          limit_usd: usd(alert.limit_usd),
          observed_usd: usd(alert.observed_usd),
          work_order_key: alert.work_order&.key,
          agent_run_id: alert.agent_run_id,
          schedule: alert.schedule && { id: alert.schedule.id, name: alert.schedule.name },
          message: alert.message,
          raised_at: alert.raised_at.utc.iso8601
        }
      end

      def usd(value) = Finance::CompanyBudgets.decimal(value)
    end
  end
end
