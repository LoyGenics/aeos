require "test_helper"

module Capabilities
  # Pure rules of ADR-0034 over facts only: the compatibility class of a
  # package for a recipient, the cross-technology acceptance of held-out
  # assessments and the negative-transfer decision.
  class TransferCompatibilityGatesTest < ActiveSupport::TestCase
    Gates = Aeos::CapabilityGates

    LOCK = "sha256:#{'a' * 64}".freeze
    OTHER_LOCK = "sha256:#{'b' * 64}".freeze
    SKILL_DIGEST = "sha256:#{'c' * 64}".freeze

    def environment(**overrides)
      { "backend_key" => "deterministic-local-runner", "model" => "anthropic/claude-sonnet-4-5-20250929", "tools" => %w[file_edit shell_test],
        "standards_lock_digest" => LOCK, "domain" => "software" }.merge(overrides.transform_keys(&:to_s))
    end

    def facts(package: {}, refs: [], runs: nil, company_locks: [ LOCK ], skill_digest: SKILL_DIGEST)
      runs ||= [ { "id" => "run-1", "fingerprint" => environment(domain: "media"), "runtimes" => [ { "name" => "ruby", "version" => "3.4.13" } ] } ]
      {
        "package" => {
          "runtimes" => [ { "name" => "ruby", "version" => "3.4.13" } ], "tools" => %w[file_edit shell_test], "environments" => [ environment ],
          "standards_lock_digests" => [ LOCK ], "skill" => { "source" => "registry_skill", "registry_digest" => SKILL_DIGEST }, "lessons" => []
        }.merge(package),
        "registry" => { "refs" => refs, "skill_digest" => skill_digest },
        "recipient" => { "runs" => runs },
        "company" => { "standards_lock_digests" => company_locks }
      }
    end

    def ref(index, key:, found: true, retired: false, deprecated: false, current: true, technologies: [])
      { "index" => index, "item_type" => "standard", "key" => key, "version" => "1.0.0", "found" => found, "retired" => retired,
        "deprecated" => deprecated, "current" => current, "technologies" => technologies }
    end

    def python_run(id = "run-py", tools: %w[file_edit shell_test])
      { "id" => id, "fingerprint" => environment(domain: "media", tools:), "runtimes" => [ { "name" => "python", "version" => "3.12.1" } ] }
    end

    def codes(result) = result["reasons"].map { _1["code"] }

    test "same technology: the recipient works in the package's runtimes with its tools and standards; a different domain is informational" do
      result = Gates.classify_compatibility(facts)
      assert_equal "same_technology", result["class"]
      assert_equal [ "domain.differs" ], codes(result)
      assert_equal [ "informational" ], result["reasons"].map { _1["effect"] }
      assert_equal [ [ "ruby" ], [ "ruby" ] ], result.values_at("package_technologies", "recipient_technologies")
      assert_empty result["withheld"]
      assert_equal result, Gates.classify_compatibility(facts), "deterministic"
    end

    test "adjacent technology: same runtimes, but another major version, model, tools, standards lock or registry version" do
      runs = [ { "id" => "run-1", "fingerprint" => environment(model: "openai/gpt-5", tools: %w[file_edit]),
                 "runtimes" => [ { "name" => "ruby", "version" => "2.7.8" } ] } ]
      result = Gates.classify_compatibility(facts(runs:, company_locks: [ OTHER_LOCK ], skill_digest: "sha256:#{'d' * 64}",
                                                  refs: [ ref(0, key: "STD-RAILS-001", current: false, technologies: [ "rails" ]) ]))
      assert_equal "adjacent_technology", result["class"]
      assert_equal %w[model.differs required_standard.version_differs runtime.major_version_differs skill.registry_version_differs
                      standards_lock.differs tools.missing], codes(result).sort
      assert_empty result["withheld"], "only a cross-technology transfer withholds content"

      same_major = [ { "id" => "run-1", "fingerprint" => environment, "runtimes" => [ { "name" => "ruby", "version" => "3.3.0" } ] } ]
      assert_equal [ "runtime.version_differs" ], codes(Gates.classify_compatibility(facts(runs: same_major))), "same major release: informational only"
    end

    test "frameworks count as the runtime they run on" do
      assert_equal "ruby", Gates.technology_family("Rails")
      assert_equal "node", Gates.technology_family("typescript")
      assert_equal "python", Gates.technology_family("python")
      ruby_standard = ref(0, key: "STD-RAILS-001", technologies: [ "rails" ])
      assert_equal "same_technology", Gates.classify_compatibility(facts(refs: [ ruby_standard ]))["class"]
    end

    test "cross technology: the package's runtime is not the recipient's, and its technology-specific content is withheld" do
      package = {
        "lessons" => [
          { "index" => 0, "lesson_key" => "rails-callbacks", "technologies" => [ "rails" ] },
          { "index" => 1, "lesson_key" => "round-at-the-end", "technologies" => [] },
          { "index" => 2, "lesson_key" => "polyglot", "technologies" => %w[ruby python] }
        ]
      }
      refs = [ ref(0, key: "STD-RAILS-001", technologies: [ "rails" ]), ref(1, key: "STD-GEN-002"), ref(2, key: "STD-FOREIGN-1", found: false) ]
      result = Gates.classify_compatibility(facts(package:, refs:, runs: [ python_run ]))
      assert_equal "cross_technology", result["class"]
      assert_equal %w[required_standard.other_technology required_standard.unknown_here technology.not_used_by_recipient], codes(result).first(3).sort
      reason = result["reasons"].find { _1["code"] == "technology.not_used_by_recipient" }
      assert_equal [ [ "ruby" ], [ "python" ] ], reason.values_at("package_values", "recipient_values")
      assert_equal [ "/required_standards/standards_lock_digests", "/required_standards/registry_refs/0", "/required_standards/registry_refs/2",
                     "/dependencies/runtimes/0", "/lessons/0" ], result["withheld"].map { _1["pointer"] }
      assert_equal "rails-callbacks", result["withheld"].last["lesson_key"], "the general principle and the lesson that also names python are kept"
    end

    test "unknown technology on either side is cross technology (fail closed), never same technology" do
      assert_equal [ "cross_technology", "recipient.no_production_runs" ],
                   Gates.classify_compatibility(facts(runs: [])).then { [ _1["class"], codes(_1).first ] }
      no_runtimes = [ { "id" => "run-1", "fingerprint" => environment, "runtimes" => [] } ]
      assert_includes codes(Gates.classify_compatibility(facts(runs: no_runtimes))), "recipient.technology_unknown"
      unknown_package = Gates.classify_compatibility(facts(package: { "runtimes" => [] }))
      assert_equal [ "cross_technology", "package.technology_unknown" ], [ unknown_package["class"], codes(unknown_package).first ]
    end

    test "incompatible: none of the package's tools, or a required standard retired or deprecated here" do
      none = Gates.classify_compatibility(facts(runs: [ python_run(tools: %w[web_search]) ]))
      assert_equal "incompatible", none["class"]
      assert_equal "tools.none_available", none["reasons"].first["code"], "the strongest effect is listed first"
      assert_empty none["withheld"]
      assert_equal "incompatible", Gates.classify_compatibility(facts(refs: [ ref(0, key: "STD-OLD", retired: true) ]))["class"]
      deprecated = Gates.classify_compatibility(facts(refs: [ ref(0, key: "STD-OLD", deprecated: true) ]))
      assert_equal [ "incompatible", "required_standard.deprecated_here" ], [ deprecated["class"], deprecated["reasons"].first["code"] ]
    end

    # ------------------------------------------------ cross-technology acceptance

    def skill(transfer) = { "status" => "candidate", "company_id" => "c1", "practice_work_order_ids" => [], "evidence_work_order_ids" => [],
                            "excluded_principal_ids" => [], "transfer" => transfer }

    def transfer(klass, technologies: [ "python" ])
      { "status" => "pending_assessment", "quarantined" => false, "imported_at" => "2026-12-01T10:00:00Z",
        "compatibility_class" => klass, "recipient_technologies" => technologies }
    end

    def kase(ref, technologies: [ "python" ], state: "accepted")
      { "ref" => ref, "found" => true, "work_order_id" => "wo-#{ref}", "company_id" => "c1", "state" => state, "decided_at" => "2026-12-01T12:00:00Z",
        "agent_runs" => [ { "id" => "run-#{ref}", "status" => "completed", "data_origin" => "production" } ],
        "authored_runs" => [ { "id" => "run-#{ref}", "started_at" => "2026-12-01T11:00:00Z", "technologies" => technologies } ],
        "episodes" => [ { "id" => "e-#{ref}", "data_origin" => "production", "outcome_status" => "accepted", "verification_results" => [ "pass" ],
                          "regression_count" => 0 } ] }
    end

    def assess(transfer, cases)
      Gates.check_assessment("skill" => skill(transfer), "assessor" => { "principal_id" => "assessor", "kind" => "human" }, "cases" => cases)
    end

    test "a cross-technology transfer needs at least 5 cases on the recipient's own technology and 9/10 of them passing" do
      cross = transfer("cross_technology")
      assert_equal [ "assessment.cross_technology_too_few_cases" ], assess(cross, [ kase("a") ])["problems"].map(&:code)

      five = %w[a b c d].map { kase(_1) } + [ kase("e", state: "rejected") ]
      failed = assess(cross, five)
      assert_empty failed["problems"]
      refute failed["passed"], "4/5 passes the standard acceptance but not the cross-technology one"
      assert_equal [ "cross_technology", [ "assessment.pass_rate_below_threshold" ] ], [ failed["acceptance_rule"], failed["outcome_problems"].map(&:code) ]

      passed = assess(cross, %w[a b c d e].map { kase(_1) })
      assert passed["passed"]
      assert_equal "cross_technology", passed["acceptance_rule"]

      standard = assess(transfer("adjacent_technology"), [ kase("a") ])
      assert standard["passed"]
      assert_equal "standard", standard["acceptance_rule"]
    end

    test "same-technology cases cannot satisfy a cross-technology transfer (no bypass with the source technology)" do
      cases = %w[a b c d].map { kase(_1) } + [ kase("e", technologies: [ "ruby" ]) ]
      result = assess(transfer("cross_technology"), cases)
      assert_equal [ "assessment.case_technology_mismatch" ], result["problems"].map(&:code)
      assert_equal [ "assessment.case_technology_mismatch" ],
                   assess(transfer("cross_technology"), %w[a b c d].map { kase(_1) } + [ kase("e", technologies: %w[python ruby]) ])["problems"].map(&:code)
      assert_equal [ "assessment.case_technology_mismatch" ],
                   assess(transfer("cross_technology", technologies: []), %w[a b c d].map { kase(_1) } + [ kase("e", technologies: []) ])["problems"].map(&:code),
                   "when the recipient's technology was unknown at import, every case must still record its runtimes"
      assert_empty assess(transfer("cross_technology", technologies: []), %w[a b c d e].map { kase(_1, technologies: [ "ruby" ]) })["problems"]
      assert_empty assess(transfer("same_technology"), [ kase("a", technologies: [ "ruby" ]) ])["problems"], "the rule applies to cross-technology transfers only"
    end

    test "a transfer imported before ADR-0034 (no class) is held to the cross-technology acceptance (fail closed)" do
      legacy = transfer(nil)
      assert_equal "cross_technology", Gates.acceptance_rule(skill(legacy))
      assert_equal [ "assessment.cross_technology_too_few_cases" ], assess(legacy, [ kase("a") ])["problems"].map(&:code)
      assert_equal "standard", Gates.acceptance_rule(skill(nil)), "practice skills keep the standard acceptance"
    end

    # ---------------------------------------------- negative-transfer decision

    def outcomes(*regressed) = regressed.each_with_index.map { |flag, index| { "agent_run_id" => "run-#{index}", "regressed" => flag } }

    test "regressions beyond the recipient's own baseline by more than 1/4 over at least 3 outcomes flag a negative transfer" do
      clean = { "episodes" => 5, "regressed" => 0 }
      flagged = Gates.negative_transfer_decision(baseline: clean, outcomes: outcomes(true, false, true))
      assert flagged["flagged"]
      assert_equal [ 3, 2, "2/3", false ], flagged.values_at("outcome_count", "regressed_count", "regression_rate", "causal")
      assert_equal [ "run-0", "run-1", "run-2" ], flagged["agent_run_ids"]

      refute Gates.negative_transfer_decision(baseline: clean, outcomes: outcomes(true, true))["flagged"], "fewer than 3 outcomes"
      refute Gates.negative_transfer_decision(baseline: clean, outcomes: outcomes(true, false, false, false))["flagged"], "one regression is not a pattern"
      refute Gates.negative_transfer_decision(baseline: { "episodes" => 4, "regressed" => 2 }, outcomes: outcomes(true, false, true, false))["flagged"],
             "2/4 after against 2/4 before: no worse than the recipient's own baseline"
      assert Gates.negative_transfer_decision(baseline: { "episodes" => 4, "regressed" => 1 }, outcomes: outcomes(true, true, false))["flagged"],
             "2/3 after against 1/4 before"
      unknown = Gates.negative_transfer_decision(baseline: { "episodes" => 2, "regressed" => 2 }, outcomes: outcomes(true, true, false))
      assert unknown["flagged"], "a baseline under 3 episodes is unknown and counts as 0"
      refute unknown.dig("baseline", "known")
    end

    test "only the newest 20 attributed outcomes count" do
      old_regressions = outcomes(*([ true ] * 3 + [ false ] * 20))
      refute Gates.negative_transfer_decision(baseline: { "episodes" => 0, "regressed" => 0 }, outcomes: old_regressions)["flagged"]
    end
  end
end
