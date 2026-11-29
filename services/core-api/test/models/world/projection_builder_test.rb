require "test_helper"

module World
  class ProjectionBuilderTest < ActiveSupport::TestCase
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @holding = Organizations::Company.find_by!(enterprise: @enterprise, key: "holding")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @actor = Governance::Actor.for_principal(@admin)
      @agent = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      @qa = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.qa.qa-engineer")
      @backend = Execution::Backend.create!(enterprise: @enterprise, descriptor: build_backend_descriptor)
    end

    test "builds schema-valid scenes across zoom levels with deterministic Concept A portraits" do
      visible_ids = [ @holding.id, @software.id ]

      overview = ProjectionBuilder.build_scene(enterprise: @enterprise, level: "enterprise_world", visible_company_ids: visible_ids)
      assert_equal "aeos.world-scene/v1", overview["schema"]
      assert_equal "production", overview["data_origin"]
      assert_equal %w[holding software], overview["locations"].map { _1["entity_key"] }
      ba = overview["characters"].find { _1["agent_handle"] == "software.product.business-analyst" }
      assert_equal "portrait-business-analyst", ba["portrait_asset_key"]

      interior = ProjectionBuilder.build_scene(enterprise: @enterprise, level: "company_interior", visible_company_ids: visible_ids, company_key: "software")
      assert_equal @software.id, interior.dig("scope", "company_id")
      assert interior["locations"].any? { _1["entity_key"] == "software.product" }

      dept = ProjectionBuilder.build_scene(enterprise: @enterprise, level: "department_workspace", visible_company_ids: visible_ids, org_unit_key: "software.product")
      assert_equal "software.product", dept.dig("scope", "org_unit_key")
      assert dept["locations"].any? { _1["entity_type"] == "workstation" }
    end

    test "anti-hallucination projection never fakes activity and marks stale runs accurately" do
      visible_ids = [ @holding.id, @software.id ]

      # Without any runs: every agent is strictly no_activity_recorded + idle
      idle_proj = ProjectionBuilder.build_projection(enterprise: @enterprise, visible_company_ids: visible_ids)
      assert_equal "production", idle_proj["data_origin"]
      assert_equal false, idle_proj["demo_banner_required"]
      assert idle_proj["agents"].all? { _1["operational_state"] == "no_activity_recorded" && _1["visual_state"] == "idle" }
      assert_empty idle_proj["interactions"]

      # Start a real run: only that agent transitions to running/working
      wo, = WorkManagement::Lifecycle.create!(
        enterprise: @enterprise, company: @software, requester_principal: @admin,
        attributes: { title: "Live projection run" }, actor: @actor
      )
      now = Time.current.utc.change(usec: 0)
      run = Execution::RunOrchestrator.start!(
        enterprise: @enterprise, work_order: wo, agent: @agent, execution_backend: @backend,
        actor: @actor, standards_lock_digest: SAMPLE_LOCK_DIGEST
      )
      run.update!(heartbeat_at: now)

      live_proj = ProjectionBuilder.build_projection(enterprise: @enterprise, visible_company_ids: visible_ids, now:)
      ba_state = live_proj["agents"].find { _1["agent_id"] == @agent.id }
      qa_state = live_proj["agents"].find { _1["agent_id"] == @qa.id }
      assert_equal "running", ba_state["operational_state"]
      assert_equal "working", ba_state["visual_state"]
      assert_equal false, ba_state["evidence_stale"]
      assert_equal "no_activity_recorded", qa_state["operational_state"]
      assert_equal "idle", qa_state["visual_state"]

      # Active interaction turns running into collaborating
      Execution::AgentInteraction.create!(
        enterprise: @enterprise, work_order: wo, source_agent: @agent, target_agent: @qa,
        kind: "consultation", started_event_id: run.last_evidence_event_id, started_at: now
      )
      collab_proj = ProjectionBuilder.build_projection(enterprise: @enterprise, visible_company_ids: visible_ids, now:)
      ba_collab = collab_proj["agents"].find { _1["agent_id"] == @agent.id }
      assert_equal "collaborating", ba_collab["visual_state"]
      assert_equal 1, collab_proj["interactions"].size

      # Stale heartbeat turns running into stale + degraded stream health
      stale_proj = ProjectionBuilder.build_projection(
        enterprise: @enterprise, visible_company_ids: visible_ids,
        staleness_threshold_seconds: 30, now: now + 120
      )
      ba_stale = stale_proj["agents"].find { _1["agent_id"] == @agent.id }
      assert_equal "stale", ba_stale["operational_state"]
      assert_equal "stale", ba_stale["visual_state"]
      assert_equal true, ba_stale["evidence_stale"]
      assert_equal "degraded", stale_proj["stream_health"]
    end
  end
end
