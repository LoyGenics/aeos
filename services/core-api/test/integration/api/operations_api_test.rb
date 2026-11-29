require "test_helper"

module Api
  class OperationsApiTest < ActionDispatch::IntegrationTest
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      @media_viewer = create_human(@enterprise, email: "media@example.test", grants: [ [ :viewer, "media" ] ])
      @nobody = create_human(@enterprise, email: "nobody@example.test")

      @admin_headers = bearer(Identity::ApiToken.issue!(principal: @admin, name: "admin").last)
      @manager_headers = bearer(Identity::ApiToken.issue!(principal: @manager, name: "mgr").last)
      @viewer_headers = bearer(Identity::ApiToken.issue!(principal: @viewer, name: "viewer").last)
      @media_headers = bearer(Identity::ApiToken.issue!(principal: @media_viewer, name: "media").last)
      @nobody_headers = bearer(Identity::ApiToken.issue!(principal: @nobody, name: "nobody").last)
      @anon_post_headers = { "X-CSRF-Token" => csrf_token }
    end

    test "capabilities match returns staffed candidates and unmatched keys" do
      get "/api/v1/capabilities/match", params: { capabilities: "software.product,unknown.cap" }
      assert_response :unauthorized

      get "/api/v1/capabilities/match", params: { capabilities: "software.product" }, headers: @nobody_headers
      assert_response :forbidden

      get "/api/v1/capabilities/match", params: { capabilities: "" }, headers: @viewer_headers
      assert_response :unprocessable_content

      get "/api/v1/capabilities/match", params: { capabilities: "software.product,unknown.cap" }, headers: @viewer_headers
      assert_response :ok
      assert_equal [ "unknown.cap" ], json.dig("data", "unmatched")
      assert_equal "software.product", json.dig("data", "matches", 0, "capability", "key")
      assert json.dig("data", "matches", 0, "candidates").any? { _1.dig("agent", "handle") == "software.product.business-analyst" }
    end

    test "work orders, approvals, execution backends, agent runs, and finops end-to-end" do
      # 1. Execution backends
      get "/api/v1/execution_backends"
      assert_response :unauthorized
      get "/api/v1/execution_backends", headers: @nobody_headers
      assert_response :forbidden

      post "/api/v1/execution_backends", params: { descriptor: build_backend_descriptor }, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "/api/v1/execution_backends", params: { descriptor: build_backend_descriptor }, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/execution_backends", params: { descriptor: { schema: "invalid" } }, headers: @admin_headers, as: :json
      assert_response :unprocessable_content

      post "/api/v1/execution_backends", params: { descriptor: build_backend_descriptor }, headers: @admin_headers, as: :json
      assert_response :created
      assert_equal "deterministic-local-runner", json.dig("data", "key")

      get "/api/v1/execution_backends", headers: @viewer_headers
      assert_response :ok
      assert_equal [ "deterministic-local-runner" ], json["data"].map { _1["key"] }

      # 2. Work orders create (201 + 200 idempotent replay + 401/403/422)
      get "/api/v1/work_orders"
      assert_response :unauthorized
      get "/api/v1/work_orders", headers: @nobody_headers
      assert_response :forbidden

      wo_payload = {
        company_key: "software",
        title: "Harden monthly report query",
        description: "Prevent CSV export timeouts",
        risk: { classification: "medium", domains: [] },
        idempotency_key: "idem-wo-1"
      }
      post "/api/v1/work_orders", params: wo_payload, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "/api/v1/work_orders", params: wo_payload, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/work_orders", params: { company_key: "software" }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content

      post "/api/v1/work_orders", params: wo_payload, headers: @manager_headers, as: :json
      assert_response :created
      wo_key = json.dig("data", "key")
      assert_equal "WO-0001", wo_key

      post "/api/v1/work_orders", params: wo_payload, headers: @manager_headers, as: :json
      assert_response :ok
      assert_equal wo_key, json.dig("data", "key")

      get "/api/v1/work_orders", params: { company: "software", state: "draft" }, headers: @viewer_headers
      assert_response :ok
      assert_equal [ wo_key ], json["data"].map { _1["key"] }

      # Work order detail: 200, 401, 404 (cross-company hidden)
      get "/api/v1/work_orders/#{wo_key}"
      assert_response :unauthorized
      get "/api/v1/work_orders/#{wo_key}", headers: @media_headers
      assert_response :not_found
      get "/api/v1/work_orders/#{wo_key}", headers: @viewer_headers
      assert_response :ok
      assert_equal wo_key, json.dig("data", "key")

      # 3. Work order transitions + approvals
      post "/api/v1/work_orders/#{wo_key}/transitions", params: { event: "mark_ready" }, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "/api/v1/work_orders/#{wo_key}/transitions", params: { event: "mark_ready" }, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/work_orders/#{wo_key}/transitions", params: { event: "mark_ready" }, headers: @media_headers, as: :json
      assert_response :not_found
      post "/api/v1/work_orders/#{wo_key}/transitions", params: { event: "deliver" }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content

      post "/api/v1/work_orders/#{wo_key}/transitions", params: { event: "mark_ready" }, headers: @manager_headers, as: :json
      assert_response :ok
      assert_equal "ready", json.dig("data", "work_order", "state")

      get "/api/v1/approvals"
      assert_response :unauthorized
      get "/api/v1/approvals", headers: @nobody_headers
      assert_response :forbidden
      get "/api/v1/approvals", params: { status: "pending", work_order_key: wo_key }, headers: @viewer_headers
      assert_response :ok
      approval_id = json.dig("data", 0, "id")
      assert approval_id.present?

      # Resolve approval: 401, 403, 404, 422 (self-approval), 200 (independent admin)
      post "/api/v1/approvals/#{approval_id}/resolve", params: { status: "approved" }, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "/api/v1/approvals/#{approval_id}/resolve", params: { status: "approved" }, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/approvals/#{approval_id}/resolve", params: { status: "approved" }, headers: @media_headers, as: :json
      assert_response :not_found
      post "/api/v1/approvals/#{approval_id}/resolve", params: { status: "approved" }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content

      post "/api/v1/approvals/#{approval_id}/resolve", params: { status: "approved", resolution_note: "Independent review passed" }, headers: @admin_headers, as: :json
      assert_response :ok
      assert_equal "approved", json.dig("data", "status")

      # The approving person's decision moves the Work Order to approved in the same step.
      get "/api/v1/work_orders/#{wo_key}", headers: @viewer_headers
      assert_response :ok
      assert_equal "approved", json.dig("data", "state")
      approve = WorkManagement::WorkOrder.find_by!(key: wo_key).transitions.find_by!(event: "approve")
      assert_equal @admin.id, approve.actor_principal_id
      post "/api/v1/work_orders/#{wo_key}/transitions", params: { event: "approve", approval_id: }, headers: @admin_headers, as: :json
      assert_response :unprocessable_content

      # 4. Agent runs: list, create, detail, impact predictions, live agent activity, complete, cancel
      get "/api/v1/agent_runs"
      assert_response :unauthorized
      get "/api/v1/agent_runs", headers: @nobody_headers
      assert_response :forbidden

      run_payload = {
        work_order_key: wo_key,
        agent_handle: "software.product.business-analyst",
        backend_key: "deterministic-local-runner",
        standards_lock_digest: SAMPLE_LOCK_DIGEST
      }
      post "/api/v1/agent_runs", params: run_payload, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "/api/v1/agent_runs", params: run_payload, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/agent_runs", params: { work_order_key: wo_key }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content

      post "/api/v1/agent_runs", params: run_payload, headers: @manager_headers, as: :json
      assert_response :created
      run_id = json.dig("data", "id")
      assert_equal "running", json.dig("data", "status")

      # Verify GET /api/v1/agents/{handle} reflects REAL running state now
      get "/api/v1/agents/software.product.business-analyst", headers: @viewer_headers
      assert_response :ok
      assert_equal "running", json.dig("data", "activity", "state")
      assert_equal "deterministic-local-runner", json.dig("data", "activity", "execution_backend")

      get "/api/v1/agent_runs", params: { status: "running", work_order_key: wo_key }, headers: @viewer_headers
      assert_response :ok
      assert_equal [ run_id ], json["data"].map { _1["id"] }

      get "/api/v1/agent_runs/#{run_id}"
      assert_response :unauthorized
      get "/api/v1/agent_runs/#{run_id}", headers: @media_headers
      assert_response :not_found
      get "/api/v1/agent_runs/#{run_id}", headers: @viewer_headers
      assert_response :ok
      assert_equal run_id, json.dig("data", "id")

      # Sealed impact prediction on run
      run_record = Execution::AgentRun.find(run_id)
      pred_doc = build_impact_prediction(agent_run: run_record)
      tampered_pred = pred_doc.merge("change_summary" => "Tampered summary breaks canonical seal check.")

      post "/api/v1/agent_runs/#{run_id}/impact_predictions", params: { prediction: pred_doc }, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "/api/v1/agent_runs/#{run_id}/impact_predictions", params: { prediction: pred_doc }, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/agent_runs/#{run_id}/impact_predictions", params: { prediction: pred_doc }, headers: @media_headers, as: :json
      assert_response :not_found
      post "/api/v1/agent_runs/#{run_id}/impact_predictions", params: { prediction: tampered_pred }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content

      post "/api/v1/agent_runs/#{run_id}/impact_predictions", params: { prediction: pred_doc }, headers: @manager_headers, as: :json
      assert_response :created
      assert_equal pred_doc["id"], json.dig("data", "prediction_id")

      # Complete run
      meta_doc = build_execution_metadata(agent_run: run_record)
      post "/api/v1/agent_runs/#{run_id}/complete", params: { status: "completed", execution_metadata: meta_doc }, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "/api/v1/agent_runs/#{run_id}/complete", params: { status: "completed", execution_metadata: meta_doc }, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/agent_runs/#{run_id}/complete", params: { status: "completed", execution_metadata: meta_doc }, headers: @media_headers, as: :json
      assert_response :not_found
      post "/api/v1/agent_runs/#{run_id}/complete", params: { status: "completed", execution_metadata: { schema: "bad" } }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content

      post "/api/v1/agent_runs/#{run_id}/complete", params: { status: "completed", execution_metadata: meta_doc }, headers: @manager_headers, as: :json
      assert_response :ok
      assert_equal "completed", json.dig("data", "status")
      assert_equal 1, json.dig("data", "impact_predictions").size

      # Agent activity transitions back to idle with verified metadata
      get "/api/v1/agents/software.product.business-analyst", headers: @viewer_headers
      assert_response :ok
      assert_equal "idle", json.dig("data", "activity", "state")
      assert_equal "claude-sonnet-4-5-20250929", json.dig("data", "activity", "model")

      # Cancel endpoint: 422 on already-completed run, 200 on fresh running run, plus 401/403/404
      post "/api/v1/agent_runs/#{run_id}/cancel", params: { reason: "too late" }, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "/api/v1/agent_runs/#{run_id}/cancel", params: { reason: "too late" }, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/agent_runs/#{run_id}/cancel", params: { reason: "too late" }, headers: @media_headers, as: :json
      assert_response :not_found
      post "/api/v1/agent_runs/#{run_id}/cancel", params: { reason: "too late" }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content

      post "/api/v1/agent_runs", params: run_payload, headers: @manager_headers, as: :json
      assert_response :created
      run2_id = json.dig("data", "id")
      post "/api/v1/agent_runs/#{run2_id}/cancel", params: { reason: "Operator aborted" }, headers: @manager_headers, as: :json
      assert_response :ok
      assert_equal "cancelled", json.dig("data", "status")

      # 5. FinOps summary
      get "/api/v1/finops/summary"
      assert_response :unauthorized
      get "/api/v1/finops/summary", headers: @nobody_headers
      assert_response :forbidden
      get "/api/v1/finops/summary", params: { company: "software", work_order_key: wo_key }, headers: @viewer_headers
      assert_response :ok
      assert_equal 3, json.dig("data", "event_count")
      assert_equal "0.42", json.dig("data", "by_measurement", "actual", 0, "total")
      assert_equal "0.15", json.dig("data", "by_measurement", "estimated", 0, "total")
      assert_nil json.dig("data", "by_measurement", "unknown", 0, "total")
    end
  end
end
