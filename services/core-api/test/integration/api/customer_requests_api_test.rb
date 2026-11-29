require "test_helper"

module Api
  # Enterprise operations lifecycle through the API (ADR-0025): intake, analysis,
  # agent-submitted plans approved by a person, dependency-ordered Work Orders,
  # roll-up, blockers, replanning history, delivery and customer acceptance.
  class CustomerRequestsApiTest < ActionDispatch::IntegrationTest
    include CustomerIntakeHelpers

    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      @media_manager = create_human(@enterprise, email: "media@example.test", grants: [ [ :company_manager, "media" ] ])
      @nobody = create_human(@enterprise, email: "nobody@example.test")
      @analyst = create_ai_principal(@enterprise, handle: "software.product.business-analyst", grants: [ [ :company_manager, "software" ] ])

      @admin_headers = bearer(Identity::ApiToken.issue!(principal: @admin, name: "admin").last)
      @manager_headers = bearer(Identity::ApiToken.issue!(principal: @manager, name: "mgr").last)
      @viewer_headers = bearer(Identity::ApiToken.issue!(principal: @viewer, name: "viewer").last)
      @media_headers = bearer(Identity::ApiToken.issue!(principal: @media_manager, name: "media").last)
      @nobody_headers = bearer(Identity::ApiToken.issue!(principal: @nobody, name: "nobody").last)
      @analyst_headers = bearer(Identity::ApiToken.issue!(principal: @analyst, name: "analyst").last)
      @anon_post_headers = { "X-CSRF-Token" => csrf_token }
    end

    def intake_payload(overrides = {})
      {
        company_key: "software", title: "Monthly export times out", requester_name: "Dana Customer",
        requester_contact: "dana@customer.example", requester_organization: "Customer Co",
        problem_statement: "The monthly CSV export times out for large accounts.",
        desired_outcome: "Exports of 100k rows finish within 30 seconds.",
        constraints: [ "No schema changes during quarter close" ],
        attachments: [ { label: "Support ticket", reference: "https://support.example/tickets/42" } ],
        priority: "high", idempotency_key: "cr-intake-1"
      }.merge(overrides)
    end

    def post_json(path, body, headers)
      post path, params: body, headers:, as: :json
    end

    test "intake, list and detail with authorization, validation and idempotent replay" do
      post_json "/api/v1/customer_requests", intake_payload, @anon_post_headers
      assert_response :unauthorized
      post_json "/api/v1/customer_requests", intake_payload, @viewer_headers
      assert_response :forbidden
      post_json "/api/v1/customer_requests", intake_payload, @media_headers
      assert_response :forbidden
      post_json "/api/v1/customer_requests", intake_payload(company_key: "nope"), @manager_headers
      assert_response :unprocessable_content
      post_json "/api/v1/customer_requests", intake_payload(requesting_company_key: "nope"), @manager_headers
      assert_response :unprocessable_content
      post_json "/api/v1/customer_requests", intake_payload(title: "", idempotency_key: nil), @manager_headers
      assert_response :unprocessable_content
      post_json "/api/v1/customer_requests", intake_payload(attachments: [ { label: "x", reference: "javascript:alert(1)" } ], idempotency_key: nil), @manager_headers
      assert_response :unprocessable_content
      assert_includes json["errors"].keys, "attachments"

      post_json "/api/v1/customer_requests", intake_payload, @manager_headers
      assert_response :created
      key = json.dig("data", "key")
      assert_equal [ "CR-0001", "received", "high", nil ], json["data"].values_at("key", "state", "priority", "current_plan_version")
      post_json "/api/v1/customer_requests", intake_payload, @manager_headers
      assert_response :ok
      assert_equal key, json.dig("data", "key")

      # An internal customer: another subsidiary asks Software.
      post_json "/api/v1/customer_requests", intake_payload(requesting_company_key: "media", idempotency_key: "cr-intake-2"), @analyst_headers
      assert_response :created
      assert_equal "media", json.dig("data", "requesting_company", "key")

      get "/api/v1/customer_requests"
      assert_response :unauthorized
      get "/api/v1/customer_requests", headers: @nobody_headers
      assert_response :forbidden
      get "/api/v1/customer_requests", params: { state: "received", company: "software" }, headers: @viewer_headers
      assert_response :ok
      assert_equal %w[CR-0002 CR-0001], json["data"].map { _1["key"] }
      assert_equal 2, json.dig("meta", "total")
      get "/api/v1/customer_requests", headers: @media_headers
      assert_response :ok
      assert_equal [], json["data"], "requests are visible with their receiving company only"

      get "/api/v1/customer_requests/#{key}"
      assert_response :unauthorized
      get "/api/v1/customer_requests/#{key}", headers: @media_headers
      assert_response :not_found
      get "/api/v1/customer_requests/#{key}", headers: @viewer_headers
      assert_response :ok
      data = json["data"]
      assert_equal [ "Dana Customer", "dana@customer.example", [ "No schema changes during quarter close" ] ],
                   data.values_at("requester_name", "requester_contact", "constraints")
      assert_equal "no_plan", data.dig("rollup", "derived_status")
      assert_nil data.dig("rollup", "progress_percent")
      assert_equal [], data["work_items"]
      assert_equal [], data["blockers"]
      assert_equal [ "received" ], data["events"].map { _1["event"] }
      assert_equal({ "stale_run_minutes" => 15, "approval_pending_hours" => 24 }, data["thresholds"])

      envelope = Governance::OutboxEvent.where(enterprise: @enterprise, event_type: "customer_request.received").first.envelope
      assert_not_includes envelope.to_json, "dana@customer.example", "requester contact details never enter events"
    end

    test "analysis agents submit plans; only a different person approves; Work Orders follow the plan's dependency order" do
      request = intake!(enterprise: @enterprise, company: @software, principal: @manager)
      path = "/api/v1/customer_requests/#{request.key}"

      post_json "#{path}/transitions", { event: "start_analysis" }, @anon_post_headers
      assert_response :unauthorized
      post_json "#{path}/transitions", { event: "start_analysis" }, @viewer_headers
      assert_response :forbidden
      post_json "#{path}/transitions", { event: "start_analysis" }, @media_headers
      assert_response :not_found
      post_json "#{path}/transitions", { event: "approve_plan" }, @analyst_headers
      assert_response :unprocessable_content
      post_json "#{path}/transitions", { event: "start_delivery" }, @manager_headers
      assert_response :unprocessable_content
      post_json "#{path}/transitions", { event: "decline", reason: "Not ours" }, @analyst_headers
      assert_response :forbidden, "declining is a decision for people"
      post_json "#{path}/transitions", { event: "start_analysis" }, @analyst_headers
      assert_response :ok
      assert_equal "analyzing", json.dig("data", "state")

      post_json "#{path}/plans", standard_plan, @anon_post_headers
      assert_response :unauthorized
      post_json "#{path}/plans", standard_plan, @viewer_headers
      assert_response :forbidden
      post_json "/api/v1/customer_requests/CR-9999/plans", standard_plan, @analyst_headers
      assert_response :not_found
      post_json "#{path}/plans", { summary: "No items", items: [] }, @analyst_headers
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:contract-validation-failed", json["type"]
      cyclic = standard_plan.tap { _1["items"][0]["depends_on"] = [ "verify" ] }
      post_json "#{path}/plans", cyclic, @analyst_headers
      assert_response :unprocessable_content
      assert_match(/dependency cycle in plan: .*requirements/, json["detail"])

      post_json "#{path}/plans", standard_plan, @analyst_headers
      assert_response :created
      assert_equal [ 1, "draft", "ai" ], json["data"].values_at("version", "status", "author_kind")
      post_json "#{path}/plans", standard_plan, @analyst_headers
      assert_response :unprocessable_content
      assert_match(/already has draft plan v1/, json["detail"])

      decision = "#{path}/plans/1/decision"
      post_json decision, { decision: "approved" }, @anon_post_headers
      assert_response :unauthorized
      post_json decision, { decision: "approved" }, @analyst_headers
      assert_response :forbidden, "agents never approve plans"
      post_json "#{path}/plans/9/decision", { decision: "approved" }, @manager_headers
      assert_response :not_found
      post_json decision, { decision: "approved" }, @manager_headers
      assert_response :forbidden, "the plan routes work to Media, which the Software manager cannot manage"
      assert_match(/manage rights on media/, json["detail"])
      post_json decision, { decision: "maybe" }, @admin_headers
      assert_response :unprocessable_content

      post_json decision, { decision: "approved", note: "Scope agreed with the customer" }, @admin_headers
      assert_response :ok
      assert_equal [ "approved", "Scope agreed with the customer" ], json["data"].values_at("status", "decision_note")
      assert_equal %w[build illustration requirements verify], json.dig("data", "work_order_keys").keys.sort
      post_json decision, { decision: "approved" }, @admin_headers
      assert_response :unprocessable_content

      get path, headers: @viewer_headers
      assert_response :ok
      data = json["data"]
      assert_equal [ "planned", 1, nil ], data.values_at("state", "current_plan_version", "draft_plan_version")
      parent = data["parent_work_order"]
      assert_equal [ request.title, "draft", 0 ], parent.values_at("title", "state", "delegation_depth")
      items = data["work_items"]
      assert_equal %w[requirements illustration build verify], items.map { _1["ref"] }
      assert_equal [ 0, 0, 1, 2 ], items.map { _1["level"] }
      assert items.all? { _1.dig("work_order", "parent_work_order_id") == parent["id"] && _1.dig("work_order", "delegation_depth") == 1 }
      by_ref = items.index_by { _1["ref"] }
      assert_equal [ "software.product.business-analyst" ], [ by_ref.dig("requirements", "work_order", "responsible_agent", "handle") ]
      assert_equal [ by_ref.dig("build", "work_order", "key") ], by_ref.dig("verify", "dependencies").map { _1["work_order_key"] }
      illustration = by_ref.fetch("illustration")
      assert_equal [ "media", "software", false ],
                   [ illustration.dig("work_order", "company", "key"), illustration.dig("work_order", "requesting_company", "key"), illustration["required"] ]
      assert_equal({ "total" => 4, "required" => 3, "accepted_required" => 0, "delivered" => 0, "by_state" => { "draft" => 4 },
                     "progress_percent" => 0, "ready_for_delivery" => false, "derived_status" => "not_started" }, data["rollup"])
      assert_equal %w[received start_analysis plan_submitted approve_plan], data["events"].map { _1["event"] }
      assert Governance::OutboxEvent.where(enterprise: @enterprise, event_type: "customer_request.plan_decided").exists?
      assert_equal 2, Governance::OutboxEvent.where(enterprise: @enterprise, event_type: "work_order.dependency_added").count

      # The dependency gate: build cannot be queued while requirements is not accepted.
      build_key = by_ref.dig("build", "work_order", "key")
      build = WorkManagement::WorkOrder.find_by!(key: build_key)
      WorkManagement::Lifecycle.transition!(work_order: build, event: "mark_ready", actor: Governance::Actor.for_principal(@manager))
      post_json "/api/v1/approvals/#{build.approvals.first.id}/resolve", { status: "approved" }, @admin_headers
      assert_response :ok
      post_json "/api/v1/work_orders/#{build_key}/transitions", { event: "enqueue" }, @manager_headers
      assert_response :unprocessable_content
      assert_match(/waits for dependencies that are not accepted yet: #{by_ref.dig('requirements', 'work_order', 'key')} \(draft\)/, json["detail"])
      get path, headers: @viewer_headers
      blocker = json.dig("data", "blockers").find { _1["kind"] == "dependency_not_delivered" }
      assert_equal [ "warning", build_key ], blocker.values_at("severity", "work_order_key")
      assert_equal "in_progress", json.dig("data", "rollup", "derived_status")
    end

    test "a failed child is replanned as a new version; history is kept; dropping running work is refused" do
      request = intake!(enterprise: @enterprise, company: @software, principal: @manager)
      analyzing!(request, @analyst)
      approved_plan!(request, author: @analyst, approver: @admin)
      path = "/api/v1/customer_requests/#{request.key}"
      post_json "#{path}/transitions", { event: "start_delivery" }, @analyst_headers
      assert_response :forbidden
      post_json "#{path}/transitions", { event: "start_delivery" }, @manager_headers
      assert_response :ok
      assert_equal "in_delivery", json.dig("data", "state")

      requirements = child(request, "requirements")
      build = child(request, "build")
      drive_to_running!(requirements, author: @manager, approver: @admin)

      dropping = { "summary" => "Drop the running requirements work",
                   "items" => [ plan_item("build", title: "Build the export fix", work_order_key: build.key) ] }
      post_json "#{path}/plans", dropping, @manager_headers
      assert_response :created
      post_json "#{path}/plans/2/decision", { decision: "approved" }, @manager_headers
      assert_response :unprocessable_content, "the author of a plan cannot approve it"
      assert_match(/independent review/, json["detail"])
      post_json "#{path}/plans/2/decision", { decision: "approved" }, @admin_headers
      assert_response :unprocessable_content
      assert_match(/drops #{requirements.key} \(running\)/, json["detail"])
      post_json "#{path}/plans/2/decision", { decision: "rejected", note: "Requirements work is still running" }, @manager_headers
      assert_response :ok
      assert_equal "rejected", json.dig("data", "status")

      WorkManagement::Lifecycle.transition!(work_order: requirements, event: "fail", actor: Governance::Actor.for_principal(@manager),
                                            reason: "Customer contact unreachable")
      get path, headers: @viewer_headers
      failed = json.dig("data", "blockers").find { _1["kind"] == "work_order_failed" }
      assert_equal [ "critical", requirements.key ], failed.values_at("severity", "work_order_key")
      assert_equal "attention_needed", json.dig("data", "rollup", "derived_status")

      v1_items = request.reload.plans.find_by!(version: 1).items
      revision = {
        "summary" => "Replace the failed requirements work; keep the rest",
        "revision_reason" => "#{requirements.key} failed: customer contact unreachable",
        "trigger_work_order_key" => requirements.key,
        "items" => [
          plan_item("requirements-2", title: "Clarify requirements with the new contact"),
          v1_items[1].merge("depends_on" => [ "requirements-2" ], "work_order_key" => build.key),
          v1_items[2].merge("work_order_key" => child(request, "verify").key),
          v1_items[3].merge("work_order_key" => child(request, "illustration").key)
        ]
      }
      post_json "#{path}/plans", revision, @manager_headers
      assert_response :created
      assert_equal [ 3, 1, requirements.key ], json["data"].values_at("version", "supersedes_version", "trigger_work_order_key")
      post_json "#{path}/plans/3/decision", { decision: "approved", note: "Replan after failure" }, @admin_headers
      assert_response :ok

      assert_equal "cancelled", requirements.reload.state, "the dropped failed child is cancelled, not deleted"
      assert_equal "Superseded by plan v3 of #{request.key}", requirements.transitions.order(:occurred_at).last.reason
      requirements2 = child(request, "requirements-2")
      assert_equal [ requirements2.id ], WorkManagement::Dependencies.unmet_blocking(build).map(&:id)
      retired = WorkManagement::WorkOrderDependency.find_by!(work_order: build, depends_on: requirements)
      assert_equal "Superseded by plan v3 of #{request.key}", retired.retired_reason

      get path, headers: @viewer_headers
      data = json["data"]
      assert_equal [ [ 3, "approved" ], [ 2, "rejected" ], [ 1, "superseded" ] ], data["plans"].map { _1.values_at("version", "status") }
      assert_equal "in_delivery", data["state"]
      assert_equal %w[requirements-2 illustration build verify], data["work_items"].map { _1["ref"] }
      assert_not data["blockers"].any? { _1["work_order_key"] == requirements.key }, "the cancelled child left the plan"
      assert_equal %w[received start_analysis plan_submitted approve_plan start_delivery plan_submitted plan_rejected plan_submitted plan_approved],
                   data["events"].map { _1["event"] }
      assert_equal "Replan after failure", data["events"].last["reason"]
    end

    test "delivery once every required child is accepted, then the customer's answer" do
      request = intake!(enterprise: @enterprise, company: @software, principal: @manager)
      analyzing!(request, @manager)
      approved_plan!(request, author: @analyst, approver: @admin)
      path = "/api/v1/customer_requests/#{request.key}"

      post_json "#{path}/delivery", { note: "Too early" }, @manager_headers
      assert_response :unprocessable_content
      assert_match(/not every required Work Order is accepted/, json["detail"])

      %w[requirements build verify].each { drive_to_accepted!(child(request, _1), author: @manager, approver: @admin) }
      get path, headers: @viewer_headers
      rollup = json.dig("data", "rollup")
      assert_equal [ 3, 100, true, "ready_for_delivery" ], rollup.values_at("accepted_required", "progress_percent", "ready_for_delivery", "derived_status")

      post_json "#{path}/delivery", {}, @anon_post_headers
      assert_response :unauthorized
      post_json "#{path}/delivery", {}, @viewer_headers
      assert_response :forbidden
      post_json "#{path}/delivery", {}, @analyst_headers
      assert_response :forbidden, "agents never deliver"
      post_json "#{path}/delivery", {}, @media_headers
      assert_response :not_found
      post_json "#{path}/delivery", { note: "Release 2026.12" }, @manager_headers
      assert_response :ok
      assert_equal "delivered", json.dig("data", "state")
      assert_equal %w[delivered delivered delivered draft], %w[requirements build verify illustration].map { child(request, _1).state }

      acceptance = "#{path}/customer_acceptance"
      post_json acceptance, { decision: "accepted" }, @anon_post_headers
      assert_response :unauthorized
      post_json acceptance, { decision: "accepted" }, @analyst_headers
      assert_response :forbidden
      post_json acceptance, { decision: "accepted" }, @media_headers
      assert_response :not_found
      post_json acceptance, { decision: "revision_requested" }, @manager_headers
      assert_response :unprocessable_content, "a revision request says what to change"
      post_json acceptance, { decision: "revision_requested", note: "Add a progress indicator" }, @manager_headers
      assert_response :ok
      assert_equal "in_delivery", json.dig("data", "state")

      post_json "#{path}/delivery", { note: "Progress indicator added" }, @manager_headers
      assert_response :ok
      post_json acceptance, { decision: "accepted", note: "Confirmed by Dana on the phone" }, @manager_headers
      assert_response :ok
      post_json acceptance, { decision: "accepted" }, @manager_headers
      assert_response :unprocessable_content

      get path, headers: @viewer_headers
      data = json["data"]
      assert_equal [ "delivered", "accepted", "Confirmed by Dana on the phone", "Progress indicator added" ],
                   data.values_at("state", "customer_acceptance", "customer_acceptance_note", "delivery_note")
      assert_equal "delivered", data.dig("rollup", "derived_status")
      assert_equal %w[deliver request_revision deliver customer_accepted], data["events"].map { _1["event"] }.last(4)
      assert_equal [ request.key ], Governance::AuditEvent.where(enterprise: @enterprise, action: "customer_request.customer_accepted").pluck(:subject_key)
    end

    test "declining needs a person and a reason and is final" do
      request = intake!(enterprise: @enterprise, company: @software, principal: @manager)
      path = "/api/v1/customer_requests/#{request.key}"
      post_json "#{path}/transitions", { event: "decline" }, @manager_headers
      assert_response :unprocessable_content
      assert_match(/requires a reason/, json["detail"])
      post_json "#{path}/transitions", { event: "decline", reason: "Outside our service catalogue" }, @manager_headers
      assert_response :ok
      assert_equal "declined", json.dig("data", "state")
      post_json "#{path}/transitions", { event: "start_analysis" }, @manager_headers
      assert_response :unprocessable_content
      post_json "#{path}/plans", standard_plan, @manager_headers
      assert_response :unprocessable_content
      post_json "#{path}/delivery", {}, @manager_headers
      assert_response :unprocessable_content
      post_json "#{path}/customer_acceptance", { decision: "accepted" }, @manager_headers
      assert_response :unprocessable_content
      assert_equal "Outside our service catalogue", request.reload.decline_reason
    end

    test "plans naming unknown or inconsistent things are rejected before anything is created" do
      request = intake!(enterprise: @enterprise, company: @software, principal: @manager)
      analyzing!(request, @manager)
      path = "/api/v1/customer_requests/#{request.key}/plans"
      cases = {
        "unknown capability" => [ plan_item("a", capabilities: [ "software.nope" ]) ],
        "unknown company" => [ plan_item("a", company_key: "nope") ],
        "unknown dependency" => [ plan_item("a", depends_on: [ "b" ]) ],
        "duplicate ref" => [ plan_item("a"), plan_item("a") ],
        "self dependency" => [ plan_item("a", depends_on: [ "a" ]) ],
        "unit of another company" => [ plan_item("a", responsible_org_unit_key: "media.visual") ],
        "unknown agent" => [ plan_item("a", responsible_agent_handle: "software.nobody") ],
        "carried work order that is not a child" => [ plan_item("a", work_order_key: "WO-0999") ]
      }
      cases.each do |label, items|
        post_json path, { summary: "Case: #{label}", items: }, @manager_headers
        assert_response :unprocessable_content, label
      end
      post_json path, { summary: "Trigger outside the request", trigger_work_order_key: "WO-0999", items: [ plan_item("a") ] }, @manager_headers
      assert_response :unprocessable_content
      assert_equal 0, request.plans.count
      assert_equal 0, WorkManagement::WorkOrder.where(enterprise: @enterprise).count
    end

    test "requests of another enterprise are invisible" do
      request = intake!(enterprise: @enterprise, company: @software, principal: @manager)
      other_path = modified_blueprint do |doc|
        doc["key"] = "other-holding"
        doc["enterprise"] = { "key" => "other-ent", "name" => "Other Enterprise" }
      end
      other = import_blueprint(other_path).blueprint_import.enterprise
      assert_not_equal @enterprise.id, other.id
      outsider = create_human(other, email: "outsider@example.test", grants: [ [ :enterprise_admin, nil ] ])
      headers = bearer(Identity::ApiToken.issue!(principal: outsider, name: "outsider").last)

      get "/api/v1/customer_requests", headers: headers
      assert_response :ok
      assert_equal [], json["data"]
      get "/api/v1/customer_requests/#{request.key}", headers: headers
      assert_response :not_found
      post_json "/api/v1/customer_requests/#{request.key}/plans", standard_plan, headers
      assert_response :not_found
      post_json "/api/v1/customer_requests/#{request.key}/transitions", { event: "start_analysis" }, headers
      assert_response :not_found
    end
  end
end
