# Records real, invariant-checked evidence for lesson tests (ADR-0020): each
# episode gets its own Work Order, an author run with a sealed prediction, an
# independent QA run, finalized execution metadata and a sealed episode recorded
# through Experience::EpisodeRecorder. Nothing here bypasses the production
# write paths, so the lesson gates are exercised against what core-api stores.
module LessonEvidenceHelpers
  Recorded = Data.define(:episode, :work_order, :author_run, :qa_run)

  def lesson_backend(enterprise)
    Execution::Backend.find_by(enterprise:, key: "deterministic-local-runner") ||
      Execution::Backend.create!(enterprise:, descriptor: build_backend_descriptor)
  end

  # pins: experience_refs placed in the author run's execution metadata. Like the
  # worker, the episode then records them in applied_experience (ADR-0019, ADR-0031)
  # unless applied: false. episode_changes: extra episode fields (e.g. consequence_chains).
  # runtimes / tools: the author run's recorded environment runtimes and harness tools
  # (defaults: ruby 3.4.13, file_edit + shell_test).
  def record_lesson_evidence(enterprise:, company:, principal:, author_handle: "software.product.business-analyst",
                             qa_handle: "software.qa.qa-engineer", work_order: nil, pins: [], regression: false,
                             outcome_status: "accepted", data_origin: "production", applied: true, episode_changes: {}, action_targets: nil,
                             runtimes: nil, tools: nil)
    actor = Governance::Actor.for_principal(principal)
    backend = lesson_backend(enterprise)
    wo = work_order || WorkManagement::Lifecycle.create!(
      enterprise:, company:, requester_principal: principal,
      attributes: { title: "Lesson evidence WO #{SecureRandom.hex(3)}", risk: { "classification" => "medium", "domains" => [] } }, actor:
    ).first
    author_agent = Workforce::Agent.find_by!(enterprise:, handle: author_handle)
    qa_agent = Workforce::Agent.find_by!(enterprise:, handle: qa_handle)

    author_run = Execution::RunOrchestrator.start!(enterprise:, work_order: wo, agent: author_agent, execution_backend: backend,
                                                   actor:, standards_lock_digest: AeosContractFixtures::SAMPLE_LOCK_DIGEST)
    prediction = Execution::RunOrchestrator.record_impact_prediction!(
      agent_run: author_run, payload: build_impact_prediction(agent_run: author_run, recorded_at: "2026-11-22T09:00:00Z"),
      actor:, received_at: Time.iso8601("2026-11-22T09:01:00Z")
    )
    metadata = build_execution_metadata(agent_run: author_run, data_origin:)
    metadata["environment"] = metadata["environment"].merge("runtimes" => runtimes) if runtimes
    metadata["harness"] = metadata["harness"].merge("tools" => tools) if tools
    supply = { "context_packet" => { "id" => SecureRandom.uuid, "digest" => AeosContractFixtures::SAMPLE_LOCK_DIGEST },
               "supplied_digest" => Aeos::CanonicalJson.digest({ "supplied" => author_run.id }) }
    if pins.any?
      metadata["harness"] = metadata["harness"].merge("memory_mode" => "consequence_aware", "skip_experience" => false, "experience_refs" => pins,
                                                      "context_supply" => supply)
    end
    Execution::RunOrchestrator.complete!(agent_run: author_run, status: "completed", execution_metadata: metadata, actor:)

    qa_run = Execution::RunOrchestrator.start!(enterprise:, work_order: wo, agent: qa_agent, execution_backend: backend,
                                               actor:, standards_lock_digest: AeosContractFixtures::SAMPLE_LOCK_DIGEST)
    qa_metadata = build_execution_metadata(agent_run: qa_run, started_at: "2026-11-22T10:00:00Z", ended_at: "2026-11-22T10:15:00Z", data_origin:)
    # The QA run works on the same repository, so it records the same runtimes.
    qa_metadata["environment"] = qa_metadata["environment"].merge("runtimes" => runtimes) if runtimes
    Execution::RunOrchestrator.complete!(agent_run: qa_run, status: "completed", actor:, execution_metadata: qa_metadata)

    doc = build_episode(enterprise:, company:, work_order: wo, author_run:, qa_run:, prediction:, data_origin:).except("seal")
    if regression
      doc["regressions"] = [ { "id" => "RG-1", "description" => "Dashboard totals drifted after the change.", "detected_by" => "S-2",
                               "status" => "accepted_risk", "related_relations" => [] } ]
      doc["prediction_assessments"] += [ { "id" => "PA-2", "ref" => "RG-1", "result" => "unpredicted", "regression_refs" => [], "evidence_refs" => [ "EV-2" ] } ]
    end
    if outcome_status != "accepted"
      doc["outcome"] = doc["outcome"].merge("status" => outcome_status, "verification" => [ { "criterion_ref" => "AC-1", "result" => "fail", "evidence_refs" => [ "EV-2" ] } ])
    end
    if pins.any? && applied
      doc["applied_experience"] = [ supply.merge("execution_id" => author_run.id, "memory_mode" => "consequence_aware", "skip_experience" => false, "refs" => pins) ]
    end
    doc["timeline"].first["targets"] = action_targets if action_targets
    doc.merge!(episode_changes.deep_stringify_keys)
    episode = Experience::EpisodeRecorder.record!(enterprise:, payload: seal_document(doc), actor:)
    Recorded.new(episode:, work_order: wo, author_run:, qa_run:)
  end

  def lesson_pin(lesson)
    { "kind" => "lesson", "id" => lesson.id, "version" => lesson.version, "digest" => lesson.digest, "disclosure_level" => "insight" }
  end

  def registry_version_for(enterprise, item_type:, key:)
    Standards::RegistryItemVersion.joins(:registry_item).find_by!(enterprise:, registry_items: { item_type:, key: })
  end

  def import_registry_snapshot(enterprise)
    snapshot = Rails.configuration.x.aeos.organization_path.parent.join("governance/registry.snapshot.json")
    Standards::RegistryImporter.call(enterprise:, path: snapshot, actor: system_actor)
  end
end
