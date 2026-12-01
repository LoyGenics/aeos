module Aeos
  # Pure gate functions for agent skills (ADR-0029), in the style of
  # Aeos::LessonGates (ADR-0020): every decision is made over facts built from
  # persisted records by Capabilities::SkillFacts, never over what a client
  # claims, and every refusal carries a stable problem code.
  module CapabilityGates
    Problem = Data.define(:code, :message)

    STATUSES = %w[candidate assessed verified operational suspended revoked].freeze
    LIVE_STATUSES = (STATUSES - %w[revoked]).freeze
    ASSESSABLE_STATUSES = %w[candidate assessed suspended].freeze
    EXPORTABLE_STATUSES = %w[verified operational].freeze
    MONITORED_STATUSES = %w[verified operational].freeze
    ORIGINS = %w[practice transfer inherited].freeze
    SCOPES = %w[agent department company enterprise portable].freeze

    # Assessments move candidate/assessed/suspended skills (to assessed or
    # verified); people move verified skills into operation, suspend or revoke.
    ALLOWED_TRANSITIONS = {
      "candidate" => %w[assessed verified revoked],
      "assessed" => %w[assessed verified revoked],
      "verified" => %w[operational suspended revoked],
      "operational" => %w[suspended revoked],
      "suspended" => %w[verified revoked],
      "revoked" => []
    }.freeze
    MANUAL_TARGETS = %w[operational suspended revoked].freeze

    MIN_HELD_OUT_CASES = 1
    MAX_HELD_OUT_CASES = 50
    # At least 4 of 5 held-out cases pass and nothing regressed (integer arithmetic).
    MIN_PASS_RATE = Rational(4, 5)
    MAX_REGRESSIONS = 0
    PROFICIENT_CASES = 5

    PASS_STATES = %w[accepted delivered].freeze
    FAIL_STATES = %w[rejected failed].freeze

    # ------------------------------------------------- compatibility (ADR-0034)

    COMPATIBILITY_RULES_VERSION = 1
    COMPATIBILITY_CLASSES = %w[same_technology adjacent_technology cross_technology incompatible].freeze
    IMPORTABLE_CLASSES = (COMPATIBILITY_CLASSES - %w[incompatible]).freeze
    # Effect of one reason on the class; the class is the strongest effect.
    EFFECT_CLASS = { "informational" => "same_technology", "adjacent" => "adjacent_technology",
                     "cross" => "cross_technology", "incompatible" => "incompatible" }.freeze
    EFFECT_ORDER = %w[informational adjacent cross incompatible].freeze

    # Technology names in runtimes, standards, skills, golden paths and lesson
    # applicability are compared by family: a framework counts as the runtime it
    # runs on. Deliberately small; any other name is its own family.
    TECHNOLOGY_FAMILIES = {
      "rails" => "ruby", "typescript" => "node", "javascript" => "node", "react" => "node", "nodejs" => "node"
    }.freeze

    RECIPIENT_RUN_WINDOW = 20
    COMPANY_RUN_WINDOW = 50

    # A cross-technology transfer (and one imported before ADR-0034, which has no
    # class) is recognized only under the stricter acceptance: at least 5 held-out
    # cases on the recipient's own technology, at least 9/10 passing, no regression.
    ACCEPTANCE_RULES = %w[standard cross_technology].freeze
    CROSS_TECHNOLOGY_MIN_CASES = 5
    CROSS_TECHNOLOGY_MIN_PASS_RATE = Rational(9, 10)

    # ------------------------------------- negative-transfer monitoring (ADR-0034)

    NEGATIVE_TRANSFER_WINDOW = 20
    NEGATIVE_TRANSFER_MIN_OUTCOMES = 3
    NEGATIVE_TRANSFER_MIN_REGRESSIONS = 2
    NEGATIVE_TRANSFER_MARGIN = Rational(1, 4)
    BASELINE_WINDOW = 20
    BASELINE_MIN_EPISODES = 3

    module_function

    def problem(code, message) = Problem.new(code:, message:)

    def transition_allowed?(from, to)
      ALLOWED_TRANSITIONS.fetch(from.to_s, []).include?(to.to_s)
    end

    # facts:
    #   "skill"    => { "status", "company_id", "practice_work_order_ids", "evidence_work_order_ids", "assessed_work_order_ids",
    #                   "excluded_principal_ids", "transfer" => nil | { "status", "quarantined", "imported_at",
    #                   "compatibility_class" (nil before ADR-0034), "recipient_technologies" } }
    #   "assessor" => { "principal_id", "kind" }
    #   "cases"    => [{ "ref", "found", "work_order_id", "company_id", "state", "decided_at",
    #                    "agent_runs" => [{ "id", "status", "data_origin" }],
    #                    "authored_runs" => [{ "id", "started_at", "technologies" }] (completed runs that are executions of authored episodes;
    #                                        technologies are the runtime families of the run),
    #                    "episodes" => [{ "id", "data_origin", "outcome_status", "verification_results", "regression_count" }] }]
    #                    (only episodes whose executions include one of the agent's completed runs)
    #   Times are ISO 8601 (UTC, seconds).
    #
    # Integrity problems reject the request (nothing is recorded); a real
    # negative result is returned as a failed assessment with outcome problems.
    def check_assessment(facts)
      skill = facts.fetch("skill")
      assessor = facts.fetch("assessor")
      cases = Array(facts["cases"])
      problems = []

      unless ASSESSABLE_STATUSES.include?(skill["status"])
        problems << problem("assessment.skill_not_assessable", "a #{skill['status']} skill cannot be assessed (only #{ASSESSABLE_STATUSES.join(', ')})")
      end
      transfer = skill["transfer"]
      if transfer && transfer["quarantined"]
        problems << problem("assessment.transfer_quarantined", "the package this skill was imported from is quarantined for this company")
      end
      unless assessor["kind"] == "human"
        problems << problem("assessment.assessor_not_human", "only a person assesses and verifies a skill; #{assessor['kind']} principals may record evidence only")
      end
      if Array(skill["excluded_principal_ids"]).include?(assessor["principal_id"])
        problems << problem("assessment.assessor_not_independent", "the person who assigned the practice, opened the skill or imported/exported its package cannot assess it")
      end
      rule = acceptance_rule(skill)
      if cases.size < MIN_HELD_OUT_CASES
        problems << problem("assessment.no_cases", "at least #{MIN_HELD_OUT_CASES} held-out Work Order is required")
      elsif rule == "cross_technology" && cases.size < CROSS_TECHNOLOGY_MIN_CASES
        problems << problem("assessment.cross_technology_too_few_cases",
                            "a cross-technology transfer is recognized only on at least #{CROSS_TECHNOLOGY_MIN_CASES} held-out Work Orders on the recipient's own technology (#{cases.size} listed)")
      end

      seen = []
      cases.each do |kase|
        ref = kase["ref"]
        if seen.include?(ref)
          problems << problem("assessment.case_duplicate", "held-out case #{ref} is listed more than once")
          next
        end
        seen << ref
        problems.concat(case_integrity_problems(skill, kase))
      end

      return { "problems" => problems, "cases" => [], "passed" => false, "acceptance_rule" => rule } if problems.any?

      evaluated = cases.map { evaluate_case(_1) }
      case_count = evaluated.size
      passed_count = evaluated.count { _1["result"] == "pass" }
      regressions = evaluated.sum { _1["regression_count"] }
      min_rate = rule == "cross_technology" ? CROSS_TECHNOLOGY_MIN_PASS_RATE : MIN_PASS_RATE
      outcome = []
      if Rational(passed_count, case_count) < min_rate
        outcome << problem("assessment.pass_rate_below_threshold",
                           "#{passed_count}/#{case_count} held-out cases passed; at least #{min_rate} is required (#{rule} acceptance)")
      end
      if regressions > MAX_REGRESSIONS
        outcome << problem("assessment.regressions_recorded", "#{regressions} regression(s) were recorded in the held-out cases")
      end

      {
        "problems" => [], "cases" => evaluated, "passed" => outcome.empty?, "outcome_problems" => outcome, "acceptance_rule" => rule,
        "case_count" => case_count, "passed_case_count" => passed_count, "regression_count" => regressions
      }
    end

    # The acceptance a skill's assessments are decided under: the stricter
    # cross-technology rule for a skill imported by a cross-technology transfer or
    # by a transfer imported before ADR-0034 (no recorded class: fail closed).
    def acceptance_rule(skill)
      transfer = skill["transfer"]
      return "standard" unless transfer

      %w[same_technology adjacent_technology].include?(transfer["compatibility_class"]) ? "standard" : "cross_technology"
    end

    def case_integrity_problems(skill, kase)
      ref = kase["ref"]
      return [ problem("assessment.case_not_found", "held-out Work Order #{ref} is not a Work Order of this enterprise") ] unless kase["found"]

      problems = []
      if kase["company_id"] != skill["company_id"]
        problems << problem("assessment.case_other_company", "held-out Work Order #{ref} belongs to another company than the skill")
      end
      work_order_id = kase["work_order_id"]
      if Array(skill["practice_work_order_ids"]).include?(work_order_id) || Array(skill["evidence_work_order_ids"]).include?(work_order_id)
        problems << problem("assessment.case_is_practice_evidence", "held-out Work Order #{ref} is practice of the agent or evidence of this skill; held-out work must be distinct from practice")
      end
      if Array(skill["assessed_work_order_ids"]).include?(work_order_id)
        problems << problem("assessment.case_previously_assessed", "held-out Work Order #{ref} was a case of an earlier assessment of this skill; a re-assessment needs new held-out work")
      end
      runs = Array(kase["agent_runs"])
      completed = runs.select { _1["status"] == "completed" }
      if completed.empty?
        problems << problem("assessment.case_not_agent_work", "the agent has no completed run on held-out Work Order #{ref}")
      elsif Array(kase["episodes"]).empty?
        problems << problem("assessment.case_not_authored", "no recorded episode of held-out Work Order #{ref} names the agent's run as an execution; reviewing or analysing other work does not assess this skill")
      elsif before_transfer?(skill, kase)
        problems << problem("assessment.case_before_transfer", "held-out Work Order #{ref} was not authored and decided after the package was imported (#{skill.dig('transfer', 'imported_at')}); a transfer is recognized only from the recipient's later work")
      elsif (mismatch = technology_mismatch(skill, kase))
        problems << problem("assessment.case_technology_mismatch", "held-out Work Order #{ref} was not done on the recipient's own technology (#{mismatch}); " \
                                                                   "a cross-technology transfer is recognized only on work in the recipient's technology")
      end
      origins = completed.map { _1["data_origin"] } + Array(kase["episodes"]).map { _1["data_origin"] }
      if origins.include?("synthetic_fixture")
        problems << problem("assessment.case_synthetic_fixture", "held-out Work Order #{ref} has synthetic_fixture data, which is never evaluation data")
      elsif origins.any? { _1 != "production" }
        problems << problem("assessment.case_not_production", "held-out Work Order #{ref} has non-production data; only production work assesses a skill")
      end
      unless (PASS_STATES + FAIL_STATES).include?(kase["state"])
        problems << problem("assessment.case_not_decided", "held-out Work Order #{ref} is #{kase['state']}; it must be accepted, delivered, rejected or failed")
      end
      problems
    end

    # For a transferred skill, a case needs an authored completed run that
    # started at or after the import, and a first decision at or after it.
    def before_transfer?(skill, kase)
      imported_at = skill.dig("transfer", "imported_at")
      return false unless imported_at

      cutoff = Time.iso8601(imported_at)
      authored_after = Array(kase["authored_runs"]).any? { _1["started_at"] && Time.iso8601(_1["started_at"]) >= cutoff }
      !authored_after || (kase["decided_at"] && Time.iso8601(kase["decided_at"]) < cutoff)
    end

    # Under the cross-technology acceptance every authored run of a case must
    # record its runtimes, and they must all be technologies the recipient worked
    # in when the package was imported (any recorded technology when none was
    # known then). Returns a description of the mismatch or nil.
    def technology_mismatch(skill, kase)
      return nil unless acceptance_rule(skill) == "cross_technology"

      own = Array(skill.dig("transfer", "recipient_technologies"))
      Array(kase["authored_runs"]).each do |run|
        families = Array(run["technologies"])
        return "run #{run['id']} recorded no runtimes" if families.empty?

        foreign = own.empty? ? [] : families - own
        return "run #{run['id']} used #{foreign.join(', ')}; recipient technologies: #{own.join(', ')}" if foreign.any?
      end
      nil
    end

    def evaluate_case(kase)
      episodes = Array(kase["episodes"])
      regressions = episodes.sum { _1["regression_count"].to_i }
      failures = []
      failures << "case.work_not_accepted" unless PASS_STATES.include?(kase["state"])
      failures << "case.regression_recorded" if regressions.positive?
      failures << "case.episode_not_accepted" if episodes.any? { _1["outcome_status"] != "accepted" }
      failures << "case.criterion_failed" if episodes.any? { |episode| Array(episode["verification_results"]).any? { _1 != "pass" } }
      {
        "ref" => kase["ref"], "work_order_id" => kase["work_order_id"], "result" => failures.empty? ? "pass" : "fail",
        "failure_codes" => failures, "regression_count" => regressions,
        "agent_run_ids" => Array(kase["agent_runs"]).select { _1["status"] == "completed" }.map { _1["id"] }.sort,
        "episode_ids" => episodes.map { _1["id"] }.sort
      }
    end

    # A person moves a skill into operation, suspends or revokes it; assessed
    # and verified are reached only through assessments.
    def check_transition(from:, to:, actor_kind:, reason:)
      problems = []
      unless MANUAL_TARGETS.include?(to)
        problems << problem("transition.requires_assessment", "#{to} is reached only by recording a held-out assessment")
        return problems
      end
      problems << problem("transition.not_allowed", "a #{from} skill cannot become #{to}") unless transition_allowed?(from, to)
      problems << problem("transition.not_human", "only a person moves a skill into operation, suspends or revokes it") unless actor_kind == "human"
      if %w[suspended revoked].include?(to) && reason.to_s.strip.empty?
        problems << problem("transition.reason_required", "suspending or revoking a skill needs a reason")
      end
      problems
    end

    def check_export(status:, exporter_kind:, scope:, passed_assessment:)
      problems = []
      problems << problem("export.not_human", "only a person exports a capability package") unless exporter_kind == "human"
      unless EXPORTABLE_STATUSES.include?(status)
        problems << problem("export.skill_not_verified", "only a verified or operational skill can be exported (this one is #{status})")
      end
      problems << problem("export.no_passing_assessment", "the skill has no passing held-out assessment") unless passed_assessment
      problems << problem("export.scope_invalid", "scope must be one of #{SCOPES.join(', ')}") unless SCOPES.include?(scope)
      problems
    end

    # Derived only from the latest assessment of the skill: a skill without a
    # passing latest assessment is `unassessed`, whatever its name or origin.
    def proficiency(latest_assessment)
      unless latest_assessment && latest_assessment["passed"]
        return { "level" => "unassessed", "assessment_id" => nil, "held_out_cases" => 0, "passed_cases" => 0 }
      end

      cases = latest_assessment["case_count"]
      {
        "level" => cases >= PROFICIENT_CASES ? "proficient" : "demonstrated",
        "assessment_id" => latest_assessment["id"],
        "held_out_cases" => cases,
        "passed_cases" => latest_assessment["passed_case_count"]
      }
    end

    # ----------------------------------------------- compatibility (ADR-0034)

    def technology_family(name)
      normalized = name.to_s.strip.downcase
      TECHNOLOGY_FAMILIES.fetch(normalized, normalized)
    end

    def families(names) = Array(names).map { technology_family(_1) }.reject(&:empty?).uniq.sort

    def major_version(version)
      version.to_s.strip[/\A[vV]?(\d+)/, 1] || version.to_s.strip
    end

    # Deterministic compatibility of a capability package with one recipient
    # (agent + company), from facts built by Capabilities::SkillFacts.compatibility_facts:
    #
    #   "package"  => { "runtimes" => [{ "name", "version" }], "tools", "environments" (fingerprints),
    #                   "standards_lock_digests", "skill" => { "source", "registry_digest" },
    #                   "lessons" => [{ "index", "lesson_key", "technologies" }] }
    #   "registry" => { "refs" => [{ "index", "item_type", "key", "version", "found", "retired", "deprecated",
    #                                "current", "technologies" }], "skill_digest" => digest | nil }
    #   "recipient" => { "runs" => [{ "id", "fingerprint", "runtimes" => [{ "name", "version" }] }] } (newest first)
    #   "company"  => { "standards_lock_digests" }
    #
    # Returns the class (the strongest effect of any reason), machine-readable
    # reasons, the technology families on both sides and — for a
    # cross-technology result — the package content withheld from the
    # recipient's context.
    def classify_compatibility(facts)
      package = facts.fetch("package")
      registry = facts.fetch("registry")
      runs = Array(facts.dig("recipient", "runs"))
      reasons = []
      add = lambda do |code, effect, message, subject: nil, package_values: [], recipient_values: []|
        reasons << { "code" => code, "effect" => effect, "subject" => subject, "message" => message,
                     "package_values" => package_values, "recipient_values" => recipient_values }
      end

      package_runtimes = Array(package["runtimes"])
      package_families = families(package_runtimes.map { _1["name"] })
      recipient_runtimes = runs.flat_map { Array(_1["runtimes"]) }
      recipient_families = families(recipient_runtimes.map { _1["name"] })

      if package_families.empty?
        add.call("package.technology_unknown", "cross", "the package records no runtime of the runs it was verified on")
      end
      if runs.empty?
        add.call("recipient.no_production_runs", "cross", "the recipient has no completed production run in this company, so its technology is unknown")
      elsif recipient_families.empty?
        add.call("recipient.technology_unknown", "cross", "no recent production run of the recipient in this company records a runtime")
      end
      if package_families.any? && recipient_families.any?
        missing = package_families - recipient_families
        if missing.any?
          add.call("technology.not_used_by_recipient", "cross", "the package was verified on #{missing.join(', ')}, which the recipient's recent work does not use",
                   package_values: missing, recipient_values: recipient_families)
        end
        (package_families & recipient_families).each do |family|
          source = package_runtimes.select { technology_family(_1["name"]) == family }.map { _1["version"].to_s }.uniq.sort
          own = recipient_runtimes.select { technology_family(_1["name"]) == family }.map { _1["version"].to_s }.uniq.sort
          if (source.map { major_version(_1) } & own.map { major_version(_1) }).empty?
            add.call("runtime.major_version_differs", "adjacent", "#{family}: no major version in common", subject: family, package_values: source, recipient_values: own)
          elsif (source & own).empty?
            add.call("runtime.version_differs", "informational", "#{family}: same major version, different releases", subject: family,
                                                                  package_values: source, recipient_values: own)
          end
        end
      end

      environments = Array(package["environments"])
      if runs.any?
        fingerprints = runs.map { _1["fingerprint"] || {} }
        package_tools = Array(package["tools"]).map(&:to_s).uniq.sort
        recipient_tools = fingerprints.flat_map { Array(_1["tools"]) }.map(&:to_s).uniq.sort
        if package_tools.any?
          if (package_tools & recipient_tools).empty?
            add.call("tools.none_available", "incompatible", "none of the tools the skill was verified with appears in the recipient's recent runs",
                     package_values: package_tools, recipient_values: recipient_tools)
          elsif (package_tools - recipient_tools).any?
            add.call("tools.missing", "adjacent", "some tools the skill was verified with do not appear in the recipient's recent runs",
                     package_values: package_tools - recipient_tools, recipient_values: recipient_tools)
          end
        end
        { "backend_key" => "backend.differs", "model" => "model.differs" }.each do |field, code|
          source = environments.filter_map { _1[field] }.uniq.sort
          own = fingerprints.filter_map { _1[field] }.uniq.sort
          next if source.empty? || source.intersect?(own)

          add.call(code, "adjacent", "the recipient's recent runs used another #{field == 'model' ? 'model' : 'execution backend'}",
                   package_values: source, recipient_values: own)
        end
        source_domains = environments.filter_map { _1["domain"] }.uniq.sort
        own_domains = fingerprints.filter_map { _1["domain"] }.uniq.sort
        if source_domains.any? && !source_domains.intersect?(own_domains)
          add.call("domain.differs", "informational", "the skill was verified in another domain", package_values: source_domains, recipient_values: own_domains)
        end
      end

      package_locks = Array(package["standards_lock_digests"]).uniq.sort
      company_locks = Array(facts.dig("company", "standards_lock_digests")).uniq.sort
      if package_locks.empty? || company_locks.empty?
        add.call("standards_lock.unknown", "adjacent", "the standards lock of the package or of the recipient company's recent runs is not recorded",
                 package_values: package_locks, recipient_values: company_locks)
      elsif !package_locks.intersect?(company_locks)
        add.call("standards_lock.differs", "adjacent", "the recipient company's recent runs used other compiled standards",
                 package_values: package_locks, recipient_values: company_locks)
      end

      other_technology_refs = []
      Array(registry["refs"]).each do |ref|
        subject = "#{ref['item_type']}:#{ref['key']}@#{ref['version']}"
        ref_families = families(ref["technologies"])
        if !ref["found"]
          add.call("required_standard.unknown_here", "cross", "#{subject} is not in this registry", subject:)
          other_technology_refs << ref["index"]
        elsif ref["retired"]
          add.call("required_standard.retired_here", "incompatible", "#{subject} is retired in this registry", subject:)
        elsif ref["deprecated"]
          add.call("required_standard.deprecated_here", "incompatible", "#{subject} is deprecated in this registry", subject:)
        elsif ref_families.any? && !ref_families.intersect?(recipient_families)
          add.call("required_standard.other_technology", "cross", "#{subject} applies to #{ref_families.join(', ')}, not to the recipient's technology",
                   subject:, package_values: ref_families, recipient_values: recipient_families)
          other_technology_refs << ref["index"]
        elsif !ref["current"]
          add.call("required_standard.version_differs", "adjacent", "#{subject} is not the version in force here", subject:)
        end
      end

      skill = package["skill"] || {}
      if skill["source"] == "registry_skill" && skill["registry_digest"] != registry["skill_digest"]
        add.call("skill.registry_version_differs", "adjacent", "the skill's registry version differs from the one released here",
                 package_values: [ skill["registry_digest"] ].compact, recipient_values: [ registry["skill_digest"] ].compact)
      end

      reasons = reasons.sort_by { [ -EFFECT_ORDER.index(_1["effect"]), _1["code"], _1["subject"].to_s ] }
      strongest = reasons.map { _1["effect"] }.max_by { EFFECT_ORDER.index(_1) } || "informational"
      klass = EFFECT_CLASS.fetch(strongest)
      {
        "class" => klass,
        "rules_version" => COMPATIBILITY_RULES_VERSION,
        "package_technologies" => package_families,
        "recipient_technologies" => recipient_families,
        "recipient_run_ids" => runs.map { _1["id"] },
        "reasons" => reasons,
        "withheld" => klass == "cross_technology" ? withheld_content(package, recipient_families, other_technology_refs) : []
      }
    end

    # JSON pointers into the package of the technology-specific content a
    # cross-technology recipient does not receive: the source standards locks,
    # registry refs not in force for its technology, source-only runtimes and
    # lessons whose applicability names only technologies it does not use.
    # Lessons that claim no technology (general principles) are kept.
    def withheld_content(package, recipient_families, other_technology_refs)
      withheld = []
      if Array(package["standards_lock_digests"]).any?
        withheld << { "pointer" => "/required_standards/standards_lock_digests", "kind" => "standards_lock", "reason" => "standards compiled for the source technology" }
      end
      other_technology_refs.sort.each do |index|
        withheld << { "pointer" => "/required_standards/registry_refs/#{index}", "kind" => "registry_ref", "reason" => "not in force for the recipient's technology" }
      end
      Array(package["runtimes"]).each_with_index do |runtime, index|
        next if recipient_families.include?(technology_family(runtime["name"]))

        withheld << { "pointer" => "/dependencies/runtimes/#{index}", "kind" => "runtime", "reason" => "source technology #{technology_family(runtime['name'])}" }
      end
      Array(package["lessons"]).each do |lesson|
        lesson_families = families(lesson["technologies"])
        next if lesson_families.empty? || lesson_families.intersect?(recipient_families)

        withheld << { "pointer" => "/lessons/#{lesson['index']}", "kind" => "lesson",
                      "reason" => "applies only to #{lesson_families.join(', ')}", "lesson_key" => lesson["lesson_key"] }
      end
      withheld
    end

    # ------------------------------------ negative-transfer monitoring (ADR-0034)

    # baseline: { "episodes", "regressed" } — the recipient's authored production
    #   episodes in the company before the import (at most BASELINE_WINDOW, newest);
    # outcomes: [{ "agent_run_id", "regressed", "sources" }] attributed to the
    #   transferred skill after its latest verification, oldest first.
    #
    # Flags a negative transfer when, over the newest NEGATIVE_TRANSFER_WINDOW
    # outcomes, at least 3 were observed, at least 2 regressed and the regression
    # rate exceeds the baseline rate by more than 1/4 (an unknown baseline —
    # fewer than 3 episodes — counts as 0). Rational arithmetic; never causal.
    def negative_transfer_decision(baseline:, outcomes:)
      window = Array(outcomes).last(NEGATIVE_TRANSFER_WINDOW)
      count = window.size
      regressed = window.count { _1["regressed"] }
      episodes = baseline["episodes"].to_i
      baseline_regressed = baseline["regressed"].to_i
      baseline_known = episodes >= BASELINE_MIN_EPISODES
      baseline_rate = baseline_known ? Rational(baseline_regressed, episodes) : Rational(0)
      rate = count.positive? ? Rational(regressed, count) : Rational(0)
      flagged = count >= NEGATIVE_TRANSFER_MIN_OUTCOMES && regressed >= NEGATIVE_TRANSFER_MIN_REGRESSIONS &&
                (rate - baseline_rate) > NEGATIVE_TRANSFER_MARGIN
      reason = if flagged
        "#{regressed}/#{count} attributed outcomes regressed after recognition; the recipient's pre-transfer baseline was " \
          "#{baseline_known ? "#{baseline_regressed}/#{episodes}" : 'unknown (counted as 0)'}; margin #{NEGATIVE_TRANSFER_MARGIN}"
      elsif count < NEGATIVE_TRANSFER_MIN_OUTCOMES
        "fewer than #{NEGATIVE_TRANSFER_MIN_OUTCOMES} attributed outcomes"
      else
        "regressions within the margin of the pre-transfer baseline"
      end
      {
        "flagged" => flagged,
        "reason" => reason,
        "outcome_count" => count,
        "regressed_count" => regressed,
        "regression_rate" => "#{regressed}/#{count}",
        "baseline" => { "episodes" => episodes, "regressed" => baseline_regressed, "known" => baseline_known,
                        "regression_rate" => baseline_known ? "#{baseline_regressed}/#{episodes}" : nil },
        "thresholds" => { "min_outcomes" => NEGATIVE_TRANSFER_MIN_OUTCOMES, "min_regressions" => NEGATIVE_TRANSFER_MIN_REGRESSIONS,
                          "margin" => NEGATIVE_TRANSFER_MARGIN.to_s, "window" => NEGATIVE_TRANSFER_WINDOW },
        "agent_run_ids" => window.map { _1["agent_run_id"] },
        "outcomes" => window.map { { "agent_run_id" => _1["agent_run_id"], "regressed" => _1["regressed"] ? true : false, "sources" => Array(_1["sources"]) } },
        "causal" => false
      }
    end
  end
end
