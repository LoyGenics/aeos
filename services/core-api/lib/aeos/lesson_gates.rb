require "bigdecimal"
require "set"

module Aeos
  # Persistence-free gates for the lesson lifecycle (ADR-0020). Every input is a
  # plain "facts" hash that Experience::LessonManager builds from persisted
  # records (episodes, agent runs, audit events, Standards versions); nothing a
  # client merely claims ever reaches a gate. @aeos/intelligence (ved.ts)
  # implements the same rules, and both are held to the shared vectors in
  # packages/contracts/test-vectors/lesson-gates.json, so Ruby and TypeScript
  # reject exactly the same cases with the same problem codes.
  #
  # Agents are identified by handle (unique per enterprise) because sealed
  # episodes name their participants by handle.
  module LessonGates
    Problem = Data.define(:code, :message)

    LEVELS = %w[L0 L1 L2 L3].freeze
    STATUSES = %w[candidate evaluated verified promoted monitored stale deprecated retired rejected].freeze
    RETRIEVABLE_STATUSES = %w[verified promoted monitored].freeze
    PROMOTABLE_STATUSES = %w[verified promoted monitored].freeze
    # A stale lesson still records outcomes of runs that pinned it before it went stale.
    MONITORABLE_STATUSES = %w[verified promoted monitored stale deprecated].freeze
    # Lessons in these statuses reach agents as experience, so their review date applies (ADR-0031).
    REVIEWED_STATUSES = %w[verified monitored].freeze
    REVIEW_DEFAULT_DAYS = 90
    REVIEW_MAX_DAYS = 365
    DATA_ORIGINS = %w[production research].freeze
    RECOMMENDATION_ACTIONS = %w[prefer require avoid forbid].freeze

    MIN_HELD_OUT_CASES = 1
    # A held-out evaluation passes when at least 4 of 5 cases pass and no case
    # shows a regression. Rationals keep Ruby and TypeScript arithmetic identical.
    MIN_PASS_RATE = Rational(4, 5)
    MONITOR_MAX_CONSECUTIVE_REGRESSIONS = 2
    MONITOR_MAX_REGRESSION_RATE = Rational(1, 4)
    MONITOR_MIN_OBSERVATIONS = 3

    REGISTRY_TYPES_BY_LEVEL = { "L2" => %w[standard skill], "L3" => %w[skill golden_path] }.freeze
    CONFLICTING_ACTIONS = Set[%w[avoid prefer], %w[forbid prefer], %w[avoid require], %w[forbid require]].freeze
    DIGEST_FORMAT = /\Asha256:[0-9a-f]{64}\z/

    # Lifecycle (statuses of the lesson's current version). `rollback` and
    # `revise` append versions instead of transitioning (see LessonManager).
    ALLOWED_TRANSITIONS = {
      "candidate" => %w[evaluated rejected deprecated retired],
      "evaluated" => %w[evaluated verified rejected deprecated retired],
      "verified" => %w[promoted monitored stale deprecated retired],
      "promoted" => %w[promoted monitored deprecated retired],
      "monitored" => %w[promoted stale deprecated retired],
      # Past its review date: re-verified through a fresh held-out evaluation, or retired.
      "stale" => %w[evaluated deprecated retired],
      "deprecated" => %w[retired],
      "rejected" => %w[retired],
      "retired" => []
    }.freeze

    module_function

    def transition_allowed?(from, to)
      ALLOWED_TRANSITIONS.fetch(from.to_s, []).include?(to.to_s)
    end

    # ------------------------------------------------------- held-out evaluation

    # Returns { "problems" => [Problem] (integrity: the request is rejected and
    # nothing is recorded), "outcome_problems" => [Problem] (a real negative
    # result: recorded as a failed evaluation), "cases" => [...], "passed",
    # "case_count", "passed_case_count", "regression_count", "applied_case_count" }.
    def check_held_out_evaluation(facts)
      lesson = facts.fetch("lesson")
      evaluator = facts.fetch("evaluator")
      cases = Array(facts["cases"])
      problems = []

      problems << problem("evaluation.no_cases", "a held-out evaluation must reference at least one recorded episode") if cases.empty?
      if Array(lesson["source_episode_ids"]).empty?
        problems << problem("evaluation.no_source_episodes", "a lesson not distilled from recorded episodes cannot show task separation")
      end

      refs = cases.map { _1["ref"] }
      refs.tally.select { |_ref, count| count > 1 }.each_key do |ref|
        problems << problem("evaluation.duplicate_case", "held-out case #{ref} is listed more than once")
      end

      source_episodes = Set.new(Array(lesson["source_episode_ids"]))
      source_work_orders = Set.new(Array(lesson["source_work_order_ids"]))

      case_results = cases.map do |kase|
        ref = kase["ref"]
        unless kase["found"]
          problems << problem("evaluation.case_not_found", "held-out case #{ref} is not a recorded episode of this enterprise")
          next nil
        end
        if kase["enterprise_id"] != lesson["enterprise_id"]
          problems << problem("evaluation.tenant_mismatch", "held-out case #{ref} belongs to another enterprise")
          next nil
        end

        if lesson["company_id"] && kase["company_id"] != lesson["company_id"]
          problems << problem("evaluation.company_mismatch", "held-out case #{ref} belongs to another company than the lesson")
        end
        if kase["data_origin"] == "synthetic_fixture"
          problems << problem("evaluation.synthetic_fixture", "held-out case #{ref} is a synthetic_fixture and can never be evaluation data")
        elsif kase["data_origin"] != lesson["data_origin"]
          problems << problem("evaluation.data_origin_mixed", "held-out case #{ref} is #{kase['data_origin']} data but the lesson was distilled from #{lesson['data_origin']} data")
        end
        if source_episodes.include?(ref)
          problems << problem("evaluation.source_episode_reused", "held-out case #{ref} is one of the lesson's source episodes")
        end
        if kase["work_order_id"].nil?
          problems << problem("evaluation.work_order_missing", "held-out case #{ref} has no Work Order, so task separation cannot be shown")
        elsif source_work_orders.include?(kase["work_order_id"])
          problems << problem("evaluation.same_work_order", "held-out case #{ref} comes from the same Work Order as a source episode")
        end

        runs = Array(kase["runs"])
        if runs.empty? || runs.any? { |run| !run["found"] || run["work_order_id"] != kase["work_order_id"] }
          problems << problem("evaluation.run_missing", "held-out case #{ref} cites executions that are not recorded agent runs of its Work Order")
        end

        evaluate_case_outcome(kase, runs)
      end

      problems.concat(check_evaluator(lesson, evaluator, cases.select { _1["found"] }))

      valid = case_results.compact
      case_count = cases.size
      passed_case_count = valid.count { _1["result"] == "pass" }
      regression_count = valid.sum { _1["regression_count"] }
      outcome_problems = []
      if problems.empty?
        if case_count < MIN_HELD_OUT_CASES || Rational(passed_case_count, [ case_count, 1 ].max) < MIN_PASS_RATE
          outcome_problems << problem("evaluation.pass_rate_below_threshold", "#{passed_case_count} of #{case_count} held-out cases passed independent verification (at least 4 of 5 required)")
        end
        if regression_count.positive?
          outcome_problems << problem("evaluation.regressions_observed", "#{regression_count} regression(s) were recorded in held-out cases")
        end
      end

      {
        "problems" => problems,
        "outcome_problems" => outcome_problems,
        "cases" => valid,
        "passed" => problems.empty? && outcome_problems.empty?,
        "case_count" => case_count,
        "passed_case_count" => passed_case_count,
        "regression_count" => regression_count,
        "applied_case_count" => valid.count { _1["lesson_applied"] }
      }
    end

    def evaluate_case_outcome(kase, runs)
      failures = []
      failures << "run_not_completed" if runs.any? { |run| run["found"] && run["status"] != "completed" }
      failures << "not_independently_verified" unless independently_verified?(kase, runs)
      regressions = kase["regression_count"].to_i
      failures << "regressions_observed" if regressions.positive?
      {
        "ref" => kase["ref"],
        "work_order_id" => kase["work_order_id"],
        "result" => failures.empty? ? "pass" : "fail",
        "failure_codes" => failures,
        "regression_count" => regressions,
        "lesson_applied" => kase["lesson_applied"] == true
      }
    end

    # Accepted outcome, every criterion `pass`, and a verifier who is a listed
    # reviewer, acted on none of the changes and ran a completed execution.
    def independently_verified?(kase, runs)
      verifier = kase["verified_by"]
      results = Array(kase["verification_results"])
      return false unless kase["outcome_status"] == "accepted"
      return false if verifier.nil? || results.empty? || results.any? { _1 != "pass" }
      return false unless Array(kase["reviewer_handles"]).include?(verifier)
      return false if Array(kase["actor_handles"]).include?(verifier)

      runs.any? { |run| run["found"] && run["agent_handle"] == verifier && run["status"] == "completed" }
    end

    # The evaluator must be independent of the lesson and of the evidence: not
    # its author, not an agent that produced a source episode, not a participant
    # of a held-out case, and not a service judging episodes it recorded itself.
    def lesson_content_author?(lesson, principal_id)
      principal_id.present? && (principal_id == lesson["author_principal_id"] || Array(lesson["content_author_principal_ids"]).include?(principal_id))
    end

    def check_evaluator(lesson, evaluator, found_cases)
      problems = []
      principal_id = evaluator["principal_id"]
      if lesson["author_principal_id"].nil?
        problems << problem("evaluator.author_unknown", "the lesson has no recorded author, so independence cannot be shown")
      elsif lesson_content_author?(lesson, principal_id)
        problems << problem("evaluator.is_author", "the lesson author cannot evaluate their own lesson")
      end

      handle = evaluator["agent_handle"]
      if handle
        if Array(lesson["source_agent_handles"]).include?(handle)
          problems << problem("evaluator.source_agent", "agent #{handle} produced a source episode of this lesson")
        end
        if found_cases.any? { Array(_1["participant_handles"]).include?(handle) }
          problems << problem("evaluator.held_out_participant", "agent #{handle} took part in a held-out case it would be judging")
        end
      end

      if evaluator["kind"] == "service"
        recorded = Array(lesson["source_recorder_principal_ids"]) + found_cases.map { _1["recorder_principal_id"] }
        if recorded.include?(principal_id)
          problems << problem("evaluator.service_own_output", "a service cannot evaluate a lesson using episodes it recorded itself")
        end
      end
      problems
    end

    # ------------------------------------------------------------- verification

    def check_verification(facts)
      lesson = facts.fetch("lesson")
      verifier = facts.fetch("verifier")
      evaluation = facts["evaluation"]
      problems = []

      unless lesson["status"] == "evaluated"
        problems << problem("verification.invalid_status", "only an evaluated lesson can be verified (status is #{lesson['status']})")
      end
      if lesson["distillation_level"] == "L0"
        problems << problem("verification.raw_level", "an L0 raw lesson must be distilled into an L1 insight before it can be verified")
      end
      if evaluation.nil? || evaluation["lesson_version"] != lesson["version"]
        problems << problem("verification.no_evaluation", "no held-out evaluation is recorded for the current lesson version")
      elsif evaluation["passed"] != true
        problems << problem("verification.evaluation_failed", "the latest held-out evaluation of this version did not pass")
      end
      unless lesson["has_recommendation"]
        problems << problem("verification.recommendation_missing", "a lesson needs a structured recommendation before it can be verified")
      end
      if lesson["open_contradiction_count"].to_i.positive?
        problems << problem("verification.contradiction_open", "the lesson contradicts an active lesson; resolve the contradiction first")
      end

      problems << problem("verifier.not_human", "only a person can verify a lesson (agents and services never approve)") unless verifier["kind"] == "human"
      if lesson["author_principal_id"].nil?
        problems << problem("verifier.author_unknown", "the lesson has no recorded author, so independence cannot be shown")
      elsif lesson_content_author?(lesson, verifier["principal_id"])
        problems << problem("verifier.is_author", "the lesson author cannot verify their own lesson")
      end
      problems
    end

    # ------------------------------------------------------- registry promotion

    def check_registry_promotion(facts)
      lesson = facts.fetch("lesson")
      promoter = facts.fetch("promoter")
      current = lesson["distillation_level"]
      target = facts["target_level"] || default_target_level(current)
      ref = facts["registry_ref"]
      resolved = facts["resolved"]
      problems = []

      unless PROMOTABLE_STATUSES.include?(lesson["status"])
        problems << problem("promotion.invalid_status", "only a verified, promoted or monitored lesson can be promoted (status is #{lesson['status']})")
      end
      unless valid_target_level?(current, target)
        problems << problem("promotion.invalid_target_level", "a #{current} lesson cannot be promoted to #{target.inspect} (L1→L2→L3, one level at a time)")
      end

      if !ref.is_a?(Hash) || %w[item_type key version digest].any? { ref[_1].to_s.empty? }
        problems << problem("promotion.registry_ref_missing", "promotion to L2/L3 must reference a released registry version (item_type, key, version, digest)")
      elsif !DIGEST_FORMAT.match?(ref["digest"].to_s)
        problems << problem("promotion.registry_ref_invalid_digest", "registry digest must be sha256:<64 hex>")
      elsif resolved.nil?
        problems << problem("promotion.registry_version_not_found", "#{ref['item_type']} #{ref['key']}@#{ref['version']} is not a released registry version of this enterprise")
      elsif resolved["digest"] != ref["digest"]
        problems << problem("promotion.registry_digest_mismatch", "#{ref['key']}@#{ref['version']} has a different digest in the registry")
      else
        if resolved["item_retired"]
          problems << problem("promotion.registry_item_retired", "registry item #{ref['key']} is retired")
        end
        if REGISTRY_TYPES_BY_LEVEL.key?(target) && !REGISTRY_TYPES_BY_LEVEL[target].include?(resolved["item_type"])
          problems << problem("promotion.registry_kind_mismatch", "#{target} lessons are promoted into #{REGISTRY_TYPES_BY_LEVEL[target].join(' or ')}, not #{resolved['item_type']}")
        end
        if target == current && resolved["id"] == lesson["registry_item_version_id"]
          problems << problem("promotion.registry_version_unchanged", "the lesson is already linked to this registry version at #{current}")
        end
      end

      if lesson["open_contradiction_count"].to_i.positive?
        problems << problem("promotion.contradiction_open", "the lesson contradicts an active lesson; resolve the contradiction first")
      end
      problems << problem("promoter.not_human", "only a person can promote a lesson into the registry path") unless promoter["kind"] == "human"
      if lesson_content_author?(lesson, promoter["principal_id"])
        problems << problem("promoter.is_author", "the lesson author cannot promote their own lesson")
      end
      problems
    end

    def default_target_level(current)
      current == "L1" ? "L2" : current
    end

    def valid_target_level?(current, target)
      case current
      when "L1" then target == "L2"
      when "L2" then %w[L2 L3].include?(target)
      when "L3" then target == "L3"
      else false
      end
    end

    # ----------------------------------------------------------- review dates

    # Evaluation at read (ADR-0031): a lesson is stale when its status is `stale`, or
    # when it reaches agents as experience (verified or monitored, not carried by the
    # registry) and its review date has passed or is missing. Same rule as
    # @aeos/contracts `lessonReviewDecision` (vectors: lesson-gates.json `review`).
    def review_decision(facts)
      return { "stale" => true, "reason" => "status_stale" } if facts["status"] == "stale"
      return { "stale" => false, "reason" => nil } if !REVIEWED_STATUSES.include?(facts["status"]) || facts["registry_ref"]

      review_by = parse_time(facts["review_by"])
      return { "stale" => true, "reason" => "review_date_missing" } if review_by.nil?

      review_by <= parse_time(facts["now"]) ? { "stale" => true, "reason" => "review_due" } : { "stale" => false, "reason" => nil }
    end

    def parse_time(value)
      return value if value.is_a?(Time) || value.nil?

      Time.iso8601(value.to_s)
    rescue ArgumentError
      nil
    end

    # ----------------------------------------------------------- contradictions

    # Returns the ids (sorted) of active lessons whose applicability overlaps the
    # lesson's and whose recommendation conflicts with it, or whose consequence claim
    # conflicts with the lesson's (same component and check, conflicting observed
    # effects; Aeos::ConsequenceChains.claims_conflict?, ADR-0031).
    def detect_contradictions(facts)
      lesson = facts.fetch("lesson")
      mine = normalized_recommendation(lesson["recommendation"])
      my_claim = lesson["consequence_chain"]
      return [] unless mine || my_claim

      Array(facts["others"]).filter_map do |other|
        next if other["id"] == lesson["id"]
        next unless RETRIEVABLE_STATUSES.include?(other["status"])
        next unless other["enterprise_id"] == lesson["enterprise_id"] && other["data_origin"] == lesson["data_origin"]
        next unless lesson["company_id"].nil? || other["company_id"].nil? || lesson["company_id"] == other["company_id"]
        next unless technologies_overlap?(lesson["technologies"], other["technologies"])

        theirs = normalized_recommendation(other["recommendation"])
        recommendation_conflict = mine && theirs && theirs["subject"] == mine["subject"] &&
                                  CONFLICTING_ACTIONS.include?([ mine["action"], theirs["action"] ].sort)
        next unless recommendation_conflict || Aeos::ConsequenceChains.claims_conflict?(my_claim, other["consequence_chain"])

        other["id"]
      end.sort
    end

    def normalized_recommendation(recommendation)
      return nil unless recommendation.is_a?(Hash)

      action = recommendation["action"].to_s
      subject = recommendation["subject"].to_s.strip.downcase.gsub(/\s+/, " ")
      return nil if subject.empty? || !RECOMMENDATION_ACTIONS.include?(action)

      { "action" => action, "subject" => subject }
    end

    # An empty technology list means "applies everywhere", so it overlaps anything.
    def technologies_overlap?(left, right)
      a = normalized_technologies(left)
      b = normalized_technologies(right)
      a.empty? || b.empty? || a.intersect?(b)
    end

    def normalized_technologies(list)
      Set.new(Array(list).filter_map do |entry|
        name = entry.is_a?(Hash) ? entry["name"] : entry
        name.to_s.strip.downcase.presence
      end)
    end

    # -------------------------------------------------------------- monitoring

    def check_outcome_observation(facts)
      lesson = facts.fetch("lesson")
      run = facts["run"]
      episode = facts["episode"]
      problems = []

      unless MONITORABLE_STATUSES.include?(lesson["status"])
        problems << problem("outcome.lesson_not_monitorable", "outcomes are recorded only for verified, promoted, monitored or deprecated lessons (status is #{lesson['status']})")
      end
      problems << problem("outcome.duplicate", "the outcome of this run is already recorded for the lesson") if facts["already_recorded"]

      if run.nil? || !run["found"]
        problems << problem("outcome.run_not_found", "the agent run is not recorded in this enterprise")
      else
        problems << problem("outcome.run_not_completed", "the agent run has not completed") unless run["status"] == "completed"
        if lesson["company_id"] && run["company_id"] != lesson["company_id"]
          problems << problem("outcome.company_mismatch", "the agent run belongs to another company than the lesson")
        end
        pins = Array(run["experience_refs"]).select { _1["kind"] == "lesson" && _1["id"] == lesson["id"] }
        if pins.empty?
          problems << problem("outcome.lesson_not_applied", "the run's execution metadata does not pin this lesson")
        else
          versions = Array(lesson["versions"]).to_h { [ _1["version"], _1["digest"] ] }
          valid_pins = pins.select { versions[_1["version"]] == _1["digest"] }
          if valid_pins.empty?
            problems << problem("outcome.pin_mismatch", "the run pinned a lesson version/digest that this lesson never had")
          elsif episode && episode["found"] && Array(episode["execution_ids"]).include?(run["id"])
            # The episode must say this exact version was supplied to the run (attribution, ADR-0031).
            applied = Array(episode.dig("applied_refs", run["id"])).select { _1["kind"] == "lesson" && _1["id"] == lesson["id"] }
            unless valid_pins.any? { |pin| applied.any? { _1["version"] == pin["version"] && _1["digest"] == pin["digest"] } }
              problems << problem("outcome.applied_experience_mismatch", "the episode does not record the pinned lesson version as applied to the run")
            end
          end
        end
      end

      if episode.nil? || !episode["found"]
        problems << problem("outcome.episode_not_found", "the episode is not recorded in this enterprise")
      else
        if run && run["found"] && !Array(episode["execution_ids"]).include?(run["id"])
          problems << problem("outcome.episode_run_mismatch", "the episode does not include the agent run")
        end
        if episode["data_origin"] == "synthetic_fixture"
          problems << problem("outcome.synthetic_fixture", "synthetic_fixture episodes are never monitoring evidence")
        elsif episode["data_origin"] != lesson["data_origin"]
          problems << problem("outcome.data_origin_mixed", "the episode is #{episode['data_origin']} data but the lesson is #{lesson['data_origin']}")
        end
      end
      problems
    end

    # `regressed` is an ordered list of booleans (oldest first), each derived
    # from a recorded episode. Flags on 2 consecutive regressions, or on a
    # regression rate above 1/4 once at least 3 outcomes exist.
    def monitor_decision(regressed)
      flags = Array(regressed).map { _1 == true }
      total = flags.size
      regressions = flags.count(true)
      consecutive = flags.reverse.take_while(&:itself).size
      reason =
        if consecutive >= MONITOR_MAX_CONSECUTIVE_REGRESSIONS
          "consecutive_regressions"
        elsif total >= MONITOR_MIN_OBSERVATIONS && Rational(regressions, total) > MONITOR_MAX_REGRESSION_RATE
          "regression_rate"
        end
      { "flagged" => !reason.nil?, "reason" => reason, "total" => total, "regressions" => regressions, "consecutive" => consecutive }
    end

    # ------------------------------------------------------------ learning cost

    # Sums usage entries per (kind, unit, measurement). Unknown measurements keep
    # a null amount (never a fake zero); actual and estimated are never mixed.
    def summarize_usage(entries)
      groups = {}
      Array(entries).each do |entry|
        key = [ entry["kind"], entry["unit"], entry["measurement"] ]
        group = (groups[key] ||= { "kind" => key[0], "unit" => key[1], "measurement" => key[2], "amount" => nil, "entries" => 0 })
        group["entries"] += 1
        next if entry["measurement"] == "unknown" || entry["amount"].nil?

        group["amount"] = ((group["amount"] ? BigDecimal(group["amount"]) : BigDecimal("0")) + BigDecimal(entry["amount"].to_s)).to_s("F")
      end
      groups.values.map do |group|
        group.merge("amount" => group["amount"] && normalize_decimal(group["amount"]))
      end.sort_by { [ _1["kind"], _1["unit"], _1["measurement"] ] }
    end

    def normalize_decimal(text)
      integer, fraction = text.split(".", 2)
      fraction = fraction.to_s.sub(/0+\z/, "")
      integer = integer.sub(/\A0+(?=\d)/, "")
      fraction.empty? ? integer : "#{integer}.#{fraction}"
    end

    def problem(code, message) = Problem.new(code:, message:)
  end
end
