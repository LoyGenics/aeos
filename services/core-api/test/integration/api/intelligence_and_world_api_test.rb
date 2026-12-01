require "test_helper"

module Api
  class IntelligenceAndWorldApiTest < ActionDispatch::IntegrationTest
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @reviewer = create_human(@enterprise, email: "reviewer@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      @media_viewer = create_human(@enterprise, email: "media@example.test", grants: [ [ :viewer, "media" ] ])
      @nobody = create_human(@enterprise, email: "nobody@example.test")

      @admin_headers = bearer(Identity::ApiToken.issue!(principal: @admin, name: "admin").last)
      @reviewer_headers = bearer(Identity::ApiToken.issue!(principal: @reviewer, name: "reviewer").last)
      @manager_headers = bearer(Identity::ApiToken.issue!(principal: @manager, name: "mgr").last)
      @viewer_headers = bearer(Identity::ApiToken.issue!(principal: @viewer, name: "viewer").last)
      @media_headers = bearer(Identity::ApiToken.issue!(principal: @media_viewer, name: "media").last)
      @nobody_headers = bearer(Identity::ApiToken.issue!(principal: @nobody, name: "nobody").last)
      @anon_post_headers = { "X-CSRF-Token" => csrf_token }
    end

    test "experience episodes and lessons API enforces invariants and held-out verification gates" do
      actor = Governance::Actor.for_principal(@admin)
      backend = Execution::Backend.create!(enterprise: @enterprise, descriptor: build_backend_descriptor)
      wo, = WorkManagement::Lifecycle.create!(
        enterprise: @enterprise, company: @software, requester_principal: @admin,
        attributes: { title: "Experience episode WO", risk: { "classification" => "medium", "domains" => [] } }, actor:
      )
      author_agent = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      qa_agent = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.qa.qa-engineer")

      author_run = Execution::RunOrchestrator.start!(
        enterprise: @enterprise, work_order: wo, agent: author_agent, execution_backend: backend,
        actor:, standards_lock_digest: SAMPLE_LOCK_DIGEST
      )
      pred = Execution::RunOrchestrator.record_impact_prediction!(
        agent_run: author_run,
        payload: build_impact_prediction(agent_run: author_run, recorded_at: "2026-11-22T09:00:00Z"),
        actor:,
        received_at: Time.iso8601("2026-11-22T09:01:00Z")
      )
      Execution::RunOrchestrator.complete!(
        agent_run: author_run, status: "completed",
        execution_metadata: build_execution_metadata(agent_run: author_run), actor:
      )

      qa_run = Execution::RunOrchestrator.start!(
        enterprise: @enterprise, work_order: wo, agent: qa_agent, execution_backend: backend,
        actor:, standards_lock_digest: SAMPLE_LOCK_DIGEST
      )
      Execution::RunOrchestrator.complete!(
        agent_run: qa_run, status: "completed",
        execution_metadata: build_execution_metadata(agent_run: qa_run, started_at: "2026-11-22T10:00:00Z", ended_at: "2026-11-22T10:15:00Z"), actor:
      )

      synthetic_ep = build_episode(enterprise: @enterprise, company: @software, work_order: wo, author_run:, qa_run:, prediction: pred, data_origin: "synthetic_fixture")
      prod_ep = build_episode(enterprise: @enterprise, company: @software, work_order: wo, author_run:, qa_run:, prediction: pred, data_origin: "production")

      # Episodes GET / POST
      get "/api/v1/experience/episodes"
      assert_response :unauthorized
      get "/api/v1/experience/episodes", headers: @nobody_headers
      assert_response :forbidden

      post "/api/v1/experience/episodes", params: { episode: prod_ep }, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "/api/v1/experience/episodes", params: { episode: prod_ep }, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/experience/episodes", params: { episode: synthetic_ep }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content

      post "/api/v1/experience/episodes", params: { episode: prod_ep }, headers: @manager_headers, as: :json
      assert_response :created
      episode_db_id = json.dig("data", "id")
      assert_equal "production", json.dig("data", "data_origin")

      get "/api/v1/experience/episodes", params: { data_origin: "production" }, headers: @viewer_headers
      assert_response :ok
      assert_equal [ episode_db_id ], json["data"].map { _1["id"] }

      # Lessons GET / POST / transition
      get "/api/v1/experience/lessons"
      assert_response :unauthorized
      get "/api/v1/experience/lessons", headers: @nobody_headers
      assert_response :forbidden

      lesson_params = {
        company_key: "software",
        source_episode_id: episode_db_id,
        key: "shared-scope-parity",
        distillation_level: "L1",
        evidence_level: "supported",
        title: "Add parity tests before editing shared scopes",
        mechanism: "Paired runs isolated the regression to a shared date scope.",
        recommendation: { action: "require", subject: "parity tests before editing shared scopes" }
      }
      post "/api/v1/experience/lessons", params: lesson_params, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "/api/v1/experience/lessons", params: lesson_params, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/experience/lessons", params: { company_key: "software", key: "bad" }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content

      post "/api/v1/experience/lessons", params: lesson_params.merge(distillation_level: "L2"), headers: @manager_headers, as: :json
      assert_response :unprocessable_content

      post "/api/v1/experience/lessons", params: lesson_params, headers: @manager_headers, as: :json
      assert_response :created
      lesson_id = json.dig("data", "id")
      assert_equal "candidate", json.dig("data", "status")
      assert_equal 1, json.dig("data", "version")
      assert_match(/\Asha256:[0-9a-f]{64}\z/, json.dig("data", "digest"))

      get "/api/v1/experience/lessons", params: { status: "candidate" }, headers: @viewer_headers
      assert_response :ok
      assert_equal [ lesson_id ], json["data"].map { _1["id"] }

      post "/api/v1/experience/lessons/#{lesson_id}/transition", params: { to_status: "evaluated" }, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "/api/v1/experience/lessons/#{lesson_id}/transition", params: { to_status: "evaluated" }, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/experience/lessons/#{lesson_id}/transition", params: { to_status: "evaluated" }, headers: @media_headers, as: :json
      assert_response :not_found
      post "/api/v1/experience/lessons/#{lesson_id}/transition", params: { to_status: "verified" }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content

      # Claimed metadata is not evidence (ADR-0020): the former digest-shaped
      # held-out claim no longer verifies anything.
      post "/api/v1/experience/lessons/#{lesson_id}/transition", params: {
        to_status: "verified",
        evaluation_evidence: { held_out_cases: 4, passed: true, regressions: 0, report_digest: SAMPLE_LOCK_DIGEST }
      }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content

      post "/api/v1/experience/lessons/#{lesson_id}/transition", params: { to_status: "evaluated" }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content

      # The source episode is not held out, and the author cannot evaluate.
      post "/api/v1/experience/lessons/#{lesson_id}/transition", params: { to_status: "evaluated", held_out_episode_ids: [ episode_db_id ] }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      assert_includes json.dig("errors", "problems"), "evaluation.same_work_order"
      assert_includes json.dig("errors", "problems"), "evaluator.is_author"

      get "/api/v1/experience/lessons", params: { status: "candidate" }, headers: @viewer_headers
      assert_equal [ lesson_id ], json["data"].map { _1["id"] }
    end

    test "evolution proposals and research experiments API enforce approvals and canonical seals" do
      # Evolution proposals
      get "/api/v1/evolution/proposals"
      assert_response :unauthorized
      get "/api/v1/evolution/proposals", headers: @nobody_headers
      assert_response :forbidden

      proposal_doc = build_org_change_proposal(enterprise: @enterprise, company: @software, key: "OCP-1")
      post "/api/v1/evolution/proposals", params: { proposal: proposal_doc }, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "/api/v1/evolution/proposals", params: { proposal: proposal_doc }, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/evolution/proposals", params: { proposal: { schema: "bad", company_id: @software.id } }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content

      post "/api/v1/evolution/proposals", params: { proposal: proposal_doc }, headers: @manager_headers, as: :json
      assert_response :created
      proposal_id = json.dig("data", "id")
      approval_id = json.dig("data", "approval_id")
      assert_equal "pending", json.dig("data", "approval_status")

      get "/api/v1/evolution/proposals", params: { state: "proposed" }, headers: @viewer_headers
      assert_response :ok
      assert_equal [ proposal_id ], json["data"].map { _1["id"] }

      post "/api/v1/evolution/proposals/#{proposal_id}/transition", params: { to_state: "review" }, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "/api/v1/evolution/proposals/#{proposal_id}/transition", params: { to_state: "review" }, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/evolution/proposals/#{proposal_id}/transition", params: { to_state: "review" }, headers: @media_headers, as: :json
      assert_response :not_found

      post "/api/v1/evolution/proposals/#{proposal_id}/transition", params: { to_state: "review" }, headers: @manager_headers, as: :json
      assert_response :ok
      assert_equal "review", json.dig("data", "state")

      # Entering pilot before approval is rejected (422)
      review_entry = {
        reviewer_function: "enterprise_architecture",
        reviewer_id: @reviewer.id,
        verdict: "approve",
        evidence_refs: [ SecureRandom.uuid_v7 ],
        uncertainty: "Limited historical migration count in Software Co.",
        recorded_at: "2026-11-26T04:00:00Z"
      }
      post "/api/v1/evolution/proposals/#{proposal_id}/transition", params: { to_state: "pilot", reviews: [ review_entry ] }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content

      # Approve via independent reviewer, then transition to pilot
      post "/api/v1/approvals/#{approval_id}/resolve", params: { status: "approved", resolution_note: "Approved pilot" }, headers: @reviewer_headers, as: :json
      assert_response :ok

      post "/api/v1/evolution/proposals/#{proposal_id}/transition", params: { to_state: "pilot", reviews: [ review_entry ] }, headers: @manager_headers, as: :json
      assert_response :ok
      assert_equal "pilot", json.dig("data", "state")
      assert Governance::OutboxEvent.exists?(event_type: "organization.change_applied", aggregate_id: proposal_id)

      # Research experiments
      get "/api/v1/research/experiments"
      assert_response :unauthorized
      get "/api/v1/research/experiments", headers: @nobody_headers
      assert_response :forbidden

      manifest = build_experiment_manifest
      tampered_manifest = manifest.merge("research_question" => "Tampered question invalidates canonical seal digest.")

      post "/api/v1/research/experiments", params: { manifest: }, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "/api/v1/research/experiments", params: { manifest: }, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/research/experiments", params: { manifest: tampered_manifest }, headers: @admin_headers, as: :json
      assert_response :unprocessable_content

      post "/api/v1/research/experiments", params: { manifest: }, headers: @admin_headers, as: :json
      assert_response :created
      assert_equal "locked", json.dig("data", "status")
      assert_equal manifest.dig("seal", "digest"), json.dig("data", "manifest_digest")

      get "/api/v1/research/experiments", params: { track: "adaptive_agent", status: "locked" }, headers: @viewer_headers
      assert_response :ok
      assert_equal [ "EXP-ADAPT-001" ], json["data"].map { _1["experiment_id"] }
    end

    test "living world scene and anti-hallucination projection endpoints respect visibility" do
      get "/api/v1/world/scene"
      assert_response :unauthorized
      get "/api/v1/world/scene", headers: @nobody_headers
      assert_response :forbidden
      get "/api/v1/world/scene", params: { level: "company_interior", company_key: "media" }, headers: @viewer_headers
      assert_response :not_found
      get "/api/v1/world/scene", params: { level: "invalid_level" }, headers: @viewer_headers
      assert_response :unprocessable_content

      get "/api/v1/world/scene", params: { level: "enterprise_world" }, headers: @viewer_headers
      assert_response :ok
      assert_equal "aeos.world-scene/v1", json.dig("data", "schema")
      assert_equal %w[holding software], json.dig("data", "locations").map { _1["entity_key"] }

      get "/api/v1/world/projection"
      assert_response :unauthorized
      get "/api/v1/world/projection", headers: @nobody_headers
      assert_response :forbidden
      get "/api/v1/world/projection", params: { staleness_threshold_seconds: 1 }, headers: @viewer_headers
      assert_response :unprocessable_content

      get "/api/v1/world/projection", headers: @viewer_headers
      assert_response :ok
      assert_equal "aeos.visual-state-projection/v1", json.dig("data", "schema")
      assert_equal "production", json.dig("data", "data_origin")
      assert_equal false, json.dig("data", "demo_banner_required")
      assert json.dig("data", "agents").all? { _1["operational_state"] == "no_activity_recorded" && _1["visual_state"] == "idle" }
    end

    test "department workspace scene and department work orders stay inside visible companies" do
      get "/api/v1/world/scene", params: { level: "department_workspace", company_key: "software", org_unit_key: "software.product" }
      assert_response :unauthorized
      get "/api/v1/world/scene", params: { level: "department_workspace", company_key: "software", org_unit_key: "software.product" }, headers: @nobody_headers
      assert_response :forbidden
      get "/api/v1/world/scene", params: { level: "department_workspace", company_key: "software" }, headers: @viewer_headers
      assert_response :unprocessable_content
      # A department in a company the viewer cannot see is reported exactly like a missing one.
      get "/api/v1/world/scene", params: { level: "department_workspace", company_key: "media", org_unit_key: "media.visual" }, headers: @viewer_headers
      assert_response :not_found
      get "/api/v1/world/scene", params: { level: "department_workspace", org_unit_key: "media.visual" }, headers: @viewer_headers
      assert_response :not_found
      # A visible department named under the wrong company is not reachable either.
      get "/api/v1/world/scene", params: { level: "department_workspace", company_key: "software", org_unit_key: "media.visual" }, headers: @admin_headers
      assert_response :not_found

      get "/api/v1/world/scene", params: { level: "department_workspace", company_key: "software", org_unit_key: "software.product" }, headers: @viewer_headers
      assert_response :ok
      scene = json["data"]
      assert_equal "department_workspace", scene["level"]
      assert_equal "software.product", scene.dig("scope", "org_unit_key")
      assert_equal "software", scene.dig("scope", "company_key")
      workstations = scene["locations"].select { _1["entity_type"] == "workstation" }
      assert_equal %w[software.product.business-analyst software.product.product-manager].sort, workstations.map { _1["entity_key"] }.sort
      ba = scene["characters"].find { _1["agent_handle"] == "software.product.business-analyst" }
      assert_equal "loc-ws-software.product.business-analyst", ba["home_location_id"]
      assert scene["characters"].all? { _1["home_location_id"].start_with?("loc-ws-software.product.") }

      %w[software.product software.qa].each_with_index do |unit_key, idx|
        post "/api/v1/work_orders", params: { company_key: "software", title: "Department work #{idx}", responsible_org_unit_key: unit_key },
                                    headers: @manager_headers, as: :json
        assert_response :created
      end

      get "/api/v1/work_orders", params: { org_unit: "software.product" }, headers: @viewer_headers
      assert_response :ok
      assert_equal [ "software.product" ], json["data"].map { _1.dig("responsible_org_unit", "key") }
      assert_equal 1, json.dig("meta", "total")

      get "/api/v1/work_orders", params: { org_unit: "software.product" }, headers: @media_headers
      assert_response :ok
      assert_empty json["data"]

      get "/api/v1/work_orders", params: { org_unit: "unknown.unit" }, headers: @viewer_headers
      assert_response :ok
      assert_empty json["data"]
    end
  end
end
