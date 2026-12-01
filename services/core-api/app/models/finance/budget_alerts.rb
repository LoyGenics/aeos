module Finance
  # Raises budget alerts (ADR-0037, requirement C-20.4-02). Alerts are records
  # in budget_alerts plus a `budget_alert.raised` event; nothing is sent to an
  # external alerting service. Each alert has a dedupe key, so evaluating again
  # (or concurrently) never raises the same alert twice:
  #
  # - company_budget_threshold: month-to-date recorded cost (unknown costs
  #   charged conservatively, Finance::CompanyBudgets) reached 80% / 100% of the
  #   current budget version, once per company, month, budget version and threshold.
  # - run_budget_exceeded: a completed run recorded more USD cost than its
  #   budget (execution metadata `budgets.cost_limit`), or its workflow ledger
  #   (ADR-0030 `enforcement.workflow_budget`) charged more than its limit.
  # - schedule_budget_exceeded: cost recorded on the Work Orders a schedule
  #   created in its current budget period exceeds the schedule budget.
  # - schedule_budget_exhausted: the dispatcher skipped an occurrence because
  #   it would exceed the schedule budget (once per schedule and period).
  #
  # Callers evaluate after their transaction commits, so of two concurrent
  # writers the later one sees both writes and no crossing is missed.
  module BudgetAlerts
    THRESHOLDS = [ 80, 100 ].freeze

    module_function

    def evaluate_company!(company:, actor:, now: Time.current)
      status = CompanyBudgets.status(company, now:)
      return [] unless status.enforced?

      budget = status.budget
      THRESHOLDS.filter_map do |percent|
        next unless status.threshold_reached?(percent)

        unknown = status.unknown_cost_run_count.positive? ? " (#{usd(status.unknown_cost_charge_usd)} of it charged conservatively for #{status.unknown_cost_run_count} run(s) whose cost was not measured)" : ""
        message =
          if status.recorded_usd.nil?
            "#{company.name} recorded #{usd(status.recorded_known_usd)} of measured cost since #{status.month_start.to_date.iso8601}, plus cost " \
              "that could not be measured or bounded (#{status.unbounded_reason}); the #{percent}% threshold of its " \
              "#{usd(budget.monthly_limit_usd)} monthly budget may have been passed."
          else
            "#{company.name} recorded #{usd(status.recorded_usd)} since #{status.month_start.to_date.iso8601}#{unknown}: " \
              "#{CompanyBudgets.decimal(status.percent_used)}% of its #{usd(budget.monthly_limit_usd)} monthly budget (#{percent}% threshold)."
          end
        raise_alert!(
          company:, kind: "company_budget_threshold", threshold_percent: percent, period_start: status.month_start, company_budget: budget,
          limit_usd: budget.monthly_limit_usd, observed_usd: status.recorded_usd || status.recorded_known_usd, actor:, now:,
          dedupe_key: "company:#{company.id}:#{status.month_start.strftime('%Y-%m')}:budget:#{budget.id}:#{percent}",
          message:
        )
      end
    end

    # After Execution::RunOrchestrator recorded a run's usage.
    def evaluate_run!(agent_run:, actor:, now: Time.current)
      alerts = [ run_alert!(agent_run, actor:, now:) ]
      alerts << schedule_exceeded_alert!(agent_run.work_order, actor:, now:)
      alerts.concat(evaluate_company!(company: agent_run.company, actor:, now:))
      alerts.compact
    end

    # The dispatcher refused an occurrence because the schedule budget is used up.
    def schedule_exhausted!(schedule:, committed:, spent:, actor:, now: Time.current)
      period_start = schedule.budget_period_start(now)
      raise_alert!(
        company: schedule.company, kind: "schedule_budget_exhausted", schedule:, period_start:, actor:, now:,
        limit_usd: schedule.budget_limit_usd, observed_usd: spent + committed,
        dedupe_key: "schedule:#{schedule.id}:exhausted:#{period_start.utc.iso8601}",
        message: "Schedule \"#{schedule.name}\" exhausted its #{usd(schedule.budget_limit_usd)} #{schedule.budget_period} budget: " \
                 "#{usd(spent)} committed, an occurrence would commit #{usd(committed)} more; occurrences are skipped until the next period."
      )
    end

    def run_alert!(agent_run, actor:, now:)
      meta = agent_run.execution_metadata || {}
      recorded = UsageEvent.external_only.where(enterprise_id: agent_run.enterprise_id, agent_run_id: agent_run.id, kind: "cost",
                                                measurement: CompanyBudgets::KNOWN_MEASUREMENTS, currency: "USD").sum(:amount)
      over =
        if (ledger = workflow_ledger(meta)) && ledger[:charged] > ledger[:limit]
          { limit: ledger[:limit], observed: ledger[:charged],
            detail: "its workflow budget ledger charged #{usd(ledger[:charged])} against the #{usd(ledger[:limit])} Work Order budget" }
        elsif (limit = usd_decimal(meta.dig("budgets", "cost_limit"), meta.dig("budgets", "currency"))) && recorded > limit
          { limit:, observed: recorded, detail: "it recorded #{usd(recorded)} against its #{usd(limit)} run budget" }
        end
      return nil unless over

      raise_alert!(
        company: agent_run.company, kind: "run_budget_exceeded", agent_run:, work_order: agent_run.work_order,
        limit_usd: over[:limit], observed_usd: over[:observed], dedupe_key: "run:#{agent_run.id}", actor:, now:,
        message: "Run #{agent_run.id} of #{agent_run.work_order.key} (#{agent_run.agent.handle}) exceeded its budget: #{over[:detail]}."
      )
    end

    def schedule_exceeded_alert!(work_order, actor:, now:)
      occurrence = Scheduling::Occurrence.find_by(enterprise_id: work_order.enterprise_id, work_order_id: work_order.id)
      return nil unless occurrence

      schedule = occurrence.schedule
      period_start = schedule.budget_period_start(now)
      work_order_ids = Scheduling::Occurrence.where(schedule_id: schedule.id).where.not(work_order_id: nil).select(:work_order_id)
      recorded = UsageEvent.external_only.where(enterprise_id: schedule.enterprise_id, work_order_id: work_order_ids, kind: "cost",
                                                measurement: CompanyBudgets::KNOWN_MEASUREMENTS, currency: "USD")
                           .where(occurred_at: period_start..).sum(:amount)
      return nil unless recorded > schedule.budget_limit_usd

      raise_alert!(
        company: schedule.company, kind: "schedule_budget_exceeded", schedule:, work_order:, period_start:, actor:, now:,
        limit_usd: schedule.budget_limit_usd, observed_usd: recorded,
        dedupe_key: "schedule:#{schedule.id}:exceeded:#{period_start.utc.iso8601}",
        message: "Work Orders of schedule \"#{schedule.name}\" recorded #{usd(recorded)} this #{schedule.budget_period}, " \
                 "more than its #{usd(schedule.budget_limit_usd)} budget."
      )
    end

    def raise_alert!(company:, kind:, dedupe_key:, limit_usd:, observed_usd:, message:, actor:, now:, **refs)
      return nil if BudgetAlert.exists?(enterprise_id: company.enterprise_id, dedupe_key:)

      BudgetAlert.transaction(requires_new: true) do
        alert = BudgetAlert.create!(enterprise_id: company.enterprise_id, company:, kind:, dedupe_key:, limit_usd:, observed_usd:,
                                    message: message.first(2000), raised_at: now, **refs)
        Governance::Events.publish!(event_type: "budget_alert.raised", enterprise: company.enterprise, subject: alert, company_id: company.id,
                                    work_order_id: alert.work_order_id, actor:, occurred_at: now, data: event_data(alert))
        alert
      end
    rescue ActiveRecord::RecordNotUnique
      nil
    end

    def event_data(alert)
      {
        alert_id: alert.id, kind: alert.kind, company_id: alert.company_id, threshold_percent: alert.threshold_percent,
        period_start: alert.period_start&.utc&.iso8601, limit_usd: CompanyBudgets.decimal(alert.limit_usd),
        observed_usd: CompanyBudgets.decimal(alert.observed_usd), company_budget_id: alert.company_budget_id,
        work_order_id: alert.work_order_id, agent_run_id: alert.agent_run_id, schedule_id: alert.schedule_id, message: alert.message
      }
    end

    def workflow_ledger(meta)
      ledger = meta.dig("enforcement", "workflow_budget")
      return nil unless ledger.is_a?(Hash)

      limit = usd_decimal(ledger.dig("limits", "cost_limit"), ledger.dig("limits", "currency"))
      charged = usd_decimal(ledger.dig("totals", "charged_cost"), "USD")
      limit && charged && { limit:, charged: }
    end

    def usd_decimal(value, currency)
      return nil unless currency == "USD" && value.is_a?(String)

      BigDecimal(value)
    rescue ArgumentError
      nil
    end

    def usd(value) = CompanyBudgets.usd(value)

    private_class_method :run_alert!, :schedule_exceeded_alert!, :raise_alert!, :event_data, :workflow_ledger, :usd_decimal, :usd
  end
end
