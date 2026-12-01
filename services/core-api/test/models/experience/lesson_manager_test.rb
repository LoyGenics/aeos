require "test_helper"

module Experience
  # Adversarial tests for the evidence-gated lesson lifecycle (ADR-0020). All
  # evidence is recorded through the production write paths
  # (RunOrchestrator, EpisodeRecorder, RegistryImporter).
  class LessonManagerTest < ActiveSupport::TestCase
    include LessonEvidenceHelpers

    RECOMMENDATION = { "action" => "require", "subject" => "parity tests before editing shared query scopes" }.freeze

    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @author = create_human(@enterprise, email: "author@example.test", grants: [ [ :company_manager, "software" ] ])
      @evaluator = create_human(@enterprise, email: "evaluator@example.test", grants: [ [ :company_manager, "software" ] ])
      @reviewer = create_human(@enterprise, email: "reviewer@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @worker = Identity::Principal.create!(enterprise: @enterprise, kind: "service", display_name: "workflow-worker")
      Identity::AccessGrant.create!(enterprise: @enterprise, principal: @worker, role: "company_manager", company: @software)
      @worker_actor = Governance::Actor.for_principal(@worker)

      @source = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker)
      @held_out = Array.new(2) do
        record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker, author_handle: "software.product.product-manager")
      end
    end

    def ai_principal(handle)
      agent = Workforce::Agent.find_by!(enterprise: @enterprise, handle:)
      principal = Identity::Principal.create!(enterprise: @enterprise, kind: "ai", agent:, display_name: "ai #{handle}")
      Identity::AccessGrant.create!(enterprise: @enterprise, principal:, role: "company_manager", company: @software)
      principal
    end

    def create_lesson(key: "shared-scope-parity", level: "L1", recommendation: RECOMMENDATION, principal: @author, sources: [ @source.episode ], **extra)
      LessonManager.create!(
        enterprise: @enterprise, company: @software, principal:,
        attributes: {
          "source_episode_ids" => sources.map(&:id), "key" => key, "distillation_level" => level, "evidence_level" => "supported",
          "title" => "Parity tests before shared scope edits", "mechanism" => "A shared date scope feeds the dashboard and the CSV export.",
          "applicability" => { "technologies" => [ { "name" => "rails", "range" => ">=7.0" } ], "conditions" => [], "not_applicable_when" => [] },
          "recommendation" => recommendation
        }.merge(extra.stringify_keys)
      )
    end

    def evaluate(lesson, principal: @evaluator, ids: @held_out.map { _1.episode.id })
      LessonManager.transition!(lesson:, to_status: "evaluated", principal:, held_out_episode_ids: ids)
    end

    def verify(lesson, principal: @reviewer)
      LessonManager.transition!(lesson:, to_status: "verified", principal:)
    end

    def assert_problems(expected, &block)
      error = assert_raises(LessonManager::Error, &block)
      assert_equal expected.sort, error.problems.sort, error.message
      error
    end

    test "a lesson reaches verified only through an independent evaluation of recorded held-out episodes" do
      lesson = create_lesson
      document = lesson.current_version_record.document
      assert_nothing_raised { Aeos::Contracts.validate!("experience/experience-lesson-version.v1.schema.json", document) }
      assert_equal Aeos::CanonicalJson.digest(document), lesson.digest
      assert_equal [ { "id" => @source.episode.id, "digest" => @source.episode.digest } ], document["source_episodes"]
      assert_equal @author.id, lesson.author_principal_id

      assert_problems(%w[verification.invalid_status verification.no_evaluation]) { verify(lesson) }

      evaluated = evaluate(lesson)
      evaluation = evaluated.latest_evaluation
      assert evaluation.passed
      assert_equal [ 2, 2, 0 ], [ evaluation.case_count, evaluation.passed_case_count, evaluation.regression_count ]
      assert_equal @held_out.map { _1.episode.id }.sort, evaluation.cases.map(&:episode_id).sort
      assert_equal @held_out.map { _1.work_order.id }.sort, evaluation.cases.map(&:work_order_id).sort
      # Learning cost: usage of the independent QA runs only (engineer runs are not learning cost).
      assert_equal [ { "kind" => "cost", "unit" => "USD", "measurement" => "actual", "amount" => "0.84", "entries" => 2 },
                     { "kind" => "cost", "unit" => "USD", "measurement" => "estimated", "amount" => "0.3", "entries" => 2 },
                     { "kind" => "input_tokens", "unit" => "tokens", "measurement" => "unknown", "amount" => nil, "entries" => 2 } ],
                   evaluation.learning_cost

      verified = verify(lesson)
      assert_equal "verified", verified.status
      assert_equal @reviewer.id, verified.verified_by_principal_id
      assert_equal 1, verified.version
      assert_equal %w[created evaluated transitioned], verified.events.map(&:event_type)
      assert_equal %w[candidate evaluated verified], verified.events.map(&:to_status)
      assert Governance::AuditEvent.exists?(action: "experience.lesson_evaluated", subject_id: lesson.id)
    end

    test "contributors to the current lesson version cannot evaluate, verify or roll back their own content" do
      lesson = create_lesson(principal: @worker)
      evaluate(lesson)
      verify(lesson)
      LessonManager.revise!(lesson:, attributes: { mechanism: "Add a case for CSV export." }, principal: @author)
      LessonManager.revise!(lesson:, attributes: { title: "Check every scope consumer" }, principal: @reviewer)
      assert_problems(%w[evaluator.is_author]) { evaluate(lesson, principal: @author) }
      evaluate(lesson)
      assert_problems(%w[verifier.is_author]) { verify(lesson, principal: @author) }
      assert_problems(%w[verifier.is_author]) { verify(lesson) }
      assert_problems(%w[rollback.is_author]) do
        LessonManager.rollback!(lesson:, to_version: 1, principal: @author, reason: "Restore the checked version")
      end

      LessonManager.rollback!(lesson:, to_version: 1, principal: @evaluator, reason: "Restore the checked version")
      assert_equal [ @worker.id ], lesson.content_author_principal_ids
    end

    test "fabricated, malformed and foreign-tenant evidence ids are rejected and nothing is recorded" do
      lesson = create_lesson
      foreign = Organizations::Enterprise.create!(key: "foreign-ent", name: "Foreign")
      foreign_episode_id = SecureRandom.uuid_v7
      Episode.insert_all!([ {
        id: foreign_episode_id, enterprise_id: foreign.id, episode_id: SecureRandom.uuid_v7, version: 1, data_origin: "production",
        governing_risk: "medium", outcome_status: "accepted", visibility: "company", classification: "internal",
        digest: SAMPLE_LOCK_DIGEST, recorded_at: Time.current, payload: {}, created_at: Time.current
      } ])

      assert_problems(%w[evaluation.case_not_found]) { evaluate(lesson, ids: [ SecureRandom.uuid_v7 ]) }
      assert_problems(%w[evaluation.case_not_found]) { evaluate(lesson, ids: [ "EP-1; DROP TABLE experience_lessons" ]) }
      assert_problems(%w[evaluation.case_not_found]) { evaluate(lesson, ids: [ foreign_episode_id ]) }
      assert_problems(%w[evaluation.no_cases]) { evaluate(lesson, ids: []) }
      assert_raises(LessonManager::Error) { LessonManager.transition!(lesson:, to_status: "evaluated", principal: @evaluator) }
      error = assert_raises(LessonManager::Error) do
        LessonManager.create!(enterprise: @enterprise, company: @software, principal: @author,
                              attributes: { "key" => "fabricated-source", "source_episode_id" => SecureRandom.uuid_v7, "distillation_level" => "L1",
                                            "evidence_level" => "hypothesis", "title" => "t", "mechanism" => "m" })
      end
      assert_match(/not recorded episodes/, error.message)
      assert_raises(LessonManager::Error) { create_lesson(key: "foreign-source", sources: [ Episode.find(foreign_episode_id) ]) }

      assert_equal "candidate", lesson.reload.status
      assert_equal 0, lesson.evaluations.count
    end

    test "claims-only metadata and digest-format-only evidence never verify a lesson" do
      lesson = create_lesson
      claims = { "held_out_cases" => 9, "passed" => true, "regressions" => 0, "report_digest" => SAMPLE_LOCK_DIGEST }
      error = assert_raises(LessonManager::Error) { LessonManager.transition!(lesson:, to_status: "verified", principal: @reviewer, evaluation_evidence: claims) }
      assert_match(/not evidence/, error.message)
      assert_raises(LessonManager::Error) { create_lesson(key: "claims-at-create", evaluation_evidence: claims) }
      assert_equal "candidate", lesson.reload.status
    end

    test "evaluation by the author, a source-agent principal or a service judging its own episodes is refused, and only an independent person verifies" do
      lesson = create_lesson
      assert_problems(%w[evaluator.is_author]) { evaluate(lesson, principal: @author) }
      assert_problems(%w[evaluator.source_agent]) { evaluate(lesson, principal: ai_principal("software.product.business-analyst")) }
      assert_problems(%w[evaluator.service_own_output]) { evaluate(lesson, principal: @worker) }
      assert_problems(%w[evaluator.held_out_participant]) { evaluate(lesson, principal: ai_principal("software.product.product-manager")) }

      independent_ai = ai_principal("software.company-cto")
      evaluate(lesson, principal: independent_ai)
      assert_equal independent_ai.id, lesson.reload.latest_evaluation.evaluator_principal_id

      assert_problems(%w[verifier.not_human]) { verify(lesson, principal: independent_ai) }
      assert_problems(%w[verifier.not_human]) { verify(lesson, principal: @worker) }
      assert_problems(%w[verifier.is_author]) { verify(lesson, principal: @author) }
      assert_equal "verified", verify(lesson).status
    end

    test "held-out evidence from the source Work Order or the source episode itself is leakage" do
      lesson = create_lesson
      same_work_order = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker,
                                               author_handle: "software.product.product-manager", work_order: @source.work_order)
      assert_problems(%w[evaluation.same_work_order]) { evaluate(lesson, ids: [ same_work_order.episode.id ]) }
      assert_problems(%w[evaluation.same_work_order evaluation.source_episode_reused]) { evaluate(lesson, ids: [ @source.episode.id ]) }
      assert_problems(%w[evaluation.duplicate_case]) { evaluate(lesson, ids: [ @held_out.first.episode.id ] * 2) }
    end

    test "synthetic_fixture data can never become a lesson or its evidence" do
      error = assert_raises(LessonManager::Error) { create_lesson(key: "synthetic", sources: [], data_origin: "synthetic_fixture") }
      assert_match(/synthetic_fixture/, error.message)
      assert_raises(ActiveRecord::StatementInvalid) do
        ActiveRecord::Base.transaction(requires_new: true) do
          Lesson.where(id: create_lesson.id).update_all(data_origin: "synthetic_fixture")
        end
      end
    end

    test "failed held-out cases and regressions are kept as negative results and block verification" do
      lesson = create_lesson
      rejected = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker,
                                        author_handle: "software.product.product-manager", outcome_status: "rejected")
      evaluated = evaluate(lesson, ids: [ @held_out.first.episode.id, rejected.episode.id ])
      evaluation = evaluated.latest_evaluation
      assert_not evaluation.passed
      assert_equal %w[evaluation.pass_rate_below_threshold], evaluation.outcome_problems
      assert_equal %w[not_independently_verified], evaluation.cases.find_by(episode_id: rejected.episode.id).failure_codes
      assert_problems(%w[verification.evaluation_failed]) { verify(lesson) }

      regressed = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker,
                                         author_handle: "software.product.product-manager", regression: true)
      evaluated = evaluate(lesson, ids: @held_out.map { _1.episode.id } + [ regressed.episode.id ])
      assert_equal %w[evaluation.pass_rate_below_threshold evaluation.regressions_observed], evaluated.latest_evaluation.outcome_problems
      assert_equal 2, lesson.evaluations.count
      assert_problems(%w[verification.evaluation_failed]) { verify(lesson) }
    end

    test "a lesson without a structured recommendation cannot be verified until it is revised" do
      lesson = create_lesson(recommendation: nil)
      evaluate(lesson)
      assert_problems(%w[verification.recommendation_missing]) { verify(lesson) }

      revised = LessonManager.revise!(lesson:, attributes: { "recommendation" => RECOMMENDATION }, principal: @author, reason: "state the recommendation")
      assert_equal [ 2, "candidate" ], [ revised.version, revised.status ]
      assert_problems(%w[verification.invalid_status verification.no_evaluation]) { verify(lesson) }
      evaluate(lesson)
      assert_equal "verified", verify(lesson).status
      assert_equal [ 1, 2 ], lesson.versions.map(&:version)
    end

    test "L0 traces are distilled into L1 by revision, and L2/L3 never arrive without the registry" do
      lesson = create_lesson(key: "raw-trace", level: "L0")
      evaluate(lesson)
      assert_problems(%w[verification.raw_level]) { verify(lesson) }
      assert_raises(LessonManager::Error) { LessonManager.revise!(lesson:, attributes: { "distillation_level" => "L2" }, principal: @author) }
      LessonManager.revise!(lesson:, attributes: { "distillation_level" => "L1" }, principal: @author, reason: "distilled insight")
      assert_equal %w[L0 L1], lesson.versions.map(&:distillation_level)
      assert_raises(LessonManager::Error) { create_lesson(key: "direct-l2", level: "L2") }
    end

    test "promotion to L2 needs a released registry version with the same digest and a person" do
      import_registry_snapshot(@enterprise)
      skill = registry_version_for(@enterprise, item_type: "skill", key: "impact-analysis")
      lesson = create_lesson
      evaluate(lesson)
      verify(lesson)
      ref = { "item_type" => "skill", "key" => "impact-analysis", "version" => skill.version, "digest" => skill.digest }
      promote = ->(registry_ref, principal: @reviewer, **opts) { LessonManager.transition!(lesson:, to_status: "promoted", principal:, registry_ref:, **opts) }

      assert_problems(%w[promotion.registry_version_not_found]) { promote.call(ref.merge("key" => "STD-FAKE-999")) }
      assert_problems(%w[promotion.registry_version_not_found]) { promote.call(ref.merge("version" => "99.0.0")) }
      assert_problems(%w[promotion.registry_digest_mismatch]) { promote.call(ref.merge("digest" => SAMPLE_LOCK_DIGEST)) }
      assert_problems(%w[promotion.registry_ref_invalid_digest]) { promote.call(ref.merge("digest" => "sha256:abc")) }
      assert_problems(%w[promotion.registry_ref_missing]) { promote.call({ "key" => "impact-analysis" }) }
      error = assert_raises(LessonManager::Error) do
        LessonManager.transition!(lesson:, to_status: "promoted", principal: @reviewer, promoted_registry_item_key: "impact-analysis")
      end
      assert_match(/registry key alone/, error.message)
      assert_problems(%w[promotion.invalid_target_level]) { promote.call(ref, target_level: "L3") }
      assert_problems(%w[promoter.not_human]) { promote.call(ref, principal: ai_principal("software.company-cto")) }
      assert_problems(%w[promoter.is_author]) { promote.call(ref, principal: @author) }
      assert_equal [ 1, "L1", "verified" ], lesson.reload.values_at(:version, :distillation_level, :status)

      before = lesson.digest
      promoted = promote.call(ref)
      assert_equal [ 2, "L2", "promoted" ], promoted.values_at(:version, :distillation_level, :status)
      assert_equal skill.id, promoted.registry_item_version_id
      assert_not_equal before, promoted.digest
      document = promoted.current_version_record.document
      assert_equal skill.digest, document.dig("registry_ref", "digest")
      assert_equal({ "kind" => "promoted", "supersedes_version" => 1, "rolled_back_to_version" => nil }, document["change"])
      assert_equal Aeos::CanonicalJson.digest(document), promoted.digest
    end

    test "a contradicting lesson is flagged and cannot be verified or promoted until a person resolves it" do
      import_registry_snapshot(@enterprise)
      active = create_lesson(key: "active-lesson")
      evaluate(active)
      verify(active)

      contrary = create_lesson(key: "contrary-lesson", recommendation: { "action" => "avoid", "subject" => "Parity tests before editing  shared query scopes" })
      assert_equal 1, contrary.open_contradiction_count
      assert_equal 1, active.reload.open_contradiction_count
      contradiction = contrary.contradictions.sole
      assert_equal [ contrary.id, active.id, "open" ], [ contradiction.lesson_id, contradiction.conflicting_lesson_id, contradiction.status ]

      evaluate(contrary)
      assert_problems(%w[verification.contradiction_open]) { verify(contrary) }
      skill = registry_version_for(@enterprise, item_type: "skill", key: "impact-analysis")
      assert_problems(%w[promotion.contradiction_open]) do
        LessonManager.transition!(lesson: active, to_status: "promoted", principal: @reviewer,
                                  registry_ref: { "item_type" => "skill", "key" => "impact-analysis", "version" => skill.version, "digest" => skill.digest })
      end

      assert_problems(%w[contradiction.not_human]) { LessonManager.resolve_contradiction!(contradiction:, principal: @worker, note: "fine") }
      assert_problems(%w[contradiction.note_required]) { LessonManager.resolve_contradiction!(contradiction:, principal: @reviewer, note: " ") }
      LessonManager.resolve_contradiction!(contradiction:, principal: @reviewer, note: "The contrary lesson covers read replicas only.")
      assert_problems(%w[contradiction.not_open]) { LessonManager.resolve_contradiction!(contradiction:, principal: @reviewer, note: "again") }

      assert_equal "verified", verify(contrary).status
      assert_equal %w[not_conflicting], contrary.contradictions.pluck(:resolution)
      assert contrary.events.exists?(event_type: "contradiction_flagged")
      assert active.events.exists?(event_type: "contradiction_resolved")
    end

    test "rollback restores an earlier verified version as a new version, retirement keeps every row" do
      import_registry_snapshot(@enterprise)
      skill = registry_version_for(@enterprise, item_type: "skill", key: "impact-analysis")
      lesson = create_lesson
      evaluate(lesson)
      verify(lesson)
      v1_document = lesson.current_version_record.document
      LessonManager.transition!(lesson:, to_status: "promoted", principal: @reviewer,
                                registry_ref: { "item_type" => "skill", "key" => "impact-analysis", "version" => skill.version, "digest" => skill.digest })

      assert_problems(%w[rollback.not_human]) { LessonManager.rollback!(lesson:, to_version: 1, principal: @worker, reason: "worker rollback") }
      assert_raises(LessonManager::Error) { LessonManager.rollback!(lesson:, to_version: 2, principal: @reviewer, reason: "not earlier") }

      rolled = LessonManager.rollback!(lesson:, to_version: 1, principal: @reviewer, reason: "Skill change reverted in the registry")
      assert_equal [ 3, "L1", "verified", nil ], rolled.values_at(:version, :distillation_level, :status, :registry_item_version_id)
      document = rolled.current_version_record.document
      assert_equal v1_document.except("version", "change"), document.except("version", "change")
      assert_equal({ "kind" => "rolled_back", "supersedes_version" => 2, "rolled_back_to_version" => 1 }, document["change"])
      assert_equal %w[created promoted rolled_back], rolled.versions.map(&:change_kind)

      retired = LessonManager.transition!(lesson:, to_status: "retired", principal: @author, reason: "obsolete")
      assert_equal "retired", retired.status
      assert_raises(LessonManager::Error) { LessonManager.rollback!(lesson:, to_version: 1, principal: @reviewer, reason: "undo") }
      assert_raises(LessonManager::Error) { LessonManager.transition!(lesson:, to_status: "verified", principal: @reviewer) }
      assert_equal 3, LessonVersion.where(lesson_id: lesson.id).count
      assert_equal %w[created evaluated transitioned promoted rolled_back transitioned], retired.events.map(&:event_type)
      assert_raises(ActiveRecord::ReadOnlyRecord) { retired.versions.first.destroy }
      assert_raises(ActiveRecord::ReadOnlyRecord) { retired.events.first.update!(reason: "rewritten") }
    end

    test "monitoring reads regressions from recorded episodes of runs that pinned the lesson and deprecates after two in a row" do
      lesson = create_lesson
      evaluate(lesson)
      verify(lesson)
      pin = lesson_pin(lesson.reload)

      unpinned = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker, author_handle: "software.product.product-manager", regression: true)
      assert_problems(%w[outcome.lesson_not_applied]) do
        LessonManager.record_outcome!(lesson:, agent_run_id: unpinned.author_run.id, episode_id: unpinned.episode.id, principal: @worker)
      end
      forged = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker, author_handle: "software.product.product-manager",
                                      pins: [ pin.merge("digest" => SAMPLE_LOCK_DIGEST) ])
      assert_problems(%w[outcome.pin_mismatch]) do
        LessonManager.record_outcome!(lesson:, agent_run_id: forged.author_run.id, episode_id: forged.episode.id, principal: @worker)
      end

      clean = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker, author_handle: "software.product.product-manager", pins: [ pin ])
      assert_problems(%w[outcome.episode_run_mismatch]) do
        LessonManager.record_outcome!(lesson:, agent_run_id: clean.author_run.id, episode_id: unpinned.episode.id, principal: @worker)
      end
      _, outcome, decision = LessonManager.record_outcome!(lesson:, agent_run_id: clean.author_run.id, episode_id: clean.episode.id, principal: @worker)
      assert_equal [ false, "none", 1 ], [ outcome.regressed, outcome.action, outcome.pinned_version ]
      assert_not decision["flagged"]
      assert_equal "monitored", lesson.reload.status
      assert_problems(%w[outcome.duplicate]) do
        LessonManager.record_outcome!(lesson:, agent_run_id: clean.author_run.id, episode_id: clean.episode.id, principal: @worker)
      end

      2.times do |i|
        bad = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker, author_handle: "software.product.product-manager",
                                     pins: [ pin ], regression: true)
        _, outcome, decision = LessonManager.record_outcome!(lesson:, agent_run_id: bad.author_run.id, episode_id: bad.episode.id, principal: @worker)
        assert outcome.regressed
        assert_equal(i.zero? ? "none" : "deprecated", outcome.action)
        if i.zero?
          assert_nil decision["reason"]
        else
          assert_equal "consecutive_regressions", decision["reason"]
        end
      end
      assert_equal "deprecated", lesson.reload.status
      assert_equal [ false, true, true ], lesson.outcomes.map(&:regressed)
      assert lesson.events.exists?(event_type: "transitioned", to_status: "deprecated", reason: "consecutive_regressions")
    end

    test "late outcomes of an older version are recorded without changing the current version's monitoring" do
      lesson = create_lesson
      evaluate(lesson)
      verify(lesson)
      historical_pin = lesson_pin(lesson.reload)
      LessonManager.revise!(lesson:, attributes: { mechanism: "The query now has a second consumer." }, principal: @author)
      evaluate(lesson)
      verify(lesson)

      historical_outcomes = 2.times.map do
        evidence = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker,
                                          author_handle: "software.product.product-manager", pins: [ historical_pin ], regression: true)
        _, outcome, decision = LessonManager.record_outcome!(lesson:, agent_run_id: evidence.author_run.id, episode_id: evidence.episode.id, principal: @worker)
        assert_equal [ 1, true, "none" ], outcome.values_at(:pinned_version, :regressed, :action)
        assert_equal "verified", lesson.reload.status
        decision
      end
      assert_equal [ 1, 2 ], historical_outcomes.pluck("total")
      assert_equal "consecutive_regressions", historical_outcomes.last["reason"]

      evidence = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker,
                                        author_handle: "software.product.product-manager", pins: [ lesson_pin(lesson) ])
      _, outcome, decision = LessonManager.record_outcome!(lesson:, agent_run_id: evidence.author_run.id, episode_id: evidence.episode.id, principal: @worker)
      assert_equal [ 2, false, "none" ], outcome.values_at(:pinned_version, :regressed, :action)
      assert_equal [ 1, 0, false ], decision.values_at("total", "regressions", "flagged")
      assert_equal "monitored", lesson.reload.status
    end
  end
end
