module Experience
  # Validates and persists sealed experience episodes against both JSON Schema
  # and cross-record experience invariants (Aeos::ExperienceInvariants),
  # rejecting synthetic_fixture records, tampered seals, missing execution
  # metadata, or late predictions.
  module EpisodeRecorder
    class Error < StandardError
      attr_reader :details

      def initialize(message, details: nil)
        @details = details
        super(message)
      end
    end

    module_function

    def record!(enterprise:, payload:, actor:, company: nil, work_order: nil)
      normalized = Aeos::Contracts.validate!("experience/experience-episode.v1.schema.json", payload)

      if normalized["data_origin"] == "synthetic_fixture"
        raise Error, "synthetic_fixture episodes are forbidden in operational experience storage"
      end

      scope = normalized["scope"]
      unless scope["enterprise_id"] == enterprise.id
        raise Error, "episode scope.enterprise_id must match the current enterprise"
      end

      resolved_company = resolve_company!(enterprise, scope, company)
      resolved_work_order = resolve_work_order!(enterprise, scope, work_order)
      execution_ids = normalized["executions"].map { _1["execution_id"] }.uniq
      runs = Execution::AgentRun.where(enterprise:, id: execution_ids).to_a

      # ADR-0040: an episode takes (at least) the data classification of its Work Order
      # and of every Work Order whose runs it records, also when scope.work_order_id is
      # omitted (QA4-CP-4).
      classification = normalized.dig("access", "classification")
      floors = ([ resolved_work_order ] + WorkManagement::WorkOrder.where(enterprise:, id: runs.map(&:work_order_id).compact.uniq).to_a).compact
      if (above = floors.find { Aeos::DataClassification.exceeds?(_1.data_classification, classification) })
        raise Error, "episode access.classification \"#{classification}\" is below its Work Order's data classification " \
                     "\"#{above.data_classification}\" (#{above.key})"
      end
      metadata_records = runs.filter_map { |run| run.execution_metadata.presence }

      prediction_ids = normalized["predictions"].map { _1["prediction_id"] }.uniq
      stored_predictions = ImpactPrediction.where(enterprise:, prediction_id: prediction_ids).to_a
      stored_by_id = stored_predictions.index_by(&:prediction_id)

      verify_prediction_receipts!(normalized, stored_by_id)

      problems = Aeos::ExperienceInvariants.check_episode(
        normalized,
        predictions: stored_predictions.map(&:payload),
        metadata: metadata_records
      )
      if problems.any?
        raise Error.new(
          "experience episode failed invariants: #{problems.map(&:code).uniq.join(', ')}",
          details: problems.map { |p| { code: p.code, message: p.message } }
        )
      end

      now = Time.current.utc.change(usec: 0)
      Episode.transaction do
        episode = Episode.create!(
          enterprise:,
          company: resolved_company,
          work_order: resolved_work_order,
          episode_id: normalized["id"],
          version: normalized.dig("provenance", "version"),
          data_origin: normalized["data_origin"],
          governing_risk: normalized["governing_risk"],
          outcome_status: normalized.dig("outcome", "status"),
          visibility: normalized.dig("access", "visibility"),
          classification: normalized.dig("access", "classification"),
          digest: normalized.dig("seal", "digest"),
          recorded_at: Time.iso8601(normalized["recorded_at"]).utc,
          payload: normalized,
          created_at: now
        )

        Governance::AuditEvent.record!(
          enterprise:,
          action: "experience.episode_recorded",
          actor:,
          subject: episode,
          subject_key: resolved_work_order&.key,
          data: {
            episode_id: episode.episode_id,
            version: episode.version,
            data_origin: episode.data_origin,
            outcome_status: episode.outcome_status,
            digest: episode.digest
          },
          occurred_at: now
        )

        Governance::Events.publish!(
          event_type: "experience.episode_recorded",
          enterprise:,
          subject: episode,
          company_id: resolved_company&.id,
          work_order_id: resolved_work_order&.id,
          actor:,
          occurred_at: now,
          data: {
            episode_id: episode.episode_id,
            episode_version: episode.version,
            work_order_id: resolved_work_order&.id,
            digest: episode.digest,
            outcome_status: episode.outcome_status,
            data_origin: episode.data_origin
          }
        )

        episode
      end
    end

    def resolve_company!(enterprise, scope, explicit_company)
      return explicit_company if explicit_company.present?

      if scope["company_id"].present?
        company = Organizations::Company.find_by(enterprise:, id: scope["company_id"])
        raise Error, "episode scope.company_id does not belong to this enterprise" unless company

        return company
      end
      if scope["company_key"].present?
        Organizations::Company.find_by(enterprise:, key: scope["company_key"])
      end
    end
    private_class_method :resolve_company!

    def resolve_work_order!(enterprise, scope, explicit_work_order)
      return explicit_work_order if explicit_work_order.present?
      return nil if scope["work_order_id"].blank?

      wo = WorkManagement::WorkOrder.find_by(enterprise:, id: scope["work_order_id"])
      raise Error, "episode scope.work_order_id does not belong to this enterprise" unless wo

      wo
    end
    private_class_method :resolve_work_order!

    def verify_prediction_receipts!(normalized, stored_by_id)
      change_steps = normalized["timeline"].select { |step| step["kind"] == "action" || step["kind"] == "repair" }
      first_change = change_steps.map { |step| Time.iso8601(step["at"]).utc }.min

      normalized["predictions"].each do |ref|
        stored = stored_by_id[ref["prediction_id"]]
        next unless stored

        if ref["received_at"].present? && ref["received_at"] != stored.received_at.utc.iso8601
          raise Error, "prediction #{ref['prediction_id']} received_at does not match control-plane receipt timestamp"
        end
        if first_change.present? && stored.received_at.utc >= first_change
          raise Error, "prediction #{ref['prediction_id']} control-plane receipt was not before the first action/repair step"
        end
      end
    end
    private_class_method :verify_prediction_receipts!
  end
end
