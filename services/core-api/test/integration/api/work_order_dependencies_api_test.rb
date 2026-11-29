require "test_helper"

module Api
  # Work Order dependency edges with cycle prevention, the dependency gate in the
  # lifecycle, reassignment and allocation suggestions (ADR-0025).
  class WorkOrderDependenciesApiTest < ActionDispatch::IntegrationTest
    include CustomerIntakeHelpers

    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @media = Organizations::Company.find_by!(enterprise: @enterprise, key: "media")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      @media_manager = create_human(@enterprise, email: "media@example.test", grants: [ [ :company_manager, "media" ] ])
      @nobody = create_human(@enterprise, email: "nobody@example.test")
      @admin_headers = bearer(Identity::ApiToken.issue!(principal: @admin, name: "admin").last)
      @manager_headers = bearer(Identity::ApiToken.issue!(principal: @manager, name: "mgr").last)
      @viewer_headers = bearer(Identity::ApiToken.issue!(principal: @viewer, name: "viewer").last)
      @media_headers = bearer(Identity::ApiToken.issue!(principal: @media_manager, name: "media").last)
      @nobody_headers = bearer(Identity::ApiToken.issue!(principal: @nobody, name: "nobody").last)
      @anon_post_headers = { "X-CSRF-Token" => csrf_token }
    end

    def work_order(title, company: @software)
      wo, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company:, requester_principal: @manager,
                                              attributes: { title: }, actor: Governance::Actor.for_principal(@manager))
      wo
    end

    def add_dependency(key, body, headers)
      post "/api/v1/work_orders/#{key}/dependencies", params: body, headers:, as: :json
    end

    test "dependency edges are added with cycle prevention and listed in both directions" do
      design = work_order("Design")
      build = work_order("Build")
      verify = work_order("Verify")
      asset = work_order("Media asset", company: @media)

      add_dependency(build.key, { depends_on_key: design.key }, @anon_post_headers)
      assert_response :unauthorized
      add_dependency(build.key, { depends_on_key: design.key }, @viewer_headers)
      assert_response :forbidden
      add_dependency(build.key, { depends_on_key: design.key }, @media_headers)
      assert_response :not_found
      add_dependency(build.key, { depends_on_key: "WO-9999" }, @manager_headers)
      assert_response :unprocessable_content
      add_dependency(build.key, { depends_on_key: asset.key }, @manager_headers)
      assert_response :unprocessable_content, "a Work Order the principal cannot see cannot be named"
      add_dependency(build.key, { depends_on_key: build.key }, @manager_headers)
      assert_response :unprocessable_content
      add_dependency(build.key, { depends_on_key: design.key, kind: "sometimes" }, @manager_headers)
      assert_response :unprocessable_content

      add_dependency(build.key, { depends_on_key: design.key }, @manager_headers)
      assert_response :created
      assert_equal [ "blocks", "api", build.key, design.key, false ],
                   [ json.dig("data", "kind"), json.dig("data", "origin"), json.dig("data", "work_order", "key"),
                     json.dig("data", "depends_on", "key"), json.dig("data", "satisfied") ]
      add_dependency(build.key, { depends_on_key: design.key }, @manager_headers)
      assert_response :ok, "re-adding the same edge is a no-op"
      add_dependency(build.key, { depends_on_key: design.key, kind: "informs" }, @manager_headers)
      assert_response :unprocessable_content
      add_dependency(verify.key, { depends_on_key: build.key }, @manager_headers)
      assert_response :created

      add_dependency(design.key, { depends_on_key: verify.key }, @manager_headers)
      assert_response :unprocessable_content
      assert_equal "dependency cycle: #{design.key} → #{verify.key} → #{build.key} → #{design.key} (each depends on the next)", json["detail"]
      add_dependency(design.key, { depends_on_key: build.key }, @admin_headers)
      assert_response :unprocessable_content
      assert_match(/dependency cycle/, json["detail"])
      add_dependency(asset.key, { depends_on_key: build.key }, @admin_headers)
      assert_response :created, "cross-company dependencies are allowed for people who manage the dependent"

      get "/api/v1/work_orders/#{build.key}/dependencies"
      assert_response :unauthorized
      get "/api/v1/work_orders/#{build.key}/dependencies", headers: @media_headers
      assert_response :not_found
      get "/api/v1/work_orders/#{build.key}/dependencies", headers: @viewer_headers
      assert_response :ok
      assert_equal [ design.key ], json.dig("data", "depends_on").map { _1.dig("depends_on", "key") }
      assert_equal [ verify.key ], json.dig("data", "dependents").map { _1.dig("work_order", "key") },
                   "the Media dependent is hidden from a Software viewer"
      get "/api/v1/work_orders/#{build.key}/dependencies", headers: @admin_headers
      assert_equal [ asset.key, verify.key ].sort, json.dig("data", "dependents").map { _1.dig("work_order", "key") }.sort
      assert_equal 3, Governance::AuditEvent.where(enterprise: @enterprise, action: "work_order.dependency_added").count
    end

    test "a blocking dependency keeps the dependent from being queued or started until it is accepted" do
      design = work_order("Design")
      build = work_order("Build")
      WorkManagement::Dependencies.add!(work_order: build, depends_on: design, actor: system_actor, origin: "test")

      WorkManagement::Lifecycle.transition!(work_order: build, event: "mark_ready", actor: Governance::Actor.for_principal(@manager))
      Governance::ApprovalResolver.resolve!(approval: build.approvals.first, status: "approved", principal: @admin)
      WorkManagement::Lifecycle.transition!(work_order: build, event: "approve", actor: Governance::Actor.for_principal(@admin))
      error = assert_raises(WorkManagement::Lifecycle::TransitionError) do
        WorkManagement::Lifecycle.transition!(work_order: build, event: "enqueue", actor: Governance::Actor.for_principal(@manager))
      end
      assert_match(/waits for dependencies that are not accepted yet: #{design.key} \(draft\)/, error.message)
      assert_equal "approved", build.reload.state

      drive_to_accepted!(design, author: @manager, approver: @admin)
      WorkManagement::Lifecycle.transition!(work_order: build, event: "enqueue", actor: Governance::Actor.for_principal(@manager))
      WorkManagement::Lifecycle.transition!(work_order: build, event: "start", actor: Governance::Actor.for_principal(@manager))
      assert_equal "running", build.reload.state

      informs_only = work_order("Docs")
      WorkManagement::Dependencies.add!(work_order: informs_only, depends_on: build, kind: "informs", actor: system_actor, origin: "test")
      assert_empty WorkManagement::Dependencies.unmet_blocking(informs_only), "informs edges never gate"
    end

    test "retired edges stay readable and no longer gate; closed work orders take no new dependencies" do
      design = work_order("Design")
      build = work_order("Build")
      edge, = WorkManagement::Dependencies.add!(work_order: build, depends_on: design, actor: system_actor, origin: "test")
      assert_raises(WorkManagement::Dependencies::Error) { WorkManagement::Dependencies.retire!(edge:, actor: system_actor, reason: " ") }
      WorkManagement::Dependencies.retire!(edge:, actor: system_actor, reason: "Design merged into build")
      assert_empty WorkManagement::Dependencies.unmet_blocking(build)

      get "/api/v1/work_orders/#{build.key}/dependencies", headers: @viewer_headers
      retired = json.dig("data", "depends_on", 0)
      assert_equal [ "Design merged into build", "system:test" ], retired.values_at("retired_reason", "retired_by_display")
      assert Governance::OutboxEvent.where(enterprise: @enterprise, event_type: "work_order.dependency_retired").exists?

      WorkManagement::Lifecycle.transition!(work_order: design, event: "cancel", actor: system_actor)
      add_dependency(design.key, { depends_on_key: build.key }, @manager_headers)
      assert_response :unprocessable_content
      assert_match(/cancelled; dependencies can only be added to open work orders/, json["detail"])
    end

    test "assignment sets the responsible unit and agent of work that has not started" do
      wo = work_order("Clarify scope")
      path = "/api/v1/work_orders/#{wo.key}/assignment"
      body = { responsible_org_unit_key: "software.product", responsible_agent_handle: "software.product.business-analyst" }

      post path, params: body, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post path, params: body, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post path, params: body, headers: @media_headers, as: :json
      assert_response :not_found
      post path, params: { responsible_org_unit_key: "software.nope" }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      post path, params: { responsible_agent_handle: "software.nobody" }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      post path, params: {}, headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      post path, params: { responsible_org_unit_key: "media.visual" }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      assert_match(/plan revision/, json["detail"])

      post path, params: body, headers: @manager_headers, as: :json
      assert_response :ok
      assert_equal [ "software.product", "software.product.business-analyst" ],
                   [ json.dig("data", "responsible_org_unit", "key"), json.dig("data", "responsible_agent", "handle") ]
      assert Governance::OutboxEvent.where(enterprise: @enterprise, event_type: "work_order.assigned", aggregate_id: wo.id).exists?

      drive_to_running!(wo, author: @manager, approver: @admin)
      post path, params: body, headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      assert_match(/is running/, json["detail"])
    end

    test "allocation suggestions rank in-house candidates by recorded workload and mark cross-company ones" do
      get "/api/v1/allocation/suggestions", params: { capabilities: "software.product" }
      assert_response :unauthorized
      get "/api/v1/allocation/suggestions", params: { capabilities: "software.product" }, headers: @nobody_headers
      assert_response :forbidden
      get "/api/v1/allocation/suggestions", params: { capabilities: " " }, headers: @viewer_headers
      assert_response :unprocessable_content
      get "/api/v1/allocation/suggestions", params: { capabilities: "software.product", company: "media" }, headers: @viewer_headers
      assert_response :unprocessable_content, "companies the principal cannot see are unknown"

      busy = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      wo = work_order("Already assigned")
      WorkManagement::Assignments.assign!(work_order: wo, org_unit: nil, agent: busy, actor: system_actor)

      get "/api/v1/allocation/suggestions", params: { capabilities: "software.product,media.visual,unknown.cap", company: "software" },
                                            headers: @admin_headers
      assert_response :ok
      data = json["data"]
      assert_equal [ [ "unknown.cap" ], "software" ], data.values_at("unmatched", "company_key")
      product = data["suggestions"].find { _1.dig("capability", "key") == "software.product" }
      handles = product["candidates"].map { _1.dig("agent", "handle") }
      assert_equal handles.last, busy.handle, "the agent with recorded open work ranks last"
      assert_equal 1, product["candidates"].last.dig("workload", "open_work_orders")
      assert_equal 0, product.dig("recommended", "workload", "open_work_orders")
      assert_equal false, product.dig("recommended", "cross_company")
      visual = data["suggestions"].find { _1.dig("capability", "key") == "media.visual" }
      assert visual["candidates"].all? { _1["cross_company"] }, "Media candidates are cross-company for a Software request"

      get "/api/v1/allocation/suggestions", params: { capabilities: "media.visual" }, headers: @viewer_headers
      assert_response :ok
      assert_equal [ "media.visual" ], json.dig("data", "unmatched"), "candidates come only from visible companies"
    end
  end
end
