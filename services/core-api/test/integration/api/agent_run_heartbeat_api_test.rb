require "test_helper"

module Api
  # Worker liveness (GAP C-6.4-04): only the executing workflow worker keeps a
  # run looking alive; terminal runs refuse heartbeats.
  class AgentRunHeartbeatApiTest < ActionDispatch::IntegrationTest
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Worker", company_keys: [ "software" ],
                                                       token_name: "workflow-worker", actor: system_actor)
      media_worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Media worker", company_keys: [ "media" ],
                                                             token_name: "workflow-worker", actor: system_actor)
      @worker_headers = bearer(worker.plaintext)
      @media_worker_headers = bearer(media_worker.plaintext)
      @manager_headers = bearer(Identity::ApiToken.issue!(principal: @manager, name: "mgr").last)
      @anon_post_headers = { "X-CSRF-Token" => csrf_token }

      actor = Governance::Actor.for_principal(@manager)
      work_order = create_work_order(enterprise: @enterprise, company: @software, requester: @manager, title: "Long migration")
      agent = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      @started = Time.utc(2026, 12, 1, 9, 0, 0)
      @run = travel_to(@started) do
        Execution::RunOrchestrator.start!(enterprise: @enterprise, work_order:, agent:, execution_backend: local_runner_backend(@enterprise),
                                          actor:, standards_lock_digest: AeosContractFixtures::SAMPLE_LOCK_DIGEST)
      end
    end

    teardown { travel_back }

    def beat(run_id = @run.id, headers: @worker_headers)
      post "/api/v1/agent_runs/#{run_id}/heartbeat", params: {}, headers:, as: :json
    end

    test "the executing worker reports liveness; people, other tenants and terminal runs are refused" do
      beat(headers: @anon_post_headers)
      assert_response :unauthorized
      beat(headers: @manager_headers)
      assert_response :forbidden, "a person's session never keeps a run looking alive"
      beat(headers: @media_worker_headers)
      assert_response :not_found, "a worker without access to the company does not learn the run exists"
      beat(SecureRandom.uuid_v7)
      assert_response :not_found

      travel_to(@started + 30.seconds) { beat }
      assert_response :ok
      assert_equal (@started + 30.seconds).iso8601, json.dig("data", "heartbeat_at")
      assert_equal "running", json.dig("data", "status")
      assert_no_difference -> { Governance::OutboxEvent.count } do
        assert_no_difference -> { Governance::AuditEvent.count } do
          travel_to(@started + 32.seconds) { beat }
        end
      end
      assert_response :ok
      assert_equal (@started + 30.seconds).iso8601, json.dig("data", "heartbeat_at"), "beats within 5 seconds are coalesced"

      travel_to(@started + 60.seconds) do
        get "/api/v1/agents/software.product.business-analyst", headers: @manager_headers
        assert_equal "running", json.dig("data", "activity", "state")
      end
      travel_to(@started + 30.seconds + 121.seconds) do
        get "/api/v1/agents/software.product.business-analyst", headers: @manager_headers
        assert_equal "stale", json.dig("data", "activity", "state"), "stale once heartbeats stop for longer than the threshold"
      end

      Execution::RunOrchestrator.cancel!(agent_run: @run, actor: system_actor, reason: "Operator aborted")
      beat
      assert_response :unprocessable_content
      assert_match(/already terminal \(cancelled\)/, json["detail"])
    end
  end
end
