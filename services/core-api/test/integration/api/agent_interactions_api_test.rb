require "test_helper"

module Api
  # Producer of agent_interactions (ADR-0026 amendment): the executing worker
  # reports that a completed run's output was passed to another agent's run;
  # core-api binds the claim to the source run's recorded metadata digest.
  class AgentInteractionsApiTest < ActionDispatch::IntegrationTest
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
      @actor = Governance::Actor.for_principal(@manager)
      @work_order = create_work_order(enterprise: @enterprise, company: @software, requester: @manager, title: "Round invoice totals")
      @ba = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      @engineer = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.company-cto")
      @qa = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.qa.qa-engineer")
      @ba_run = finished_run(work_order: @work_order, agent: @ba, actor: @actor)
      @engineer_run = start_run(@engineer)
    end

    def start_run(agent, work_order: @work_order)
      Execution::RunOrchestrator.start!(enterprise: @enterprise, work_order:, agent:, execution_backend: local_runner_backend(@enterprise),
                                        actor: @actor, standards_lock_digest: AeosContractFixtures::SAMPLE_LOCK_DIGEST)
    end

    def report(target: @engineer_run, source: @ba_run, kind: "handoff", digests: [ @ba_run.execution_metadata_digest ], headers: @worker_headers)
      post "/api/v1/agent_runs/#{target.id}/interactions",
           params: { source_agent_run_id: source.id, kind:, artifact_digests: digests }, headers:, as: :json
    end

    test "the worker records a handoff bound to the source run's evidence, idempotently, and it closes with the consumer" do
      assert_difference -> { Execution::AgentInteraction.count } => 1,
                        -> { Governance::OutboxEvent.where(event_type: "agent_interaction.recorded").count } => 1,
                        -> { Governance::AuditEvent.where(action: "agent_interaction.recorded").count } => 1 do
        report
      end
      assert_response :created
      data = json["data"]
      assert_equal [ "handoff", @ba.id, @engineer.id, @ba_run.id, @engineer_run.id ],
                   data.values_at("kind", "source_agent_id", "target_agent_id", "source_agent_run_id", "target_agent_run_id")
      assert_equal @ba_run.ended_at.utc.iso8601, data["started_at"], "the handoff starts when the source output existed"
      assert_nil data["ended_at"], "the consumer is still running"
      event = Governance::OutboxEvent.find(data["started_event_id"])
      assert_equal "agent_interaction.recorded", event.event_type

      assert_no_difference -> { Execution::AgentInteraction.count } do
        report
      end
      assert_response :ok, "replaying the same report returns the recorded interaction"
      assert_equal data["id"], json.dig("data", "id")

      Execution::RunOrchestrator.complete!(agent_run: @engineer_run, status: "completed", actor: @actor,
                                           execution_metadata: build_execution_metadata(agent_run: @engineer_run))
      interaction = Execution::AgentInteraction.find(data["id"])
      assert_equal @engineer_run.reload.ended_at, interaction.ended_at, "the interaction ends with the consuming run"
      assert_empty Execution::AgentInteraction.active.where(id: interaction.id)

      get "/api/v1/operations/interaction_graph", headers: @manager_headers
      assert_response :ok
      assert_includes response.body, interaction.id, "the Interaction graph shows the recorded handoff as evidence"
    end

    test "a review after the consumer ended is recorded closed" do
      qa_run = start_run(@qa)
      engineer_done = finished_run(work_order: @work_order, agent: @engineer, actor: @actor)
      Execution::RunOrchestrator.complete!(agent_run: qa_run, status: "completed", actor: @actor,
                                           execution_metadata: build_execution_metadata(agent_run: qa_run))
      report(target: qa_run, source: engineer_done, kind: "review", digests: [ engineer_done.execution_metadata_digest, "sha256:#{'a' * 64}" ])
      assert_response :created
      assert_equal qa_run.reload.ended_at.utc.iso8601, json.dig("data", "ended_at")
    end

    test "claims without evidence, wrong runs or unproduced kinds are refused" do
      report(digests: [ "sha256:#{'b' * 64}" ])
      assert_response :unprocessable_content
      assert_match(/execution_metadata_digest/, json["detail"])

      report(kind: "consultation")
      assert_response :unprocessable_content, "consultation has no producer and is never recorded without evidence"
      report(digests: [])
      assert_response :unprocessable_content
      report(digests: [ @ba_run.execution_metadata_digest, @ba_run.execution_metadata_digest ])
      assert_response :unprocessable_content

      running_ba = start_run(@ba)
      report(source: running_ba, digests: [ "sha256:#{'c' * 64}" ])
      assert_response :unprocessable_content
      assert_match(/source run must have completed/, json["detail"])

      same_agent = finished_run(work_order: @work_order, agent: @engineer, actor: @actor)
      report(source: same_agent, digests: [ same_agent.execution_metadata_digest ])
      assert_response :unprocessable_content
      assert_match(/different agents/, json["detail"])

      other_order = create_work_order(enterprise: @enterprise, company: @software, requester: @manager, title: "Other order")
      foreign_ba = finished_run(work_order: other_order, agent: @ba, actor: @actor)
      report(source: foreign_ba, digests: [ foreign_ba.execution_metadata_digest ])
      assert_response :unprocessable_content
      assert_match(/same Work Order/, json["detail"])

      cancelled = start_run(@qa)
      Execution::RunOrchestrator.cancel!(agent_run: cancelled, actor: @actor, reason: "QA not executed")
      report(target: cancelled)
      assert_response :unprocessable_content
      assert_match(/never consumed/, json["detail"])

      assert_equal 0, Execution::AgentInteraction.count
    end

    test "a different report for the same runs and kind conflicts" do
      report
      assert_response :created
      report(digests: [ @ba_run.execution_metadata_digest, "sha256:#{'d' * 64}" ])
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:interaction-conflict", json["type"]
    end

    test "only the executing worker with access to the company may report" do
      report(headers: { "X-CSRF-Token" => csrf_token })
      assert_response :unauthorized
      report(headers: @manager_headers)
      assert_response :forbidden, "a person never records collaboration a run did not perform"
      report(headers: @media_worker_headers)
      assert_response :not_found
      post "/api/v1/agent_runs/#{@engineer_run.id}/interactions",
           params: { source_agent_run_id: SecureRandom.uuid_v7, kind: "handoff", artifact_digests: [ @ba_run.execution_metadata_digest ] },
           headers: @worker_headers, as: :json
      assert_response :unprocessable_content
      assert_equal 0, Execution::AgentInteraction.count
    end
  end
end
