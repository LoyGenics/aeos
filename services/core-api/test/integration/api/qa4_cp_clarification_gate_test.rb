require "test_helper"

module Api
  # QA4-CP (independent AI code review, adversarial): bypasses of the ADR-0032
  # clarification gates. Each test asserts the behaviour the ADR claims; a
  # failure documents a defect. No product code is changed here.
  class Qa4CpClarificationGateTest < ActionDispatch::IntegrationTest
    QUESTION = "Should totals round half up or half to even?".freeze

    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @reviewer = create_human(@enterprise, email: "reviewer@example.test", grants: [ [ :company_manager, "software" ] ])
      worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Worker", company_keys: [ "software" ],
                                                       token_name: "workflow-worker", actor: system_actor)
      @worker_headers = bearer(worker.plaintext)
      @manager_headers = bearer(Identity::ApiToken.issue!(principal: @manager, name: "mgr").last)
      @actor = Governance::Actor.for_principal(@manager)
      @work_order = create_work_order(enterprise: @enterprise, company: @software, requester: @manager, title: "Round invoice totals")
      @ba = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
    end

    def analysis(questions)
      {
        "schema" => "aeos.requirements-analysis/v1",
        "request_summary" => "Round invoice totals to the nearest cent.",
        "scope" => "Invoice total calculation only.",
        "requirements" => [ { "id" => "REQ-1", "statement" => "Totals are rounded to cents.", "priority" => "must", "source" => "requester" } ],
        "acceptance_criteria" => [ { "id" => "AC-1", "statement" => "1.005 rounds as agreed.", "requirement_ids" => [ "REQ-1" ],
                                     "verification" => { "method" => "automated_test", "evidence" => "node --test exits 0" } } ],
        "assumptions" => [], "constraints" => [], "out_of_scope" => [],
        "open_questions" => questions
      }
    end

    def blocking_doc = analysis([ { "question" => QUESTION, "blocking" => true, "answer" => nil } ])

    def analyst_run(document)
      run = Execution::RunOrchestrator.start!(enterprise: @enterprise, work_order: @work_order, agent: @ba, execution_backend: local_runner_backend(@enterprise),
                                              actor: @actor, standards_lock_digest: AeosContractFixtures::SAMPLE_LOCK_DIGEST)
      evaluation = {
        "skill_key" => "requirements-analysis", "skill_version" => "0.1.0", "skill_digest" => "sha256:#{'1' * 64}",
        "skill_status" => "candidate", "evaluator" => "requirements-analysis/v1", "subject" => "requirements_analysis",
        "subject_digest" => Aeos::CanonicalJson.digest(document), "verdict" => "pass", "findings" => [], "effect" => "advisory"
      }
      metadata = build_execution_metadata(agent_run: run).merge("skill_evaluations" => [ evaluation ])
      Execution::RunOrchestrator.complete!(agent_run: run, status: "completed", actor: @actor, execution_metadata: metadata)
      run.reload
    end

    def post_questions(run, document)
      post "/api/v1/work_orders/#{@work_order.key}/clarifications", params: { agent_run_id: run.id, requirements_analysis: document },
                                                                    headers: @worker_headers, as: :json
    end

    def transition(event, headers: @manager_headers, **extra)
      post "/api/v1/work_orders/#{@work_order.key}/transitions", params: { event:, **extra }, headers:, as: :json
    end

    # ADR-0032 §2: a Work Order blocked for clarification "unblocks only to
    # clarifying ... so it must pass ready and approval again". Re-blocking it
    # from clarifying without the reason code clears the marker, and the
    # lifecycle then lets it unblock straight to queued: the open blocking
    # question was never answered and the stale approval was never renewed.
    test "QA4-CP-1a a Work Order blocked for clarification cannot reach queued by re-blocking it from clarifying" do
      drive_to_running(@work_order, author: @manager, reviewer: @reviewer)
      doc = blocking_doc
      post_questions(analyst_run(doc), doc)
      assert_response :created
      transition("block", reason: "BA asked a blocking question.", reason_code: "clarification_required", headers: @worker_headers)
      assert_response :ok
      transition("unblock", to_state: "queued")
      assert_response :unprocessable_content, "precondition: the direct route to queued is refused"

      transition("unblock", to_state: "clarifying")
      assert_response :ok
      transition("block", reason: "Parking it for a moment.")
      assert_response :ok

      transition("unblock", to_state: "queued")
      assert_response :unprocessable_content,
                      "a Work Order with an open blocking question and no approval after its clarification reached queued " \
                      "(state now #{@work_order.reload.state})"
      refute_equal "queued", @work_order.reload.state
    end

    # ADR-0032 §2: "nothing reaches ready while a blocking question is open";
    # queued is past ready. From clarifying, block → unblock(queued) reaches
    # queued with the question open and without any approval, and an execution
    # request is then accepted for it.
    test "QA4-CP-1b a never-approved Work Order with an open blocking question cannot be queued and executed" do
      transition("start_clarification")
      assert_response :ok
      doc = blocking_doc
      post_questions(analyst_run(doc), doc)
      assert_response :created
      transition("mark_ready")
      assert_response :unprocessable_content, "precondition: the gate into ready holds"

      transition("block", reason: "Waiting on the requester.")
      assert_response :ok
      transition("unblock", to_state: "queued")
      queued = @work_order.reload.state == "queued"
      request_accepted = false
      if queued
        handles = Workforce::Agent.joins(assignments: { position: :org_unit })
                                  .where(enterprise: @enterprise, org_units: { company_id: @software.id }).distinct.limit(4).pluck(:handle)
        post "/api/v1/work_orders/#{@work_order.key}/execution_requests",
             params: { repository_key: "invoice-utils", agents: %w[business_analyst architect engineer qa].zip(handles).to_h },
             headers: @manager_headers, as: :json
        request_accepted = response.status == 201
      end
      refute queued, "reached queued with #{WorkManagement::Clarifications.open_blocking(@work_order).count} open blocking question(s) and " \
                     "#{@work_order.approvals.status_approved.count} approved approval(s); execution request accepted: #{request_accepted}"
    end

    # ADR-0032 §2: "An approved before_execution approval resolved before the
    # latest clarification answer no longer counts". ADR-0032 §1 sends a person
    # who changes requirements of running work through "a block first"; but an
    # answer recorded during an ordinary block does not stop unblock → queued,
    # so the run continues under an approval given before the requirements changed.
    test "QA4-CP-1d an answer recorded while blocked invalidates the approval before the Work Order is queued again" do
      drive_to_running(@work_order, author: @manager, reviewer: @reviewer)
      approval = @work_order.approvals.status_approved.sole
      doc = analysis([ { "question" => "Is a CSV export also expected?", "blocking" => false } ])
      post_questions(analyst_run(doc), doc)
      assert_response :created

      transition("block", reason: "Requester wants to change scope.")
      assert_response :ok
      post "/api/v1/work_orders/#{@work_order.key}/clarifications/#{json_question_id}/answer",
           params: { answer: "Yes, and also a PDF export for every invoice." }, headers: @manager_headers, as: :json
      assert_response :created
      assert_operator WorkManagement::Clarifications.latest_answer_at(@work_order), :>, approval.reload.resolved_at,
                      "precondition: the answer post-dates the only approval"

      transition("unblock", to_state: "queued")
      refute_equal "queued", @work_order.reload.state,
                   "queued again under approval #{approval.id}, resolved before the latest clarification answer"
    end

    def json_question_id = WorkManagement::Clarifications.current(@work_order).open.order(:sequence).first!.id

    # The same route needs no person at all: the workflow worker (a service
    # principal, which "never approves") drives clarifying → blocked → queued.
    test "QA4-CP-1c a service principal cannot move a never-approved Work Order with an open blocking question to queued" do
      transition("start_clarification")
      doc = blocking_doc
      post_questions(analyst_run(doc), doc)
      assert_response :created

      transition("block", reason: "Waiting on the requester.", headers: @worker_headers)
      transition("unblock", to_state: "queued", headers: @worker_headers)
      refute_equal "queued", @work_order.reload.state,
                   "a service queued a Work Order that was never approved and still has an open blocking question"
    end
  end
end
