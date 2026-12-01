module Finance
  # Company monthly budgets (ADR-0037, requirement M-10.4-01).
  #
  # - A budget is a USD limit per calendar month in UTC. Only a person sets it
  #   (Finance::CompanyBudgetPolicy: human enterprise admins); every change is a
  #   new append-only row, audited and published as `company_budget.changed`.
  # - Exposure = month-to-date recorded cost + the USD limits of execution
  #   requests still in flight. Recorded cost is every external `cost` usage
  #   event in USD (actual, estimated and allocated_subscription, as the ADR-0030
  #   workflow ledger charges them). A cost nobody measured (measurement
  #   `unknown`, or not in USD) is charged conservatively, as ADR-0030 does: each
  #   run with such a cost is charged its Work Order's USD limit, the most its
  #   workflow could spend; without that limit the exposure is unbounded.
  # - Accepting an execution request reserves its Work Order's USD limit. It is
  #   refused when exposure + that limit would exceed the budget. The company
  #   row is locked (FOR NO KEY UPDATE) first, so concurrent acceptances and
  #   budget changes for one company are serialized and cannot both pass.
  module CompanyBudgets
    class Error < StandardError; end
    # Raised when a company budget refuses work; carries the status it judged.
    class Exceeded < Error
      attr_reader :status

      def initialize(message, status: nil)
        super(message)
        @status = status
      end
    end

    KNOWN_MEASUREMENTS = %w[actual estimated allocated_subscription].freeze
    # A started request still commits its limit while its Work Order is in one of these states.
    IN_FLIGHT_WORK_ORDER_STATES = %w[approved queued running].freeze
    ACTIVE_REQUEST_STATUSES = %w[queued claimed].freeze
    LIMIT_FORMAT = /\A(0|[1-9][0-9]{0,9})(\.[0-9]{1,2})?\z/

    Status = Data.define(
      :company, :budget, :month_start, :recorded_known_usd, :unknown_cost_run_count, :unknown_cost_charge_usd,
      :recorded_usd, :committed_usd, :open_request_count, :exposure_usd, :unbounded_reason
    ) do
      def monthly_limit_usd = budget&.monthly_limit_usd
      def enforced? = !monthly_limit_usd.nil?

      def available_usd
        return nil unless enforced? && exposure_usd

        monthly_limit_usd - exposure_usd
      end

      # Month-to-date recorded cost as a share of the limit (nil without a limit or when unbounded).
      def percent_used
        return nil unless enforced? && recorded_usd
        return (recorded_usd.positive? ? BigDecimal("100") : BigDecimal("0")) if monthly_limit_usd.zero?

        (recorded_usd * 100 / monthly_limit_usd).round(2)
      end

      # An unbounded month (a cost that was not measured and has no Work Order limit
      # to charge) may already be past any threshold: it alerts rather than stays
      # silent (QA4-CP-2).
      def threshold_reached?(percent)
        return false unless enforced?
        return true if recorded_usd.nil?
        return false unless recorded_usd.positive?

        recorded_usd * 100 >= monthly_limit_usd * percent
      end
    end

    module_function

    def month_start(now = Time.current)
      now.utc.beginning_of_month
    end

    def current(company)
      CompanyBudget.where(enterprise_id: company.enterprise_id, company_id: company.id).newest_first.first
    end

    # The USD amount a Work Order may spend under the ADR-0030 workflow ledger, or
    # nil when it has no USD limit (another currency, none, or unparseable).
    def work_order_usd_limit(work_order)
      budget = work_order.budget.is_a?(Hash) ? work_order.budget : {}
      return nil unless budget.fetch("currency", "USD").to_s == "USD"

      raw = budget["limit"]
      return nil if raw.nil? || raw.to_s.strip.empty?

      value = BigDecimal(raw.to_s)
      value.negative? ? nil : value
    rescue ArgumentError, TypeError
      nil
    end

    def set!(company:, monthly_limit_usd:, reason:, principal:, actor:, now: Time.current)
      raise Error, "only a person can set a company budget" unless principal.human?

      limit = parse_limit(monthly_limit_usd)
      reason = reason.to_s.strip
      raise Error, "reason is required (at most 2000 characters)" if reason.empty? || reason.length > 2000

      budget = CompanyBudget.transaction do
        lock_company!(company)
        previous = current(company)
        row = CompanyBudget.create!(enterprise_id: company.enterprise_id, company:, monthly_limit_usd: limit, set_by: principal,
                                    reason:, created_at: now)
        data = { company_id: company.id, company_budget_id: row.id, monthly_limit_usd: decimal(limit),
                 previous_monthly_limit_usd: decimal(previous&.monthly_limit_usd), set_by_principal_id: principal.id, reason: }
        Governance::AuditEvent.record!(enterprise: company.enterprise, action: "company_budget.changed", actor:, subject: row,
                                       subject_key: company.key, data:, occurred_at: now)
        Governance::Events.publish!(event_type: "company_budget.changed", enterprise: company.enterprise, subject: row,
                                    company_id: company.id, actor:, occurred_at: now, data:)
        row
      end
      # A lower limit can put month-to-date cost over a threshold at once. The
      # budget version is already recorded; a failed evaluation is reported, not raised.
      ActiveRecord.after_all_transactions_commit do
        BudgetAlerts.evaluate_company!(company:, actor:, now:)
      rescue StandardError => error
        Rails.error.report(error, handled: true, context: { company_id: company.id, operation: "budget_alerts" })
      end
      budget
    end

    # Month-to-date status of one company. `excluding_work_order_id` leaves out
    # the requests of a Work Order about to get a new one (it supersedes them).
    def status(company, now: Time.current, budget: :load, excluding_work_order_id: nil)
      budget = current(company) if budget == :load
      start = month_start(now)
      recorded = recorded_cost(company, start, start.next_month)
      committed = open_commitments(company, excluding_work_order_id:)
      unbounded = recorded[:unbounded_reason] || committed[:unbounded_reason]
      recorded_total = recorded[:unknown_charge] && (recorded[:known] + recorded[:unknown_charge])
      exposure = recorded_total && committed[:total] && (recorded_total + committed[:total])
      Status.new(company:, budget:, month_start: start, recorded_known_usd: recorded[:known],
                 unknown_cost_run_count: recorded[:unknown_runs], unknown_cost_charge_usd: recorded[:unknown_charge],
                 recorded_usd: recorded_total, committed_usd: committed[:total], open_request_count: committed[:count],
                 exposure_usd: exposure, unbounded_reason: unbounded)
    end

    # Reserves a Work Order's USD limit against its company's budget. Must run
    # inside the caller's transaction (the lock is held until it commits).
    # Returns the committed amount (nil when the Work Order has no USD limit and
    # the company has no budget); raises Exceeded when the budget refuses it.
    def reserve!(work_order:, now: Time.current)
      raise Error, "reserve! must run inside a transaction" unless ActiveRecord::Base.connection.transaction_open?

      company = work_order.company
      limit = work_order_usd_limit(work_order)
      lock_company!(company)
      budget = current(company)
      return limit unless budget&.monthly_limit_usd

      if limit.nil?
        raise Exceeded, "#{company.name} has a monthly budget of #{usd(budget.monthly_limit_usd)}; #{work_order.key} has no USD budget limit, " \
                        "so what it may spend cannot be reserved"
      end

      checked = status(company, now:, budget:, excluding_work_order_id: work_order.id)
      if checked.exposure_usd.nil?
        raise Exceeded.new("#{company.name}'s spending this month cannot be bounded: #{checked.unbounded_reason}", status: checked)
      end
      if checked.exposure_usd + limit > budget.monthly_limit_usd
        raise Exceeded.new(
          "#{work_order.key} would exceed #{company.name}'s monthly budget: #{usd(checked.recorded_usd)} recorded since " \
          "#{checked.month_start.to_date.iso8601} + #{usd(checked.committed_usd)} committed to #{checked.open_request_count} execution(s) " \
          "in flight + #{usd(limit)} for this Work Order > #{usd(budget.monthly_limit_usd)}",
          status: checked
        )
      end
      limit
    end

    # Read-only check for work that does not spend yet (a scheduled Work Order):
    # the refusal message, or nil when `amount` still fits.
    def refusal_for(company:, amount:, now: Time.current)
      budget = current(company)
      return nil unless budget&.monthly_limit_usd

      checked = status(company, now:, budget:)
      return "#{company.name}'s spending this month cannot be bounded: #{checked.unbounded_reason}" if checked.exposure_usd.nil?
      return nil if checked.exposure_usd + amount <= budget.monthly_limit_usd

      "Company budget exhausted: #{usd(checked.exposure_usd)} of #{usd(budget.monthly_limit_usd)} recorded or committed this month; " \
        "#{usd(amount)} more would exceed it."
    end

    def recorded_cost(company, from, to)
      events = UsageEvent.external_only.where(enterprise_id: company.enterprise_id, company_id: company.id, kind: "cost", occurred_at: from...to)
      known = events.where(measurement: KNOWN_MEASUREMENTS, currency: "USD").sum(:amount)
      unmeasured = events.where.not(measurement: KNOWN_MEASUREMENTS).or(events.where(currency: nil)).or(events.where.not(currency: "USD"))
                         .pluck(:id, :agent_run_id, :work_order_id)
      groups = unmeasured.group_by { |id, run_id, _| run_id || id }.values.map(&:first)
      limits = work_order_limits(groups.filter_map(&:last).uniq)
      charge = BigDecimal("0")
      groups.each do |id, _, work_order_id|
        limit = work_order_id && limits[work_order_id]
        unless limit
          return { known:, unknown_runs: groups.size, unknown_charge: nil,
                   unbounded_reason: "usage event #{id} recorded a cost nobody measured, and its Work Order has no USD limit to charge instead" }
        end

        charge += limit
      end
      { known:, unknown_runs: groups.size, unknown_charge: charge, unbounded_reason: nil }
    end

    def open_commitments(company, excluding_work_order_id: nil)
      requests = Execution::ExecutionRequest.where(enterprise_id: company.enterprise_id, company_id: company.id,
                                                   status: ACTIVE_REQUEST_STATUSES + %w[started])
      requests = requests.where.not(work_order_id: excluding_work_order_id) if excluding_work_order_id
      latest = requests.includes(:work_order).to_a.group_by(&:work_order_id).values.map { _1.max_by { |r| [ r.created_at, r.id ] } }
      open = latest.select { ACTIVE_REQUEST_STATUSES.include?(_1.status) || IN_FLIGHT_WORK_ORDER_STATES.include?(_1.work_order.state) }
      total = BigDecimal("0")
      open.each do |request|
        amount = request.budget_committed_usd || work_order_usd_limit(request.work_order)
        unless amount
          return { total: nil, count: open.size,
                   unbounded_reason: "execution request #{request.id} (#{request.work_order.key}) is in flight without a USD budget limit" }
        end

        total += amount
      end
      { total:, count: open.size, unbounded_reason: nil }
    end

    def work_order_limits(ids)
      return {} if ids.empty?

      WorkManagement::WorkOrder.where(id: ids).to_a.to_h { [ _1.id, work_order_usd_limit(_1) ] }
    end

    def lock_company!(company)
      Organizations::Company.lock("FOR NO KEY UPDATE").where(enterprise_id: company.enterprise_id, id: company.id).pick(:id)
    end

    def parse_limit(value)
      return nil if value.nil?
      raise Error, "monthly_limit_usd must be a decimal string in USD with at most two decimals, or null" unless value.is_a?(String) && value.match?(LIMIT_FORMAT)

      BigDecimal(value)
    end

    def decimal(value)
      return nil if value.nil?

      str = value.to_s("F")
      str.sub(/(\.[0-9]*[1-9])0+\z/, '\1').sub(/\.0+\z/, "")
    end

    def usd(value)
      return "an unbounded amount" if value.nil?

      whole, fraction = value.round(2).to_s("F").split(".")
      "#{whole}.#{fraction.to_s.ljust(2, '0')} USD"
    end

    private_class_method :recorded_cost, :open_commitments, :work_order_limits, :lock_company!, :parse_limit
  end
end
