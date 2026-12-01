module Experience
  # Data rights recorded for one sealed episode (ADR-0040): when the retention
  # sweep recorded that its retention date passed, and a person's reuse-consent
  # decision (ownership, consent and licensing basis). The episode itself stays
  # immutable; this row is created on the first record and every change is audited
  # (`experience.episode_retention_expired`, `experience.episode_reuse_consent_recorded`).
  class EpisodeRights < ApplicationRecord
    self.table_name = "experience_episode_rights"

    include EnterpriseScoped

    BASIS_LENGTH = 10..2000

    belongs_to :episode, class_name: "Experience::Episode", inverse_of: :rights
    belongs_to :consent_decided_by_principal, class_name: "Identity::Principal", optional: true

    validates :episode_id, uniqueness: { scope: :enterprise_id }
    validates :consent_basis, length: { in: BASIS_LENGTH }, allow_nil: true
    validates :consent_basis, :consent_decided_by_principal, :consent_decided_at, presence: true, if: -> { reuse_consent? || consent_decided_at.present? }
    validate { validate_same_enterprise(:episode, :consent_decided_by_principal) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "episode data rights are kept with the episode" }

    # The episode's rights row, created on first use. create_or_find_by! inserts inside a
    # savepoint, so a concurrent insert never aborts the caller's transaction.
    def self.for!(episode)
      attributes = { enterprise_id: episode.enterprise_id, episode_id: episode.id }
      find_by(attributes) || create_or_find_by!(attributes)
    end
  end
end
