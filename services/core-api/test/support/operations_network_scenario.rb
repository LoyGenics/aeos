# Builds a small, real operational history for the Operations Network tests:
# Work Orders with parent/child, declared-dependency and cross-company links;
# a BA -> engineer (failed, then completed with a sealed prediction) -> QA run
# sequence on one Work Order that ends rejected; a recorded handoff; a rejected
# experience episode with an observation and a hypothesis; a candidate lesson
# distilled from it; and a later run whose context packet selected that lesson.
# Every record goes through the same services production uses.
module OperationsNetworkScenario
  CONTEXT_PACKET_EXAMPLE = "examples/context-packet.v1/rails-bugfix-with-experience.json".freeze

  def build_operations_scenario
    @enterprise = build_small_enterprise
    @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
    @media = Organizations::Company.find_by!(enterprise: @enterprise, key: "media")
    @author = create_human(@enterprise, email: "author@example.test", grants: [ [ :company_manager, "software" ] ])
    @reviewer = create_human(@enterprise, email: "reviewer@example.test", grants: [ [ :enterprise_admin, nil ] ])
    @author_actor = Governance::Actor.for_principal(@author)
    @reviewer_actor = Governance::Actor.for_principal(@reviewer)
    @backend = Execution::Backend.create!(enterprise: @enterprise, descriptor: build_backend_descriptor)

    @ba = scenario_agent("software.product.business-analyst")
    @engineer = scenario_agent("software.company-cto")
    @qa = scenario_agent("software.qa.qa-engineer")

    # Recorded at the times the sealed fixtures (metadata, prediction, episode) name.
    travel_to(at("08:00:00")) do
      @parent = scenario_work_order("Billing platform")
      @child = scenario_work_order("Billing requirements", parent_work_order_id: @parent.id, risk: { "classification" => "medium", "domains" => [] })
      @blocker = scenario_work_order("Schema migration")
      @dependent = scenario_work_order("Report export", dependencies: [ { "work_order_id" => @blocker.id, "type" => "blocks" } ])
      @cross = scenario_work_order("Campaign landing page", requesting_company_id: @media.id)
      @media_wo = scenario_work_order("Poster series", company: @media)
      advance_to_running(@child)
    end

    @ba_run = scenario_run(@child, @ba, started: "08:30:00", ended: "08:50:00")
    travel_to(at("08:51:00")) do
      @handoff = Execution::AgentInteraction.create!(
        enterprise: @enterprise, work_order: @child, source_agent: @ba, target_agent: @engineer, kind: "handoff",
        started_event_id: @ba_run.last_evidence_event_id, started_at: Time.current, ended_at: at("08:52:00")
      )
    end
    @failed_run = scenario_run(@child, @engineer, started: "08:52:00", ended: "08:55:00", status: "failed",
                                                  failure: { "code" => "tests_failed", "retryable" => true })
    @engineer_run = travel_to(at("08:58:00")) do
      Execution::RunOrchestrator.start!(enterprise: @enterprise, work_order: @child, agent: @engineer, execution_backend: @backend,
                                        actor: @author_actor, standards_lock_digest: AeosContractFixtures::SAMPLE_LOCK_DIGEST)
    end
    @prediction = travel_to(at("09:01:00")) do
      Execution::RunOrchestrator.record_impact_prediction!(
        agent_run: @engineer_run, payload: build_impact_prediction(agent_run: @engineer_run, recorded_at: "2026-11-22T09:00:00Z"),
        actor: @author_actor, received_at: Time.current
      )
    end
    travel_to(at("09:40:00")) do
      Execution::RunOrchestrator.complete!(agent_run: @engineer_run, status: "completed", actor: @author_actor,
                                           execution_metadata: build_execution_metadata(agent_run: @engineer_run))
    end
    @qa_run = scenario_run(@child, @qa, started: "10:00:00", ended: "10:15:00")

    travel_to(at("10:30:00")) do
      @episode = Experience::EpisodeRecorder.record!(enterprise: @enterprise, payload: rejected_episode_payload, actor: @author_actor)
    end
    travel_to(at("10:31:00")) do
      WorkManagement::Lifecycle.transition!(work_order: @child, event: "submit_for_review", actor: @author_actor,
                                            reason: "Independent QA verdict \"rejected\" (1 regressions detected)")
    end
    travel_to(at("10:40:00")) do
      WorkManagement::Lifecycle.transition!(work_order: @child, event: "reject", actor: @reviewer_actor, reason: "Regression in dashboard totals")
      @lesson = Experience::LessonManager.create!(
        enterprise: @enterprise, company: @software, principal: @author,
        attributes: {
          "source_episode_ids" => [ @episode.id ], "key" => "shared-scope-parity", "distillation_level" => "L1",
          "evidence_level" => "hypothesis", "title" => "Check dashboard parity before editing shared scopes",
          "mechanism" => "A shared date scope may feed both the dashboard and the export."
        }
      )
    end

    travel_to(at("11:00:00")) do
      advance_to_running(@dependent)
      @retrieving_run = Execution::RunOrchestrator.start!(
        enterprise: @enterprise, work_order: @dependent, agent: @engineer, execution_backend: @backend, actor: @author_actor,
        standards_lock_digest: AeosContractFixtures::SAMPLE_LOCK_DIGEST, context_packet: context_packet_selecting(@lesson)
      )
      # The work graph reads this authoritative edge (ADR-0025 §5), never the
      # captured `dependencies` input above. Recorded once the export is running.
      @dependency_edge, = WorkManagement::Dependencies.add!(work_order: @dependent, depends_on: @blocker, actor: @author_actor, origin: "api")
    end
  end

  def at(clock)
    Time.iso8601("2026-11-22T#{clock}Z")
  end

  def scenario_agent(handle)
    Workforce::Agent.find_by!(enterprise: @enterprise, handle:)
  end

  def scenario_work_order(title, company: @software, **attributes)
    work_order, = WorkManagement::Lifecycle.create!(
      enterprise: @enterprise, company:, requester_principal: @author,
      attributes: { title: }.merge(attributes), actor: @author_actor
    )
    work_order
  end

  def advance_to_running(work_order)
    WorkManagement::Lifecycle.transition!(work_order:, event: "mark_ready", actor: @author_actor)
    Governance::ApprovalResolver.resolve!(approval: work_order.approvals.sole, status: "approved", principal: @reviewer)
    WorkManagement::Lifecycle.transition!(work_order:, event: "approve", actor: @reviewer_actor) if work_order.reload.state_ready?
    WorkManagement::Lifecycle.transition!(work_order:, event: "enqueue", actor: @author_actor)
    WorkManagement::Lifecycle.transition!(work_order:, event: "start", actor: @author_actor)
  end

  def scenario_run(work_order, agent, started:, ended:, status: "completed", failure: nil)
    run = travel_to(at(started)) do
      Execution::RunOrchestrator.start!(enterprise: @enterprise, work_order:, agent:, execution_backend: @backend,
                                        actor: @author_actor, standards_lock_digest: AeosContractFixtures::SAMPLE_LOCK_DIGEST)
    end
    travel_to(at(ended)) do
      Execution::RunOrchestrator.complete!(agent_run: run, status:, actor: @author_actor, failure:,
                                           execution_metadata: build_execution_metadata(agent_run: run, started_at: at(started).iso8601, ended_at: at(ended).iso8601))
    end
    run
  end

  def rejected_episode_payload
    doc = build_episode(enterprise: @enterprise, company: @software, work_order: @child, author_run: @engineer_run, qa_run: @qa_run, prediction: @prediction)
    doc = doc.except("seal")
    qa_log = doc["evidence"].find { _1["id"] == "EV-2" }
    qa_log.merge!("exit_code" => 1, "summary" => "Parity test failed under independent QA")
    doc["prediction_assessments"] = [
      { "id" => "PA-1", "ref" => "#{@prediction.prediction_id}#PE-1", "result" => "materialized", "regression_refs" => [ "RG-1" ], "evidence_refs" => [ "EV-2" ] }
    ]
    doc["regressions"] = [
      { "id" => "RG-1", "description" => "Dashboard totals no longer match the CSV export", "detected_by" => "S-2", "status" => "open",
        "related_relations" => %w[R-1 R-2] }
    ]
    doc["relations"] = [
      { "id" => "R-1", "type" => "observed_after", "from" => { "kind" => "regression", "ref" => "RG-1" }, "to" => { "kind" => "step", "ref" => "S-1" },
        "evidence_level" => "observation", "evidence_refs" => [ "EV-2" ], "rationale" => "The parity failure appeared after the scope change.",
        "asserted_by" => { "type" => "system", "id" => "regression-detector" } },
      { "id" => "R-2", "type" => "hypothesized_cause_of", "from" => { "kind" => "step", "ref" => "S-1" }, "to" => { "kind" => "regression", "ref" => "RG-1" },
        "evidence_level" => "hypothesis", "evidence_refs" => [ "EV-1" ], "rationale" => "The shared scope may also feed the dashboard.",
        "asserted_by" => { "type" => "agent", "id" => @qa.handle } }
    ]
    doc["outcome"] = { "status" => "rejected", "verification" => [ { "criterion_ref" => "AC-1", "result" => "fail", "evidence_refs" => [ "EV-2" ] } ],
                       "verified_by" => @qa.handle }
    doc["known_limitations"] = [ "Causal isolation via patch reversal has not been performed." ]
    seal_document(doc)
  end

  def context_packet_selecting(lesson)
    packet = JSON.parse(Rails.configuration.x.aeos.contracts_path.join(CONTEXT_PACKET_EXAMPLE).read)
    packet["experience_decision"]["selected_refs"] = [ lesson_ref(lesson) ]
    packet
  end

  def lesson_ref(lesson)
    { "kind" => "lesson", "id" => lesson.id, "version" => lesson.version, "digest" => lesson.digest, "disclosure_level" => "insight" }
  end

  # Finishes the retrieving run with the lesson pinned in its execution
  # metadata, has QA verify it, and records an accepted episode whose
  # `applied_experience` (ADR-0019) matches that metadata.
  def record_applied_experience_episode
    harness = { "memory_mode" => "consequence_aware", "experience_refs" => [ lesson_ref(@lesson) ], "skip_experience" => false }
    metadata = build_execution_metadata(agent_run: @retrieving_run, started_at: at("11:00:00").iso8601, ended_at: at("11:30:00").iso8601)
    metadata["harness"] = metadata["harness"].merge(harness)
    travel_to(at("11:30:00")) do
      Execution::RunOrchestrator.complete!(agent_run: @retrieving_run, status: "completed", actor: @author_actor, execution_metadata: metadata)
    end
    @dependent_qa_run = scenario_run(@dependent, @qa, started: "11:35:00", ended: "11:45:00")

    doc = build_episode(enterprise: @enterprise, company: @software, work_order: @dependent, author_run: @retrieving_run,
                        qa_run: @dependent_qa_run, prediction: @prediction).except("seal")
    doc["governing_risk"] = "low"
    doc["recorded_at"] = "2026-11-22T11:50:00Z"
    doc["predictions"] = []
    doc["prediction_assessments"] = []
    doc["timeline"][0]["at"] = "2026-11-22T11:10:00Z"
    doc["timeline"][1]["at"] = "2026-11-22T11:40:00Z"
    doc["evidence"][0]["captured_at"] = "2026-11-22T11:10:00Z"
    doc["evidence"][1]["captured_at"] = "2026-11-22T11:40:00Z"
    doc["applied_experience"] = [
      { "execution_id" => @retrieving_run.id, "context_packet" => { "id" => @retrieving_run.context_packet["id"], "digest" => @retrieving_run.context_packet_digest },
        "supplied_digest" => AeosContractFixtures::SAMPLE_LOCK_DIGEST }.merge(harness).merge("refs" => harness["experience_refs"]).except("experience_refs")
    ]
    travel_to(at("11:50:00")) do
      @applied_episode = Experience::EpisodeRecorder.record!(enterprise: @enterprise, payload: seal_document(doc), actor: @author_actor)
    end
  end
end
