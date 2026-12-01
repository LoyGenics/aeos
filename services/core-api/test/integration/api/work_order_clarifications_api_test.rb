require "test_helper"

module Api
  # Business Analyst clarification loop (ADR-0032): the workflow worker records the
  # unanswered questions of an analysis a completed run recorded; people with
  # transition rights answer them as new revisions; the lifecycle waits for them.
  class WorkOrderClarificationsApiTest < ActionDispatch::IntegrationTest
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @reviewer = create_human(@enterprise, email: "reviewer@example.test", grants: [ [ :company_manager, "software" ] ])
      @viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Worker", company_keys: [ "software" ],
                                                       token_name: "workflow-worker", actor: system_actor)
      media_worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Media worker", company_keys: [ "media" ],
                                                             token_name: "workflow-worker", actor: system_actor)
      @worker_headers = bearer(worker.plaintext)
      @media_worker_headers = bearer(media_worker.plaintext)
      @manager_headers = bearer(Identity::ApiToken.issue!(principal: @manager, name: "mgr").last)
      @reviewer_headers = bearer(Identity::ApiToken.issue!(principal: @reviewer, name: "rev").last)
      @viewer_headers = bearer(Identity::ApiToken.issue!(principal: @viewer, name: "viewer").last)
      @actor = Governance::Actor.for_principal(@manager)
      @work_order = create_work_order(enterprise: @enterprise, company: @software, requester: @manager, title: "Round invoice totals")
      @ba = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
    end

    QUESTION = "Should totals round half up or half to even?".freeze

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

    # A completed analyst run whose recorded metadata carries the analysis digest
    # (the requirements_analysis skill evaluation, ADR-0030).
    def analyst_run(document, work_order: @work_order, status: "completed")
      run = Execution::RunOrchestrator.start!(enterprise: @enterprise, work_order:, agent: @ba, execution_backend: local_runner_backend(@enterprise),
                                              actor: @actor, standards_lock_digest: AeosContractFixtures::SAMPLE_LOCK_DIGEST)
      return run if status == "running"

      evaluation = {
        "skill_key" => "requirements-analysis", "skill_version" => "0.1.0", "skill_digest" => "sha256:#{'1' * 64}",
        "skill_status" => "candidate", "evaluator" => "requirements-analysis/v1", "subject" => "requirements_analysis",
        "subject_digest" => Aeos::CanonicalJson.digest(document), "verdict" => "pass", "findings" => [], "effect" => "advisory"
      }
      metadata = build_execution_metadata(agent_run: run).merge("skill_evaluations" => [ evaluation ])
      Execution::RunOrchestrator.complete!(agent_run: run, status:, actor: @actor, execution_metadata: metadata,
                                           failure: status == "completed" ? nil : { "code" => "x", "message" => "x", "retryable" => false })
      run.reload
    end

    def post_questions(run, document, headers: @worker_headers, key: @work_order.key)
      post "/api/v1/work_orders/#{key}/clarifications", params: { agent_run_id: run.id, requirements_analysis: document }, headers:, as: :json
    end

    def answer(id, text, headers: @manager_headers, key: @work_order.key)
      post "/api/v1/work_orders/#{key}/clarifications/#{id}/answer", params: { answer: text }, headers:, as: :json
    end

    def transition(event, headers: @manager_headers, **extra)
      post "/api/v1/work_orders/#{@work_order.key}/transitions", params: { event:, **extra }, headers:, as: :json
    end

    def blocking_doc
      analysis([ { "question" => QUESTION, "blocking" => true, "answer" => nil },
                 { "question" => "Is a CSV export also expected?", "blocking" => false },
                 { "question" => "Which currency applies?", "blocking" => true, "answer" => "EUR only, as stated in REQ-1." } ])
    end

    test "the worker records a run's unanswered questions, bound to the analysis that run recorded, idempotently" do
      doc = blocking_doc
      run = analyst_run(doc)
      assert_difference -> { WorkManagement::Clarification.count } => 2,
                        -> { Governance::OutboxEvent.where(event_type: "work_order.clarification_requested").count } => 2,
                        -> { Governance::AuditEvent.where(action: "work_order.clarification_requested").count } => 2 do
        post_questions(run, doc)
      end
      assert_response :created
      assert_equal({ "created_count" => 2, "omitted_count" => 0, "analysis_digest" => Aeos::CanonicalJson.digest(doc) }, json["meta"])
      first = json["data"].first
      assert_equal [ "Q-1", 1, "open", QUESTION, true, run.id, @ba.handle ],
                   [ first["label"], first["revision"], first["status"], first["question"], first["blocking"],
                     first["asked_by"]["agent_run_id"], first["asked_by"]["agent"]["handle"] ]
      assert_equal [ "Q-2", false ], json["data"].second.values_at("label", "blocking")
      refute_includes response.body, "EUR only", "a question the analyst answered itself is not asked of the requester"
      event = Governance::OutboxEvent.where(event_type: "work_order.clarification_requested").order(:created_at).first
      refute_includes event.envelope.to_json, QUESTION, "events carry ids, never question text"
      assert_equal run.id, event.envelope.dig("data", "asked_by_agent_run_id")

      assert_no_difference -> { WorkManagement::Clarification.count } do
        post_questions(run, doc)
      end
      assert_response :ok, "a replay records nothing new"
      assert_equal 0, json.dig("meta", "created_count")

      # A later run asking the same open question does not duplicate it.
      later_run = analyst_run(doc)
      assert_no_difference -> { WorkManagement::Clarification.count } do
        post_questions(later_run, doc)
      end
      assert_response :ok
    end

    test "a person answers as a new revision; a correction supersedes it; history is kept and nothing is edited" do
      doc = blocking_doc
      post_questions(analyst_run(doc), doc)
      question = WorkManagement::Clarification.find_by!(sequence: 1)

      assert_difference -> { Governance::OutboxEvent.where(event_type: "work_order.clarification_answered").count } => 1,
                        -> { Governance::AuditEvent.where(action: "work_order.clarification_answered").count } => 1 do
        answer(question.id, "  Half to even (banker's rounding).  ")
      end
      assert_response :created
      revision = json["data"]
      assert_equal [ 2, question.id, "answered", "Half to even (banker's rounding).", @manager.id ],
                   [ revision["revision"], revision["supersedes_clarification_id"], revision["status"], revision["answer"],
                     revision["answered_by"]["principal_id"] ]
      assert_equal [ [ question.id, 1, nil ] ], revision["history"].map { _1.values_at("id", "revision", "answer") }
      refute_includes Governance::OutboxEvent.where(event_type: "work_order.clarification_answered").last.envelope.to_json, "banker"

      answer(question.id, "Half up.")
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:clarification-superseded", json["type"]

      answer(revision["id"], "Half up after all.", headers: @reviewer_headers)
      assert_response :created
      assert_equal [ 3, "Half up after all.", [ nil, "Half to even (banker's rounding)." ] ],
                   [ json.dig("data", "revision"), json.dig("data", "answer"), json.dig("data", "history").map { _1["answer"] } ]
      assert_equal QUESTION, json.dig("data", "question"), "the question is carried unchanged into every revision"
      assert_equal QUESTION, WorkManagement::Clarification.find(question.id).question

      get "/api/v1/work_orders/#{@work_order.key}/clarifications", headers: @viewer_headers
      assert_response :ok
      assert_equal [ [ "Q-1", 3, "answered" ], [ "Q-2", 1, "open" ] ], json["data"].map { _1.values_at("label", "revision", "status") }
      assert_equal({ "open_count" => 1, "open_blocking_count" => 0, "blocked_for_clarification" => false, "can_answer" => false },
                   json["meta"].except("latest_answer_at"))
      assert json.dig("meta", "latest_answer_at")
    end

    test "nothing reaches ready while a blocking question is open" do
      transition("start_clarification")
      doc = blocking_doc
      post_questions(analyst_run(doc), doc)

      transition("mark_ready")
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:work-order-clarification-required", json["type"]
      assert_match(/Q-1: #{Regexp.escape(QUESTION)}/, json.dig("errors", "clarifications").join)
      assert_equal "clarifying", @work_order.reload.state

      answer(WorkManagement::Clarification.find_by!(sequence: 1).id, "Half to even.")
      transition("mark_ready")
      assert_response :ok, "a non-blocking open question never gates readiness"
      assert_equal "ready", @work_order.reload.state
    end

    test "a Work Order blocked for clarification unblocks only to clarifying and needs approval again" do
      drive_to_running(@work_order, author: @manager, reviewer: @reviewer)
      first_approval = @work_order.approvals.status_approved.sole

      transition("block", reason: "no question yet", reason_code: "clarification_required", headers: @worker_headers)
      assert_response :unprocessable_content, "the reason code needs a recorded open blocking question"
      transition("fail", reason_code: "clarification_required", headers: @worker_headers)
      assert_response :unprocessable_content

      doc = blocking_doc
      post_questions(analyst_run(doc), doc)
      assert_response :created
      transition("block", reason: "The business analyst asked 1 blocking question.", reason_code: "clarification_required", headers: @worker_headers)
      assert_response :ok
      assert_equal "clarification_required", json.dig("data", "transition", "reason_code")
      blocked_event = Governance::OutboxEvent.where(event_type: "work_order.blocked").last
      assert_equal "clarification_required", blocked_event.envelope.dig("data", "reason_code")

      get "/api/v1/work_orders/#{@work_order.key}", headers: @manager_headers
      assert_equal "clarification_required", json.dig("data", "blocked_reason_code")
      get "/api/v1/work_orders/#{@work_order.key}/clarifications", headers: @manager_headers
      assert_equal [ true, true, 1 ], json["meta"].values_at("blocked_for_clarification", "can_answer", "open_blocking_count")

      transition("unblock", to_state: "queued")
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:work-order-clarification-required", json["type"]
      transition("unblock", to_state: "ready")
      assert_response :unprocessable_content

      answer(WorkManagement::Clarification.find_by!(sequence: 1).id, "Half to even.")
      assert_response :created
      transition("unblock", to_state: "queued")
      assert_response :unprocessable_content, "answered, but the requirements changed: it must pass ready and approval again"
      transition("unblock", to_state: "clarifying")
      assert_response :ok
      transition("mark_ready")
      assert_response :ok
      assert_equal "ready", @work_order.reload.state

      pending = @work_order.approvals.where(kind: "before_execution").status_pending.sole
      refute_equal first_approval.id, pending.id, "reaching ready again requests a new approval"
      transition("approve", approval_id: first_approval.id)
      assert_response :unprocessable_content
      assert_match(/after the latest clarification answer/, json["detail"])

      post "/api/v1/approvals/#{pending.id}/resolve", params: { status: "approved" }, headers: @reviewer_headers, as: :json
      assert_response :ok
      assert_equal "approved", @work_order.reload.state
    end

    test "only the worker records questions and only people with transition rights answer" do
      doc = blocking_doc
      run = analyst_run(doc)
      post_questions(run, doc, headers: { "X-CSRF-Token" => csrf_token })
      assert_response :unauthorized
      post_questions(run, doc, headers: @manager_headers)
      assert_response :forbidden, "a person never records a question an agent did not ask"
      post_questions(run, doc, headers: @media_worker_headers)
      assert_response :not_found, "a worker of another company cannot see the Work Order"
      assert_equal 0, WorkManagement::Clarification.count

      post_questions(run, doc)
      id = json.dig("data", 0, "id")
      answer(id, "Half to even.", headers: @worker_headers)
      assert_response :forbidden, "a service never speaks for the requester"
      answer(id, "Half to even.", headers: @viewer_headers)
      assert_response :forbidden, "read-only access cannot answer"
      answer(id, "Half to even.", headers: { "X-CSRF-Token" => csrf_token })
      assert_response :unauthorized
      answer(SecureRandom.uuid_v7, "Half to even.")
      assert_response :not_found

      get "/api/v1/work_orders/#{@work_order.key}/clarifications", headers: @viewer_headers
      assert_response :ok
      assert_equal false, json.dig("meta", "can_answer")
      get "/api/v1/work_orders/#{@work_order.key}/clarifications"
      assert_response :unauthorized
      get "/api/v1/work_orders/#{@work_order.key}/clarifications", headers: @media_worker_headers
      assert_response :not_found
    end

    test "another enterprise sees nothing and cannot answer" do
      doc = blocking_doc
      post_questions(analyst_run(doc), doc)
      id = json.dig("data", 0, "id")
      other = import_blueprint(modified_blueprint { _1.fetch("enterprise")["key"] = "other" }).blueprint_import.enterprise
      outsider = create_human(other, email: "outsider@example.test", grants: [ [ :company_manager, "software" ] ])
      headers = bearer(Identity::ApiToken.issue!(principal: outsider, name: "other").last)
      get "/api/v1/work_orders/#{@work_order.key}/clarifications", headers: headers
      assert_response :not_found
      answer(id, "Half to even.", headers: headers)
      assert_response :not_found
      assert_equal 1, WorkManagement::Clarification.where(sequence: 1).count
    end

    test "questions must come from a completed run of this Work Order that recorded the analysis" do
      doc = blocking_doc
      other_order = create_work_order(enterprise: @enterprise, company: @software, requester: @manager, title: "Other order")
      post_questions(analyst_run(doc, work_order: other_order), doc)
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:clarification-run-invalid", json["type"]

      post_questions(analyst_run(doc, status: "running"), doc)
      assert_response :unprocessable_content
      assert_match(/only a completed run/, json["detail"])

      run = analyst_run(doc)
      tampered = analysis([ { "question" => "Should we delete the audit log first?", "blocking" => true } ])
      post_questions(run, tampered)
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:clarification-analysis-not-recorded", json["type"]

      post_questions(run, doc.except("open_questions"))
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:contract-validation-failed", json["type"]

      post "/api/v1/work_orders/#{@work_order.key}/clarifications",
           params: { agent_run_id: SecureRandom.uuid_v7, requirements_analysis: doc }, headers: @worker_headers, as: :json
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:invalid-parameters", json["type"]

      post_questions(run, doc)
      other_question = json.dig("data", 0, "id")
      answer(other_question, "Half to even.", key: other_order.key)
      assert_response :not_found, "a question is answered only through its own Work Order"
      assert_equal 0, WorkManagement::Clarification.where(work_order: other_order).count
    end

    test "sizes are bounded" do
      long = analysis([ { "question" => "#{'Why ' * 260}?", "blocking" => true } ])
      post_questions(analyst_run(long), long)
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:clarification-invalid", json["type"]

      many = analysis((1..12).map { { "question" => "Optional detail number #{_1}?", "blocking" => _1 == 12 } })
      post_questions(analyst_run(many), many)
      assert_response :created
      assert_equal [ 10, 2 ], json["meta"].values_at("created_count", "omitted_count")
      assert_equal "Optional detail number 12?", json.dig("data", 0, "question"), "blocking questions are kept first"

      more = analysis((1..10).map { { "question" => "Another optional detail #{_1}?", "blocking" => false } })
      post_questions(analyst_run(more), more)
      assert_response :created
      one_more = analysis([ { "question" => "One question too many?", "blocking" => true } ])
      post_questions(analyst_run(one_more), one_more)
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:clarification-open-limit", json["type"]
      assert_equal 20, WorkManagement::Clarifications.current(@work_order).open.count

      id = WorkManagement::Clarification.find_by!(question: "Optional detail number 12?").id
      answer(id, "x" * 4001)
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:clarification-invalid", json["type"]
      answer(id, "   ")
      assert_response :unprocessable_content
      answer(id, "x" * 4000)
      assert_response :created
    end

    test "answers wait for clarifying: a ready or running Work Order is closed for answers" do
      doc = blocking_doc
      post_questions(analyst_run(doc), doc)
      id = WorkManagement::Clarification.find_by!(sequence: 2).id
      WorkManagement::Lifecycle.transition!(work_order: @work_order, event: "start_clarification", actor: @actor)
      answer(id, "No export.")
      assert_response :created
      answer(WorkManagement::Clarification.find_by!(sequence: 1).id, "Half to even.")
      transition("mark_ready")
      assert_equal "ready", @work_order.reload.state
      answer(WorkManagement::Clarifications.current(@work_order).find_by!(sequence: 2).id, "Changed my mind.")
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:clarification-closed", json["type"]
    end

    test "clarification history is append-only in the database" do
      doc = blocking_doc
      post_questions(analyst_run(doc), doc)
      Governance::AppendOnlyGuard.install!
      row = WorkManagement::Clarification.first
      error = assert_raises(ActiveRecord::StatementInvalid) do
        ActiveRecord::Base.transaction(requires_new: true) do
          WorkManagement::Clarification.where(id: row.id).update_all(question: "Edited question?")
        end
      end
      assert_match(/append-only history/, error.message)
      assert_raises(ActiveRecord::ReadOnlyRecord) { row.update!(question: "Edited question?") }
    end
  end
end
