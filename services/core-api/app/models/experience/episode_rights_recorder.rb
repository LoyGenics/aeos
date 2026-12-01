module Experience
  # Records a person's reuse-consent decision for a sealed episode (ADR-0040).
  # The episode stays immutable; the decision is kept on its rights row and in the
  # audit log (withdrawals included). Consent never extends reuse past retention.
  module EpisodeRightsRecorder
    class Error < StandardError; end

    module_function

    def decide_consent!(episode:, granted:, basis:, principal:, actor:, now: Time.current)
      raise Error, "only a person decides reuse consent" unless principal.human?
      unless basis.is_a?(String) && EpisodeRights::BASIS_LENGTH.cover?(basis.strip.length)
        raise Error, "basis (ownership, consent and licensing basis, or the reason for withdrawal) must be " \
                     "#{EpisodeRights::BASIS_LENGTH.min}-#{EpisodeRights::BASIS_LENGTH.max} characters"
      end

      now = now.utc.change(usec: 0)
      EpisodeRights.transaction do
        rights = EpisodeRights.for!(episode).lock!
        previous = rights.reuse_consent
        rights.update!(reuse_consent: granted, consent_basis: basis.strip, consent_decided_by_principal: principal, consent_decided_at: now)
        Governance::AuditEvent.record!(
          enterprise: episode.enterprise, action: "experience.episode_reuse_consent_recorded", actor:, subject: episode,
          subject_key: episode.episode_id,
          data: { granted:, previous:, basis: rights.consent_basis, data_origin: episode.data_origin,
                  consent_required: episode.reuse_consent_required?, retention_expired: episode.retention_expired?(today: Episode.today(now)) },
          occurred_at: now
        )
        rights
      end
    end
  end
end
