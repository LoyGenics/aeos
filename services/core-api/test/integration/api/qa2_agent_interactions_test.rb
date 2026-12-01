require "test_helper"

module Api
  # QA2 (independent AI review of the ADR-0026 amendment, commit 133dc5f):
  # attacks on the agent-interaction producer that are correctly refused and
  # were not covered by agent_interactions_api_test.rb.
  class Qa2AgentInteractionsTest < ActionDispatch::IntegrationTest
    include CustomerIntakeHelpers

    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Worker", company_keys: [ "software" ],
                                                       token_name: "workflow-worker", actor: system_actor)
      @worker_headers = bearer(worker.plaintext)
      @actor = Governance::Actor.for_principal(@manager)
      @work_order = create_work_order(enterprise: @enterprise, company: @software, requester: @manager, title: "Round invoice totals")
      @ba = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      @engineer = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.company-cto")
    end

    def run_ending_at(agent, ended_at)
      run = Execution::RunOrchestrator.start!(enterprise: @enterprise, work_order: @work_order, agent:, execution_backend: local_runner_backend(@enterprise),
                                              actor: @actor, standards_lock_digest: AeosContractFixtures::SAMPLE_LOCK_DIGEST)
      started = (Time.iso8601(ended_at) - 15.minutes).utc.iso8601
      Execution::RunOrchestrator.complete!(agent_run: run, status: "completed", actor: @actor,
                                           execution_metadata: build_execution_metadata(agent_run: run, started_at: started, ended_at:))
      run.reload
    end

    def report(target:, source:, headers: @worker_headers, digests: [ source.execution_metadata_digest ])
      post "/api/v1/agent_runs/#{target.id}/interactions", params: { source_agent_run_id: source.id, kind: "handoff", artifact_digests: digests },
                                                           headers:, as: :json
    end

    test "QA2-I1 refused: a consumer that ended before the source produced its output, and the target's own digest as evidence" do
      consumer = run_ending_at(@engineer, "2026-11-22T09:30:00Z")
      source = run_ending_at(@ba, "2026-11-22T10:15:00Z")
      report(target: consumer, source:)
      assert_response :unprocessable_content
      assert_match(/ended before the source run/, json["detail"])

      late_consumer = run_ending_at(@engineer, "2026-11-22T11:00:00Z")
      report(target: late_consumer, source:, digests: [ late_consumer.execution_metadata_digest ])
      assert_response :unprocessable_content
      assert_match(/execution_metadata_digest/, json["detail"])
      assert_equal 0, Execution::AgentInteraction.count
    end

    test "QA2-I2 refused: an AI principal with manage rights cannot record collaboration" do
      ai = create_ai_principal(@enterprise, handle: "software.qa.qa-engineer", grants: [ [ :company_manager, "software" ] ])
      source = run_ending_at(@ba, "2026-11-22T10:15:00Z")
      consumer = run_ending_at(@engineer, "2026-11-22T11:00:00Z")
      report(target: consumer, source:, headers: bearer(Identity::ApiToken.issue!(principal: ai, name: "ai").last))
      assert_response :forbidden
      assert_equal 0, Execution::AgentInteraction.count
    end
  end
end
