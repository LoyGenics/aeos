# Builds organization change proposals and real work evidence (Work Orders
# driven through the lifecycle, agent runs, sealed predictions and recorded
# experience episodes) for evolution, gap-detection and performance tests.
module AeosEvolutionHelpers
  def actor_for(principal) = Governance::Actor.for_principal(principal)

  def review_entry(function, reviewer, verdict: "approve")
    {
      "reviewer_function" => function, "reviewer_id" => reviewer.id, "verdict" => verdict,
      "evidence_refs" => [ SecureRandom.uuid_v7 ], "uncertainty" => "Small sample of prior Work Orders in this company.",
      "recorded_at" => "2026-11-26T04:00:00Z"
    }
  end

  def submit_proposal(enterprise:, proposer:, interventions:, proposal_type:, company: nil, key: nil, human_authorization_required: true)
    @proposal_seq = (@proposal_seq || 0) + 1
    doc = build_org_change_proposal(enterprise:, company:, key: key || "OCP-#{@proposal_seq}", proposal_type:, human_authorization_required:)
    doc["interventions"] = interventions
    Evolution::ProposalManager.create!(enterprise:, payload: doc, actor: actor_for(proposer), principal: proposer)
  end

  # review -> approval resolved by `approver` -> each review recorded by its own
  # reviewer (reviews are never authored on someone else's behalf) -> pilot.
  def authorize_proposal(proposal, approver:, reviews:, mover:)
    Evolution::ProposalManager.transition!(proposal:, to_state: "review", actor: actor_for(mover))
    Governance::ApprovalResolver.resolve!(approval: proposal.reload.approval, status: "approved", principal: approver)
    # The proposer cannot review their own proposal; such entries stay document claims.
    own, independent = reviews.partition { _1["reviewer_id"] == proposal.proposed_by_principal_id }
    independent.each do |review|
      reviewer = Identity::Principal.find(review["reviewer_id"])
      Evolution::ProposalManager.record_review!(proposal: proposal.reload, principal: reviewer, review:, actor: actor_for(reviewer))
    end
    Evolution::ProposalManager.transition!(proposal: proposal.reload, to_state: "pilot", actor: actor_for(mover), reviews: own)
    proposal.reload
  end

  def in_days(days) = (Time.current + days.days).utc.change(usec: 0).iso8601

  # ---------------------------------------------------------------- work

  def create_work_order(enterprise:, company:, requester:, title:, capabilities: [], responsible_org_unit: nil)
    wo, = WorkManagement::Lifecycle.create!(
      enterprise:, company:, requester_principal: requester, actor: actor_for(requester),
      attributes: { title:, required_capabilities: capabilities, responsible_org_unit_id: responsible_org_unit&.id,
                    risk: { "classification" => "medium", "domains" => [] } }
    )
    wo
  end

  def drive_to_running(work_order, author:, reviewer:)
    WorkManagement::Lifecycle.transition!(work_order:, event: "mark_ready", actor: actor_for(author))
    approval = work_order.reload.approvals.where(status: "pending").first
    Governance::ApprovalResolver.resolve!(approval:, status: "approved", principal: reviewer)
    WorkManagement::Lifecycle.transition!(work_order:, event: "approve", actor: actor_for(reviewer), approval_id: approval.id)
    WorkManagement::Lifecycle.transition!(work_order:, event: "enqueue", actor: actor_for(author))
    WorkManagement::Lifecycle.transition!(work_order:, event: "start", actor: actor_for(author))
  end

  def transition_work_order(work_order, event, principal, reviewer: false)
    WorkManagement::Lifecycle.transition!(work_order: work_order.reload, event:, actor: actor_for(principal),
                                          reviewer_principal: reviewer ? principal : nil)
  end

  def local_runner_backend(enterprise)
    @local_runner_backend ||= Execution::Backend.find_by(enterprise:, key: "deterministic-local-runner") ||
                      Execution::Backend.create!(enterprise:, descriptor: build_backend_descriptor)
  end

  def finished_run(work_order:, agent:, actor:, status: "completed", usage: nil)
    run = Execution::RunOrchestrator.start!(enterprise: work_order.enterprise, work_order:, agent:, execution_backend: local_runner_backend(work_order.enterprise),
                                            actor:, standards_lock_digest: AeosContractFixtures::SAMPLE_LOCK_DIGEST)
    yield run if block_given?
    Execution::RunOrchestrator.complete!(agent_run: run, status:, actor:,
                                         execution_metadata: build_execution_metadata(agent_run: run, usage:),
                                         failure: status == "completed" ? nil : { "code" => "tests_failed", "message" => "Tests failed.", "retryable" => true })
    run.reload
  end

  # Author run with a sealed prediction, independent QA run and a recorded
  # production episode with the given QA outcome.
  def recorded_attempt(work_order:, author:, qa:, actor:, outcome: "accepted", regressions: false, usage: nil)
    prediction = nil
    author_run = finished_run(work_order:, agent: author, actor:, usage:) do |run|
      prediction = Execution::RunOrchestrator.record_impact_prediction!(
        agent_run: run, payload: build_impact_prediction(agent_run: run, recorded_at: "2026-11-22T09:00:00Z"), actor:,
        received_at: Time.iso8601("2026-11-22T09:01:00Z")
      )
    end
    qa_run = finished_run(work_order:, agent: qa, actor:, usage: [])
    doc = build_episode(enterprise: work_order.enterprise, company: work_order.company, work_order:, author_run:, qa_run:, prediction:)
    body = doc.except("seal")
    if outcome != "accepted"
      body["outcome"] = body["outcome"].merge("status" => outcome,
                                              "verification" => [ { "criterion_ref" => "AC-1", "result" => "fail", "evidence_refs" => [ "EV-2" ] } ])
      body["prediction_assessments"] = [ body["prediction_assessments"].first.merge("result" => "not_materialized") ]
    end
    if regressions
      body["regressions"] = [ { "id" => "RG-1", "description" => "CSV totals diverged from dashboard totals.", "detected_by" => "S-2",
                                "status" => "open", "related_relations" => [] } ]
      body["prediction_assessments"] += [ { "id" => "PA-2", "ref" => "RG-1", "result" => "unpredicted", "regression_refs" => [ "RG-1" ],
                                            "evidence_refs" => [ "EV-2" ] } ]
    end
    Experience::EpisodeRecorder.record!(enterprise: work_order.enterprise, payload: seal_document(body), actor:)
  end
end
