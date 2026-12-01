module Experience
  # Append-only sealed experience episode (ADR-0012).
  # Operational storage strictly forbids `synthetic_fixture` in both Ruby and
  # PostgreSQL CHECK constraints. Payload is stored verbatim and immutable.
  #
  # Data rights (ADR-0040): retention is read from the sealed payload
  # (`retention.retain_until`, a UTC date; null = indefinite under a legal hold or an
  # approved policy). Past that date the episode is never reused, whether or not the
  # retention sweep recorded it; it is kept, never deleted. The sweep's record and a
  # person's reuse-consent decision live in Experience::EpisodeRights.
  class Episode < ApplicationRecord
    self.table_name = "experience_episodes"

    include EnterpriseScoped

    ALLOWED_ORIGINS = %w[production research].freeze
    # Research episodes come from AEOS-owned benchmark datasets (ADR-0027); every other
    # stored origin (production: operator or customer work) needs a person's reuse consent
    # before it feeds an export.
    CONSENT_EXEMPT_ORIGINS = %w[research].freeze
    RETAIN_UNTIL_SQL = "(experience_episodes.payload #>> '{retention,retain_until}')".freeze

    belongs_to :company, class_name: "Organizations::Company", optional: true
    belongs_to :work_order, class_name: "WorkManagement::WorkOrder", optional: true
    has_many :lessons, class_name: "Experience::Lesson", foreign_key: :source_episode_id, inverse_of: :source_episode
    has_one :rights, class_name: "Experience::EpisodeRights", inverse_of: :episode

    validates :episode_id, :version, :governing_risk, :outcome_status, :visibility, :classification, :recorded_at, :payload, :created_at, presence: true
    validates :version, numericality: { only_integer: true, greater_than_or_equal_to: 1 }, uniqueness: { scope: [ :enterprise_id, :episode_id ] }
    validates :data_origin, inclusion: { in: ALLOWED_ORIGINS, message: "must be 'production' or 'research' (synthetic_fixture is forbidden)" }
    validates :digest, presence: true, format: { with: /\Asha256:[0-9a-f]{64}\z/ }
    validate { validate_same_enterprise(:company, :work_order) }

    scope :newest_first, -> { order(recorded_at: :desc, created_at: :desc) }
    # Retention date before `today` (a UTC date): never reused (ISO dates compare as strings).
    scope :retention_expired, ->(today) { where("#{RETAIN_UNTIL_SQL} < ?", today.iso8601) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "experience episodes are append-only" }

    def readonly?
      persisted? || super
    end

    # The reuse clock: retention dates are UTC calendar dates.
    def self.today(now = Time.current) = now.utc.to_date

    def retain_until
      value = payload.dig("retention", "retain_until")
      value.present? ? Date.iso8601(value) : nil
    end

    def legal_hold? = payload.dig("retention", "legal_hold") == true

    # A legal hold keeps the record; it never extends reuse beyond the retention date.
    def retention_expired?(today: Episode.today)
      (date = retain_until).present? && date < today
    end

    def reuse_consent_required? = CONSENT_EXEMPT_ORIGINS.exclude?(data_origin)

    def reuse_consent? = rights&.reuse_consent == true

    # Why this episode may not feed an export (capability package, benchmark), or nil.
    def export_refusal(today: Episode.today)
      return "retention_expired" if retention_expired?(today:)
      return "reuse_consent_missing" if reuse_consent_required? && !reuse_consent?

      nil
    end
  end
end
