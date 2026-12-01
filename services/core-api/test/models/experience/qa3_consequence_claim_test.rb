require "test_helper"

module Experience
  # QA3 (independent AI review of the v5 branch at fe71faf, ADR-0031 §4): a
  # lesson's `applicability.consequence_chain` claim names a chain of a source
  # episode (chain_ref) and cites links (link_refs).
  # LessonManager.check_consequence_claim! verifies only that the chain exists
  # and that the claimed epistemic status does not exceed the weakest cited
  # link. The fields that carry the claim's meaning — effect, action_components,
  # affected_components, via_components, checks, repository_ref — are never
  # compared with the cited chain. Yet Aeos::ConsequenceChains.claims_conflict?
  # treats them as "conflicting observed effects" (contradiction detection) and
  # evaluate_applicability uses them for outcome attribution (helped/harmed).
  class Qa3ConsequenceClaimTest < ActiveSupport::TestCase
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

    # Same fixture chain as lesson_review_and_consequence_test.rb: S-1 changed QUERY,
    # the dashboard check was observed (tool test run EV-2) with `effect`.
    def evidence(effect: nil, targets: nil)
      changes = effect ? { "consequence_chains" => [ chain(effect) ] } : {}
      record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker, author_handle: "software.product.product-manager",
                             episode_changes: changes, action_targets: targets)
    end

    def chain(effect)
      link = lambda do |id, kind, attrs|
        { "id" => id, "kind" => kind, "epistemic_status" => "observed", "evidence_refs" => [ "EV-2" ], "alternative_explanations" => [],
          "uncertainty" => "One run per revision.", "asserted_by" => { "type" => "tool", "id" => "aeos-regression-detector" } }.merge(attrs)
      end
      {
        "id" => "CC-1",
        "initial_conditions" => { "repository_ref" => REPO, "base_revision" => "4f9a1c2", "checks" => [ { "check" => CHECK, "result" => "pass", "evidence_refs" => [ "EV-2" ] } ] },
        "action" => { "step_ref" => "S-1", "components" => [ QUERY ], "symbols" => [ "MonthlyActivityQuery" ], "head_revision" => "9b3e7d1", "evidence_refs" => [ "EV-1" ] },
        "links" => [
          link.call("CL-1", "observation", "from" => CHECK, "to" => CHECK, "check" => CHECK, "before" => "pass", "after" => (effect == "regressed" ? "fail" : "pass"), "effect" => effect),
          link.call("CL-2", "effect", "from" => "action", "to" => WIDGET, "check" => CHECK, "effect" => effect, "consequence" => "unknown")
        ],
        "predicted_effects" => [], "corrective_action" => nil, "environmental_assumptions" => [ "Rails 8.1" ]
      }
    end

    def claim(source: @source, effect: "regressed", **overrides)
      { "chain_ref" => "#{source.episode.id}#CC-1", "repository_ref" => REPO, "action_components" => [ QUERY ], "affected_components" => [ WIDGET ],
        "via_components" => [], "checks" => [ CHECK ], "effect" => effect, "epistemic_status" => "observed", "link_refs" => [ "CL-2" ] }.merge(overrides.stringify_keys)
    end

    def create_lesson(key:, consequence:, recommendation: nil)
      LessonManager.create!(
        enterprise: @enterprise, company: @software, principal: @author,
        attributes: {
          "source_episode_ids" => [ @source.episode.id ], "key" => key, "distillation_level" => "L1", "evidence_level" => "hypothesis",
          "title" => "Changing the monthly activity query and the dashboard totals check",
          "mechanism" => "The dashboard widget reads the same query.",
          "applicability" => { "technologies" => [], "conditions" => [], "not_applicable_when" => [], "consequence_chain" => consequence },
          "recommendation" => recommendation
        }
      )
    end

    # QA3-L3 (medium). The cited link CL-2 of the source chain records effect
    # `regressed`. A second lesson cites that very link but claims `unaffected`
    # (or names a component the chain never changed). It is accepted, and because
    # claims_conflict? reads the claimed effect, it opens a contradiction that
    # withholds the verified lesson from every agent until a person resolves it —
    # a "conflicting observed effect" that no episode observed.
    test "QA3-L3 a consequence claim cannot state an effect or component that its cited chain link does not show" do
      verified = create_lesson(key: "query-widget-consequence", consequence: claim, recommendation: RECOMMENDATION)
      LessonManager.transition!(lesson: verified, to_status: "evaluated", principal: @evaluator, held_out_episode_ids: @held_out.map { _1.episode.id })
      LessonManager.transition!(lesson: verified, to_status: "verified", principal: @reviewer)
      assert_equal 0, verified.reload.open_contradiction_count

      flipped = begin
        create_lesson(key: "same-evidence-flipped-effect", consequence: claim(effect: "unaffected"))
      rescue LessonManager::Error
        nil
      end
      foreign = begin
        create_lesson(key: "same-evidence-foreign-component", consequence: claim(action_components: [ "app/models/billing_account.rb" ]))
      rescue LessonManager::Error
        nil
      end

      assert flipped.nil?, "a claim of effect 'unaffected' citing link CL-2 (recorded effect 'regressed') was accepted"
      assert foreign.nil?, "a claim naming a component that chain CC-1 never changed was accepted"
      assert_equal 0, verified.reload.open_contradiction_count,
                   "the verified lesson is withheld from agents by a contradiction built on a claim its own cited evidence refutes"
    end
  end
end
