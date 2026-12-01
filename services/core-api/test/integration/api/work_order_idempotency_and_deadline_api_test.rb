require "test_helper"

module Api
  # ADR-0037: idempotent Work Order transitions (C-7.2-03) and the
  # deadline-overdue flag (C-7.1-02).
  class WorkOrderIdempotencyAndDeadlineApiTest < ActionDispatch::IntegrationTest
    T0 = Time.utc(2026, 12, 10, 12, 0, 0)

    setup do
      travel_to T0
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @other_manager = create_human(@enterprise, email: "mgr2@example.test", grants: [ [ :company_manager, "software" ] ])
      @manager_headers = bearer(Identity::ApiToken.issue!(principal: @manager, name: "mgr").last)
      @other_headers = bearer(Identity::ApiToken.issue!(principal: @other_manager, name: "mgr2").last)
    end

    teardown { travel_back }

    def create_work_order(title: "Idempotent work", deadline_at: nil)
      post "/api/v1/work_orders", params: { company_key: "software", title:, deadline_at: }, headers: @manager_headers, as: :json
      assert_response :created
      json.dig("data", "key")
    end

    def transition(key, body, headers: @manager_headers)
      post "/api/v1/work_orders/#{key}/transitions", params: body, headers:, as: :json
    end

    test "a transition replayed with the same idempotency key returns the stored result and changes nothing" do
      key = create_work_order
      body = { event: "start_clarification", reason: "Need the acceptance criteria", idempotency_key: "clarify-1" }
      transition(key, body)
      assert_response :ok
      first = json.dig("data", "transition")
      assert_equal "clarifying", json.dig("data", "work_order", "state")

      transition(key, body)
      assert_response :ok, "a replay is answered, not refused"
      assert_equal first, json.dig("data", "transition")
      wo = WorkManagement::WorkOrder.find_by!(key:)
      assert_equal 1, wo.transitions.count
      assert_equal 1, Governance::OutboxEvent.where(enterprise: @enterprise, event_type: "work_order.state_changed", aggregate_id: wo.id).count

      transition(key, body.merge(reason: "Different reason"))
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:idempotency-key-conflict", json["type"]
      transition(key, body, headers: @other_headers)
      assert_response :unprocessable_content, "another principal cannot replay someone else's key"
      assert_equal "urn:aeos:problem:idempotency-key-conflict", json["type"]

      transition(key, { event: "mark_ready", idempotency_key: "x" * 129 })
      assert_response :unprocessable_content
      transition(key, { event: "mark_ready", idempotency_key: "with space" })
      assert_response :unprocessable_content
      assert_equal "clarifying", wo.reload.state

      transition(key, { event: "mark_ready", idempotency_key: "ready-1" })
      assert_response :ok
      transition(key, { event: "mark_ready", idempotency_key: "clarify-1" })
      assert_response :unprocessable_content, "a key names one request per Work Order"

      other = create_work_order(title: "Another order")
      transition(other, body)
      assert_response :ok, "keys are scoped to their Work Order"
      assert_equal 3, WorkManagement::WorkOrderTransition.where.not(idempotency_key: nil).count
    end

    test "a failed transition stores nothing, so the key can be retried" do
      key = create_work_order
      transition(key, { event: "approve", idempotency_key: "approve-early" })
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:work-order-transition-invalid", json["type"]
      transition(key, { event: "start_clarification", idempotency_key: "approve-early" })
      assert_response :ok
    end

    test "work orders past their deadline are flagged until they are settled" do
      overdue = create_work_order(title: "Overdue", deadline_at: (T0 - 1.hour).iso8601)
      future = create_work_order(title: "Due later", deadline_at: (T0 + 1.day).iso8601)
      none = create_work_order(title: "No deadline")

      get "/api/v1/work_orders", headers: @manager_headers
      assert_response :ok
      flags = json["data"].to_h { [ _1["key"], _1["deadline_overdue"] ] }
      assert_equal({ overdue => true, future => false, none => false }, flags.slice(overdue, future, none))

      travel_to T0 + 2.days
      get "/api/v1/work_orders/#{future}", headers: @manager_headers
      assert_equal true, json.dig("data", "deadline_overdue"), "the flag follows the clock, not the stored row"

      transition(overdue, { event: "cancel", reason: "No longer needed" })
      assert_response :ok
      assert_equal false, json.dig("data", "work_order", "deadline_overdue"), "cancelled work is settled"
    end
  end
end
