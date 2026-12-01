require "test_helper"

module Experience
  # QA3 (independent AI review of the v5 branch at fe71faf, ADR-0031 §1): lesson
  # review dates. ADR-0031 makes a lesson past its review date stale *at read*
  # ("evaluation at read … exclusion never depends on [the sweep] running") and
  # allows `stale → evaluated | deprecated | retired` only: "the status is also
  # what blocks re-verification without a fresh evaluation". These tests fail on
  # fe71faf; the comment above each names the defect.
  class Qa3LessonReviewTest < ActiveSupport::TestCase
    include LessonEvidenceHelpers

    RECOMMENDATION = { "action" => "require", "subject" => "parity tests before editing shared query scopes" }.freeze

    setup do
      @enterprise = build_small_enterprise
      import_registry_snapshot(@enterprise)
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @author = create_human(@enterprise, email: "author@example.test", grants: [ [ :company_manager, "software" ] ])
      @evaluator = create_human(@enterprise, email: "evaluator@example.test", grants: [ [ :company_manager, "software" ] ])
      @reviewer = create_human(@enterprise, email: "reviewer@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @other_reviewer = create_human(@enterprise, email: "other-reviewer@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @worker = Identity::Principal.create!(enterprise: @enterprise, kind: "service", display_name: "workflow-worker")
      Identity::AccessGrant.create!(enterprise: @enterprise, principal: @worker, role: "company_manager", company: @software)
      @source = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker)
      @held_out = Array.new(2) do
        record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker, author_handle: "software.product.product-manager")
      end
    end

    def create_lesson(key: "shared-scope-parity")
      LessonManager.create!(
        enterprise: @enterprise, company: @software, principal: @author,
        attributes: {
          "source_episode_ids" => [ @source.episode.id ], "key" => key, "distillation_level" => "L1", "evidence_level" => "supported",
          "title" => "Parity tests before shared scope edits", "mechanism" => "A shared date scope feeds the dashboard and the CSV export.",
          "applicability" => { "technologies" => [ { "name" => "rails", "range" => ">=7.0" } ], "conditions" => [], "not_applicable_when" => [] },
          "recommendation" => RECOMMENDATION
        }
      )
    end

    def verify!(lesson, **options)
      LessonManager.transition!(lesson:, to_status: "evaluated", principal: @evaluator, held_out_episode_ids: @held_out.map { _1.episode.id })
      LessonManager.transition!(lesson:, to_status: "verified", principal: @reviewer, **options)
    end

    # QA3-L1 (medium). LessonManager.promote! checks Aeos::LessonGates
    # .check_registry_promotion, which reads the *stored* status (PROMOTABLE_STATUSES
    # includes verified) and never the review date. A lesson past its review date —
    # stale at read, but not yet swept (no sweep is scheduled by default) — is
    # promoted into the registry path, where `registry_ref` exempts it from review
    # dates for good. The ADR-0031 integration amendment fixed three readers that
    # "still decided on the stored status"; promotion is a fourth.
    test "QA3-L1 a lesson past its review date is not promoted into the registry before a person re-verifies it" do
      lesson = create_lesson
      verify!(lesson, review_after_days: 1)
      skill = registry_version_for(@enterprise, item_type: "skill", key: "impact-analysis")
      ref = { "item_type" => "skill", "key" => "impact-analysis", "version" => skill.version, "digest" => skill.digest }

      travel 2.days do
        assert lesson.reload.stale?, "precondition: the lesson is stale at read"
        assert_equal "verified", lesson.status, "precondition: the sweep has not run"

        promoted = begin
          LessonManager.transition!(lesson:, to_status: "promoted", principal: @other_reviewer, registry_ref: ref)
          true
        rescue LessonManager::Error
          false
        end
        lesson.reload
        assert_not promoted, "a stale lesson (review date #{lesson.review_by.iso8601} passed) was promoted to #{lesson.status} " \
                             "and is now exempt from review dates (registry_item_version_id #{lesson.registry_item_version_id.inspect})"
      end
    end

    # QA3-L2 (medium). LessonManager.rollback! never calls ensure_transition! and
    # restores status "verified" with a fresh 90-day review date. A stale lesson
    # (ALLOWED_TRANSITIONS["stale"] = evaluated, deprecated, retired) that a
    # manager revises and an independent person then rolls back to its old
    # verified version is verified and retrievable again — content whose review
    # date had passed, without the fresh held-out evaluation ADR-0031 requires.
    test "QA3-L2 a stale lesson is not made retrievable again by revise-then-rollback without a fresh evaluation" do
      lesson = create_lesson
      verify!(lesson, review_after_days: 1)

      travel 2.days do
        LessonReviewSweeper.call(enterprise: @enterprise, actor: Governance::Actor.for_principal(@reviewer))
        assert_equal "stale", lesson.reload.status, "precondition: the sweep recorded stale"
        evaluations_before = lesson.evaluations.count

        LessonManager.revise!(lesson:, attributes: { "mechanism" => "The dashboard and the export share one scope." }, principal: @author)
        begin
          LessonManager.rollback!(lesson:, to_version: 1, principal: @other_reviewer, reason: "restore the reviewed content")
        rescue LessonManager::Error
          nil # refusing the rollback is an acceptable fix
        end
        lesson.reload

        assert_equal evaluations_before, lesson.evaluations.count, "no fresh held-out evaluation was recorded"
        assert_not lesson.retrievable? && !lesson.stale?,
                   "stale content was restored to #{lesson.status} (review_by #{lesson.review_by&.iso8601}) and reaches agents again " \
                   "without a fresh held-out evaluation"
      end
    end
  end
end
