module Execution
  # Records a real inter-agent interaction reported by the executing workflow
  # worker (ADR-0026 amendment): run A's recorded output was supplied to run B
  # of another agent in the same Work Order. The claim is bound to evidence:
  # the source run must have completed and its canonical execution-metadata
  # digest must be among the artifact digests that were passed on. Only
  # `handoff` and `review` are produced; consultation and escalation have no
  # producer yet and are refused rather than recorded without evidence.
  module InteractionRecorder
    class Error < StandardError; end
    class Conflict < Error; end

    PRODUCED_KINDS = %w[handoff review].freeze
    DIGEST_FORMAT = /\Asha256:[0-9a-f]{64}\z/
    MAX_ARTIFACTS = 20
    REFUSED_TARGET_STATUSES = %w[queued cancelled].freeze

    module_function

    # Returns [interaction, created].
    def record!(target_run:, source_run:, kind:, artifact_digests:, actor:)
      kind = kind.to_s
      raise Error, "kind must be one of #{PRODUCED_KINDS.join(', ')}" unless PRODUCED_KINDS.include?(kind)

      digests = validate_digests!(artifact_digests)

      AgentRun.transaction do
        # Lock in id order so concurrent reports for the same pair cannot deadlock.
        [ source_run, target_run ].sort_by(&:id).each(&:lock!)
        validate_runs!(source_run, target_run)

        existing = AgentInteraction.find_by(enterprise_id: target_run.enterprise_id, target_agent_run_id: target_run.id,
                                            source_agent_run_id: source_run.id, kind:)
        if existing
          raise Conflict, "an interaction for these runs and kind was already recorded with different artifact digests" unless existing.artifact_digests.sort == digests.sort

          next [ existing, false ]
        end

        unless digests.include?(source_run.execution_metadata_digest)
          raise Error, "artifact_digests must include the source run's recorded execution_metadata_digest"
        end

        interaction = AgentInteraction.new(
          id: SecureRandom.uuid_v7,
          enterprise_id: target_run.enterprise_id,
          work_order_id: target_run.work_order_id,
          source_agent_id: source_run.agent_id,
          target_agent_id: target_run.agent_id,
          source_agent_run_id: source_run.id,
          target_agent_run_id: target_run.id,
          kind:,
          artifact_digests: digests,
          started_at: source_run.ended_at,
          ended_at: target_run.terminal? ? target_run.ended_at : nil
        )
        event = Governance::Events.publish!(
          event_type: "agent_interaction.recorded",
          enterprise: target_run.enterprise,
          subject: interaction,
          company_id: target_run.company_id,
          work_order_id: target_run.work_order_id,
          actor:,
          occurred_at: Time.current.utc.change(usec: 0),
          data: {
            interaction_id: interaction.id,
            work_order_id: target_run.work_order_id,
            kind:,
            source_agent_id: source_run.agent_id,
            target_agent_id: target_run.agent_id,
            source_agent_run_id: source_run.id,
            target_agent_run_id: target_run.id,
            artifact_digests: digests,
            started_at: interaction.started_at.utc.iso8601,
            ended_at: interaction.ended_at&.utc&.iso8601
          }
        )
        interaction.started_event_id = event.id
        interaction.save!

        Governance::AuditEvent.record!(
          enterprise: target_run.enterprise,
          action: "agent_interaction.recorded",
          actor:,
          subject: interaction,
          subject_key: target_run.work_order.key,
          data: { kind:, source_agent_run_id: source_run.id, target_agent_run_id: target_run.id }
        )
        [ interaction, true ]
      end
    end

    # Closes interactions whose consuming run has just ended.
    def close_for!(target_run)
      AgentInteraction.where(enterprise_id: target_run.enterprise_id, target_agent_run_id: target_run.id, ended_at: nil)
                      .update_all(ended_at: target_run.ended_at, updated_at: Time.current)
    end

    def validate_digests!(artifact_digests)
      unless artifact_digests.is_a?(Array) && (1..MAX_ARTIFACTS).cover?(artifact_digests.size) &&
          artifact_digests.all? { |d| d.is_a?(String) && d.match?(DIGEST_FORMAT) }
        raise Error, "artifact_digests must list 1 to #{MAX_ARTIFACTS} sha256 digests"
      end
      raise Error, "artifact_digests must not repeat a digest" unless artifact_digests.uniq.size == artifact_digests.size

      artifact_digests
    end

    def validate_runs!(source_run, target_run)
      if source_run.id == target_run.id || source_run.enterprise_id != target_run.enterprise_id ||
          source_run.work_order_id != target_run.work_order_id
        raise Error, "source and target must be different runs of the same Work Order"
      end
      raise Error, "source and target runs must belong to different agents" if source_run.agent_id == target_run.agent_id
      raise Error, "the source run must have completed before its output can be passed on" unless source_run.status == "completed"
      if REFUSED_TARGET_STATUSES.include?(target_run.status)
        raise Error, "the target run is #{target_run.status} and never consumed the source output"
      end
      if target_run.terminal? && target_run.ended_at && source_run.ended_at && target_run.ended_at < source_run.ended_at
        raise Error, "the target run ended before the source run produced its output"
      end
    end

    private_class_method :validate_digests!, :validate_runs!
  end
end
