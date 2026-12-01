require "test_helper"

module Api
  # FinOps department and agent breakdowns (ADR-0037, C-20.3-02), scoped to
  # what the principal may see.
  class FinopsBreakdownsApiTest < ActionDispatch::IntegrationTest
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      @admin_headers = bearer(Identity::ApiToken.issue!(principal: admin, name: "admin").last)
      @viewer_headers = bearer(Identity::ApiToken.issue!(principal: viewer, name: "viewer").last)

      product = Organizations::OrgUnit.find_by!(enterprise: @enterprise, key: "software.product")
      visual = Organizations::OrgUnit.find_by!(enterprise: @enterprise, key: "media.visual")
      analyst = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      illustrator = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "media.visual.illustrator")
      record(org_unit: product, agent: analyst, amount: "1.25")
      record(org_unit: product, agent: analyst, amount: nil, measurement: "unknown")
      # A media illustrator lent to a software Work Order: the cost is software's.
      record(org_unit: visual, agent: illustrator, amount: "2")
      record(org_unit: nil, agent: nil, amount: "0.5", measurement: "estimated")
    end

    def record(org_unit:, agent:, amount:, measurement: "actual")
      Finance::UsageEvent.create!(enterprise: @enterprise, company: @software, org_unit:, agent:, kind: "cost", unit: "USD", currency: "USD",
                                  amount: amount && BigDecimal(amount), measurement:, source: "provider_telemetry", phase: "inference",
                                  occurred_at: Time.utc(2026, 12, 1, 9))
    end

    def rows(key, subject)
      json.dig("data", key).map do |entry|
        [ entry["attribution"], entry.dig(subject, subject == "agent" ? "handle" : "key"), entry["event_count"],
          entry.dig("by_measurement", "actual").map { _1["total"] }, entry.dig("by_measurement", "unknown").size ]
      end
    end

    test "cost is broken down by department and agent; what the principal cannot see is grouped, never named" do
      get "/api/v1/finops/summary", headers: @admin_headers
      assert_response :ok
      assert_equal [
        [ "attributed", "media.visual", 1, [ "2" ], 0 ],
        [ "attributed", "software.product", 2, [ "1.25" ], 1 ],
        [ "unattributed", nil, 1, [], 0 ]
      ], rows("by_org_unit", "org_unit")
      assert_equal "software", json.dig("data", "by_org_unit", 1, "company", "key")
      assert_equal [
        [ "attributed", "media.visual.illustrator", 1, [ "2" ], 0 ],
        [ "attributed", "software.product.business-analyst", 2, [ "1.25" ], 1 ],
        [ "unattributed", nil, 1, [], 0 ]
      ], rows("by_agent", "agent")

      get "/api/v1/finops/summary", params: { company: "software" }, headers: @viewer_headers
      assert_response :ok
      assert_equal 4, json.dig("data", "event_count"), "a software viewer sees all of software's cost"
      assert_equal [
        [ "attributed", "software.product", 2, [ "1.25" ], 1 ],
        [ "not_visible", nil, 1, [ "2" ], 0 ],
        [ "unattributed", nil, 1, [], 0 ]
      ], rows("by_org_unit", "org_unit")
      assert_nil json.dig("data", "by_org_unit", 1, "company"), "an invisible department's company is not named either"
      assert_equal [
        [ "attributed", "software.product.business-analyst", 2, [ "1.25" ], 1 ],
        [ "not_visible", nil, 1, [ "2" ], 0 ],
        [ "unattributed", nil, 1, [], 0 ]
      ], rows("by_agent", "agent")
      assert_nil json.dig("data", "by_agent", 0, "by_measurement", "unknown", 0, "total"), "unknown cost stays null, never zero"
    end
  end
end
