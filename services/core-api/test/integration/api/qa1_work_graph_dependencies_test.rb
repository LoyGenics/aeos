require "test_helper"

# QA1 adversarial review: W6/W10 integration. ADR-0025 §5 makes
# `work_order_dependencies` the authoritative dependency edges and says
# `work_orders.dependencies` "stays as captured input and is not read".
# The Operations Network work graph (ADR-0026) still draws blocks/informs edges
# from that unverified jsonb input and never reads the authoritative edges, so
# it hides real dependencies and shows ones nobody recorded (ADR-0014: visual
# views never fabricate operational activity).
module Api
  class Qa1WorkGraphDependenciesTest < ActionDispatch::IntegrationTest
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @headers = bearer(Identity::ApiToken.issue!(principal: @admin, name: "admin").last)
    end

    def work_order(title, dependencies: [])
      wo, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: @admin,
                                              attributes: { title:, dependencies: }, actor: actor_for(@admin))
      wo
    end

    def dependency_edges
      json.dig("data", "edges").select { %w[blocks informs].include?(_1["type"]) }.map { [ _1["type"], _1["source"], _1["target"] ] }
    end

    test "qa1 the work graph shows authoritative dependency edges" do
      build = work_order("Build the export fix")
      requirements = work_order("Clarify requirements")
      WorkManagement::Dependencies.add!(work_order: build, depends_on: requirements, actor: actor_for(@admin), origin: "api")

      get "/api/v1/operations/work_graph", headers: @headers
      assert_response :ok

      assert_includes dependency_edges, [ "blocks", "work_order:#{requirements.id}", "work_order:#{build.id}" ],
                      "the recorded edge #{build.key} depends on #{requirements.key} is missing from the work graph"
    end

    test "qa1 the work graph does not draw dependencies that were never recorded as edges" do
      unrelated = work_order("Unrelated work")
      claimed = work_order("Claims a dependency", dependencies: [ { "work_order_id" => unrelated.id, "type" => "blocks" } ])
      assert_empty WorkManagement::WorkOrderDependency.where(work_order_id: claimed.id)

      get "/api/v1/operations/work_graph", headers: @headers
      assert_response :ok

      assert_empty dependency_edges, "edges drawn from unverified work_orders.dependencies input: #{dependency_edges.inspect}"
    end
  end
end
