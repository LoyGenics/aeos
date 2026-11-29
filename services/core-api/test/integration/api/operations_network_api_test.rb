require "test_helper"

module Api
  class OperationsNetworkApiTest < ActionDispatch::IntegrationTest
    include OperationsNetworkScenario

    setup do
      build_operations_scenario
      @admin_headers = bearer(Identity::ApiToken.issue!(principal: @reviewer, name: "admin").last)
      viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      @viewer_headers = bearer(Identity::ApiToken.issue!(principal: viewer, name: "viewer").last)
      media_viewer = create_human(@enterprise, email: "media@example.test", grants: [ [ :viewer, "media" ] ])
      @media_headers = bearer(Identity::ApiToken.issue!(principal: media_viewer, name: "media").last)
      nobody = create_human(@enterprise, email: "nobody@example.test")
      @nobody_headers = bearer(Identity::ApiToken.issue!(principal: nobody, name: "nobody").last)
    end

    test "work graph: authorized, visibility-scoped, bounded, 404 for invisible roots and 422 for bad parameters" do
      get "/api/v1/operations/work_graph"
      assert_response :unauthorized
      get "/api/v1/operations/work_graph", headers: @nobody_headers
      assert_response :forbidden

      get "/api/v1/operations/work_graph", headers: @viewer_headers
      assert_response :ok
      assert_equal "work", json.dig("data", "graph")
      refute_includes json.dig("data", "nodes").map { _1["key"] }, @media_wo.key
      assert json.dig("data", "edges").any? { _1["type"] == "parent_of" }

      get "/api/v1/operations/work_graph", params: { root: @child.key, depth: 1 }, headers: @viewer_headers
      assert_response :ok
      assert_equal [ @parent.key, @child.key ].sort, json.dig("data", "nodes").map { _1["key"] }.sort

      get "/api/v1/operations/work_graph", params: { company: "software", state: "rejected,running" }, headers: @admin_headers
      assert_response :ok
      assert_equal [ @child.key, @dependent.key ].sort, json.dig("data", "nodes").map { _1["key"] }.sort

      get "/api/v1/operations/work_graph", params: { root: @child.key }, headers: @media_headers
      assert_response :not_found
      get "/api/v1/operations/work_graph", params: { state: "dreaming" }, headers: @viewer_headers
      assert_response :unprocessable_content
      get "/api/v1/operations/work_graph", params: { limit: "many" }, headers: @viewer_headers
      assert_response :unprocessable_content
    end

    test "interaction graph: recorded edges for visible Work Orders only" do
      get "/api/v1/operations/interaction_graph"
      assert_response :unauthorized
      get "/api/v1/operations/interaction_graph", headers: @nobody_headers
      assert_response :forbidden

      get "/api/v1/operations/interaction_graph", params: { work_order: @child.key }, headers: @viewer_headers
      assert_response :ok
      types = json.dig("data", "edges").map { _1["type"] }.sort
      assert_equal %w[handoff ran_after ran_after verified], types

      get "/api/v1/operations/interaction_graph", headers: @media_headers
      assert_response :ok
      assert_empty json.dig("data", "edges"), "media sees none of the software activity"

      get "/api/v1/operations/interaction_graph", params: { work_order: @child.key }, headers: @media_headers
      assert_response :not_found
      get "/api/v1/operations/interaction_graph", params: { since: "last tuesday" }, headers: @viewer_headers
      assert_response :unprocessable_content
    end

    test "experience graph: episodes, lessons and retrievals scoped to the principal" do
      get "/api/v1/operations/experience_graph"
      assert_response :unauthorized
      get "/api/v1/operations/experience_graph", headers: @nobody_headers
      assert_response :forbidden

      get "/api/v1/operations/experience_graph", headers: @viewer_headers
      assert_response :ok
      node_types = json.dig("data", "nodes").map { _1["type"] }.uniq.sort
      assert_equal %w[episode impact_prediction lesson work_order], node_types
      assert json.dig("data", "edges").any? { _1["type"] == "retrieved_for" }

      get "/api/v1/operations/experience_graph", params: { work_order: @child.key }, headers: @viewer_headers
      assert_response :ok
      assert_equal @child.key, json.dig("data", "limits", "focus_work_order_key")
      assert json.dig("data", "nodes").none? { _1["key"] == @dependent.key }, "focus keeps only the Work Order's own experience"

      get "/api/v1/operations/experience_graph", headers: @media_headers
      assert_response :ok
      assert_empty json.dig("data", "nodes")

      get "/api/v1/operations/experience_graph", params: { work_order: @child.key }, headers: @media_headers
      assert_response :not_found
      get "/api/v1/operations/experience_graph", params: { limit: 0 }, headers: @viewer_headers
      assert_response :unprocessable_content
    end

    test "trace and investigation: ordered evidence for visible Work Orders, 404 otherwise" do
      get "/api/v1/operations/work_orders/#{@child.key}/trace"
      assert_response :unauthorized
      get "/api/v1/operations/work_orders/#{@child.key}/trace", headers: @media_headers
      assert_response :not_found
      get "/api/v1/operations/work_orders/WO-9999/trace", headers: @admin_headers
      assert_response :not_found
      get "/api/v1/operations/work_orders/#{@child.key}/trace", params: { staleness_threshold_seconds: 1 }, headers: @viewer_headers
      assert_response :unprocessable_content

      get "/api/v1/operations/work_orders/#{@child.key}/trace", headers: @viewer_headers
      assert_response :ok
      data = json["data"]
      assert_equal @child.key, data.dig("work_order", "key")
      assert_equal 4, data["runs"].size
      assert_equal "terminal", data.dig("liveness", "state")
      assert_equal "rejected", data.dig("qa_verdict", "outcome_status")
      assert_equal "rejected", data["entries"].last["work_order_state"]

      get "/api/v1/operations/work_orders/#{@dependent.key}/trace", params: { staleness_threshold_seconds: 5 }, headers: @viewer_headers
      assert_response :ok
      assert_equal "stale", json.dig("data", "liveness", "state"), "the run started at a past time has no fresh evidence"

      get "/api/v1/operations/work_orders/#{@child.key}/investigation"
      assert_response :unauthorized
      get "/api/v1/operations/work_orders/#{@child.key}/investigation", headers: @media_headers
      assert_response :not_found

      get "/api/v1/operations/work_orders/#{@child.key}/investigation", headers: @viewer_headers
      assert_response :ok
      data = json["data"]
      assert_equal %w[observation hypothesis], data["episodes"].sole["relations"].map { _1["evidence_level"] }
      assert_equal false, data["causal_support_recorded"]
      assert_equal "tests_failed", data.dig("outcome", "unsuccessful_runs").sole.dig("failure", "code")
    end

    test "organization changes: date range, company filter and visibility" do
      get "/api/v1/operations/organization_changes"
      assert_response :unauthorized
      get "/api/v1/operations/organization_changes", headers: @nobody_headers
      assert_response :forbidden

      get "/api/v1/operations/organization_changes", params: { per_page: 5 }, headers: @admin_headers
      assert_response :ok
      assert_equal 5, json["data"].size
      assert json.dig("meta", "total") > 5
      times = json["data"].map { _1["occurred_at"] }
      assert_equal times.sort, times

      get "/api/v1/operations/organization_changes", params: { company: "media" }, headers: @media_headers
      assert_response :ok
      assert json["data"].all? { _1["subject_key"].start_with?("media") }

      get "/api/v1/operations/organization_changes", params: { from: "2000-01-01", to: "2000-01-02" }, headers: @admin_headers
      assert_response :ok
      assert_equal 0, json.dig("meta", "total")
      assert_equal "2000-01-02T23:59:59Z", json.dig("meta", "to")

      get "/api/v1/operations/organization_changes", params: { company: "media" }, headers: @viewer_headers
      assert_response :unprocessable_content, "a company outside the principal's grants is unknown to them"
      get "/api/v1/operations/organization_changes", params: { from: "2026-02-01", to: "2026-01-01" }, headers: @admin_headers
      assert_response :unprocessable_content
    end
  end
end
