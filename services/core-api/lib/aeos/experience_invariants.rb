require "set"
require "time"

module Aeos
  # Ruby parity port of @aeos/contracts cross-record experience invariants
  # (packages/contracts/src/experience.ts, ADR-0012).
  #
  # JSON Schema validates per-object shapes; these checks enforce what a schema
  # cannot: canonical JSON seals, pre-action prediction timing, independent
  # verification, tenant consistency, reference resolution, causal-evidence
  # strength, and secret scanning.
  #
  # Problem codes are stable and verified against every fixture in
  # packages/contracts/examples/invariant-violations/.
  module ExperienceInvariants
    Problem = Data.define(:code, :message)

    STRONG_CAUSAL_EVIDENCE = Set[
      "reproduction",
      "patch_reversal",
      "baseline_comparison",
      "before_after_test"
    ].freeze

    RISK_ORDER = %w[low medium high critical].freeze

    # Exact 13 gitleaks-style credential patterns from packages/contracts/src/experience.ts.
    SECRET_PATTERNS = [
      [ "anthropic_api_key", /\bsk-ant-[A-Za-z0-9_-]{16,}/ ],
      [ "openai_api_key", /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/ ],
      [ "github_token", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,})/ ],
      [ "slack_token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/ ],
      [ "aws_access_key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ ],
      [ "jwt", /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/ ],
      [ "bearer_token", %r{\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*}i ],
      [ "private_key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/ ],
      [ "url_userinfo", %r{[a-z][a-z0-9+.-]*://[^/\s@]+@}i ],
      [ "url_token_parameter", /[?&](?:access_token|token|api_key|apikey|key|password|secret)=[^&\s]+/i ],
      [ "credential_assignment", /\b[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)\s*[=:]\s*['"]?[^\s'"$\[<]{4,}/ ],
      [ "password_assignment", /\bpassword\s*[=:]\s*['"]?[^\s'"$\[<]{3,}/i ],
      [ "aeos_api_token", /\baeos_[1-9A-HJ-NP-Za-km-z]{20,}/ ]
    ].freeze

    module_function

    # Reports every string value (and object key) that looks like a credential,
    # with its JSON pointer.
    def scan_secrets(document, label)
      problems = []
      visit_for_secrets(document, "", label, problems)
      problems
    end

    # A member name that itself looks like a credential is never echoed in a JSON
    # pointer (QA3-S1/S2): problem messages reach API responses and task output.
    def pointer_segment(key)
      key = key.to_s
      SECRET_PATTERNS.any? { |_name, pattern| pattern.match?(key) } ? "(redacted member)" : key
    end

    def seal_digest(document)
      body = document.reject { |key, _| key.to_s == "seal" }
      Aeos::CanonicalJson.digest(body)
    end

    # ------------------------------------------------------------ predictions

    def check_prediction(prediction)
      prediction = normalize(prediction)
      problems = []
      if prediction["seal"]["digest"] != seal_digest(prediction)
        problems << Problem.new(
          code: "prediction.seal_mismatch",
          message: "prediction #{prediction['id']} does not match its seal (edited after sealing)"
        )
      end

      effect_ids = prediction["predicted_effects"].map { |effect| effect["id"] }
      invariant_ids = prediction["invariants_at_risk"].map { |inv| inv["id"] }
      problems.concat(duplicate_ids("predicted effect", effect_ids))
      problems.concat(duplicate_ids("invariant", invariant_ids))

      known = (effect_ids + invariant_ids).to_set
      prediction["existing_tests"].each do |test_ref|
        test_ref["covers"].each do |id|
          unless known.include?(id)
            problems << Problem.new(
              code: "prediction.dangling_reference",
              message: "existing test #{test_ref['ref']} covers unknown #{id}"
            )
          end
        end
      end

      prediction["missing_tests"].each do |test_ref|
        test_ref["would_detect"].each do |id|
          unless known.include?(id)
            problems << Problem.new(
              code: "prediction.dangling_reference",
              message: "missing test \"#{test_ref['description']}\" would detect unknown #{id}"
            )
          end
        end
      end

      problems.concat(scan_secrets(prediction, "prediction #{prediction['id']}"))
      problems
    end

    # --------------------------------------------------------------- metadata

    def check_execution_metadata(metadata)
      metadata = normalize(metadata)
      problems = []
      if !metadata["ended_at"].nil? && parse_time(metadata["ended_at"]) < parse_time(metadata["started_at"])
        problems << Problem.new(
          code: "metadata.ended_before_started",
          message: "execution #{metadata['execution_id']} ends before it starts"
        )
      end

      exp_ref_ids = metadata["harness"]["experience_refs"].map { |ref| "#{ref['kind']}:#{ref['id']}@#{ref['version']}" }
      problems.concat(duplicate_ids("experience ref", exp_ref_ids))
      problems.concat(scan_secrets(metadata, "execution metadata #{metadata['execution_id']}"))
      problems
    end

    # --------------------------------------------------------------- episodes

    def check_episode(episode, predictions: [], metadata: [])
      episode = normalize(episode)
      predictions = predictions.map { |prediction| normalize(prediction) }
      metadata = metadata.map { |record| normalize(record) }
      problems = []
      add = ->(code, message) { problems << Problem.new(code:, message:) }

      if episode["seal"]["digest"] != seal_digest(episode)
        add.call("episode.seal_mismatch", "episode #{episode['id']}@#{episode['provenance']['version']} does not match its seal")
      end

      check_duplicate_identifiers(episode, problems)

      steps = episode["timeline"].to_h { |step| [ step["id"], step ] }
      evidence = episode["evidence"].to_h { |item| [ item["id"], item ] }
      relations = episode["relations"].to_h { |relation| [ relation["id"], relation ] }
      regressions = episode["regressions"].to_h { |regression| [ regression["id"], regression ] }
      executions = episode["executions"].to_h { |execution| [ execution["execution_id"], execution ] }
      predictions_by_id = predictions.to_h { |prediction| [ prediction["id"], prediction ] }
      change_steps = episode["timeline"].select { |step| step["kind"] == "action" || step["kind"] == "repair" }
      first_change = change_steps.map { |step| parse_time(step["at"]) }.min

      check_chronology(episode, add)
      check_executions(episode, metadata, add)
      referenced_predictions = check_predictions(episode, predictions_by_id, executions, first_change, add)
      check_references(episode, steps, evidence, relations, regressions, executions, referenced_predictions, add)
      check_causal_evidence(episode, steps, evidence, add)
      check_lessons(episode, evidence, relations, add)
      check_consequence_chains(episode, problems)
      check_applied_experience(episode, metadata, executions, add)
      check_regressions(episode, add)
      check_verification(episode, evidence, executions, change_steps, add)

      problems.concat(scan_secrets(episode, "episode #{episode['id']}"))
      problems
    end

    class << self
      private

      def visit_for_secrets(value, pointer, label, problems)
        case value
        when String
          SECRET_PATTERNS.each do |name, pattern|
            next unless pattern.match?(value)

            location = pointer.empty? ? "/" : pointer
            problems << Problem.new(code: "secret.detected", message: "#{label}#{location} looks like a #{name}")
          end
        when Array
          value.each_with_index { |item, index| visit_for_secrets(item, "#{pointer}/#{index}", label, problems) }
        when Hash
          value.each do |key, member|
            key_str = key.to_s
            segment = pointer_segment(key_str)
            visit_for_secrets(key_str, "#{pointer}/#{segment}#key", label, problems)
            visit_for_secrets(member, "#{pointer}/#{segment}", label, problems)
          end
        end
      end


      def normalize(value)
        case value
        when Hash then value.each_with_object({}) { |(key, member), hash| hash[key.to_s] = normalize(member) }
        when Array then value.map { |item| normalize(item) }
        else value
        end
      end

      def duplicate_ids(label, ids)
        seen = Set.new
        dups = []
        ids.each do |id|
          if seen.include?(id)
            dups << id unless dups.include?(id)
          else
            seen.add(id)
          end
        end
        dups.map { |id| Problem.new(code: "ids.duplicate", message: "#{label} id #{id} is used more than once") }
      end

      def parse_time(iso)
        Time.iso8601(iso)
      end

      def same_tenant?(scope_a, scope_b)
        return false unless scope_a["enterprise_id"] == scope_b["enterprise_id"]

        %w[company_id company_key work_order_id].all? do |key|
          scope_a[key].nil? || scope_b[key].nil? || scope_a[key] == scope_b[key]
        end
      end

      def check_duplicate_identifiers(episode, problems)
        problems.concat(
          duplicate_ids("step", episode["timeline"].map { |item| item["id"] }),
          duplicate_ids("evidence", episode["evidence"].map { |item| item["id"] }),
          duplicate_ids("relation", episode["relations"].map { |item| item["id"] }),
          duplicate_ids("regression", episode["regressions"].map { |item| item["id"] }),
          duplicate_ids("lesson", episode["candidate_lessons"].map { |item| item["id"] }),
          duplicate_ids("assessment", episode["prediction_assessments"].map { |item| item["id"] }),
          duplicate_ids("agent", episode["agents"].map { |item| item["handle"] }),
          duplicate_ids("execution", episode["executions"].map { |item| item["execution_id"] })
        )
      end

      def check_chronology(episode, add)
        times = episode["timeline"].map { |step| parse_time(step["at"]) }
        if times.each_cons(2).any? { |previous_time, current_time| current_time < previous_time }
          add.call("timeline.out_of_order", "timeline steps are not in chronological order")
        end
        if times.any? && parse_time(episode["recorded_at"]) < times.max
          add.call("episode.recorded_before_last_step", "episode recorded_at precedes its last step")
        end
      end

      def check_executions(episode, metadata, add)
        episode["executions"].each do |ref|
          record = metadata.find { |item| item["execution_id"] == ref["execution_id"] }
          unless record
            add.call("metadata.not_found", "execution metadata #{ref['execution_id']} not provided")
            next
          end

          if Aeos::CanonicalJson.digest(record) != ref["metadata_digest"]
            add.call("metadata.digest_mismatch", "execution #{ref['execution_id']} metadata does not match its pinned digest")
          end
          if record["ended_at"].nil?
            add.call("metadata.unfinished", "execution #{ref['execution_id']} is referenced before it finished (ended_at null)")
          end
          if record["scope"]["agent_handle"] != ref["agent_handle"]
            add.call("metadata.agent_mismatch", "execution #{ref['execution_id']} belongs to #{record['scope']['agent_handle']}, not #{ref['agent_handle']}")
          end
          unless same_tenant?(record["scope"], episode["scope"])
            add.call("tenant.mismatch", "execution #{ref['execution_id']} metadata belongs to another tenant scope")
          end
        end
      end

      def check_predictions(episode, predictions_by_id, executions, first_change, add)
        referenced_predictions = {}

        episode["predictions"].each do |ref|
          prediction = predictions_by_id[ref["prediction_id"]]
          unless prediction
            add.call("prediction.not_found", "prediction #{ref['prediction_id']} not provided")
            next
          end

          referenced_predictions[ref["prediction_id"]] = prediction

          if ref["digest"] != prediction["seal"]["digest"] || ref["digest"] != seal_digest(prediction)
            add.call("prediction.digest_mismatch", "prediction #{ref['prediction_id']} does not match the referenced digest")
          end
          if ref["recorded_at"] != prediction["recorded_at"]
            add.call("prediction.recorded_at_mismatch", "prediction #{ref['prediction_id']} reference says #{ref['recorded_at']}, the record says #{prediction['recorded_at']}")
          end
          if !first_change.nil? && parse_time(prediction["recorded_at"]) >= first_change
            add.call("prediction.late", "prediction #{ref['prediction_id']} was recorded after the first change")
          end
          if !ref["received_at"].nil? && (parse_time(ref["received_at"]) < parse_time(prediction["recorded_at"]) || (!first_change.nil? && parse_time(ref["received_at"]) >= first_change))
            add.call("prediction.received_late", "prediction #{ref['prediction_id']} was received after the first change (or before it was recorded)")
          end
          unless executions.key?(prediction["scope"]["execution_id"])
            add.call("prediction.execution_not_in_episode", "prediction #{ref['prediction_id']} belongs to execution #{prediction['scope']['execution_id']}, which is not part of this episode")
          end
          unless same_tenant?(prediction["scope"], episode["scope"])
            add.call("tenant.mismatch", "prediction #{ref['prediction_id']} belongs to another tenant scope")
          end
          if (RISK_ORDER.index(prediction["risk_level"]) || -1) < (RISK_ORDER.index(episode["governing_risk"]) || -1)
            add.call("prediction.risk_below_governing", "prediction #{ref['prediction_id']} is #{prediction['risk_level']} risk but the work is #{episode['governing_risk']}")
          end
        end

        referenced_predictions
      end

      def resolves_qualified?(referenced_predictions, ref, kind)
        prediction_id, local_id = ref.split("#", 2)
        prediction = referenced_predictions[prediction_id]
        return false unless prediction

        list = kind == :pe ? prediction["predicted_effects"] : prediction["invariants_at_risk"]
        list.any? { |item| item["id"] == local_id }
      end

      def cite_evidence(evidence, owner, refs, add)
        refs.each do |id|
          add.call("reference.unknown_evidence", "#{owner} cites unknown evidence #{id}") unless evidence.key?(id)
        end
      end

      def check_references(episode, steps, evidence, relations, regressions, executions, referenced_predictions, add)
        episode["timeline"].each do |step|
          cite_evidence(evidence, step["id"], step["evidence_refs"], add)
          if !step["execution_id"].nil? && !executions.key?(step["execution_id"])
            add.call("reference.unknown_execution", "#{step['id']} names execution #{step['execution_id']}, which is not part of this episode")
          end
        end

        episode["evidence"].each do |item|
          if !item["produced_by"]["execution_id"].nil? && !executions.key?(item["produced_by"]["execution_id"])
            add.call("reference.unknown_execution", "#{item['id']} was produced by execution #{item['produced_by']['execution_id']}, which is not part of this episode")
          end
          if parse_time(item["captured_at"]) > parse_time(episode["recorded_at"])
            add.call("evidence.captured_after_recording", "#{item['id']} was captured after the episode was recorded")
          end
          if item["paired_runs"]
            revisions = item["paired_runs"].map { |run| run["revision"] }.uniq
            outcomes = item["paired_runs"].map { |run| run["exit_code"] == 0 }.uniq
            if revisions.size < 2 || outcomes.size < 2
              add.call("evidence.paired_runs_invalid", "#{item['id']} paired runs need distinct revisions with differing pass/fail outcomes")
            end
          end
        end

        episode["relations"].each do |relation|
          cite_evidence(evidence, relation["id"], relation["evidence_refs"], add)
          [ relation["from"], relation["to"] ].each do |node|
            case node["kind"]
            when "step"
              add.call("reference.unknown_step", "#{relation['id']} references unknown step #{node['ref']}") unless steps.key?(node["ref"])
            when "regression"
              add.call("reference.unknown_regression", "#{relation['id']} references unknown regression #{node['ref']}") unless regressions.key?(node["ref"])
            when "lesson"
              if episode["candidate_lessons"].none? { |lesson| lesson["id"] == node["ref"] }
                add.call("reference.unknown_relation", "#{relation['id']} references unknown lesson #{node['ref']}")
              end
            when "prediction"
              unless referenced_predictions.key?(node["ref"])
                add.call("reference.unknown_prediction_node", "#{relation['id']} references prediction #{node['ref']}, which the episode does not reference")
              end
            when "predicted_effect"
              unless resolves_qualified?(referenced_predictions, node["ref"], :pe)
                add.call("reference.unknown_prediction_node", "#{relation['id']} references unknown predicted effect #{node['ref']}")
              end
            when "invariant"
              unless resolves_qualified?(referenced_predictions, node["ref"], :inv)
                add.call("reference.unknown_prediction_node", "#{relation['id']} references unknown invariant #{node['ref']}")
              end
            end
          end
        end

        episode["regressions"].each do |regression|
          unless steps.key?(regression["detected_by"])
            add.call("reference.unknown_step", "#{regression['id']} detected by unknown step #{regression['detected_by']}")
          end
          regression["related_relations"].each do |id|
            add.call("reference.unknown_relation", "#{regression['id']} references unknown relation #{id}") unless relations.key?(id)
          end
        end

        episode["outcome"]["verification"].each do |verification|
          cite_evidence(evidence, verification["criterion_ref"], verification["evidence_refs"], add)
        end

        episode["prediction_assessments"].each do |assessment|
          cite_evidence(evidence, assessment["id"], assessment["evidence_refs"], add)
          if assessment["result"] != "unpredicted" && !resolves_qualified?(referenced_predictions, assessment["ref"], :pe)
            add.call("reference.unknown_prediction_node", "#{assessment['id']} assesses unknown predicted effect #{assessment['ref']}")
          end
          if assessment["result"] == "unpredicted" && !regressions.key?(assessment["ref"])
            add.call("reference.unknown_regression", "#{assessment['id']} marks unknown regression #{assessment['ref']} as unpredicted")
          end
          assessment["regression_refs"].each do |id|
            add.call("reference.unknown_regression", "#{assessment['id']} links unknown regression #{id}") unless regressions.key?(id)
          end
        end
      end

      def cited_evidence(evidence, relation)
        relation["evidence_refs"].filter_map { |id| evidence[id] }
      end

      def check_causal_evidence(episode, steps, evidence, add)
        episode["relations"].each do |relation|
          items = cited_evidence(evidence, relation)
          strong = relation["evidence_level"] == "supported" || relation["evidence_level"] == "refuted"

          if relation["type"] == "supported_cause_of" && items.none? { |item| STRONG_CAUSAL_EVIDENCE.include?(item["kind"]) }
            add.call("causal.weak_evidence", "#{relation['id']} claims a supported cause without reproduction, patch reversal, baseline comparison or before/after test evidence")
          end
          if relation["type"] == "depends_on" && relation["evidence_level"] == "supported" && items.none? { |item| item["kind"] == "dependency_analysis" && item["produced_by"]["type"] == "tool" }
            add.call("causal.weak_evidence", "#{relation['id']} claims a supported dependency without tool-produced dependency analysis")
          end
          if strong && relation["asserted_by"]["type"] == "agent" && items.none? { |item| item["produced_by"]["type"] == "tool" }
            add.call("causal.agent_assertion_without_tool_evidence", "#{relation['id']} is #{relation['evidence_level']} on an agent's word only (no tool-produced evidence)")
          end
          if strong && items.any? { |item| item["produced_by"]["type"] == "external" }
            add.call("causal.external_evidence", "#{relation['id']} relies on external content, which can never support or refute a causal claim")
          end

          next unless relation["from"]["kind"] == "step" && steps.key?(relation["from"]["ref"])

          implicated = parse_time(steps[relation["from"]["ref"]]["at"])
          items.each do |item|
            if STRONG_CAUSAL_EVIDENCE.include?(item["kind"]) && parse_time(item["captured_at"]) < implicated
              add.call("evidence.captured_before_step", "#{item['id']} was captured before #{relation['from']['ref']}, the step #{relation['id']} implicates")
            end
          end
        end
      end

      def check_lessons(episode, evidence, relations, add)
        episode["candidate_lessons"].each do |lesson|
          lesson["supporting_relations"].each do |id|
            add.call("reference.unknown_relation", "#{lesson['id']} references unknown relation #{id}") unless relations.key?(id)
          end
          cite_evidence(evidence, lesson["id"], lesson["evidence_refs"] || [], add)
          next unless lesson["evidence_level"] == "supported"

          qualifies = lesson["supporting_relations"].any? do |id|
            relation = relations[id]
            next false unless relation && relation["evidence_level"] == "supported"
            next true if relation["type"] == "supported_cause_of"

            relation["type"] == "prevented_by_test" && cited_evidence(evidence, relation).any? { |item| item["kind"] == "before_after_test" }
          end
          unless qualifies
            add.call("lesson.overstated", "#{lesson['id']} is labelled supported but no supporting relation is a supported cause or a test-backed prevention")
          end
        end
      end

      # Consequence chains (ADR-0031): every link's epistemic status needs its evidence.
      def check_consequence_chains(episode, problems)
        return unless episode.key?("consequence_chains") || episode["candidate_lessons"].any? { _1["consequence_chain"] }

        Aeos::ConsequenceChains.check(
          chains: episode["consequence_chains"] || [], evidence: episode["evidence"], steps: episode["timeline"],
          candidate_lessons: episode["candidate_lessons"]
        ).each { problems << Problem.new(code: _1.code, message: _1.message) }
      end

      # What the episode says its executions were given must equal what their
      # pinned metadata says (usefulness record, ADR-0019).
      def check_applied_experience(episode, metadata, executions, add)
        (episode["applied_experience"] || []).each do |applied|
          unless executions.key?(applied["execution_id"])
            add.call("reference.unknown_execution", "applied experience names execution #{applied['execution_id']}, which is not part of this episode")
            next
          end
          record = metadata.find { |item| item["execution_id"] == applied["execution_id"] }
          next unless record

          harness = record["harness"]
          supply = harness["context_supply"]
          matches = experience_ref_key(applied["refs"]) == experience_ref_key(harness["experience_refs"]) &&
            applied["memory_mode"] == harness["memory_mode"] &&
            applied["skip_experience"] == harness["skip_experience"] &&
            (supply.nil? || (
              supply["supplied_digest"] == applied["supplied_digest"] &&
              supply["context_packet"]["id"] == applied["context_packet"]["id"] &&
              supply["context_packet"]["digest"] == applied["context_packet"]["digest"]
            ))
          unless matches
            add.call("experience.applied_mismatch", "applied experience of execution #{applied['execution_id']} differs from its execution metadata")
          end
        end
      end

      def experience_ref_key(refs)
        refs.map { |ref| "#{ref['kind']}:#{ref['id']}@#{ref['version']}##{ref['digest']}/#{ref['disclosure_level']}" }.sort.join("|")
      end

      def check_regressions(episode, add)
        episode["regressions"].each do |regression|
          linked = episode["prediction_assessments"].any? do |assessment|
            (assessment["result"] == "unpredicted" && assessment["ref"] == regression["id"]) ||
              ((assessment["result"] == "materialized" || assessment["result"] == "partially_materialized") && assessment["regression_refs"].include?(regression["id"]))
          end
          unless linked
            add.call("assessment.regression_unaccounted", "#{regression['id']} is neither linked to a materialized predicted effect nor assessed as unpredicted")
          end

          if regression["status"] == "resolved" && episode["relations"].none? { |relation| relation["type"] == "resolved_by" && relation["from"]["kind"] == "regression" && relation["from"]["ref"] == regression["id"] }
            add.call("regression.resolved_without_resolution", "#{regression['id']} is resolved but no resolved_by relation says how")
          end
        end
      end

      def check_verification(episode, evidence, executions, change_steps, add)
        outcome = episode["outcome"]
        if outcome["status"] == "accepted"
          if episode["regressions"].any? { |regression| regression["status"] == "open" }
            add.call("outcome.open_regressions", "accepted outcome with open regressions")
          end
          if outcome["verification"].any? { |verification| verification["result"] != "pass" }
            add.call("verification.failed_criteria_accepted", "accepted outcome with failing or unverified criteria")
          end
        end

        unless outcome["verified_by"].nil?
          verifier = outcome["verified_by"]
          if episode["agents"].none? { |agent| agent["handle"] == verifier && agent["participation"] == "reviewer" }
            add.call("verification.verifier_not_reviewer", "#{verifier} is not listed as a reviewer of this episode")
          end

          authoring_executions = change_steps.filter_map { |step| step["execution_id"] }.to_set
          authored_by = (
            change_steps.map { |step| step["actor"] } +
            authoring_executions.filter_map { |id| executions.dig(id, "agent_handle") }
          ).to_set
          if authored_by.include?(verifier)
            add.call("verification.self_verified", "#{verifier} verified changes they made")
          end

          verifier_executions = episode["executions"]
            .select { |execution| execution["agent_handle"] == verifier && !authoring_executions.include?(execution["execution_id"]) }
            .map { |execution| execution["execution_id"] }
            .to_set

          outcome["verification"].select { |verification| verification["result"] == "pass" }.each do |verification|
            own = verification["evidence_refs"].any? do |id|
              item = evidence[id]
              item && item["produced_by"]["type"] == "tool" && verifier_executions.include?(item["produced_by"]["execution_id"])
            end
            unless own
              add.call("verification.pass_without_verifier_evidence", "#{verification['criterion_ref']} passes without tool evidence produced by the verifier's own execution")
            end
          end
        end

        criteria = episode["problem"]["requirement_refs"].select { |ref| ref.start_with?("AC-") }
        criteria.each do |criterion|
          results = outcome["verification"].count { |verification| verification["criterion_ref"] == criterion }
          if outcome["status"] == "accepted" && results != 1
            add.call("verification.missing_result", "#{criterion} has #{results} verification results (expected exactly one)")
          end
        end
      end
    end
  end
end
