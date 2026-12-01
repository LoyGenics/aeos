require "test_helper"

module Experience
  # ADR-0031: lesson review dates (stale knowledge stops reaching agents), applied-lesson
  # attribution on outcomes (association, never cause) and consequence claims (checked
  # against the source episode's chain, compared for contradictions).
  class LessonReviewAndConsequenceTest < ActiveSupport::TestCase
    include LessonEvidenceHelpers

    RECOMMENDATION = { "action" => "require", "subject" => "running the dashboard totals test when changing the monthly activity query" }.freeze
    QUERY = "app/queries/monthly_activity_query.rb".freeze
    WIDGET = "app/widgets/dashboard_totals_widget.rb".freeze
    CHECK = "bin/rails test test/integration/dashboard_totals_test.rb".freeze
    REPO = "github.com/aeos/example-repo".freeze

    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @author = create_human(@enterprise, email: "author@example.test", grants: [ [ :company_manager, "software" ] ])
      @evaluator = create_human(@enterprise, email: "evaluator@example.test", grants: [ [ :company_manager, "software" ] ])
      @reviewer = create_human(@enterprise, email: "reviewer@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @worker = Identity::Principal.create!(enterprise: @enterprise, kind: "service", display_name: "workflow-worker")
      Identity::AccessGrant.create!(enterprise: @enterprise, principal: @worker, role: "company_manager", company: @software)
      @source = evidence(effect: "regressed", targets: [ QUERY ])
      @held_out = Array.new(2) { evidence }
    end

    # Recorded evidence; with `effect`, the episode carries a chain over the fixture episode:
    # S-1 changed `targets`, the dashboard check was observed (tool test run EV-2) with
    # `effect`, and the effect on the widget is only observed (no causal claim).
    def evidence(effect: nil, targets: nil, pins: [], regression: false)
      changes = effect ? { "consequence_chains" => [ chain(effect, components: targets || [ QUERY ]) ] } : {}
      record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker, author_handle: "software.product.product-manager",
                             pins:, regression:, episode_changes: changes, action_targets: targets)
    end

    def chain(effect, components: [ QUERY ])
      link = lambda do |id, kind, attrs|
        { "id" => id, "kind" => kind, "epistemic_status" => "observed", "evidence_refs" => [ "EV-2" ], "alternative_explanations" => [],
          "uncertainty" => "One run per revision.", "asserted_by" => { "type" => "tool", "id" => "aeos-regression-detector" } }.merge(attrs)
      end
      {
        "id" => "CC-1",
        "initial_conditions" => { "repository_ref" => REPO, "base_revision" => "4f9a1c2", "checks" => [ { "check" => CHECK, "result" => "pass", "evidence_refs" => [ "EV-2" ] } ] },
        "action" => { "step_ref" => "S-1", "components" => components, "symbols" => [ "MonthlyActivityQuery" ], "head_revision" => "9b3e7d1", "evidence_refs" => [ "EV-1" ] },
        "links" => [
          link.call("CL-1", "observation", "from" => CHECK, "to" => CHECK, "check" => CHECK, "before" => "pass", "after" => (effect == "regressed" ? "fail" : "pass"), "effect" => effect),
          link.call("CL-2", "effect", "from" => "action", "to" => WIDGET, "check" => CHECK, "effect" => effect, "consequence" => "unknown")
        ],
        "predicted_effects" => [], "corrective_action" => nil, "environmental_assumptions" => [ "Rails 8.1" ]
      }
    end

    def claim(source: @source, effect: "regressed", status: "observed", **overrides)
      { "chain_ref" => "#{source.episode.id}#CC-1", "repository_ref" => REPO, "action_components" => [ QUERY ], "affected_components" => [ WIDGET ],
        "via_components" => [], "checks" => [ CHECK ], "effect" => effect, "epistemic_status" => status, "link_refs" => [ "CL-2" ] }.merge(overrides.stringify_keys)
    end

    def create_lesson(key: "query-widget-consequence", consequence: claim, source: @source, recommendation: RECOMMENDATION)
      LessonManager.create!(
        enterprise: @enterprise, company: @software, principal: @author,
        attributes: {
          "source_episode_ids" => [ source.episode.id ], "key" => key, "distillation_level" => "L1", "evidence_level" => "hypothesis",
          "title" => "Changing the monthly activity query was followed by a dashboard totals failure",
          "mechanism" => "The dashboard widget reads the same query.",
          "applicability" => { "technologies" => [], "conditions" => [], "not_applicable_when" => [], "consequence_chain" => consequence }.compact,
          "recommendation" => recommendation
        }
      )
    end

    def verify!(lesson, **options)
      LessonManager.transition!(lesson:, to_status: "evaluated", principal: @evaluator, held_out_episode_ids: @held_out.map { _1.episode.id })
      LessonManager.transition!(lesson:, to_status: "verified", principal: @reviewer, **options)
    end

    def assert_problems(expected, &block)
      error = assert_raises(LessonManager::Error, &block)
      assert_equal expected.sort, error.problems.sort, error.message
    end

    # ------------------------------------------------------------ review dates

    test "verification sets a bounded review date; past it the lesson is stale at read and the sweep records it once" do
      lesson = create_lesson
      assert_problems(%w[verification.review_period_invalid]) { verify!(lesson, review_after_days: 366) }
      assert_problems(%w[verification.review_period_invalid]) { LessonManager.transition!(lesson:, to_status: "verified", principal: @reviewer, review_after_days: 0) }
      assert_equal "evaluated", lesson.reload.status

      LessonManager.transition!(lesson:, to_status: "verified", principal: @reviewer)
      lesson.reload
      assert_in_delta (lesson.verified_at + 90.days).to_i, lesson.review_by.to_i, 1
      assert_not lesson.stale?
      assert_equal lesson.review_by.utc.iso8601, lesson.events.find_by(to_status: "verified").data["review_by"]

      travel_to lesson.review_by + 1.second do
        # Evaluation at read: stale before any sweep, so it is never supplied again.
        assert lesson.reload.stale?
        assert_equal({ "stale" => true, "reason" => "review_due" }, lesson.review_decision)
        assert_equal "verified", lesson.status

        actor = Governance::Actor.for_principal(@reviewer)
        assert_equal 1, LessonReviewSweeper.call(enterprise: @enterprise, actor:, context: { "schedule_id" => "manual" })
        assert_equal 0, LessonReviewSweeper.call(enterprise: @enterprise, actor:), "idempotent"
        lesson.reload
        assert_equal "stale", lesson.status
        event = lesson.events.find_by!(to_status: "stale")
        assert_equal [ "verified", "review_due", "manual" ], [ event.from_status, event.reason, event.data["schedule_id"] ]

        # Re-verification needs a fresh held-out evaluation and an independent person; stale lessons still record outcomes.
        assert_raises(LessonManager::Error) { LessonManager.transition!(lesson:, to_status: "verified", principal: @reviewer) }
        verify!(lesson, review_after_days: 30)
        lesson.reload
        assert_equal "verified", lesson.status
        assert_in_delta (Time.current + 30.days).to_i, lesson.review_by.to_i, 2
        assert_not lesson.stale?
      end
    end

    test "a lesson verified before review dates existed is stale at read; revision clears the date and promotion keeps the registry in charge" do
      lesson = create_lesson
      verify!(lesson)
      lesson.update_columns(review_by: nil)
      assert_equal({ "stale" => true, "reason" => "review_date_missing" }, lesson.reload.review_decision)

      LessonManager.revise!(lesson:, attributes: { "mechanism" => "The widget and the export share the query." }, principal: @author)
      assert_nil lesson.reload.review_by
      assert_not lesson.stale?, "a candidate is not retrieved anyway; staleness applies to verified knowledge"
    end

    test "the review sweep marks only overdue lessons that still reach agents" do
      lesson = create_lesson
      verify!(lesson, review_after_days: 1)
      travel 2.days do
        assert_equal [ lesson.id ], Lesson.where(enterprise: @enterprise).review_due(Time.current).pluck(:id)
        stale = LessonReviewSweeper.call(enterprise: @enterprise, actor: Governance::Actor.for_principal(@reviewer))
        assert_equal 1, stale
        assert_equal "stale", lesson.reload.status
        assert_empty Lesson.where(enterprise: @enterprise).review_due(Time.current)
      end
    end

    # ------------------------------------------------------------ attribution

    test "an outcome records the exact pinned version, digest and supplied context, and associates (never causes) its result" do
      lesson = create_lesson
      verify!(lesson)
      pin = lesson_pin(lesson.reload)

      # The episode must say this version was applied to the run.
      unapplied = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker, author_handle: "software.product.product-manager",
                                         pins: [ pin ], applied: false)
      assert_problems(%w[outcome.applied_experience_mismatch]) do
        LessonManager.record_outcome!(lesson:, agent_run_id: unapplied.author_run.id, episode_id: unapplied.episode.id, principal: @worker)
      end

      # A later run changed the query AND the widget; the dashboard check stayed green: the downstream failure was avoided.
      later = evidence(effect: "unaffected", targets: [ QUERY, WIDGET ], pins: [ pin ])
      _, outcome, = LessonManager.record_outcome!(lesson:, agent_run_id: later.author_run.id, episode_id: later.episode.id, principal: @worker)
      supply = later.author_run.reload.execution_metadata.dig("harness", "context_supply")
      assert_equal [ lesson.version, lesson.digest ], [ outcome.pinned_version, outcome.pinned_digest ]
      assert_equal({ "lesson_version" => 1, "lesson_digest" => lesson.digest, "disclosure_level" => "insight",
                     "context_packet" => supply["context_packet"], "supplied_digest" => supply["supplied_digest"],
                     "episode_digest" => later.episode.digest, "outcome_status" => "accepted",
                     "consequence" => { "touched_action_components" => [ QUERY ], "touched_downstream_components" => [ WIDGET ], "same_dependency_touched" => true,
                                        "downstream_checks" => [ { "check" => CHECK, "observed" => "unaffected" } ], "downstream_failure_avoided" => true },
                     "association" => "helped", "basis" => [ "downstream_failure_avoided" ], "causal" => false }, outcome.attribution)
      assert_equal "helped", lesson.events.find_by!(event_type: "outcome_recorded").data["association"]

      # A run that did not touch the query: no observable effect. A regression: harmed (an association with the run, not a cause).
      unrelated = evidence(effect: "unaffected", targets: [ "app/models/member.rb" ], pins: [ pin ])
      _, outcome, = LessonManager.record_outcome!(lesson:, agent_run_id: unrelated.author_run.id, episode_id: unrelated.episode.id, principal: @worker)
      assert_equal [ "no_observable_effect", [ "dependency_not_touched" ], false ], outcome.attribution.values_at("association", "basis", "causal")
      regressed = evidence(effect: "regressed", targets: [ QUERY ], pins: [ pin ], regression: true)
      _, outcome, = LessonManager.record_outcome!(lesson:, agent_run_id: regressed.author_run.id, episode_id: regressed.episode.id, principal: @worker)
      assert_equal [ "harmed", %w[regression_observed downstream_failure_recurred] ], outcome.attribution.values_at("association", "basis")
    end

    # ------------------------------------------------------------ consequence claims

    test "a consequence claim must name a chain of a source episode and never exceed its weakest cited link" do
      other = evidence
      assert_problems(%w[chain.unknown_reference]) { create_lesson(key: "foreign-chain", consequence: claim(source: other)) }
      assert_problems(%w[chain.unknown_reference]) { create_lesson(key: "unknown-link", consequence: claim(link_refs: [ "CL-9" ])) }
      assert_problems(%w[chain.claim_overstated]) { create_lesson(key: "overstated", consequence: claim(status: "experimentally_supported")) }

      lesson = create_lesson
      assert_equal "observed", lesson.current_version_record.document.dig("applicability", "consequence_chain", "epistemic_status")
      # A revision cannot upgrade the claim without new evidence.
      upgraded = lesson.applicability.merge("consequence_chain" => claim(status: "correlated"))
      assert_problems(%w[chain.claim_overstated]) { LessonManager.revise!(lesson:, attributes: { "applicability" => upgraded }, principal: @author) }
      assert_equal 1, lesson.reload.version
    end

    test "conflicting observed effects of the same change feed the lesson contradiction mechanism" do
      verified = create_lesson
      verify!(verified)

      # Another episode changed the same query (and not the widget); the same check stayed green.
      counter_source = evidence(effect: "unaffected", targets: [ QUERY ])
      counter = create_lesson(key: "query-widget-unaffected", source: counter_source, recommendation: nil,
                              consequence: claim(source: counter_source, effect: "unaffected"))
      contradiction = LessonContradiction.find_by!(lesson: counter, conflicting_lesson: verified)
      assert contradiction.status_open?
      assert_equal 1, verified.reload.open_contradiction_count, "the verified lesson is withheld from agents until a person resolves it"

      # A change that also touched the widget is not comparable: no contradiction.
      touched_source = evidence(effect: "unaffected", targets: [ QUERY, WIDGET ])
      touched = create_lesson(key: "query-and-widget", source: touched_source, recommendation: nil,
                              consequence: claim(source: touched_source, effect: "unaffected", action_components: [ QUERY, WIDGET ]))
      assert_not LessonContradiction.exists?(lesson: touched)
    end
  end
end
