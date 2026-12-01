require "test_helper"

module Evolution
  # The Ruby port gives the results of @aeos/intelligence detectSprawl on the
  # scenario of packages/intelligence/test/orgEvolution.test.ts.
  class SprawlDetectorTest < ActiveSupport::TestCase
    ENT = "00000000-0000-4000-8000-000000000001".freeze
    COMP = "00000000-0000-4000-8000-000000000002".freeze

    def sprawling_org
      agent = { enterprise_id: ENT, company_id: COMP, department_id: "d-deep", capabilities: %w[rails sql],
                responsibilities: %w[build-api maintain-routes write-tests] }
      {
        enterprise_id: ENT, captured_at: "2026-11-26T12:00:00Z",
        departments: [ { id: "d-deep", company_id: COMP, name: "Deep Sub-Sub-Team", management_depth: 5, status: "active" } ],
        agents: [
          agent.merge(id: "a-1", handle: "sw.api-dev", role_key: "api-developer", utilization: 0.15, status: "active"),
          agent.merge(id: "a-2", handle: "sw.backend-dev", role_key: "backend-developer", utilization: 0.0, status: "idle")
        ],
        temporary_teams: [
          { id: "team-legacy-migration", company_id: COMP, name: "Q3 Migration Taskforce", member_agent_ids: %w[a-1 a-2],
            expires_at: "2026-11-01T00:00:00Z", status: "active" }
        ]
      }
    end

    test "flags duplicate capabilities, overlapping roles, underutilized agents, expired teams and excessive layers like detectSprawl" do
      report = SprawlDetector.call(sprawling_org, underutilization_threshold: 0.25, role_overlap_threshold: 0.7, max_management_layers: 3)
      counts = report[:summary][:counts_by_type]

      assert_operator counts["duplicate_capability"], :>=, 1
      assert_operator counts["overlapping_role"], :>=, 1
      assert_equal 2, counts["underutilized_agent"]
      assert_equal 1, counts["expired_temporary_team"]
      assert_operator counts["excessive_management_layers"], :>=, 1

      idle = report[:findings].find { _1[:type] == "underutilized_agent" && _1[:affected_ids].include?("a-2") }
      assert_equal "retire", idle[:recommended_action]
      assert_equal "dissolve_team", report[:findings].find { _1[:type] == "expired_temporary_team" }[:recommended_action]
      assert_equal "flatten_hierarchy", report[:findings].find { _1[:type] == "excessive_management_layers" }[:recommended_action]

      # Same wording as the TypeScript function.
      details = report[:findings].map { _1[:detail] }
      assert_includes details, "Agent sw.api-dev (api-developer) has utilization 0.15, below threshold 0.25"
      assert_includes details, "Roles \"api-developer\" (a-1) and \"backend-developer\" (a-2) overlap by 100.0%"
      assert_includes details, "Department \"Deep Sub-Sub-Team\" (d-deep) has management depth 5, exceeding limit 3"
      assert_includes details, "2 agents duplicate capability set [rails|sql] across 2 role(s) and 1 department(s) with average utilization 0.07"
      assert_equal [ 2, 0.075 ], [ report[:summary][:active_agent_count], report[:summary][:average_utilization] ]
    end

    test "retired agents and teams, healthy agents and agents without compared skills produce no findings" do
      org = sprawling_org
      org[:departments] = []
      org[:temporary_teams].first[:status] = "retired"
      org[:agents] = [
        org[:agents].first.merge(utilization: 0.9, capabilities: [], responsibilities: %w[a]),
        org[:agents].last.merge(status: "retired")
      ]
      report = SprawlDetector.call(org)
      assert_empty report[:findings]
      assert_equal 1, report[:summary][:active_agent_count]
    end
  end
end
