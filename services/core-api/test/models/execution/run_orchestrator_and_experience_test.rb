require "test_helper"

module Execution
  class RunOrchestratorAndExperienceTest < ActiveSupport::TestCase
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @actor = Governance::Actor.for_principal(@admin)
      @author_agent = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      @qa_agent = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.qa.qa-engineer")
      @backend = Backend.create!(enterprise: @enterprise, descriptor: build_backend_descriptor)
      @wo, = WorkManagement::Lifecycle.create!(
        enterprise: @enterprise,
        company: @software,
        requester_principal: @admin,
        attributes: { title: "Run orchestrator test", risk: { "classification" => "medium", "domains" => [] } },
        actor: @actor
      )
    end

    test "impact prediction enforces trust anchor, seal integrity, and risk floor" do
      run = RunOrchestrator.start!(
        enterprise: @enterprise,
        work_order: @wo,
        agent: @author_agent,
        execution_backend: @backend,
        actor: @actor,
        standards_lock_digest: SAMPLE_LOCK_DIGEST
      )

      # Risk downgrade rejected (run is medium, prediction is low)
      low_pred = build_impact_prediction(agent_run: run, risk_level: "low", depth: "light")
      assert_raises(RunOrchestrator::Error) do
        RunOrchestrator.record_impact_prediction!(agent_run: run, payload: low_pred, actor: @actor)
      end

      # Tampered seal rejected
      tampered = build_impact_prediction(agent_run: run)
      tampered["change_summary"] = "Tampered summary after sealing should fail digest check."
      assert_raises(RunOrchestrator::Error) do
        RunOrchestrator.record_impact_prediction!(agent_run: run, payload: tampered, actor: @actor)
      end

      # Valid prediction before mutation accepted and stored verbatim
      valid_pred = build_impact_prediction(agent_run: run, recorded_at: "2026-11-22T09:00:00Z")
      saved = RunOrchestrator.record_impact_prediction!(
        agent_run: run,
        payload: valid_pred,
        actor: @actor,
        received_at: Time.iso8601("2026-11-22T09:01:00Z")
      )
      assert_equal valid_pred["id"], saved.prediction_id
      assert_equal Time.iso8601("2026-11-22T09:01:00Z"), saved.received_at
      assert Governance::OutboxEvent.exists?(event_type: "agent_run.impact_predicted", aggregate_id: run.id)

      # Append-only guard
      assert_raises(ActiveRecord::ReadOnlyRecord) { saved.update!(depth: "deep") }
      assert_raises(ActiveRecord::ReadOnlyRecord) { saved.destroy }

      # Late prediction after first_mutation_at rejected
      run.update!(first_mutation_at: Time.iso8601("2026-11-22T09:05:00Z"))
      late_pred = build_impact_prediction(agent_run: run, recorded_at: "2026-11-22T09:04:00Z")
      assert_raises(RunOrchestrator::Error) do
        RunOrchestrator.record_impact_prediction!(
          agent_run: run,
          payload: late_pred,
          actor: @actor,
          received_at: Time.iso8601("2026-11-22T09:06:00Z")
        )
      end
    end

    test "complete records usage events separated by provenance and EpisodeRecorder rejects synthetic_fixture" do
      author_run = RunOrchestrator.start!(
        enterprise: @enterprise, work_order: @wo, agent: @author_agent,
        execution_backend: @backend, actor: @actor, standards_lock_digest: SAMPLE_LOCK_DIGEST
      )
      pred = RunOrchestrator.record_impact_prediction!(
        agent_run: author_run,
        payload: build_impact_prediction(agent_run: author_run, recorded_at: "2026-11-22T09:00:00Z"),
        actor: @actor,
        received_at: Time.iso8601("2026-11-22T09:01:00Z")
      )
      RunOrchestrator.complete!(
        agent_run: author_run,
        status: "completed",
        execution_metadata: build_execution_metadata(agent_run: author_run),
        actor: @actor
      )

      qa_run = RunOrchestrator.start!(
        enterprise: @enterprise, work_order: @wo, agent: @qa_agent,
        execution_backend: @backend, actor: @actor, standards_lock_digest: SAMPLE_LOCK_DIGEST
      )
      RunOrchestrator.complete!(
        agent_run: qa_run,
        status: "completed",
        execution_metadata: build_execution_metadata(agent_run: qa_run, started_at: "2026-11-22T10:00:00Z", ended_at: "2026-11-22T10:15:00Z"),
        actor: @actor
      )

      # Internal chargeback row is excluded from external FinOps totals
      Finance::UsageEvent.create!(
        enterprise: @enterprise, company: @software, work_order: @wo, agent_run: author_run,
        kind: "cost", amount: BigDecimal("99.99"), unit: "USD", measurement: "actual",
        source: "manual", phase: "inference", currency: "USD", internal_chargeback: true,
        occurred_at: Time.current, created_at: Time.current
      )

      summary = Finance::CostSummary.call(enterprise: @enterprise, company_ids: [ @software.id ])
      assert_equal 1, summary[:internal_chargeback_excluded_count]
      actual_cost = summary.dig(:by_measurement, "actual").find { _1[:kind] == "cost" }
      estimated_cost = summary.dig(:by_measurement, "estimated").find { _1[:kind] == "cost" }
      unknown_tokens = summary.dig(:by_measurement, "unknown").find { _1[:kind] == "input_tokens" }
      assert_equal "0.84", actual_cost[:total]
      assert_equal "0.3", estimated_cost[:total]
      assert_nil unknown_tokens[:total], "unknown measurement must never report a fake zero"

      # synthetic_fixture rejected by EpisodeRecorder
      synthetic = build_episode(
        enterprise: @enterprise, company: @software, work_order: @wo,
        author_run:, qa_run:, prediction: pred, data_origin: "synthetic_fixture"
      )
      assert_raises(Experience::EpisodeRecorder::Error) do
        Experience::EpisodeRecorder.record!(enterprise: @enterprise, payload: synthetic, actor: @actor)
      end

      # Database CHECK constraint independently forbids synthetic_fixture
      assert_raises(ActiveRecord::StatementInvalid) do
        ActiveRecord::Base.transaction(requires_new: true) do
          Experience::Episode.insert_all!([ {
            enterprise_id: @enterprise.id, episode_id: SecureRandom.uuid_v7, version: 1,
            data_origin: "synthetic_fixture", governing_risk: "medium", outcome_status: "accepted",
            visibility: "company", classification: "internal", digest: SAMPLE_LOCK_DIGEST,
            recorded_at: Time.current, payload: {}, created_at: Time.current
          } ])
        end
      end

      # Valid production episode succeeds
      prod = build_episode(
        enterprise: @enterprise, company: @software, work_order: @wo,
        author_run:, qa_run:, prediction: pred, data_origin: "production"
      )
      episode = Experience::EpisodeRecorder.record!(enterprise: @enterprise, payload: prod, actor: @actor)
      assert_equal "production", episode.data_origin
      assert Governance::OutboxEvent.exists?(event_type: "experience.episode_recorded", aggregate_id: episode.id)
      assert_raises(ActiveRecord::ReadOnlyRecord) { episode.update!(outcome_status: "rejected") }

      # Lesson pipeline requires recorded held-out evidence before verified
      # (ADR-0020); the full success path is in test/models/experience/lesson_manager_test.rb.
      lesson = Experience::LessonManager.create!(
        enterprise: @enterprise, company: @software, principal: @admin,
        attributes: {
          source_episode_id: episode.id, key: "scope-parity-check", distillation_level: "L1",
          evidence_level: "supported", title: "Verify shared query scopes", mechanism: "Shared scopes require parity tests.",
          recommendation: { action: "require", subject: "parity tests for shared query scopes" }
        }
      )
      assert_equal "production", lesson.data_origin
      assert_match(/\Asha256:[0-9a-f]{64}\z/, lesson.digest)
      assert_raises(Experience::LessonManager::Error) do
        Experience::LessonManager.transition!(lesson:, to_status: "verified", principal: @admin)
      end
      claims = { "held_out_cases" => 5, "passed" => true, "regressions" => 0, "report_digest" => SAMPLE_LOCK_DIGEST }
      error = assert_raises(Experience::LessonManager::Error) do
        Experience::LessonManager.transition!(lesson:, to_status: "verified", principal: @admin, evaluation_evidence: claims)
      end
      assert_match(/not evidence/, error.message)
      error = assert_raises(Experience::LessonManager::Error) do
        Experience::LessonManager.transition!(lesson:, to_status: "evaluated", principal: @admin, held_out_episode_ids: [ episode.id ])
      end
      assert_includes error.problems, "evaluation.source_episode_reused"
      assert_includes error.problems, "evaluation.same_work_order"
      assert_includes error.problems, "evaluator.is_author"
      assert_equal "candidate", lesson.reload.status
    end
  end
end
