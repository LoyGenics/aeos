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
    # At least 4 of 5 held-out cases pass and nothing regressed (integer arithmetic).
    MIN_PASS_RATE = Rational(4, 5)
    MAX_REGRESSIONS = 0
    PROFICIENT_CASES = 5

    PASS_STATES = %w[accepted delivered].freeze
    FAIL_STATES = %w[rejected failed].freeze

    module_function

    def problem(code, message) = Problem.new(code:, message:)

    def transition_allowed?(from, to)
      ALLOWED_TRANSITIONS.fetch(from.to_s, []).include?(to.to_s)
    end

    # facts:
    #   "skill"    => { "status", "company_id", "practice_work_order_ids", "evidence_work_order_ids",
    #                   "excluded_principal_ids", "transfer" => nil | { "status", "quarantined" } }
    #   "assessor" => { "principal_id", "kind" }
    #   "cases"    => [{ "ref", "found", "work_order_id", "company_id", "state",
    #                    "agent_runs" => [{ "id", "status", "data_origin" }],
    #                    "episodes" => [{ "id", "data_origin", "outcome_status", "verification_results", "regression_count" }] }]
    #                    (only episodes whose executions include one of the agent's completed runs)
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
      if cases.size < MIN_HELD_OUT_CASES
        problems << problem("assessment.no_cases", "at least #{MIN_HELD_OUT_CASES} held-out Work Order is required")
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

      return { "problems" => problems, "cases" => [], "passed" => false } if problems.any?

      evaluated = cases.map { evaluate_case(_1) }
      case_count = evaluated.size
      passed_count = evaluated.count { _1["result"] == "pass" }
      regressions = evaluated.sum { _1["regression_count"] }
      outcome = []
      if Rational(passed_count, case_count) < MIN_PASS_RATE
        outcome << problem("assessment.pass_rate_below_threshold", "#{passed_count}/#{case_count} held-out cases passed; at least #{MIN_PASS_RATE} is required")
      end
      if regressions > MAX_REGRESSIONS
        outcome << problem("assessment.regressions_recorded", "#{regressions} regression(s) were recorded in the held-out cases")
      end

      {
        "problems" => [], "cases" => evaluated, "passed" => outcome.empty?, "outcome_problems" => outcome,
        "case_count" => case_count, "passed_case_count" => passed_count, "regression_count" => regressions
      }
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
        problems << problem("assessment.case_is_practice_evidence", "held-out Work Order #{ref} is already evidence of this skill; held-out work must be distinct from practice")
      end
      runs = Array(kase["agent_runs"])
      completed = runs.select { _1["status"] == "completed" }
      if completed.empty?
        problems << problem("assessment.case_not_agent_work", "the agent has no completed run on held-out Work Order #{ref}")
      elsif Array(kase["episodes"]).empty?
        problems << problem("assessment.case_not_authored", "no recorded episode of held-out Work Order #{ref} names the agent's run as an execution; reviewing or analysing other work does not assess this skill")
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
  end
end
