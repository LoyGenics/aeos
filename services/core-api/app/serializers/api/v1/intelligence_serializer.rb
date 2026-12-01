module Api
  module V1
    # JSON serializers for Experience Episodes & Lessons, Organizational
    # Evolution Proposals, and Research Experiments.
    module IntelligenceSerializer
      module_function

      def episode(ep, today: ::Experience::Episode.today)
        {
          id: ep.id,
          episode_id: ep.episode_id,
          version: ep.version,
          company_id: ep.company_id,
          work_order_id: ep.work_order_id,
          data_origin: ep.data_origin,
          governing_risk: ep.governing_risk,
          outcome_status: ep.outcome_status,
          visibility: ep.visibility,
          classification: ep.classification,
          digest: ep.digest,
          recorded_at: ep.recorded_at.utc.iso8601,
          data_rights: episode_data_rights(ep, today:),
          payload: ep.payload
        }
      end

      # Retention evaluated at read and the recorded rights (ADR-0040).
      def episode_data_rights(ep, today:)
        rights = ep.rights
        {
          retain_until: ep.retain_until&.iso8601,
          legal_hold: ep.legal_hold?,
          retention_expired: ep.retention_expired?(today:),
          retention_expiry_recorded_at: rights&.retention_expired_at&.utc&.iso8601,
          reuse_consent_required: ep.reuse_consent_required?,
          reuse_consent: rights&.reuse_consent == true,
          consent_basis: rights&.consent_basis,
          consent_decided_by_principal_id: rights&.consent_decided_by_principal_id,
          consent_decided_at: rights&.consent_decided_at&.utc&.iso8601
        }
      end

      # `version` and `digest` identify the current immutable lesson version;
      # executions pin exactly these in harness.experience_refs (ADR-0020).
      def lesson(lesson, open_contradiction_count:, latest_evaluation:, reuse: nil)
        registry = lesson.registry_item_version
        reuse ||= ::Experience::LessonReuse.facts_for(lesson)
        {
          id: lesson.id,
          company_id: lesson.company_id,
          source_episode_id: lesson.source_episode_id,
          key: lesson.key,
          version: lesson.version,
          digest: lesson.digest,
          distillation_level: lesson.distillation_level,
          status: lesson.status,
          evidence_level: lesson.evidence_level,
          data_origin: lesson.data_origin,
          title: lesson.title,
          mechanism: lesson.mechanism,
          applicability: lesson.applicability,
          limitations: lesson.limitations,
          recommendation: lesson.recommendation,
          evaluation_evidence: lesson.evaluation_evidence,
          evaluation: latest_evaluation && lesson_evaluation_summary(latest_evaluation),
          promoted_registry_item_key: lesson.promoted_registry_item_key,
          registry_ref: registry && {
            registry_item_version_id: registry.id,
            item_type: registry.registry_item.item_type,
            key: registry.registry_item.key,
            version: registry.version,
            digest: registry.digest
          },
          author_principal_id: lesson.author_principal_id,
          verified_by_principal_id: lesson.verified_by_principal_id,
          verified_at: lesson.verified_at&.utc&.iso8601,
          review_by: lesson.review_by&.utc&.iso8601,
          # Evaluation at read (ADR-0031): stale lessons are never supplied to agents.
          stale: lesson.stale?,
          # Evaluation at read (ADR-0040): a Work Order classified below source_classification,
          # or any reuse once evidence_expired, never receives the lesson.
          source_classification: reuse["source_classification"],
          evidence_retain_until: reuse["evidence_retain_until"],
          evidence_expired: reuse["evidence_expired"],
          open_contradiction_count:,
          created_at: lesson.created_at.utc.iso8601,
          updated_at: lesson.updated_at.utc.iso8601
        }
      end

      def lesson_evaluation_summary(evaluation)
        {
          id: evaluation.id,
          lesson_version: evaluation.lesson_version,
          lesson_digest: evaluation.lesson_digest,
          evaluator_principal_id: evaluation.evaluator_principal_id,
          passed: evaluation.passed,
          case_count: evaluation.case_count,
          passed_case_count: evaluation.passed_case_count,
          regression_count: evaluation.regression_count,
          applied_case_count: evaluation.applied_case_count,
          outcome_problems: evaluation.outcome_problems,
          learning_cost: evaluation.learning_cost,
          digest: evaluation.digest,
          evaluated_at: evaluation.evaluated_at.utc.iso8601
        }
      end

      # Full, append-only history of one lesson (GET /experience/lessons/{id}).
      def lesson_detail(lesson, open_contradiction_count:)
        evaluations = lesson.evaluations.to_a
        lesson(lesson, open_contradiction_count:, latest_evaluation: evaluations.last).merge(
          source_episode_ids: lesson.sources.map(&:episode_id),
          versions: lesson.versions.map do |version|
            {
              version: version.version,
              distillation_level: version.distillation_level,
              change_kind: version.change_kind,
              rolled_back_to_version: version.rolled_back_to_version,
              registry_item_version_id: version.registry_item_version_id,
              created_by_principal_id: version.created_by_principal_id,
              digest: version.digest,
              document: version.document,
              created_at: version.created_at.utc.iso8601
            }
          end,
          evaluations: evaluations.map do |evaluation|
            lesson_evaluation_summary(evaluation).merge(
              cases: evaluation.cases.map do |kase|
                {
                  episode_id: kase.episode_id, work_order_id: kase.work_order_id, result: kase.result,
                  failure_codes: kase.failure_codes, regression_count: kase.regression_count, lesson_applied: kase.lesson_applied
                }
              end
            )
          end,
          events: lesson.events.map do |event|
            {
              id: event.id, event_type: event.event_type, from_status: event.from_status, to_status: event.to_status,
              lesson_version: event.lesson_version, actor_type: event.actor_type, actor_principal_id: event.actor_principal_id,
              reason: event.reason, data: event.data, occurred_at: event.occurred_at.utc.iso8601
            }
          end,
          contradictions: lesson.contradictions.order(:detected_at, :created_at).map { lesson_contradiction(_1) },
          outcomes: lesson.outcomes.map { lesson_outcome(_1) }
        )
      end

      def lesson_contradiction(contradiction)
        {
          id: contradiction.id,
          lesson_id: contradiction.lesson_id,
          conflicting_lesson_id: contradiction.conflicting_lesson_id,
          lesson_version: contradiction.lesson_version,
          status: contradiction.status,
          resolution: contradiction.resolution,
          note: contradiction.note,
          resolved_by_principal_id: contradiction.resolved_by_principal_id,
          detected_at: contradiction.detected_at.utc.iso8601,
          resolved_at: contradiction.resolved_at&.utc&.iso8601
        }
      end

      def lesson_outcome(outcome)
        {
          id: outcome.id,
          pinned_version: outcome.pinned_version,
          pinned_digest: outcome.pinned_digest,
          attribution: outcome.attribution,
          agent_run_id: outcome.agent_run_id,
          episode_id: outcome.episode_id,
          regressed: outcome.regressed,
          regression_count: outcome.regression_count,
          action: outcome.action,
          recorded_by_principal_id: outcome.recorded_by_principal_id,
          observed_at: outcome.observed_at.utc.iso8601
        }
      end

      def proposal(proposal)
        {
          id: proposal.id,
          company_id: proposal.company_id,
          key: proposal.key,
          version: proposal.version,
          proposal_type: proposal.proposal_type,
          state: proposal.state,
          title: proposal.title,
          capability_gap: proposal.capability_gap,
          human_authorization_required: proposal.human_authorization_required,
          approval_id: proposal.approval_id,
          approval_status: proposal.approval&.status,
          proposed_by_principal_id: proposal.proposed_by_principal_id,
          payload: proposal.payload,
          recorded_reviews: ::Evolution::ProposalManager.recorded_reviews(proposal).map { proposal_review(_1) },
          application: proposal_application(proposal),
          created_at: proposal.created_at.utc.iso8601,
          updated_at: proposal.updated_at.utc.iso8601
        }
      end

      def proposal_review(review)
        {
          reviewer_id: review["reviewer_id"], reviewer_function: review["reviewer_function"], verdict: review["verdict"],
          evidence_refs: Array(review["evidence_refs"]), uncertainty: review["uncertainty"], rationale: review["rationale"],
          recorded_at: review["recorded_at"], audit_event_id: review["audit_event_id"]
        }
      end

      # Reads proposal.applications (preload it for lists).
      def proposal_application(proposal)
        interventions = proposal.interventions
        applied = proposal.apply_record
        reverted = proposal.revert_record
        {
          status: if reverted then "reverted" elsif applied then "applied" else "not_applied" end,
          intervention_count: interventions.size,
          impact: interventions.any? ? ::Evolution::Interventions.impact(interventions) : nil,
          applied_at: applied&.occurred_at&.utc&.iso8601,
          applied_by: applied&.actor_display,
          application_id: applied&.id,
          change_event_count: applied&.change_event_count,
          reverted_at: reverted&.occurred_at&.utc&.iso8601,
          reverted_by: reverted&.actor_display,
          revert_reason: reverted&.reason,
          effects: Array(applied&.effects).first(100).map do |effect|
            { op: effect["op"], subject_type: effect["type"], subject_key: effect["key"], intervention_id: effect["intervention_id"] }
          end
        }
      end

      def experiment(exp)
        {
          id: exp.id,
          experiment_id: exp.experiment_id,
          version: exp.version,
          track: exp.track,
          evaluation_mode: exp.evaluation_mode,
          status: exp.status,
          manifest_digest: exp.manifest_digest,
          locked_at: exp.locked_at&.utc&.iso8601,
          manifest: exp.manifest,
          results: exp.results,
          created_at: exp.created_at.utc.iso8601,
          updated_at: exp.updated_at.utc.iso8601
        }
      end
    end
  end
end
