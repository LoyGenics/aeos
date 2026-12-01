require "test_helper"

module Api
  # Read-only anti-sprawl report over the organization tables (C-14.5-01, ADR-0037).
  class SprawlReportApiTest < ActionDispatch::IntegrationTest
    T0 = Time.utc(2026, 12, 10, 12, 0, 0)

    setup do
      travel_to T0
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      nobody = create_human(@enterprise, email: "nobody@example.test")
      @admin_headers = bearer(Identity::ApiToken.issue!(principal: admin, name: "admin").last)
      @viewer_headers = bearer(Identity::ApiToken.issue!(principal: viewer, name: "viewer").last)
      @nobody_headers = bearer(Identity::ApiToken.issue!(principal: nobody, name: "nobody").last)
      @admin = admin
    end

    teardown { travel_back }

    test "the report measures the visible organization and changes nothing" do
      get "/api/v1/evolution/sprawl_report"
      assert_response :unauthorized
      get "/api/v1/evolution/sprawl_report", headers: @nobody_headers
      assert_response :forbidden

      parent = Organizations::OrgUnit.find_by!(enterprise: @enterprise, key: "software.product")
      Organizations::OrgUnit.create!(enterprise: @enterprise, company: @software, parent:, kind: "temporary_team", key: "software.release-taskforce",
                                     name: "Release taskforce", expires_at: T0 - 1.day)
      media = Organizations::Company.find_by!(enterprise: @enterprise, key: "media")
      Organizations::OrgUnit.create!(enterprise: @enterprise, company: media, parent: Organizations::OrgUnit.find_by!(enterprise: @enterprise, key: "media.visual"),
                                     kind: "temporary_team", key: "media.campaign-squad", name: "Campaign squad", expires_at: T0 - 1.day)
      analyst = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      backend = Execution::Backend.create!(enterprise: @enterprise, descriptor: build_backend_descriptor)
      wo, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: @admin,
                                              attributes: { title: "Measured work" }, actor: Governance::Actor.for_principal(@admin))
      [ T0 - 2.days, T0 - 2.days + 1.hour, T0 - 40.days ].each do |started|
        travel_to(started) do
          Execution::RunOrchestrator.start!(enterprise: @enterprise, work_order: wo, agent: analyst, execution_backend: backend,
                                            actor: Governance::Actor.for_principal(@admin), standards_lock_digest: SAMPLE_LOCK_DIGEST)
        end
      end
      before = [ Organizations::OrgUnit.count, Workforce::Agent.where(status: "active").count, Governance::AuditEvent.count ]

      get "/api/v1/evolution/sprawl_report", headers: @viewer_headers
      assert_response :ok
      data = json["data"]
      assert_equal 30, data["window_days"]
      assert_equal %w[holding software], data["findings"].map { _1.dig("company", "key") }.uniq.sort, "only the visible companies are measured"
      expired = data["findings"].select { _1["type"] == "expired_temporary_team" }
      assert_equal [ "Temporary team \"Release taskforce\"" ], expired.map { _1["detail"][/\ATemporary team "[^"]+"/] }
      analyst_finding = data["findings"].find { _1["type"] == "underutilized_agent" && _1["affected_ids"] == [ analyst.id ] }
      assert_equal 0.0333, analyst_finding.dig("metrics", "utilization"), "one active day in the last 30; the run 40 days ago is outside the window"
      assert_equal "reassign", analyst_finding["recommended_action"]
      agents_without_runs = data["findings"].count { _1["type"] == "underutilized_agent" && _1["recommended_action"] == "retire" }
      assert_equal data.dig("summary", "active_agent_count") - 1, agents_without_runs, "no recorded run is utilization 0, never an estimate"
      assert_match(/agent run started by the agent/, data.dig("inputs", "utilization"))

      get "/api/v1/evolution/sprawl_report", params: { company: "media" }, headers: @admin_headers
      assert_equal [ "media" ], json.dig("data", "findings").map { _1.dig("company", "key") }.uniq
      assert_equal [ "Temporary team \"Campaign squad\"" ],
                   json.dig("data", "findings").select { _1["type"] == "expired_temporary_team" }.map { _1["detail"][/\ATemporary team "[^"]+"/] }
      assert_equal before, [ Organizations::OrgUnit.count, Workforce::Agent.where(status: "active").count, Governance::AuditEvent.count ]
    end
  end
end
