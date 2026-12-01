# Builds real evidence for agent capability tests (ADR-0029): Academy practice
# assignments driven through the Work Order lifecycle, completed agent runs with
# finalized execution metadata, and decided held-out Work Orders. Nothing here
# bypasses the production write paths.
require_relative "customer_intake_helpers"
require_relative "lesson_evidence_helpers"

module CapabilityHelpers
  include CustomerIntakeHelpers
  include LessonEvidenceHelpers

  def actor_for(principal) = Governance::Actor.for_principal(principal)

  def capability_brief(company, principal)
    document = { "authority" => "data_only", "source_text" => "Study sealed impact predictions." }
    Academy::Brief.create!(
      enterprise: company.enterprise, company:, topic_key: "upgrade:npm:impact-kit:#{SecureRandom.hex(2)}", kind: "major_upgrade",
      version: 1, title: "Read about Impact Kit 2", summary: "Version 2 was released", body_markdown: document["source_text"],
      document:, digest: Digest::SHA256.hexdigest(document.to_json), inputs_digest: "0" * 64, priority_basis: "major upgrade",
      generated_at: Time.current, generated_by: principal, evidence_observed_at: Time.current
    )
  end

  # A completed run of `agent` on `work_order` with finalized execution metadata.
  def completed_run!(work_order, agent, principal:, data_origin: "production", tools: nil)
    backend = lesson_backend(work_order.enterprise)
    run = Execution::RunOrchestrator.start!(enterprise: work_order.enterprise, work_order:, agent:, execution_backend: backend,
                                            actor: actor_for(principal), standards_lock_digest: AeosContractFixtures::SAMPLE_LOCK_DIGEST)
    metadata = build_execution_metadata(agent_run: run, data_origin:)
    metadata["harness"] = metadata["harness"].merge("tools" => tools) if tools
    Execution::RunOrchestrator.complete!(agent_run: run, status: "completed", execution_metadata: metadata, actor: actor_for(principal))
    run.reload
  end

  # An Academy practice Work Order for `learner`, requested by `manager`,
  # executed by the learner and accepted by the independent `reviewer`.
  def accepted_practice!(learner:, company:, manager:, reviewer:, runs: [ "production" ], accept: true)
    brief = capability_brief(company, manager)
    assignment, = Academy::PracticeAssignments.create!(
      brief:, principal: manager, learner_scope: Workforce::Agent.where(enterprise: company.enterprise), actor: actor_for(manager),
      body: { "agent_handle" => learner.handle, "title" => "Practice sealed predictions", "objective" => "Seal a prediction before changing code.",
              "acceptance_criteria" => [ "The prediction is sealed before the first change." ],
              "budget" => { "limit" => "1.25", "token_limit" => 2500, "max_wall_clock_minutes" => 15 }, "idempotency_key" => SecureRandom.hex(6) }
    )
    work_order = assignment.work_order
    drive_to_running!(work_order, author: manager, approver: reviewer)
    runs.each { completed_run!(work_order, learner, principal: manager, data_origin: _1) }
    if accept
      WorkManagement::Lifecycle.transition!(work_order:, event: "submit_for_review", actor: actor_for(manager))
      WorkManagement::Lifecycle.transition!(work_order:, event: "accept", actor: actor_for(reviewer), reviewer_principal: reviewer)
    end
    assignment.reload
  end

  # A decided Work Order that `agent` worked on, distinct from any practice.
  # outcome: :accepted, :rejected or :running (undecided). The agent's run is
  # recorded as the execution of a sealed episode; with regression: true the
  # episode lists a regression.
  # runtimes / tools: the agent's run environment (record_lesson_evidence defaults).
  def held_out_work!(agent:, company:, manager:, reviewer:, outcome: :accepted, data_origin: "production", regression: false, qa_handle: "software.qa.qa-engineer",
                     runtimes: nil, tools: nil)
    attributes = { title: "Held-out #{SecureRandom.hex(3)}", acceptance_criteria: [ { "id" => "AC-1", "statement" => "Totals are rounded to the nearest cent." } ] }
    attributes[:risk] = { "classification" => "medium", "domains" => [] } if regression
    work_order, = WorkManagement::Lifecycle.create!(enterprise: company.enterprise, company:, requester_principal: manager, attributes:, actor: actor_for(manager))
    drive_to_running!(work_order, author: manager, approver: reviewer)
    if data_origin == "synthetic_fixture"
      # Operational storage refuses synthetic episodes, so only the run exists.
      completed_run!(work_order, agent, principal: manager, data_origin:)
    else
      # The agent authors the work: its run is the episode's execution, reviewed by a distinct QA agent.
      record_lesson_evidence(enterprise: company.enterprise, company:, principal: manager, author_handle: agent.handle, qa_handle:, work_order:,
                             regression:, data_origin:, runtimes:, tools:)
    end
    unless outcome == :running
      WorkManagement::Lifecycle.transition!(work_order:, event: "submit_for_review", actor: actor_for(manager))
      if outcome == :accepted
        WorkManagement::Lifecycle.transition!(work_order:, event: "accept", actor: actor_for(reviewer), reviewer_principal: reviewer)
      else
        WorkManagement::Lifecycle.transition!(work_order:, event: "reject", actor: actor_for(reviewer), reason: "Criteria not met")
      end
    end
    work_order.reload
  end

  def token_for(principal)
    bearer(Identity::ApiToken.issue!(principal:, name: principal.display_name).last)
  end
end
