require "test_helper"

module Api
  # Budget alerts (ADR-0037, C-20.4-02): company thresholds, run and schedule
  # budgets; records plus `budget_alert.raised` events, read through FinOps.
  class BudgetAlertsApiTest < ActionDispatch::IntegrationTest
    T0 = Time.utc(2026, 12, 10, 12, 0, 0)

    setup do
      travel_to T0
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      media_viewer = create_human(@enterprise, email: "media@example.test", grants: [ [ :viewer, "media" ] ])
      nobody = create_human(@enterprise, email: "nobody@example.test")
      worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Worker", company_keys: [ "software" ],
                                                       token_name: "workflow-worker", actor: system_actor)
      @admin_headers = bearer(Identity::ApiToken.issue!(principal: @admin, name: "admin").last)
      @manager_headers = bearer(Identity::ApiToken.issue!(principal: @manager, name: "mgr").last)
      @media_headers = bearer(Identity::ApiToken.issue!(principal: media_viewer, name: "media").last)
      @nobody_headers = bearer(Identity::ApiToken.issue!(principal: nobody, name: "nobody").last)
      @worker_headers = bearer(worker.plaintext)
      @actor = Governance::Actor.for_principal(@admin)
      @agent = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      @backend = Execution::Backend.create!(enterprise: @enterprise, descriptor: build_backend_descriptor)
    end

    teardown { travel_back }

    def set_budget(limit)
      post "/api/v1/finops/company_budgets/software", params: { monthly_limit_usd: limit, reason: "Plan" }, headers: @admin_headers, as: :json
      assert_response :created
    end

    def work_order(title = "Costly work", budget: { limit: "50" })
      WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: @manager,
                                        attributes: { title:, budget: }, actor: @actor).first
    end

    # Completes a real run through Execution::RunOrchestrator with `cost` USD of actual cost.
    def complete_run(work_order, cost:, run_limit: "500")
      run = Execution::RunOrchestrator.start!(enterprise: @enterprise, work_order:, agent: @agent, execution_backend: @backend,
                                              actor: @actor, standards_lock_digest: SAMPLE_LOCK_DIGEST)
      meta = build_execution_metadata(agent_run: run, started_at: (T0 - 10.minutes).iso8601, ended_at: (T0 - 1.minute).iso8601, usage: [
        { "kind" => "cost", "amount" => cost, "unit" => "USD", "measurement" => "actual", "source" => "provider_telemetry", "phase" => "inference" }
      ])
      meta["budgets"]["cost_limit"] = run_limit
      Execution::RunOrchestrator.complete!(agent_run: run, status: "completed", execution_metadata: meta, actor: @actor)
    end

    def alerts(kind = nil) = Finance::BudgetAlert.where(enterprise: @enterprise, **(kind ? { kind: } : {})).order(:raised_at, :id)

    test "month-to-date cost crossing 80% and 100% of the company budget raises one alert per threshold" do
      set_budget("100")
      wo = work_order
      complete_run(wo, cost: "79.99")
      assert_empty alerts, "79.99% is below the first threshold"
      complete_run(wo, cost: "0.01")
      assert_equal [ 80 ], alerts("company_budget_threshold").pluck(:threshold_percent), "exactly 80% reaches the threshold"
      complete_run(wo, cost: "19.99")
      assert_equal [ 80 ], alerts("company_budget_threshold").pluck(:threshold_percent)
      complete_run(wo, cost: "0.01")
      assert_equal [ 80, 100 ], alerts("company_budget_threshold").pluck(:threshold_percent), "exactly 100% reaches the second"
      complete_run(wo, cost: "5")
      assert_equal 2, Finance::BudgetAlerts.evaluate_company!(company: @software, actor: @actor).size.then { alerts("company_budget_threshold").count },
                   "evaluating again never raises the same alert twice"

      events = Governance::OutboxEvent.where(enterprise: @enterprise, event_type: "budget_alert.raised").order(:occurred_at)
      assert_equal [ 80, 100 ], events.map { _1.envelope.dig("data", "threshold_percent") }
      assert_equal %w[100 100], events.map { _1.envelope.dig("data", "limit_usd") }

      get "/api/v1/finops/budget_alerts", headers: @manager_headers
      assert_response :ok
      assert_equal [ 100, 80 ], json["data"].map { _1["threshold_percent"] }, "newest first"
      assert_match(/Software & Digital Systems recorded 100.00 USD since 2026-12-01: 100% of its 100.00 USD monthly budget \(100% threshold\)/,
                   json.dig("data", 0, "message"))
      get "/api/v1/finops/budget_alerts", params: { kind: "run_budget_exceeded" }, headers: @manager_headers
      assert_empty json["data"]
      get "/api/v1/finops/budget_alerts", headers: @media_headers
      assert_response :ok
      assert_empty json["data"], "alerts are visible only with the company"
      get "/api/v1/finops/budget_alerts", headers: @nobody_headers
      assert_response :forbidden
      get "/api/v1/finops/budget_alerts"
      assert_response :unauthorized
    end

    test "a new month and a new budget version start their thresholds again" do
      set_budget("100")
      complete_run(work_order, cost: "85")
      assert_equal [ 80 ], alerts.pluck(:threshold_percent)

      set_budget("50")
      assert_equal [ 80, 80, 100 ], alerts.pluck(:threshold_percent).sort, "lowering the budget below the recorded cost alerts at once"
      assert_equal 2, alerts.distinct.count(:company_budget_id), "each budget version has its own thresholds"

      travel_to Time.utc(2027, 1, 2)
      Finance::BudgetAlerts.evaluate_company!(company: @software, actor: @actor)
      assert_equal 3, alerts.count, "January has no recorded cost yet"
    end

    test "a run that records more than its budget raises a run alert" do
      wo = work_order
      complete_run(wo, cost: "4.99", run_limit: "5")
      assert_empty alerts
      run = complete_run(wo, cost: "6", run_limit: "5")
      alert = alerts("run_budget_exceeded").sole
      assert_equal [ run.id, wo.id, BigDecimal("5"), BigDecimal("6") ], [ alert.agent_run_id, alert.work_order_id, alert.limit_usd, alert.observed_usd ]
      assert_match(/it recorded 6.00 USD against its 5.00 USD run budget/, alert.message)
      get "/api/v1/finops/budget_alerts", params: { company: "software", kind: "run_budget_exceeded" }, headers: @manager_headers
      assert_equal [ [ wo.key, run.id ] ], json["data"].map { _1.values_at("work_order_key", "agent_run_id") }
    end

    test "schedules alert when they exhaust or exceed their budget, and skip Work Orders the company budget cannot cover" do
      post "/api/v1/schedules", params: {
        company_key: "software", name: "Nightly triage", trigger_kind: "cron", cron_expression: "0 0 1 1 *", timezone: "UTC",
        target_kind: "work_order_template", target: { title: "Triage", budget: { limit: "30" } },
        budget_limit_usd: "50", budget_period: "month", overlap_policy: "allow", notify_on: []
      }, headers: @manager_headers, as: :json
      assert_response :created
      schedule = Scheduling::Schedule.find(json.dig("data", "id"))
      2.times { post "/api/v1/schedules/#{schedule.id}/run_now", headers: @manager_headers, as: :json }
      post "/api/v1/schedule_occurrences/claim", params: {}, headers: @worker_headers, as: :json
      claimed = json["data"]
      assert_equal 1, claimed.size
      exhausted = alerts("schedule_budget_exhausted").sole
      assert_equal [ schedule.id, BigDecimal("50"), BigDecimal("60") ], [ exhausted.schedule_id, exhausted.limit_usd, exhausted.observed_usd ]

      post "/api/v1/schedule_occurrences/#{claimed[0]['id']}/work_order", params: { attempt: claimed[0]["attempts"] }, headers: @worker_headers, as: :json
      assert_response :ok
      scheduled = WorkManagement::WorkOrder.find_by!(key: json.dig("data", "result", "work_order_key"))
      complete_run(scheduled, cost: "49")
      assert_empty alerts("schedule_budget_exceeded")
      complete_run(scheduled, cost: "2")
      exceeded = alerts("schedule_budget_exceeded").sole
      assert_equal [ scheduled.id, BigDecimal("51") ], [ exceeded.work_order_id, exceeded.observed_usd ]

      set_budget("60")
      post "/api/v1/schedules/#{schedule.id}/run_now", headers: @manager_headers, as: :json
      schedule.update_columns(budget_limit_usd: 1000) # this occurrence fits the schedule budget; only the company budget refuses it
      post "/api/v1/schedule_occurrences/claim", params: {}, headers: @worker_headers, as: :json
      assert_empty json["data"]
      skipped = Scheduling::Occurrence.where(schedule:, status: "skipped").select { _1.skip_reason.start_with?("Company budget") }.sole
      assert_match(/Company budget exhausted: 51.00 USD of 60.00 USD recorded or committed this month; 30.00 USD more would exceed it/, skipped.skip_reason)
      notified = Governance::OutboxEvent.where(enterprise: @enterprise, event_type: "schedule.notification_raised")
                                        .select { _1.envelope.dig("data", "occurrence_id") == skipped.id }.map { _1.envelope.dig("data", "kind") }
      assert_equal [ "company_budget_exhausted" ], notified, "the owner is always notified"
    end
  end
end
