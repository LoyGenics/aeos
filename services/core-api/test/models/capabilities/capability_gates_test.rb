require "test_helper"

module Capabilities
  # Pure gate rules of agent skills (ADR-0029), over facts only.
  class CapabilityGatesTest < ActiveSupport::TestCase
    Gates = Aeos::CapabilityGates

    def skill(**overrides)
      { "status" => "candidate", "company_id" => "c1", "practice_work_order_ids" => [ "wo-practice" ], "evidence_work_order_ids" => [ "wo-practice" ],
        "excluded_principal_ids" => [ "requester", "opener" ], "transfer" => nil }.merge(overrides.transform_keys(&:to_s))
    end

    AUTHORED = [ { "id" => "e-authored", "data_origin" => "production", "outcome_status" => "accepted",
                   "verification_results" => [ "pass" ], "regression_count" => 0 } ].freeze

    def kase(ref, state: "accepted", origin: "production", run_status: "completed", company: "c1", episodes: AUTHORED, id: "wo-#{ref}")
      { "ref" => ref, "found" => true, "work_order_id" => id, "company_id" => company, "state" => state,
        "agent_runs" => [ { "id" => "run-#{ref}", "status" => run_status, "data_origin" => origin } ], "episodes" => episodes }
    end

    def check(cases, assessor: { "principal_id" => "assessor", "kind" => "human" }, **skill_overrides)
      Gates.check_assessment("skill" => skill(**skill_overrides), "assessor" => assessor, "cases" => cases)
    end

    def codes(result) = result["problems"].map(&:code)

    test "a person independent of the practice passes with 4 of 5 cases and no regression" do
      result = check([ kase("a"), kase("b"), kase("c"), kase("d"), kase("e", state: "rejected") ])
      assert_empty result["problems"]
      assert result["passed"]
      assert_equal [ 5, 4, 0 ], result.values_at("case_count", "passed_case_count", "regression_count")
      assert_equal "proficient", Gates.proficiency(result.merge("id" => "x"))["level"]
    end

    test "below 4/5 or any regression is a recorded failure, not an integrity problem" do
      low = check([ kase("a"), kase("b", state: "failed") ])
      assert_empty low["problems"]
      refute low["passed"]
      assert_equal [ "assessment.pass_rate_below_threshold" ], low["outcome_problems"].map(&:code)

      regressed = check([ kase("a", episodes: [ { "id" => "e1", "data_origin" => "production", "outcome_status" => "accepted",
                                                   "verification_results" => [ "pass" ], "regression_count" => 1 } ]) ])
      refute regressed["passed"]
      assert_equal %w[assessment.pass_rate_below_threshold assessment.regressions_recorded], regressed["outcome_problems"].map(&:code)
      assert_equal [ "case.regression_recorded" ], regressed["cases"].first["failure_codes"]
      assert_equal "unassessed", Gates.proficiency(regressed.merge("id" => "x"))["level"]
    end

    test "self-verification, non-human assessors and reused practice work are refused" do
      assert_equal [ "assessment.assessor_not_independent" ], codes(check([ kase("a") ], assessor: { "principal_id" => "requester", "kind" => "human" }))
      assert_equal [ "assessment.assessor_not_human" ], codes(check([ kase("a") ], assessor: { "principal_id" => "bot", "kind" => "ai" }))
      assert_equal [ "assessment.assessor_not_human" ], codes(check([ kase("a") ], assessor: { "principal_id" => "svc", "kind" => "service" }))
      assert_equal [ "assessment.case_is_practice_evidence" ], codes(check([ kase("p", id: "wo-practice") ]))
      assert_equal [ "assessment.no_cases" ], codes(check([]))
      assert_equal [ "assessment.case_duplicate" ], codes(check([ kase("a"), kase("a") ]))
    end

    test "cases must be found, in the skill's company, decided, the agent's own and production data" do
      assert_equal [ "assessment.case_not_found" ], codes(check([ { "ref" => "WO-9", "found" => false } ]))
      assert_equal [ "assessment.case_other_company" ], codes(check([ kase("a", company: "c2") ]))
      assert_equal [ "assessment.case_not_decided" ], codes(check([ kase("a", state: "review") ]))
      assert_equal [ "assessment.case_not_agent_work" ], codes(check([ kase("a", run_status: "failed") ]))
      assert_equal [ "assessment.case_not_authored" ], codes(check([ kase("a", episodes: []) ])),
                   "a completed run that authored no recorded episode (e.g. a QA review of someone else's work) does not assess the skill"
      assert_equal [ "assessment.case_synthetic_fixture" ], codes(check([ kase("a", origin: "synthetic_fixture") ]))
      assert_equal [ "assessment.case_not_production" ], codes(check([ kase("a", origin: "research") ]))
    end

    test "only candidate, assessed or suspended skills are assessed, and never through a quarantined package" do
      assert_equal [ "assessment.skill_not_assessable" ], codes(check([ kase("a") ], status: "verified"))
      assert_equal [ "assessment.transfer_quarantined" ], codes(check([ kase("a") ], transfer: { "status" => "pending_assessment", "quarantined" => true }))
    end

    test "people move skills into operation, suspend and revoke; assessments alone verify" do
      assert_empty Gates.check_transition(from: "verified", to: "operational", actor_kind: "human", reason: nil)
      assert_equal [ "transition.not_human" ], Gates.check_transition(from: "verified", to: "operational", actor_kind: "ai", reason: nil).map(&:code)
      assert_equal [ "transition.requires_assessment" ], Gates.check_transition(from: "candidate", to: "verified", actor_kind: "human", reason: nil).map(&:code)
      assert_equal [ "transition.not_allowed" ], Gates.check_transition(from: "candidate", to: "operational", actor_kind: "human", reason: nil).map(&:code)
      assert_equal [ "transition.reason_required" ], Gates.check_transition(from: "operational", to: "revoked", actor_kind: "human", reason: " ").map(&:code)
      assert_equal [ "transition.not_allowed" ], Gates.check_transition(from: "revoked", to: "suspended", actor_kind: "human", reason: "x").map(&:code)
    end

    test "export needs a person, a verified or operational skill with a passing assessment and a known scope" do
      assert_empty Gates.check_export(status: "operational", exporter_kind: "human", scope: "portable", passed_assessment: true)
      assert_equal %w[export.not_human export.skill_not_verified export.no_passing_assessment export.scope_invalid],
                   Gates.check_export(status: "candidate", exporter_kind: "service", scope: "world", passed_assessment: nil).map(&:code)
    end
  end
end
