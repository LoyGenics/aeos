module Api
  module V1
    # JSON serializers for Experience Episodes & Lessons, Organizational
    # Evolution Proposals, and Research Experiments.
    module IntelligenceSerializer
      module_function

      def episode(ep)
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
          payload: ep.payload
        }
      end

      def lesson(lesson)
        {
          id: lesson.id,
          company_id: lesson.company_id,
          source_episode_id: lesson.source_episode_id,
          key: lesson.key,
          version: lesson.version,
          distillation_level: lesson.distillation_level,
          status: lesson.status,
          evidence_level: lesson.evidence_level,
          title: lesson.title,
          mechanism: lesson.mechanism,
          applicability: lesson.applicability,
          limitations: lesson.limitations,
          evaluation_evidence: lesson.evaluation_evidence,
          promoted_registry_item_key: lesson.promoted_registry_item_key,
          created_at: lesson.created_at.utc.iso8601,
          updated_at: lesson.updated_at.utc.iso8601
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
          application: proposal_application(proposal),
          created_at: proposal.created_at.utc.iso8601,
          updated_at: proposal.updated_at.utc.iso8601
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
