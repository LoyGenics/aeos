module Experience
  # Evidence-gated lesson lifecycle (ADR-0012 §8, ADR-0020).
  #
  #   L0 raw → L1 insight (revise) ; candidate → evaluated → verified
  #   verified → promoted (L2/L3, released registry version) → monitored
  #   any → deprecated → retired ; candidate/evaluated → rejected
  #   rollback appends a version restoring an earlier verified/promoted one
  #
  # Every decision is made by Aeos::LessonGates on facts built by
  # Experience::LessonEvidence from persisted records; submitted metadata is
  # never evidence. Content changes append Experience::LessonVersion documents,
  # every change appends an Experience::LessonEvent and an audit event, and
  # nothing is deleted.
  module LessonManager
    class Error < StandardError
      attr_reader :problems

      def initialize(message, problems: [])
        @problems = problems
        super(message)
      end
    end

    CONTENT_FIELDS = %w[title mechanism evidence_level distillation_level applicability limitations recommendation].freeze
    DOCUMENT_SCHEMA = "experience/experience-lesson-version.v1.schema.json".freeze

    module_function

    # ---------------------------------------------------------------- create

    def create!(enterprise:, attributes:, principal:, company: nil)
      attrs = attributes.deep_stringify_keys
      reject_secrets!(attrs, "lesson #{attrs['key']}")
      if attrs["evaluation_evidence"].present?
        raise Error, "evaluation evidence is never submitted with a lesson: record a held-out evaluation of recorded episodes (transition to evaluated with held_out_episode_ids)"
      end
      if attrs["version"].present? && attrs["version"].to_i != 1
        raise Error, "a new lesson starts at version 1; later versions are appended by revise, promotion or rollback"
      end
      unless %w[L0 L1].include?(attrs["distillation_level"].to_s)
        raise Error, "new lessons start at L0 or L1; L2/L3 are reached only by promotion through a released registry version"
      end

      source_ids = (Array(attrs["source_episode_ids"]) + [ attrs["source_episode_id"] ]).compact_blank.map(&:to_s).uniq
      sources = Episode.where(enterprise:, id: source_ids.grep(LessonEvidence::UUID_FORMAT)).order(:recorded_at).to_a
      missing = source_ids - sources.map(&:id)
      raise Error, "source episode(s) #{missing.join(', ')} are not recorded episodes of this enterprise" if missing.any?

      # ADR-0040: distilling is reuse; an episode past its retention date is kept, never reused.
      expired = sources.select(&:retention_expired?)
      raise Error, "source episode(s) #{expired.map(&:id).join(', ')} are past their retention date and are not reused" if expired.any?

      resolved_company = company || sources.first&.company
      if resolved_company && sources.any? { _1.company_id != resolved_company.id }
        raise Error, "every source episode must belong to the lesson's company"
      end
      origins = sources.map(&:data_origin).uniq
      raise Error, "source episodes mix production and research data" if origins.size > 1

      data_origin = origins.first || attrs["data_origin"].presence || "production"
      if attrs["data_origin"].present? && attrs["data_origin"] != data_origin
        raise Error, "data_origin must match the source episodes (#{data_origin})"
      end
      raise Error, "data_origin must be production or research (synthetic_fixture is never distilled)" unless Lesson::DATA_ORIGINS.include?(data_origin)
      if Lesson.where(enterprise:, key: attrs["key"]).where.not(status: "retired").exists?
        raise Error, "lesson #{attrs['key']} already exists; new content is appended with revise"
      end
      check_consequence_claim!(attrs["applicability"], sources)

      actor = Governance::Actor.for_principal(principal)
      now = Time.current.utc.change(usec: 0)
      Lesson.transaction do
        lesson = Lesson.new(
          id: SecureRandom.uuid_v7, enterprise:, company: resolved_company, source_episode: sources.first,
          key: attrs["key"], version: 1, status: "candidate", data_origin:, author_principal: principal, evaluation_evidence: {}
        )
        assign_content(lesson, attrs)
        document = build_document(lesson, sources:, registry_version: nil, change: { "kind" => "created", "supersedes_version" => nil, "rolled_back_to_version" => nil })
        lesson.digest = digest_of(document)
        lesson.save!
        sources.each { LessonSource.create!(enterprise:, lesson:, episode: _1, created_at: now) }
        LessonVersion.create!(enterprise:, lesson:, version: 1, distillation_level: lesson.distillation_level, change_kind: "created",
                              created_by_principal: principal, digest: lesson.digest, document:, created_at: now)
        LessonEvent.record!(lesson:, event_type: "created", actor:, occurred_at: now, to_status: "candidate",
                            data: { "version" => 1, "digest" => lesson.digest, "source_episode_ids" => sources.map(&:id) })
        audit!(lesson, "experience.lesson_created", actor, now, version: 1, digest: lesson.digest, distillation_level: lesson.distillation_level)
        detect_contradictions!(lesson, actor, now)
        lesson
      end
    end

    # ------------------------------------------------------------ transition

    def transition!(lesson:, to_status:, principal:, held_out_episode_ids: nil, registry_ref: nil, target_level: nil, reason: nil, evaluation_evidence: nil,
                    promoted_registry_item_key: nil, review_after_days: nil)
      target = to_status.to_s
      if evaluation_evidence.present? && held_out_episode_ids.nil?
        raise Error, "claimed evaluation metadata (held-out counts, digests) is not evidence: pass held_out_episode_ids of recorded episodes from other Work Orders"
      end
      if promoted_registry_item_key.present? && registry_ref.nil?
        raise Error, "a registry key alone is not a registry change: pass registry_ref with item_type, key, version and digest of a released registry version"
      end

      actor = Governance::Actor.for_principal(principal)
      now = Time.current.utc.change(usec: 0)
      # Contradictions found on the way to verification or promotion stay
      # recorded even when the gate then refuses.
      Lesson.transaction { detect_contradictions!(lesson.lock!, actor, now) } if %w[verified promoted].include?(target)

      Lesson.transaction do
        lesson.lock!
        case target
        when "evaluated" then evaluate!(lesson, principal, actor, held_out_episode_ids, now)
        when "verified" then verify!(lesson, principal, actor, now, review_after_days)
        when "promoted" then promote!(lesson, principal, actor, registry_ref, target_level, reason, now)
        else
          ensure_transition!(lesson, target)
          change_status!(lesson, target, actor, now, reason:)
        end
        lesson
      end
    end

    def evaluate!(lesson, principal, actor, held_out_episode_ids, now)
      ensure_transition!(lesson, "evaluated")
      unless held_out_episode_ids.is_a?(Array)
        raise Error, "held_out_episode_ids (recorded episodes from other Work Orders) are required to evaluate a lesson"
      end

      result = Aeos::LessonGates.check_held_out_evaluation(
        "lesson" => LessonEvidence.lesson_source_facts(lesson),
        "evaluator" => LessonEvidence.principal_facts(principal),
        "cases" => LessonEvidence.held_out_cases(lesson, held_out_episode_ids)
      )
      raise gate_error("held-out evaluation rejected", result["problems"]) if result["problems"].any?

      learning_cost = Aeos::LessonGates.summarize_usage(LessonEvidence.learning_cost_entries(lesson, result["cases"]))
      outcome_codes = result["outcome_problems"].map(&:code)
      report = {
        "lesson_id" => lesson.id, "lesson_version" => lesson.version, "lesson_digest" => lesson.digest,
        "evaluator_principal_id" => principal.id, "data_origin" => lesson.data_origin, "cases" => result["cases"],
        "passed" => result["passed"], "case_count" => result["case_count"], "passed_case_count" => result["passed_case_count"],
        "regression_count" => result["regression_count"], "applied_case_count" => result["applied_case_count"],
        "outcome_problems" => outcome_codes, "learning_cost" => learning_cost, "evaluated_at" => now.iso8601
      }
      evaluation = LessonEvaluation.create!(
        enterprise_id: lesson.enterprise_id, lesson:, lesson_version: lesson.version, lesson_digest: lesson.digest,
        evaluator_principal: principal, data_origin: lesson.data_origin, passed: result["passed"],
        case_count: result["case_count"], passed_case_count: result["passed_case_count"],
        regression_count: result["regression_count"], applied_case_count: result["applied_case_count"],
        outcome_problems: outcome_codes, learning_cost:, digest: Aeos::CanonicalJson.digest(report), evaluated_at: now, created_at: now
      )
      result["cases"].each do |kase|
        LessonEvaluationCase.create!(
          enterprise_id: lesson.enterprise_id, evaluation:, episode_id: kase["ref"], work_order_id: kase["work_order_id"],
          result: kase["result"], failure_codes: kase["failure_codes"], regression_count: kase["regression_count"],
          lesson_applied: kase["lesson_applied"], created_at: now
        )
      end

      from_status = lesson.status
      lesson.update!(status: "evaluated")
      LessonEvent.record!(lesson:, event_type: "evaluated", actor:, occurred_at: now, from_status:, to_status: "evaluated",
                          data: { "evaluation_id" => evaluation.id, "passed" => evaluation.passed, "case_count" => evaluation.case_count,
                                  "passed_case_count" => evaluation.passed_case_count, "regression_count" => evaluation.regression_count,
                                  "outcome_problems" => outcome_codes })
      audit!(lesson, "experience.lesson_evaluated", actor, now, evaluation_id: evaluation.id, passed: evaluation.passed, digest: evaluation.digest)
    end

    def verify!(lesson, principal, actor, now, review_after_days = nil)
      review_by = review_date(now, review_after_days)
      evaluation = lesson.latest_evaluation
      problems = Aeos::LessonGates.check_verification(
        "lesson" => {
          "status" => lesson.status, "distillation_level" => lesson.distillation_level, "version" => lesson.version,
          "author_principal_id" => lesson.author_principal_id,
          "content_author_principal_ids" => lesson.content_author_principal_ids,
          "has_recommendation" => Aeos::LessonGates.normalized_recommendation(lesson.recommendation).present?,
          "open_contradiction_count" => lesson.open_contradiction_count
        },
        "verifier" => LessonEvidence.principal_facts(principal),
        "evaluation" => evaluation && { "lesson_version" => evaluation.lesson_version, "passed" => evaluation.passed }
      )
      raise gate_error("verification rejected", problems) if problems.any?

      lesson.update!(verified_by_principal: principal, verified_at: now, review_by:)
      change_status!(lesson, "verified", actor, now, reason: "independent_verification_passed",
                     data: { "evaluation_id" => evaluation.id, "review_by" => review_by.iso8601 })
    end

    # Verified knowledge is reviewed again by a bounded date (ADR-0031): default
    # REVIEW_DEFAULT_DAYS, at most REVIEW_MAX_DAYS.
    def review_date(now, days)
      days = Aeos::LessonGates::REVIEW_DEFAULT_DAYS if days.nil?
      unless days.is_a?(Integer) && days.between?(1, Aeos::LessonGates::REVIEW_MAX_DAYS)
        raise Error.new("review_after_days must be an integer from 1 to #{Aeos::LessonGates::REVIEW_MAX_DAYS}", problems: [ "verification.review_period_invalid" ])
      end

      now + days.days
    end

    def promote!(lesson, principal, actor, registry_ref, target_level, reason, now)
      # Past its review date the lesson is stale at read (ADR-0031) even before the sweep
      # records it; promotion would exempt it from review dates for good (QA3-L1).
      if lesson.stale?(now:)
        raise Error.new("lesson #{lesson.key} is past its review date; a person must re-evaluate and re-verify it before promotion",
                        problems: [ "promotion.lesson_stale" ])
      end
      ref = registry_ref.is_a?(Hash) ? registry_ref.deep_stringify_keys.slice("item_type", "key", "version", "digest") : nil
      resolved = LessonEvidence.registry_resolution(lesson.enterprise_id, ref)
      target = target_level.presence || Aeos::LessonGates.default_target_level(lesson.distillation_level)
      problems = Aeos::LessonGates.check_registry_promotion(
        "lesson" => {
          "status" => lesson.status, "distillation_level" => lesson.distillation_level, "author_principal_id" => lesson.author_principal_id,
          "content_author_principal_ids" => lesson.content_author_principal_ids,
          "open_contradiction_count" => lesson.open_contradiction_count, "registry_item_version_id" => lesson.registry_item_version_id
        },
        "promoter" => LessonEvidence.principal_facts(principal),
        "target_level" => target,
        "registry_ref" => ref,
        "resolved" => resolved
      )
      raise gate_error("promotion rejected", problems) if problems.any?

      registry_version = Standards::RegistryItemVersion.includes(:registry_item).find_by!(enterprise_id: lesson.enterprise_id, id: resolved["id"])
      lesson.promoted_registry_item_key = registry_version.registry_item.key
      append_version!(lesson, change_kind: "promoted", status: "promoted", principal:, actor:, now:, level: target, registry_version:,
                              reason: reason.presence || "registry #{resolved['item_type']} #{resolved['key']}@#{resolved['version']}")
    end

    # --------------------------------------------------------------- versions

    # Appends an L0/L1 content version (e.g. distilling a raw L0 trace into an
    # L1 insight, or adding a recommendation). The new version starts over as
    # `candidate`: an evaluation of earlier content never verifies new content.
    def revise!(lesson:, attributes:, principal:, reason: nil)
      attrs = attributes.deep_stringify_keys.slice(*CONTENT_FIELDS)
      raise Error, "nothing to revise: send at least one of #{CONTENT_FIELDS.join(', ')}" if attrs.empty?

      reject_secrets!(attrs, "lesson #{lesson.key} revision")
      check_consequence_claim!(attrs["applicability"], lesson.source_episodes.to_a) if attrs.key?("applicability")
      actor = Governance::Actor.for_principal(principal)
      now = Time.current.utc.change(usec: 0)
      Lesson.transaction do
        lesson.lock!
        raise Error, "a retired lesson cannot be revised" if lesson.status_retired?
        if %w[L2 L3].include?(lesson.distillation_level)
          raise Error, "L2/L3 lesson content changes only through a released registry version (promote) or a rollback"
        end

        level = attrs["distillation_level"] || lesson.distillation_level
        unless %w[L0 L1].include?(level) && Lesson::DISTILLATION_LEVELS.index(level) >= Lesson::DISTILLATION_LEVELS.index(lesson.distillation_level)
          raise Error, "a revision keeps or raises the level within L0–L1 (#{lesson.distillation_level} → #{level}); L2/L3 need a released registry version"
        end

        resolve_open_contradictions!(lesson, "superseded_by_revision", actor, now, own_only: true)
        lesson.assign_attributes(verified_by_principal: nil, verified_at: nil, review_by: nil)
        append_version!(lesson, change_kind: "revised", status: "candidate", principal:, actor:, now:, level:, registry_version: nil,
                                content: attrs, reason: reason.presence || "revised")
        detect_contradictions!(lesson, actor, now)
        lesson
      end
    end

    # Restores the content of an earlier verified or promoted version as a new
    # version. History is never rewritten; only an independent person (not the
    # lesson's author, ADR-0020 §3) may roll back.
    def rollback!(lesson:, to_version:, principal:, reason:)
      raise Error.new("only a person can roll back a lesson", problems: [ "rollback.not_human" ]) unless principal.human?
      raise Error, "a rollback needs a reason" if reason.blank?

      actor = Governance::Actor.for_principal(principal)
      now = Time.current.utc.change(usec: 0)
      Lesson.transaction do
        lesson.lock!
        if lesson.content_author_principal_ids.include?(principal.id) || lesson.content_author_principal_ids(at_version: to_version.to_i).include?(principal.id)
          raise Error.new("a content author of lesson #{lesson.key} cannot roll it back; an independent person must", problems: [ "rollback.is_author" ])
        end
        raise Error, "a retired lesson cannot be rolled back" if lesson.status_retired?

        target = lesson.versions.find_by(version: to_version.to_i)
        raise Error, "lesson #{lesson.key} has no earlier version #{to_version}" if target.nil? || target.version >= lesson.version

        verified = lesson.evaluations.exists?(lesson_version: target.version, passed: true) &&
                   lesson.events.exists?(lesson_version: target.version, to_status: "verified")
        raise Error, "version #{target.version} was never verified or promoted, so it cannot be restored" unless verified || target.registry_item_version_id
        if target.registry_item_version&.registry_item&.retired_at
          raise Error, "version #{target.version} is carried by a retired registry item"
        end

        restored_status = target.registry_item_version_id ? "promoted" : "verified"
        # Restored verified content keeps the review date its verification set. A rollback
        # never renews it: content past that date needs a fresh held-out evaluation (QA3-L2).
        lesson.review_by = restored_review_by!(lesson, target, now) if restored_status == "verified"
        append_version!(lesson, change_kind: "rolled_back", status: restored_status,
                                principal:, actor:, now:, level: target.distillation_level, registry_version: target.registry_item_version,
                                content: content_from_document(target.document), rolled_back_to: target.version, reason:)
        lesson.update!(promoted_registry_item_key: target.registry_item_version&.registry_item&.key)
        detect_contradictions!(lesson, actor, now)
        lesson
      end
    end

    # ------------------------------------------------------------- monitoring

    # Records the outcome of a completed run that pinned this lesson; whether it
    # regressed is read from the recorded episode. Two consecutive regressions,
    # or a rate above 1/4 over at least 3 outcomes of the current version,
    # deprecate the lesson. Late outcomes stay with the version they pinned.
    def record_outcome!(lesson:, agent_run_id:, episode_id:, principal:)
      actor = Governance::Actor.for_principal(principal)
      now = Time.current.utc.change(usec: 0)
      Lesson.transaction do
        lesson.lock!
        facts, run, episode = LessonEvidence.outcome_facts(lesson, agent_run_id:, episode_id:)
        problems = Aeos::LessonGates.check_outcome_observation(facts)
        raise gate_error("outcome rejected", problems) if problems.any?

        versions = lesson.versions.index_by(&:version)
        pin = LessonEvidence.experience_refs(run).find { _1["kind"] == "lesson" && _1["id"] == lesson.id && versions[_1["version"]]&.digest == _1["digest"] }
        pinned_version = pin.fetch("version")
        current = pinned_version == lesson.version
        change_status!(lesson, "monitored", actor, now, reason: "auto_enter_monitoring") if current && %w[verified promoted].include?(lesson.status)
        regression_count = Array(episode.payload["regressions"]).size
        prior_regressions = lesson.outcomes.where(pinned_version:).order(:id).pluck(:regressed)
        decision = Aeos::LessonGates.monitor_decision(prior_regressions + [ regression_count.positive? ])
        deprecate = current && decision["flagged"] && (lesson.retrievable? || lesson.status_stale?)
        attribution = outcome_attribution(versions.fetch(pinned_version), pin, run, episode, regression_count)
        outcome = LessonOutcome.create!(
          enterprise_id: lesson.enterprise_id, lesson:, pinned_version:, pinned_digest: pin["digest"], attribution:, agent_run: run, episode:,
          regressed: regression_count.positive?, regression_count:, action: deprecate ? "deprecated" : "none",
          recorded_by_principal: principal, observed_at: now, created_at: now
        )
        LessonEvent.record!(lesson:, event_type: "outcome_recorded", actor:, occurred_at: now,
                            data: { "outcome_id" => outcome.id, "agent_run_id" => run.id, "episode_id" => episode.id, "pinned_version" => pinned_version,
                                    "pinned_digest" => pin["digest"], "regressed" => outcome.regressed, "association" => attribution["association"],
                                    "decision" => decision })
        change_status!(lesson, "deprecated", actor, now, reason: decision["reason"], data: { "outcome_id" => outcome.id }) if deprecate
        audit!(lesson, "experience.lesson_outcome_recorded", actor, now, outcome_id: outcome.id, regressed: outcome.regressed, action: outcome.action)
        [ lesson, outcome, decision ]
      end
    end

    # What the run received and what was observed afterwards, from records only
    # (ADR-0031): the exact pinned version and digest, the supplied context recorded
    # in the run's metadata, the applicability evaluation of the version's consequence
    # claim against the episode, and an association label that is never causal.
    def outcome_attribution(version, pin, run, episode, regression_count)
      claim = version.document.dig("applicability", "consequence_chain")
      applicability = Aeos::ConsequenceChains.evaluate_applicability(claim, episode.payload)
      association = Aeos::ConsequenceChains.outcome_association(regression_count:, outcome_status: episode.outcome_status, applicability:)
      supply = LessonEvidence.context_supply(run)
      {
        "lesson_version" => version.version,
        "lesson_digest" => version.digest,
        "disclosure_level" => pin["disclosure_level"],
        "context_packet" => supply&.dig("context_packet"),
        "supplied_digest" => supply&.dig("supplied_digest"),
        "episode_digest" => episode.digest,
        "outcome_status" => episode.outcome_status,
        "consequence" => applicability
      }.merge(association)
    end

    # ---------------------------------------------------------- review dates

    # Records `stale` for a lesson past its review date (or without one) that still
    # reaches agents (ADR-0031). Retrieval already excludes it at read; the status
    # makes it visible for a person to re-verify (stale → evaluated → verified) or retire.
    def mark_stale!(lesson:, actor:, now:, context: {})
      Lesson.transaction do
        lesson.lock!
        decision = lesson.review_decision(now:)
        next false unless decision["stale"] && !lesson.status_stale?

        ensure_transition!(lesson, "stale")
        change_status!(lesson, "stale", actor, now, reason: decision["reason"],
                       data: { "review_by" => lesson.review_by&.utc&.iso8601 }.merge(context.to_h.stringify_keys))
        true
      end
    end

    # ---------------------------------------------------------- contradictions

    def resolve_contradiction!(contradiction:, principal:, note:)
      actor = Governance::Actor.for_principal(principal)
      now = Time.current.utc.change(usec: 0)
      LessonContradiction.transaction do
        lessons = Lesson.where(enterprise_id: contradiction.enterprise_id, id: [ contradiction.lesson_id, contradiction.conflicting_lesson_id ]).order(:id).lock.to_a
        contradiction.lock!
        problems = []
        problems << "contradiction.not_human" unless principal.human?
        problems << "contradiction.is_author" if lessons.any? { _1.content_author_principal_ids.include?(principal.id) }
        problems << "contradiction.note_required" if note.to_s.strip.empty?
        problems << "contradiction.not_open" unless contradiction.status_open?
        raise Error.new("contradiction resolution rejected: #{problems.join(', ')}", problems:) if problems.any?

        contradiction.resolve!(resolution: "not_conflicting", at: now, principal_id: principal.id, note: note.to_s.strip)
        lessons.each do |lesson|
          LessonEvent.record!(lesson:, event_type: "contradiction_resolved", actor:, occurred_at: now, reason: contradiction.note,
                              data: { "contradiction_id" => contradiction.id, "resolution" => "not_conflicting" })
        end
        audit!(contradiction.lesson, "experience.lesson_contradiction_resolved", actor, now, contradiction_id: contradiction.id)
        contradiction
      end
    end

    def detect_contradictions!(lesson, actor, now)
      others = Lesson.where(enterprise_id: lesson.enterprise_id, status: Aeos::LessonGates::RETRIEVABLE_STATUSES).where.not(id: lesson.id)
      ids = Aeos::LessonGates.detect_contradictions(
        "lesson" => LessonEvidence.contradiction_facts(lesson),
        "others" => others.map { LessonEvidence.contradiction_facts(_1) }
      )
      ids.each do |other_id|
        next if LessonContradiction.exists?(lesson_id: lesson.id, conflicting_lesson_id: other_id, lesson_version: lesson.version)

        contradiction = LessonContradiction.create!(enterprise_id: lesson.enterprise_id, lesson:, conflicting_lesson_id: other_id,
                                                    lesson_version: lesson.version, status: "open", detected_at: now)
        LessonEvent.record!(lesson:, event_type: "contradiction_flagged", actor:, occurred_at: now,
                            data: { "contradiction_id" => contradiction.id, "conflicting_lesson_id" => other_id })
      end
    end

    # ---------------------------------------------------------------- helpers

    def restored_review_by!(lesson, target, now)
      event = lesson.events.where(lesson_version: target.version, to_status: "verified").order(:occurred_at, :id).last
      raw = event&.data&.dig("review_by")
      review_by = begin
        Time.iso8601(raw) if raw.present?
      rescue ArgumentError
        nil
      end
      return review_by if review_by && review_by > now

      raise Error.new("version #{target.version} of lesson #{lesson.key} is past its review date; it needs a fresh held-out evaluation, not a rollback",
                      problems: [ "rollback.review_overdue" ])
    end

    def ensure_transition!(lesson, target)
      return if Aeos::LessonGates.transition_allowed?(lesson.status, target)

      raise Error, "lesson transition '#{lesson.status}' -> '#{target}' is not permitted"
    end

    def change_status!(lesson, target, actor, now, reason: nil, data: {})
      from_status = lesson.status
      lesson.update!(status: target)
      LessonEvent.record!(lesson:, event_type: "transitioned", actor:, occurred_at: now, from_status:, to_status: target, reason:, data:)
      audit!(lesson, "experience.lesson_transitioned", actor, now, from_status:, to_status: target, version: lesson.version)
      resolve_open_contradictions!(lesson, "counterpart_inactive", actor, now) if lesson.inactive?
    end

    def append_version!(lesson, change_kind:, status:, principal:, actor:, now:, level:, registry_version:, reason:, content: nil, rolled_back_to: nil)
      from_status = lesson.status
      previous = lesson.version
      assign_content(lesson, content) if content
      lesson.assign_attributes(distillation_level: level, registry_item_version: registry_version, version: previous + 1, status:)
      change = { "kind" => change_kind, "supersedes_version" => previous, "rolled_back_to_version" => rolled_back_to }
      document = build_document(lesson, sources: lesson.source_episodes.to_a, registry_version:, change:)
      lesson.digest = digest_of(document)
      lesson.save!
      LessonVersion.create!(enterprise_id: lesson.enterprise_id, lesson:, version: lesson.version, distillation_level: level,
                            change_kind:, rolled_back_to_version: rolled_back_to, registry_item_version: registry_version,
                            created_by_principal: principal, digest: lesson.digest, document:, created_at: now)
      LessonEvent.record!(lesson:, event_type: change_kind, actor:, occurred_at: now, from_status:, to_status: status, reason:,
                          data: { "version" => lesson.version, "digest" => lesson.digest, "supersedes_version" => previous,
                                  "rolled_back_to_version" => rolled_back_to, "registry_item_version_id" => registry_version&.id })
      audit!(lesson, "experience.lesson_#{change_kind}", actor, now, version: lesson.version, digest: lesson.digest, from_status:, to_status: status)
      resolve_open_contradictions!(lesson, "counterpart_inactive", actor, now) if lesson.inactive?
    end

    def resolve_open_contradictions!(lesson, resolution, actor, now, own_only: false)
      scope = own_only ? LessonContradiction.where(lesson_id: lesson.id) : lesson.contradictions
      scope.status_open.find_each do |contradiction|
        contradiction.resolve!(resolution:, at: now, principal_id: actor.principal_id)
        LessonEvent.record!(lesson:, event_type: "contradiction_resolved", actor:, occurred_at: now,
                            data: { "contradiction_id" => contradiction.id, "resolution" => resolution })
      end
    end

    def assign_content(lesson, attrs)
      lesson.title = attrs["title"] if attrs.key?("title")
      lesson.mechanism = attrs["mechanism"] if attrs.key?("mechanism")
      lesson.evidence_level = attrs["evidence_level"] if attrs.key?("evidence_level")
      lesson.distillation_level = attrs["distillation_level"] if attrs.key?("distillation_level")
      lesson.applicability = normalized_applicability(attrs["applicability"]) if attrs.key?("applicability") || lesson.applicability.blank?
      lesson.limitations = Array(attrs["limitations"]) if attrs.key?("limitations")
      lesson.recommendation = attrs["recommendation"].is_a?(Hash) ? attrs["recommendation"].slice("action", "subject") : nil if attrs.key?("recommendation")
    end

    def normalized_applicability(value)
      applicability = value.is_a?(Hash) ? value.deep_stringify_keys : {}
      technologies = Array(applicability["technologies"]).filter_map do |entry|
        if entry.is_a?(Hash)
          { "name" => entry["name"], "range" => entry["range"] }
        elsif entry.present?
          { "name" => entry.to_s, "range" => nil }
        end
      end
      applicability.merge(
        "technologies" => technologies,
        "conditions" => Array(applicability["conditions"]),
        "not_applicable_when" => Array(applicability["not_applicable_when"])
      )
    end

    def content_from_document(document)
      {
        "title" => document["title"], "mechanism" => document["mechanism"], "evidence_level" => document["evidence_level"],
        "applicability" => document["applicability"], "limitations" => document["limitations"], "recommendation" => document["recommendation"]
      }
    end

    # The verbatim, contract-validated aeos.experience-lesson-version/v1 document.
    def build_document(lesson, sources:, registry_version:, change:)
      Aeos::Contracts.validate!(DOCUMENT_SCHEMA, {
        "schema" => "aeos.experience-lesson-version/v1",
        "lesson_id" => lesson.id,
        "enterprise_id" => lesson.enterprise_id,
        "company_id" => lesson.company_id,
        "key" => lesson.key,
        "version" => lesson.version,
        "distillation_level" => lesson.distillation_level,
        "evidence_level" => lesson.evidence_level,
        "data_origin" => lesson.data_origin,
        "title" => lesson.title,
        "mechanism" => lesson.mechanism,
        "applicability" => lesson.applicability,
        "limitations" => lesson.limitations,
        "recommendation" => lesson.recommendation,
        "source_episodes" => sources.sort_by(&:id).map { { "id" => _1.id, "digest" => _1.digest } },
        "registry_ref" => registry_version && {
          "registry_item_version_id" => registry_version.id,
          "item_type" => registry_version.registry_item.item_type,
          "key" => registry_version.registry_item.key,
          "version" => registry_version.version,
          "digest" => registry_version.digest
        },
        "change" => change
      })
    end

    def digest_of(document)
      Aeos::CanonicalJson.digest(document)
    rescue ArgumentError => e
      raise Error, "lesson content cannot be sealed: #{e.message} (use integers or strings, never fractional numbers)"
    end

    def gate_error(context, problems)
      Error.new("#{context}: #{problems.map(&:message).join('; ')}", problems: problems.map(&:code).uniq)
    end

    # A consequence claim (applicability.consequence_chain, ADR-0031) must name a chain
    # of one of the lesson's recorded source episodes and never claim a stronger
    # epistemic status than the links it cites: the same rule the episode recorder
    # applies to candidates (Aeos::ConsequenceChains), so a revision cannot upgrade it.
    def check_consequence_claim!(applicability, sources)
      claim = applicability.is_a?(Hash) ? applicability.deep_stringify_keys["consequence_chain"] : nil
      return if claim.nil?
      raise Error.new("applicability.consequence_chain must be an object", problems: [ "chain.unknown_reference" ]) unless claim.is_a?(Hash)

      record_id, chain_id = claim["chain_ref"].to_s.split("#", 2)
      episode = sources.find { _1.id == record_id }
      unless episode && chain_id
        raise Error.new("consequence claim #{claim['chain_ref']} does not name a chain of a source episode of this lesson", problems: [ "chain.unknown_reference" ])
      end

      problems = Aeos::ConsequenceChains.check(
        chains: Array(episode.payload["consequence_chains"]).select { _1["id"] == chain_id }, evidence: episode.payload["evidence"],
        steps: episode.payload["timeline"], candidate_lessons: [ { "id" => "lesson", "consequence_chain" => claim.merge("chain_ref" => chain_id) } ]
      )
      raise Error.new("consequence claim rejected: #{problems.map(&:message).join('; ')}", problems: problems.map(&:code).uniq) if problems.any?
    end

    def reject_secrets!(attrs, label)
      problems = Aeos::ExperienceInvariants.scan_secrets(attrs, label)
      raise Error, "lesson content rejected: #{problems.first.message}" if problems.any?
    end

    def audit!(lesson, action, actor, now, **data)
      Governance::AuditEvent.record!(enterprise: lesson.enterprise, action:, actor:, subject: lesson, subject_key: lesson.key, data:, occurred_at: now)
    end
  end
end
