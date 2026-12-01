require "test_helper"

module Finance
  # QA4-CP (independent AI code review, adversarial): company budget alerts and
  # enforcement (ADR-0037). Each test asserts the ADR's claim; a failure
  # documents a defect. No product code is changed here.
  class Qa4CpBudgetTest < ActiveSupport::TestCase
    T0 = Time.utc(2026, 12, 10, 12, 0, 0)

    setup do
      travel_to T0
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @actor = Governance::Actor.for_principal(@admin)
    end

    teardown { travel_back }

    def record_cost(amount, measurement: "actual")
      UsageEvent.create!(enterprise: @enterprise, company: @software, kind: "cost", unit: "USD", currency: "USD",
                         amount: measurement == "unknown" ? nil : BigDecimal(amount.to_s), measurement:,
                         source: "provider_telemetry", phase: "inference", occurred_at: T0 - 1.hour)
    end

    # ADR-0037 §3: a company_budget_threshold alert is raised when "recorded
    # month-to-date cost ≥ 80% / ≥ 100% of the current budget version", with
    # unknown cost charged conservatively (ADR-0030). Here measured cost alone
    # is 150% of the budget; one extra cost nobody measured (no Work Order, so
    # no limit to charge) makes the month "unbounded". The status then has no
    # recorded_usd and threshold_reached? answers false: the conservative rule
    # suppresses the alert instead of raising it.
    test "QA4-CP-2 measured cost over 100% still raises the threshold alerts when an unmeasured cost makes the month unbounded" do
      CompanyBudgets.set!(company: @software, monthly_limit_usd: "100", reason: "Plan", principal: @admin, actor: @actor)
      record_cost("150")
      assert_equal [ 80, 100 ], BudgetAlerts.evaluate_company!(company: @software, actor: @actor).map(&:threshold_percent),
                   "precondition: measured cost alone crosses both thresholds"

      # Same measured cost in a fresh month, plus one cost nobody measured.
      travel_to T0.next_month
      record_cost_at = T0.next_month - 1.hour
      UsageEvent.create!(enterprise: @enterprise, company: @software, kind: "cost", unit: "USD", currency: "USD", amount: BigDecimal("150"),
                         measurement: "actual", source: "provider_telemetry", phase: "inference", occurred_at: record_cost_at)
      UsageEvent.create!(enterprise: @enterprise, company: @software, kind: "cost", unit: "USD", currency: nil, amount: nil,
                         measurement: "unknown", source: "provider_telemetry", phase: "inference", occurred_at: record_cost_at)
      status = CompanyBudgets.status(@software)
      assert_equal BigDecimal("150"), status.recorded_known_usd
      assert status.unbounded_reason.present?, "precondition: the month is unbounded"

      raised = BudgetAlerts.evaluate_company!(company: @software, actor: @actor)
      assert_equal [ 80, 100 ], raised.map(&:threshold_percent),
                   "150 USD measured against a 100 USD budget raised no threshold alert because an extra unmeasured cost made the month unbounded"
    end
  end
end
