require "set"
require "time"

module Aeos
  # Ruby parity port of @aeos/contracts `consequence.ts` (ADR-0031): validation of
  # consequence chains by epistemic status and evidence, contradiction between lesson
  # consequence claims, the applicability evaluation of a later episode and the
  # association label of an outcome (never causal). Both implementations replay
  # packages/contracts/test-vectors/consequence-chains.json.
  module ConsequenceChains
    Problem = Data.define(:code, :message)

    EPISTEMIC_RANK = { "inferred_mechanism" => 0, "observed" => 1, "correlated" => 2, "experimentally_supported" => 3 }.freeze
    STATUSES_BY_LINK_KIND = {
      "dependency" => %w[observed inferred_mechanism],
      "observation" => %w[observed],
      "effect" => %w[inferred_mechanism observed correlated experimentally_supported],
      "mechanism" => %w[inferred_mechanism]
    }.freeze
    CORRELATION_EVIDENCE = Set["before_after_test", "baseline_comparison", "patch_reversal"].freeze
    TOOL_STATUSES = %w[observed correlated experimentally_supported].freeze

    module_function

    def paired_runs_discriminate?(item)
      runs = Array(item["paired_runs"])
      return false if runs.size < 2

      runs.map { _1["revision"] }.uniq.size >= 2 && runs.map { _1["exit_code"] == 0 }.uniq.size >= 2
    end

    # chains, evidence and steps as they appear in an episode; candidate_lessons may
    # carry `consequence_chain` claims citing chain links.
    def check(chains:, evidence:, steps:, candidate_lessons: [])
      problems = []
      add = ->(code, message) { problems << Problem.new(code:, message:) }
      evidence_by_id = Array(evidence).to_h { [ _1["id"], _1 ] }
      steps_by_id = Array(steps).to_h { [ _1["id"], _1 ] }
      chains = Array(chains)

      duplicates(chains.map { _1["id"] }).each { add.call("ids.duplicate", "consequence chain id #{_1} is used more than once") }
      chains.each { check_chain(_1, evidence_by_id, steps_by_id, add) }
      check_claims(chains.to_h { [ _1["id"], _1 ] }, candidate_lessons, add)
      problems
    end

    def check_chain(chain, evidence, steps, add)
      cite = lambda do |owner, refs|
        Array(refs).each { |ref| add.call("chain.unknown_reference", "#{owner} cites unknown evidence #{ref}") unless evidence.key?(ref) }
      end
      action = chain["action"]
      step = steps[action["step_ref"]]
      unless step && %w[action repair].include?(step["kind"])
        add.call("chain.unknown_reference", "#{chain['id']}.action names #{action['step_ref']}, which is not an action or repair step of this episode")
      end
      cite.call("#{chain['id']}.action", action["evidence_refs"])
      Array(chain.dig("initial_conditions", "checks")).each { cite.call("#{chain['id']}.initial_conditions #{_1['check']}", _1["evidence_refs"]) }
      if (corrective = chain["corrective_action"])
        ref = corrective["step_ref"]
        add.call("chain.unknown_reference", "#{chain['id']}.corrective_action names unknown step #{ref}") if !ref.nil? && !steps.key?(ref)
        cite.call("#{chain['id']}.corrective_action", corrective["evidence_refs"])
      end

      links = Array(chain["links"])
      by_id = links.to_h { [ _1["id"], _1 ] }
      duplicates(links.map { _1["id"] }).each { add.call("ids.duplicate", "#{chain['id']} link id #{_1} is used more than once") }
      action_components = Set.new(Array(action["components"]))
      links.each { check_link(chain, _1, by_id, action_components, evidence, cite, add) }
    end

    def check_link(chain, link, links, action_components, evidence, cite, add)
      label = "#{chain['id']}/#{link['id']}"
      status = link["epistemic_status"]
      cite.call(label, link["evidence_refs"])
      cited = Array(link["evidence_refs"]).filter_map { evidence[_1] }
      by_tool = cited.select { _1.dig("produced_by", "type") == "tool" }

      allowed = STATUSES_BY_LINK_KIND.fetch(link["kind"], [])
      add.call("chain.status_not_allowed", "#{label} is a #{link['kind']} link and cannot be #{status}") unless allowed.include?(status)
      if TOOL_STATUSES.include?(status)
        if by_tool.empty?
          add.call("chain.status_without_tool_evidence", "#{label} is #{status} without tool-produced evidence")
        elsif link["kind"] == "dependency" && status == "observed" && by_tool.none? { _1["kind"] == "dependency_analysis" }
          add.call("chain.status_without_tool_evidence", "#{label} is an observed dependency without tool-produced dependency_analysis")
        end
      end
      if status == "correlated" && by_tool.none? { CORRELATION_EVIDENCE.include?(_1["kind"]) }
        add.call("chain.correlation_without_paired_evidence", "#{label} is correlated without tool-produced paired evidence")
      end
      if status == "experimentally_supported" && by_tool.none? { _1["kind"] == "patch_reversal" && _1["digest"].is_a?(String) && paired_runs_discriminate?(_1) }
        add.call("chain.experimental_without_reversal", "#{label} is experimentally supported without a tool-produced patch reversal whose paired runs differ in outcome")
      end
      if status != "observed" && Array(link["alternative_explanations"]).empty?
        add.call("chain.alternatives_missing", "#{label} is #{status} but lists no alternative explanation")
      end
      check_path(label, link, links, action_components, add)
    end

    def check_path(label, link, links, action_components, add)
      via = Array(link["via"])
      path = via.map { links[_1] }
      via.each_with_index { |ref, index| add.call("chain.unknown_reference", "#{label} goes via unknown link #{ref}") if path[index].nil? }
      resolved = path.compact
      add.call("chain.path_invalid", "#{label} goes via a link that is not a dependency") if resolved.any? { _1["kind"] != "dependency" }
      add.call("chain.path_invalid", "#{label} is a mechanism without a dependency path") if link["kind"] == "mechanism" && via.empty?
      add.call("chain.path_invalid", "#{label} is an indirect consequence with fewer than two dependency links") if link["consequence"] == "indirect" && via.size < 2
      add.call("chain.path_invalid", "#{label} is a direct consequence through #{via.size} dependency links") if link["consequence"] == "direct" && via.size > 1
      return unless resolved.size == via.size && via.any? && resolved.all? { _1["kind"] == "dependency" }

      connected = action_components.include?(resolved.first["to"]) &&
                  resolved.each_cons(2).all? { |previous, current| current["to"] == previous["from"] } &&
                  resolved.last["from"] == link["to"]
      add.call("chain.path_invalid", "#{label} dependency path does not lead from a changed component to #{link['to']}") unless connected
    end

    def check_claims(chains, candidate_lessons, add)
      Array(candidate_lessons).each do |lesson|
        claim = lesson["consequence_chain"]
        next unless claim

        chain = chains[claim["chain_ref"]]
        unless chain
          add.call("chain.unknown_reference", "#{lesson['id']} cites unknown consequence chain #{claim['chain_ref']}")
          next
        end
        links = Array(claim["link_refs"]).filter_map do |ref|
          link = Array(chain["links"]).find { _1["id"] == ref }
          add.call("chain.unknown_reference", "#{lesson['id']} cites unknown link #{claim['chain_ref']}/#{ref}") unless link
          link
        end
        next if links.empty?

        weakest = links.map { EPISTEMIC_RANK.fetch(_1["epistemic_status"], 0) }.min
        if EPISTEMIC_RANK.fetch(claim["epistemic_status"], 0) > weakest
          add.call("chain.claim_overstated", "#{lesson['id']} claims #{claim['epistemic_status']} but the weakest cited link is weaker")
        end
        check_claim_consistency(lesson["id"], claim, chain, links, add)
      end
    end

    # A claim restates what its chain shows (QA3-L3): the effect every cited link records,
    # the components the chain's action changed, checks a cited link or the initial
    # conditions name, and downstream components that are link endpoints of the chain.
    def check_claim_consistency(lesson_id, claim, chain, links, add)
      ref = claim["chain_ref"]
      strings = ->(value) { value.is_a?(Array) ? value.grep(String) : [] }
      effects = links.map { _1["effect"] }.grep(String)
      if claim["effect"].is_a?(String) && effects.any? { _1 != claim["effect"] }
        add.call("chain.claim_inconsistent", "#{lesson_id} claims effect #{claim['effect']}, but a cited link of #{ref} records another effect")
      end
      changed = strings.call(chain.dig("action", "components")).to_set
      strings.call(claim["action_components"]).each do |component|
        add.call("chain.claim_inconsistent", "#{lesson_id} names action component #{component}, which #{ref} did not change") unless changed.include?(component)
      end
      initial = Array(chain.dig("initial_conditions", "checks")).map { _1.is_a?(Hash) ? _1["check"] : nil }
      checks = (links.map { _1["check"] } + initial).grep(String).map { normalize_check(_1) }.to_set
      strings.call(claim["checks"]).each do |check|
        next if checks.include?(normalize_check(check))

        add.call("chain.claim_inconsistent", "#{lesson_id} names check #{check}, which no cited link or initial condition of #{ref} names")
      end
      endpoints = Array(chain["links"]).flat_map { [ _1["from"], _1["to"] ] }.grep(String).to_set
      (strings.call(claim["affected_components"]) + strings.call(claim["via_components"])).each do |component|
        add.call("chain.claim_inconsistent", "#{lesson_id} names component #{component}, which no link of #{ref} connects") unless endpoints.include?(component)
      end
    end

    # ---------------------------------------------------------------- lesson claims

    def normalize_check(check) = check.to_s.strip.gsub(/\s+/, " ")
    def normalize_repository(ref) = ref.to_s.strip.downcase

    # Same repository, a shared changed component and a shared check, `regressed` vs
    # `unaffected`, and neither change touched the downstream components of either claim.
    def claims_conflict?(left, right)
      return false unless left.is_a?(Hash) && right.is_a?(Hash)
      return false unless normalize_repository(left["repository_ref"]) == normalize_repository(right["repository_ref"])
      return false unless Array(left["action_components"]).intersect?(Array(right["action_components"]))
      return false unless Array(left["checks"]).map { normalize_check(_1) }.intersect?(Array(right["checks"]).map { normalize_check(_1) })
      return false unless [ left["effect"], right["effect"] ].sort == %w[regressed unaffected]

      downstream = [ left, right ].flat_map { Array(_1["affected_components"]) + Array(_1["via_components"]) }
      !Array(left["action_components"]).intersect?(downstream) && !Array(right["action_components"]).intersect?(downstream)
    end

    def changed_components(episode)
      Array(episode["timeline"]).select { %w[action repair].include?(_1["kind"]) }.flat_map { Array(_1["targets"]) }.uniq.sort
    end

    # What a later episode did with respect to a lesson's consequence claim.
    def evaluate_applicability(claim, episode)
      return nil unless claim.is_a?(Hash)

      changed = changed_components(episode)
      observations = {}
      Array(episode["consequence_chains"]).each do |chain|
        Array(chain["links"]).each do |link|
          next unless link["kind"] == "observation" && link["check"].is_a?(String) && link["effect"].is_a?(String)

          observations[normalize_check(link["check"])] = link["effect"]
        end
      end
      touched_action = Array(claim["action_components"]).select { changed.include?(_1) }.sort
      touched_downstream = (Array(claim["via_components"]) + Array(claim["affected_components"])).uniq.select { changed.include?(_1) }.sort
      downstream = Array(claim["checks"]).map { |check| { "check" => check, "observed" => observations.fetch(normalize_check(check), "not_run") } }
      ran = downstream.reject { _1["observed"] == "not_run" }
      avoided = nil
      if touched_action.any? && ran.size == downstream.size && ran.any?
        if ran.any? { _1["observed"] == "regressed" }
          avoided = false
        elsif ran.all? { %w[unaffected recovered].include?(_1["observed"]) }
          avoided = true
        end
      end
      {
        "touched_action_components" => touched_action,
        "touched_downstream_components" => touched_downstream,
        "same_dependency_touched" => touched_action.any?,
        "downstream_checks" => downstream,
        "downstream_failure_avoided" => avoided
      }
    end

    # Association of an outcome of a run that received a lesson: helped, harmed or no
    # observable effect. Never causal: no counterfactual run exists.
    def outcome_association(regression_count:, outcome_status:, applicability:)
      regressed = regression_count.to_i.positive?
      recurred = applicability.is_a?(Hash) && applicability["downstream_failure_avoided"] == false
      association, basis =
        if regressed || recurred
          [ "harmed", [ ("regression_observed" if regressed), ("downstream_failure_recurred" if recurred) ].compact ]
        elsif applicability.nil? then [ "no_observable_effect", [ "no_checkable_claim" ] ]
        elsif !applicability["same_dependency_touched"] then [ "no_observable_effect", [ "dependency_not_touched" ] ]
        elsif applicability["downstream_failure_avoided"] != true then [ "no_observable_effect", [ "downstream_check_not_observed" ] ]
        elsif outcome_status != "accepted" then [ "no_observable_effect", %w[downstream_failure_avoided outcome_not_accepted] ]
        else [ "helped", [ "downstream_failure_avoided" ] ]
        end
      { "association" => association, "basis" => basis, "causal" => false }
    end

    def duplicates(ids)
      ids.tally.select { |_id, count| count > 1 }.keys
    end
  end
end
