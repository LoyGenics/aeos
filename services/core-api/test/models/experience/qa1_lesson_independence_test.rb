require "test_helper"

module Experience
  # QA1 adversarial review. ADR-0020 §3: "Only an independent **person**
  # verifies, promotes, rolls back or resolves a contradiction". Verification and
  # promotion refuse the lesson author (verifier.is_author / promoter.is_author);
  # rollback and contradiction resolution only check principal.human?.
  class Qa1LessonIndependenceTest < ActiveSupport::TestCase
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
      @source = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker)
      @held_out = Array.new(2) do
        record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker, author_handle: "software.product.product-manager")
      end
    end

    def create_lesson(key:, recommendation: RECOMMENDATION, principal: @author)
      LessonManager.create!(
        enterprise: @enterprise, company: @software, principal:,
        attributes: {
          "source_episode_ids" => [ @source.episode.id ], "key" => key, "distillation_level" => "L1", "evidence_level" => "supported",
          "title" => "Parity tests before shared scope edits", "mechanism" => "A shared date scope feeds the dashboard and the CSV export.",
          "applicability" => { "technologies" => [ { "name" => "rails", "range" => ">=7.0" } ], "conditions" => [], "not_applicable_when" => [] },
          "recommendation" => recommendation
        }
      )
    end

    def evaluate_and_verify(lesson)
      LessonManager.transition!(lesson:, to_status: "evaluated", principal: @evaluator, held_out_episode_ids: @held_out.map { _1.episode.id })
      LessonManager.transition!(lesson:, to_status: "verified", principal: @reviewer)
    end

    test "qa1 the author of a lesson cannot resolve the contradiction that blocks their own lesson" do
      other_author = create_human(@enterprise, email: "other-author@example.test", grants: [ [ :company_manager, "software" ] ])
      active = create_lesson(key: "active-lesson", principal: other_author)
      evaluate_and_verify(active)
      contrary = create_lesson(key: "contrary-lesson", recommendation: { "action" => "avoid", "subject" => "parity tests before editing shared query scopes" })
      contradiction = contrary.contradictions.sole

      error = assert_raises(LessonManager::Error, "the author unblocked their own lesson by declaring the conflict resolved") do
        LessonManager.resolve_contradiction!(contradiction:, principal: @author, note: "Not really a conflict.")
      end
      assert_match(/author/, error.message)
      assert contradiction.reload.status_open?
    end

    test "qa1 the author of a lesson cannot roll it back to an earlier verified version" do
      import_registry_snapshot(@enterprise)
      skill = registry_version_for(@enterprise, item_type: "skill", key: "impact-analysis")
      lesson = create_lesson(key: "rollback-lesson")
      evaluate_and_verify(lesson)
      LessonManager.transition!(lesson:, to_status: "promoted", principal: @reviewer,
                                registry_ref: { "item_type" => "skill", "key" => "impact-analysis", "version" => skill.version, "digest" => skill.digest })

      error = assert_raises(LessonManager::Error, "the author rolled back their own lesson") do
        LessonManager.rollback!(lesson:, to_version: 1, principal: @author, reason: "I prefer the earlier version")
      end
      assert_match(/author/, error.message)
      assert_equal 2, lesson.reload.version
    end
  end
end
