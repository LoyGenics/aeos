require "test_helper"

module Api
  class ExecutionRequestsApiTest < ActionDispatch::IntegrationTest
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      @nobody = create_human(@enterprise, email: "nobody@example.test")
      worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Worker", company_keys: [ "software" ],
                                                       token_name: "workflow-worker", actor: system_actor)

      @manager_headers = bearer(Identity::ApiToken.issue!(principal: @manager, name: "mgr").last)
      @viewer_headers = bearer(Identity::ApiToken.issue!(principal: @viewer, name: "viewer").last)
      @nobody_headers = bearer(Identity::ApiToken.issue!(principal: @nobody, name: "nobody").last)
      @worker_headers = bearer(worker.plaintext)
      @anon_post_headers = { "X-CSRF-Token" => csrf_token }

      handles = Workforce::Agent.joins(assignments: { position: :org_unit })
                                .where(enterprise: @enterprise, org_units: { company_id: @software.id }).distinct.limit(4).pluck(:handle)
      @agents = %w[business_analyst architect engineer qa].zip(handles).to_h
      @work_order = approved_work_order("Execute me")
    end

    def approved_work_order(title)
      actor = Governance::Actor.for_principal(@manager)
      wo, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: @manager,
                                              attributes: { title:, risk: { classification: "low" } }, actor:)
      wo, = WorkManagement::Lifecycle.transition!(work_order: wo, event: "mark_ready", actor:)
      approval = wo.approvals.find_by!(kind: "before_execution", status: "pending")
      Governance::ApprovalResolver.resolve!(approval:, status: "approved", principal: @admin)
      wo, = WorkManagement::Lifecycle.transition!(work_order: wo.reload, event: "approve", actor: Governance::Actor.for_principal(@admin))
      wo
    end

    def create_request(work_order: @work_order, headers: @manager_headers, body: { repository_key: "invoice-utils", agents: @agents, model: "sonnet" })
      post "/api/v1/work_orders/#{work_order.key}/execution_requests", params: body, headers:, as: :json
    end

    test "people request executions of approved work orders" do
      create_request(headers: @anon_post_headers)
      assert_response :unauthorized
      create_request(headers: @viewer_headers)
      assert_response :forbidden
      create_request(headers: @worker_headers)
      assert_response :forbidden, "service principals cannot request executions"
      post "/api/v1/work_orders/WO-9999/execution_requests", params: { repository_key: "x", agents: @agents }, headers: @manager_headers, as: :json
      assert_response :not_found

      draft, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: @manager,
                                                 attributes: { title: "Draft" }, actor: Governance::Actor.for_principal(@manager))
      create_request(work_order: draft)
      assert_response :unprocessable_content
      assert_match(/must be approved/, json["detail"])

      create_request(body: { repository_key: "invoice-utils", agents: @agents.merge("qa" => "no.such.agent") })
      assert_response :unprocessable_content
      create_request(body: { repository_key: "../etc", agents: @agents })
      assert_response :unprocessable_content
      create_request(body: { repository_key: "invoice-utils", agents: @agents.merge("qa" => @agents["engineer"]) })
      assert_response :unprocessable_content

      create_request(body: { repository_key: "invoice-utils", agents: @agents, skip_experience: "yes" })
      assert_response :unprocessable_content
      assert_match(/skip_experience must be a boolean/, json["detail"])

      create_request
      assert_response :created
      assert_equal "queued", json.dig("data", "status")
      assert_equal @agents, json.dig("data", "agents")
      assert_equal false, json.dig("data", "skip_experience"), "experience is used unless the requester opts out"
      assert Governance::AuditEvent.exists?(enterprise: @enterprise, action: "execution_request.created")

      create_request
      assert_response :unprocessable_content
      assert_match(/already has an active execution request/, json["detail"])
    end

    test "a requester can ask for a run without prior experience" do
      create_request(body: { repository_key: "invoice-utils", agents: @agents, model: "sonnet", skip_experience: true })
      assert_response :created
      assert_equal true, json.dig("data", "skip_experience")
      request = Execution::ExecutionRequest.find(json.dig("data", "id"))
      assert request.skip_experience
      audit = Governance::AuditEvent.find_by!(enterprise: @enterprise, action: "execution_request.created", subject_id: request.id)
      assert_equal true, audit.data["skip_experience"]

      # The workflow worker reads it from the queue and passes it to the workflow input.
      get "/api/v1/execution_requests", params: { status: "queued" }, headers: @worker_headers
      assert_response :ok
      assert_equal [ true ], json["data"].select { _1["id"] == request.id }.map { _1["skip_experience"] }
    end

    test "workers claim, start and reject; people only read" do
      get "/api/v1/execution_requests"
      assert_response :unauthorized
      get "/api/v1/execution_requests", headers: @nobody_headers
      assert_response :forbidden

      create_request
      id = json.dig("data", "id")
      get "/api/v1/execution_requests", params: { status: "queued", work_order_key: @work_order.key }, headers: @viewer_headers
      assert_response :ok
      assert_equal [ id ], json["data"].map { _1["id"] }

      %w[claim start reject].each do |action|
        post "/api/v1/execution_requests/#{id}/#{action}", params: { reason: "r" }, headers: @anon_post_headers, as: :json
        assert_response :unauthorized
        post "/api/v1/execution_requests/#{id}/#{action}", params: { reason: "r" }, headers: @manager_headers, as: :json
        assert_response :forbidden, "#{action} is for workflow workers"
        post "/api/v1/execution_requests/#{SecureRandom.uuid}/#{action}", params: { reason: "r" }, headers: @worker_headers, as: :json
        assert_response :not_found
      end

      post "/api/v1/execution_requests/#{id}/start", headers: @worker_headers, as: :json
      assert_response :unprocessable_content, "a queued request cannot start before it is claimed"

      post "/api/v1/execution_requests/#{id}/claim", headers: @worker_headers, as: :json
      assert_response :ok
      assert_equal [ "claimed", "execution-request-#{id}" ], json["data"].values_at("status", "workflow_id")
      post "/api/v1/execution_requests/#{id}/claim", headers: @worker_headers, as: :json
      assert_response :unprocessable_content

      post "/api/v1/execution_requests/#{id}/start", headers: @worker_headers, as: :json
      assert_response :ok
      assert_equal "started", json.dig("data", "status")
      post "/api/v1/execution_requests/#{id}/reject", params: { reason: "too late" }, headers: @worker_headers, as: :json
      assert_response :unprocessable_content

      second = approved_work_order("Second")
      create_request(work_order: second)
      second_id = json.dig("data", "id")
      post "/api/v1/execution_requests/#{second_id}/reject", params: { reason: "" }, headers: @worker_headers, as: :json
      assert_response :unprocessable_content
      post "/api/v1/execution_requests/#{second_id}/reject", params: { reason: "Repository invoice-utils is not registered on this worker" }, headers: @worker_headers, as: :json
      assert_response :ok
      assert_equal [ "rejected", "Repository invoice-utils is not registered on this worker" ], json["data"].values_at("status", "status_reason")
      assert Governance::AuditEvent.exists?(enterprise: @enterprise, action: "execution_request.rejected")
    end
  end
end
