require "test_helper"

module Api
  # Agent Inspector data (GET /api/v1/agents/{handle}/latest_run, ADR-0014 §3):
  # backend, model, tools, usage and served lessons of the newest visible run,
  # read from what agent_runs, usage_events and the execution metadata record.
  class AgentLatestRunApiTest < ActionDispatch::IntegrationTest
    include CapabilityHelpers

    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @media_manager = create_human(@enterprise, email: "media@example.test", grants: [ [ :company_manager, "media" ] ])
      @analyst = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
    end

    def lesson!(company:, key:)
      lesson = Experience::LessonManager.create!(
        enterprise: @enterprise, company:, principal: @admin,
        attributes: { "key" => key, "distillation_level" => "L1", "evidence_level" => "supported", "title" => "Round once at the end",
                      "mechanism" => "Rounding each line item drifted totals by a cent.",
                      "applicability" => { "technologies" => [], "conditions" => [], "not_applicable_when" => [] }, "limitations" => [] }
      )
      # TEST FIXTURE: stands in for the held-out evaluation and independent verification (ADR-0020).
      lesson.update_columns(status: "verified", review_by: 30.days.from_now)
      lesson
    end

    def latest_run(handle, as: @manager)
      get "/api/v1/agents/#{handle}/latest_run", headers: token_for(as)
    end

    test "an agent without a recorded run reports no_activity_recorded and nothing else" do
      latest_run("software.product.product-manager")
      assert_response :ok
      assert_equal "no_activity_recorded", json.dig("data", "activity_state")
      assert_nil json.dig("data", "run")
      assert_equal "software.product.product-manager", json.dig("data", "agent", "handle")
    end

    test "the latest run shows its backend, model, tools, usage by measurement class and the lessons it was served" do
      lesson = lesson!(company: @software, key: "round-at-the-end")
      recorded = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @manager, pins: [ lesson_pin(lesson) ])

      latest_run(@analyst.handle)
      assert_response :ok
      run = json.dig("data", "run")
      assert_equal "recorded", json.dig("data", "activity_state")
      assert_equal [ recorded.author_run.id, "completed", recorded.work_order.key, true ], run.values_at("id", "status", "work_order_key", "metadata_recorded")
      assert_equal({ "key" => "deterministic-local-runner", "contract" => "agent_session", "provider" => "aeos-internal", "client_version" => "0.1.0" },
                   run["backend"])
      assert_equal({ "provider" => "anthropic", "requested" => "claude-sonnet-4-5-20250929", "resolved" => "claude-sonnet-4-5-20250929", "pinned" => true },
                   run["model"])
      assert_equal %w[file_edit shell_test], run["tools"]
      assert_equal "production", run["data_origin"]
      assert_equal [
        { "kind" => "cost", "unit" => "USD", "measurement" => "actual", "amount" => "0.42", "entries" => 1 },
        { "kind" => "cost", "unit" => "USD", "measurement" => "estimated", "amount" => "0.15", "entries" => 1 },
        { "kind" => "input_tokens", "unit" => "tokens", "measurement" => "unknown", "amount" => nil, "entries" => 1 }
      ], run["usage"], "an unknown measurement stays null, never a fake zero"
      assert_equal [ { "id" => lesson.id, "version" => lesson.version, "digest" => lesson.digest, "disclosure_level" => "insight", "visible" => true,
                       "key" => "round-at-the-end", "title" => "Round once at the end", "status" => "verified" } ], run["served_lessons"]
    end

    test "a run in progress has no model, tools or usage yet; nothing is inferred" do
      work_order = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: @manager,
                                                     attributes: { title: "In progress" }, actor: actor_for(@manager)).first
      drive_to_running!(work_order, author: @manager, approver: @admin)
      completed_run!(work_order, @analyst, principal: @manager)
      running = Execution::RunOrchestrator.start!(enterprise: @enterprise, work_order:, agent: @analyst, execution_backend: lesson_backend(@enterprise),
                                                  actor: actor_for(@manager), standards_lock_digest: AeosContractFixtures::SAMPLE_LOCK_DIGEST)

      latest_run(@analyst.handle)
      assert_response :ok
      run = json.dig("data", "run")
      assert_equal [ running.id, false, nil, nil, [], [] ], run.values_at("id", "metadata_recorded", "model", "tools", "usage", "served_lessons")
      assert_nil run.dig("backend", "client_version")
    end

    test "a served lesson of a company the caller cannot see is listed by its pinned digest only" do
      lesson = lesson!(company: nil, key: "enterprise-wide")
      record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @manager, pins: [ lesson_pin(lesson) ])

      latest_run(@analyst.handle)
      assert_response :ok
      served = json.dig("data", "run", "served_lessons", 0)
      assert_equal [ lesson.id, lesson.digest, false, nil, nil, nil ], served.values_at("id", "digest", "visible", "key", "title", "status")

      latest_run(@analyst.handle, as: @admin)
      assert_equal [ true, "enterprise-wide" ], json.dig("data", "run", "served_lessons", 0).values_at("visible", "key")
    end

    test "answers 404 for an agent outside the caller's companies and 401 without credentials" do
      latest_run(@analyst.handle, as: @media_manager)
      assert_response :not_found

      get "/api/v1/agents/#{@analyst.handle}/latest_run"
      assert_response :unauthorized
    end
  end
end
