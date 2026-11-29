module Experience
  # Enforces the regression-aware lesson promotion lifecycle (ADR-0012):
  # candidate -> evaluated -> verified -> promoted -> monitored -> deprecated|retired.
  # Held-out evaluation evidence with zero regressions is required before a
  # lesson may enter `verified`.
  module LessonManager
    class Error < StandardError; end

    ALLOWED_TRANSITIONS = {
      "candidate" => %w[evaluated deprecated retired],
      "evaluated" => %w[verified deprecated retired],
      "verified" => %w[promoted deprecated retired],
      "promoted" => %w[monitored deprecated retired],
      "monitored" => %w[deprecated retired],
      "deprecated" => %w[retired],
      "retired" => []
    }.freeze

    DIGEST_FORMAT = /\Asha256:[0-9a-f]{64}\z/

    module_function

    def create!(enterprise:, attributes:, actor:, company: nil)
      attrs = attributes.deep_stringify_keys
      secret_problems = Aeos::ExperienceInvariants.scan_secrets(attrs, "lesson #{attrs['key']}")
      if secret_problems.any?
        raise Error, "lesson content rejected: #{secret_problems.first.message}"
      end

      source_episode = nil
      if attrs["source_episode_id"].present?
        source_episode = Episode.find_by(enterprise:, id: attrs["source_episode_id"])
        raise Error, "source_episode_id not found in enterprise" unless source_episode
      end

      resolved_company = company || source_episode&.company
      now = Time.current

      Lesson.transaction do
        lesson = Lesson.create!(
          enterprise:,
          company: resolved_company,
          source_episode:,
          key: attrs["key"],
          version: attrs["version"] || 1,
          distillation_level: attrs["distillation_level"],
          status: "candidate",
          evidence_level: attrs["evidence_level"],
          title: attrs["title"],
          mechanism: attrs["mechanism"],
          applicability: attrs.fetch("applicability", {}),
          limitations: attrs.fetch("limitations", []),
          evaluation_evidence: attrs.fetch("evaluation_evidence", {})
        )

        Governance::AuditEvent.record!(
          enterprise:,
          action: "experience.lesson_created",
          actor:,
          subject: lesson,
          subject_key: lesson.key,
          data: { version: lesson.version, distillation_level: lesson.distillation_level, evidence_level: lesson.evidence_level },
          occurred_at: now
        )

        lesson
      end
    end

    def transition!(lesson:, to_status:, actor:, evaluation_evidence: nil, promoted_registry_item_key: nil)
      target = to_status.to_s
      now = Time.current

      Lesson.transaction do
        lesson.lock!
        from_status = lesson.status
        allowed = ALLOWED_TRANSITIONS.fetch(from_status, [])
        unless allowed.include?(target)
          raise Error, "lesson transition '#{from_status}' -> '#{target}' is not permitted"
        end

        merged_evidence = lesson.evaluation_evidence
        if evaluation_evidence.is_a?(Hash) && evaluation_evidence.present?
          ev_hash = evaluation_evidence.deep_stringify_keys
          secret_problems = Aeos::ExperienceInvariants.scan_secrets(ev_hash, "lesson #{lesson.key} evaluation_evidence")
          raise Error, "evaluation_evidence rejected: #{secret_problems.first.message}" if secret_problems.any?

          merged_evidence = merged_evidence.merge(ev_hash)
        end

        validate_held_out_evidence!(merged_evidence) if target == "verified"

        registry_key = promoted_registry_item_key.presence || lesson.promoted_registry_item_key
        if target == "promoted" && registry_key.blank?
          raise Error, "promoted_registry_item_key is required when promoting a lesson"
        end

        lesson.update!(
          status: target,
          evaluation_evidence: merged_evidence,
          promoted_registry_item_key: registry_key
        )

        Governance::AuditEvent.record!(
          enterprise: lesson.enterprise,
          action: "experience.lesson_transitioned",
          actor:,
          subject: lesson,
          subject_key: lesson.key,
          data: { from_status:, to_status: target, promoted_registry_item_key: registry_key },
          occurred_at: now
        )

        lesson
      end
    end

    def validate_held_out_evidence!(evidence)
      cases = evidence["held_out_cases"]
      passed = evidence["passed"]
      regressions = evidence["regressions"]
      report_digest = evidence["report_digest"]

      unless cases.is_a?(Integer) && cases >= 1 && passed == true && regressions.is_a?(Integer) && regressions == 0 && report_digest.is_a?(String) && DIGEST_FORMAT.match?(report_digest)
        raise Error, "held-out evaluation evidence (held_out_cases >= 1, passed: true, regressions: 0, valid report_digest) is required before verifying a lesson"
      end
    end
    private_class_method :validate_held_out_evidence!
  end
end
