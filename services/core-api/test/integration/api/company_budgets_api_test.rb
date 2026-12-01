require "test_helper"

module Api
  # Company monthly budgets (ADR-0037, M-10.4-01): who may set them, how they
  # refuse execution requests, and the month boundary.
  class CompanyBudgetsApiTest < ActionDispatch::IntegrationTest
    T0 = Time.utc(2026, 12, 10, 12, 0, 0)

    setup do
      travel_to T0
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      @nobody = create_human(@enterprise, email: "nobody@example.test")
      worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Worker", company_keys: [ "software" ],
                                                       token_name: "workflow-worker", actor: system_actor)
      agent = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      ai = Identity::Principal.create!(enterprise: @enterprise, kind: "ai", display_name: "BA agent", agent:)
      Identity::AccessGrant.create!(enterprise: @enterprise, principal: ai, role: "enterprise_admin")
      admin_service = Identity::Principal.create!(enterprise: @enterprise, kind: "service", display_name: "Admin service")
      Identity::AccessGrant.create!(enterprise: @enterprise, principal: admin_service, role: "enterprise_admin")

      @admin_headers = bearer(Identity::ApiToken.issue!(principal: @admin, name: "admin").last)
      @manager_headers = bearer(Identity::ApiToken.issue!(principal: @manager, name: "mgr").last)
      @viewer_headers = bearer(Identity::ApiToken.issue!(principal: @viewer, name: "viewer").last)
      @nobody_headers = bearer(Identity::ApiToken.issue!(principal: @nobody, name: "nobody").last)
      @worker = worker.principal
      @worker_headers = bearer(worker.plaintext)
      @ai_headers = bearer(Identity::ApiToken.issue!(principal: ai, name: "ai").last)
      @admin_service_headers = bearer(Identity::ApiToken.issue!(principal: admin_service, name: "svc").last)
      @anon_post_headers = { "X-CSRF-Token" => csrf_token }

      handles = Workforce::Agent.joins(assignments: { position: :org_unit })
                                .where(enterprise: @enterprise, org_units: { company_id: @software.id }).distinct.limit(4).pluck(:handle)
      @agents = %w[business_analyst architect engineer qa].zip(handles).to_h
    end

    teardown { travel_back }

    def set_budget(limit, headers: @admin_headers, company: "software", reason: "Quarterly plan")
      post "/api/v1/finops/company_budgets/#{company}", params: { monthly_limit_usd: limit, reason: }, headers:, as: :json
    end

    def approved_work_order(title, budget: { limit: "40" })
      actor = Governance::Actor.for_principal(@manager)
      wo, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: @manager,
                                              attributes: { title:, risk: { classification: "low" }, budget: }, actor:)
      wo, = WorkManagement::Lifecycle.transition!(work_order: wo, event: "mark_ready", actor:)
      approval = wo.approvals.find_by!(kind: "before_execution", status: "pending")
      Governance::ApprovalResolver.resolve!(approval:, status: "approved", principal: @admin)
      wo, = WorkManagement::Lifecycle.transition!(work_order: wo.reload, event: "approve", actor: Governance::Actor.for_principal(@admin))
      wo
    end

    def request_execution(work_order)
      post "/api/v1/work_orders/#{work_order.key}/execution_requests",
           params: { repository_key: "invoice-utils", agents: @agents }, headers: @manager_headers, as: :json
    end

    def record_cost(amount, occurred_at: T0 - 1.hour, measurement: "actual", work_order: nil, currency: "USD")
      Finance::UsageEvent.create!(enterprise: @enterprise, company: @software, work_order:, kind: "cost", unit: currency || "USD",
                                  currency:, amount: measurement == "unknown" ? nil : BigDecimal(amount.to_s), measurement:,
                                  source: "provider_telemetry", phase: "inference", occurred_at:)
    end

    test "only a human enterprise admin sets a company budget; every version is kept" do
      post "/api/v1/finops/company_budgets/software", params: { monthly_limit_usd: "100", reason: "r" }, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      {
        @viewer_headers => "viewers read budgets only",
        @manager_headers => "company managers request the executions a budget limits; they never set it",
        @worker_headers => "service principals never set or raise budgets",
        @ai_headers => "AI principals never set or raise budgets, even with an admin grant",
        @admin_service_headers => "a service principal with an admin grant is still not a person"
      }.each do |headers, message|
        set_budget("100", headers:)
        assert_response :forbidden, message
      end
      assert_equal 0, Finance::CompanyBudget.count

      set_budget("100", company: "no-such-company")
      assert_response :not_found
      set_budget("12.345")
      assert_response :unprocessable_content
      assert_match(/at most two decimals/, json["detail"])
      set_budget(100)
      assert_response :unprocessable_content, "the limit is a decimal string, never a float"
      set_budget("100", reason: " ")
      assert_response :unprocessable_content
      post "/api/v1/finops/company_budgets/software", params: { reason: "no limit given" }, headers: @admin_headers, as: :json
      assert_response :unprocessable_content

      set_budget("100.50")
      assert_response :created
      assert_equal [ "100.5", "Quarterly plan", "100.5" ], [ json.dig("data", "monthly_limit_usd"), json.dig("data", "budget", "reason"),
                                                            json.dig("data", "history", 0, "monthly_limit_usd") ]
      assert_equal "2026-12-01T00:00:00Z", json.dig("data", "month_start")
      set_budget("250", reason: "Raised for the launch")
      assert_response :created
      set_budget(nil, reason: "No limit during the migration")
      assert_response :created
      assert_nil json.dig("data", "monthly_limit_usd")
      assert_equal [ nil, "250", "100.5" ], json.dig("data", "history").map { _1["monthly_limit_usd"] }
      assert_equal 3, Finance::CompanyBudget.where(company: @software).count, "budget changes append versions"
      assert_raises(ActiveRecord::ReadOnlyRecord) { Finance::CompanyBudget.first.update!(monthly_limit_usd: 1) }

      changed = Governance::OutboxEvent.where(enterprise: @enterprise, event_type: "company_budget.changed").order(:occurred_at)
      assert_equal [ "100.5", "250", nil ], changed.map { _1.envelope.dig("data", "monthly_limit_usd") }
      assert_equal [ nil, "100.5", "250" ], changed.map { _1.envelope.dig("data", "previous_monthly_limit_usd") }
      assert_equal 3, Governance::AuditEvent.where(enterprise: @enterprise, action: "company_budget.changed").count

      get "/api/v1/finops/company_budgets/software", headers: @viewer_headers
      assert_response :ok
      assert_equal 3, json.dig("data", "history").size
    end

    test "budgets are read within the principal's visible companies and never across enterprises" do
      set_budget("100")
      get "/api/v1/finops/company_budgets"
      assert_response :unauthorized
      get "/api/v1/finops/company_budgets", headers: @nobody_headers
      assert_response :forbidden
      get "/api/v1/finops/company_budgets/software"
      assert_response :unauthorized

      get "/api/v1/finops/company_budgets", headers: @viewer_headers
      assert_response :ok
      assert_equal %w[holding software], json["data"].map { _1.dig("company", "key") }.sort, "a software viewer sees software and the holding"
      get "/api/v1/finops/company_budgets", params: { company: "software" }, headers: @viewer_headers
      assert_equal [ "100" ], json["data"].map { _1["monthly_limit_usd"] }
      get "/api/v1/finops/company_budgets/media", headers: @viewer_headers
      assert_response :not_found, "a company outside the principal's grants is not found"
      set_budget("50", company: "media", headers: @manager_headers)
      assert_response :not_found

      other = import_blueprint(modified_blueprint { _1.fetch("enterprise")["key"] = "other" }).blueprint_import.enterprise
      other_admin = create_human(other, email: "other-admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      other_headers = bearer(Identity::ApiToken.issue!(principal: other_admin, name: "other").last)
      get "/api/v1/finops/company_budgets/software", headers: other_headers
      assert_response :ok
      assert_nil json.dig("data", "budget"), "another enterprise's company with the same key has its own (empty) budget"
      assert_empty json.dig("data", "history")
      set_budget("1", headers: other_headers)
      assert_response :created
      assert_equal BigDecimal("100"), Finance::CompanyBudgets.current(@software).monthly_limit_usd, "the other enterprise never touches ours"
    end

    test "execution requests are refused once recorded plus committed cost would exceed the budget; exactly 100% passes" do
      record_cost("20")
      first = approved_work_order("First")
      second = approved_work_order("Second")
      third = approved_work_order("Third", budget: { limit: "0.01" })

      request_execution(first)
      assert_response :created, "no budget yet: nothing to enforce"
      assert_equal BigDecimal("40"), Execution::ExecutionRequest.find(json.dig("data", "id")).budget_committed_usd

      set_budget("100")
      request_execution(second)
      assert_response :created, "20 recorded + 40 in flight + 40 = 100, exactly the budget"
      request_execution(third)
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:company-budget-exceeded", json["type"]
      assert_match(/20.00 USD recorded since 2026-12-01 \+ 80.00 USD committed to 2 execution\(s\) in flight \+ 0.01 USD/, json["detail"])

      get "/api/v1/finops/company_budgets/software", headers: @manager_headers
      assert_equal %w[20 80 100 0 20], json["data"].values_at("recorded_usd", "committed_usd", "exposure_usd", "available_usd", "percent_used")
      assert_equal 2, json.dig("data", "open_request_count")

      # A rejected request stops committing; a started one commits until its Work Order leaves execution.
      first_request = Execution::ExecutionRequest.find_by!(work_order: first)
      Execution::ExecutionRequests.claim!(request: first_request, principal: @worker, actor: system_actor)
      Execution::ExecutionRequests.start!(request: first_request, principal: @worker, actor: system_actor)
      request_execution(third)
      assert_response :unprocessable_content, "a started request still commits while its Work Order is approved"
      %w[enqueue start submit_for_review].each { WorkManagement::Lifecycle.transition!(work_order: first.reload, event: _1, actor: system_actor) }
      request_execution(third)
      assert_response :created, "the first Work Order left execution, so only its recorded cost counts"
    end

    test "a Work Order without a USD limit is refused while a budget applies" do
      set_budget("1000")
      euro = approved_work_order("Paid in euro", budget: { limit: "10", currency: "EUR" })
      request_execution(euro)
      assert_response :unprocessable_content
      assert_match(/has no USD budget limit/, json["detail"])
    end

    test "unmeasured costs are charged conservatively at their Work Order's limit" do
      set_budget("100")
      spent = approved_work_order("Spent", budget: { limit: "70" })
      record_cost(nil, measurement: "unknown", work_order: spent)
      next_order = approved_work_order("Next", budget: { limit: "31" })
      request_execution(next_order)
      assert_response :unprocessable_content, "an unmeasured cost counts as its Work Order's whole limit (70), never zero"

      get "/api/v1/finops/company_budgets/software", headers: @manager_headers
      assert_equal [ "0", "70", 1, "70" ], json["data"].values_at("recorded_known_usd", "unknown_cost_charge_usd", "unknown_cost_run_count", "recorded_usd")

      unbounded, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: @manager,
                                                     attributes: { title: "No limit", budget: { limit: nil } }, actor: system_actor)
      record_cost(nil, measurement: "unknown", work_order: unbounded)
      small = approved_work_order("Small", budget: { limit: "1" })
      request_execution(small)
      assert_response :unprocessable_content
      assert_match(/cannot be bounded/, json["detail"])
      get "/api/v1/finops/company_budgets/software", headers: @manager_headers
      assert_nil json.dig("data", "recorded_usd")
      assert_match(/has no USD limit to charge instead/, json.dig("data", "unbounded_reason"))
    end

    test "months roll over at midnight UTC" do
      set_budget("100")
      record_cost("90", occurred_at: Time.utc(2026, 12, 31, 23, 59, 59))
      travel_to Time.utc(2026, 12, 31, 23, 59, 59)
      wo = approved_work_order("Year end", budget: { limit: "20" })
      request_execution(wo)
      assert_response :unprocessable_content, "December's 90 + 20 exceeds 100"

      travel_to Time.utc(2027, 1, 1, 0, 0, 0)
      request_execution(wo)
      assert_response :created, "January starts from zero recorded cost"
      get "/api/v1/finops/company_budgets/software", headers: @manager_headers
      assert_equal [ "2027-01-01T00:00:00Z", "0", "20" ], json["data"].values_at("month_start", "recorded_usd", "committed_usd")
    end
  end
end
