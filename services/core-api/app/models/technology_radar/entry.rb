module TechnologyRadar
  # What an authorized source said about one dependency at one point in time,
  # with the ring core-api derived from it (ADR-0023). Entries exist only for
  # fetched responses; they are retired (superseded, dependency removed or stale
  # after 30 days), never deleted.
  class Entry < ApplicationRecord
    self.table_name = "radar_entries"

    include EnterpriseScoped

    ECOSYSTEMS = %w[npm rubygems github].freeze
    RINGS = %w[adopt trial assess hold].freeze
    GAPS = %w[none patch minor major ahead unknown].freeze
    RETIRED_REASONS = %w[superseded dependency_removed stale].freeze
    FRESH_DAYS = 7
    RETENTION_DAYS = 30

    enum :ring, RINGS.index_by(&:itself), validate: true
    enum :ecosystem, ECOSYSTEMS.index_by(&:itself), prefix: true, validate: true

    belongs_to :company, class_name: "Organizations::Company"
    belongs_to :scan, class_name: "TechnologyRadar::Scan", foreign_key: :radar_scan_id, inverse_of: :entries
    belongs_to :source, class_name: "TechnologyRadar::Source", foreign_key: :radar_source_id
    belongs_to :superseded_by, class_name: "TechnologyRadar::Entry", foreign_key: :superseded_by_entry_id, optional: true
    has_many :advisories, class_name: "TechnologyRadar::Advisory", foreign_key: :radar_entry_id, inverse_of: :entry

    validates :package_name, :current_version, :latest_version, :rationale, :source_url, :retrieved_at, presence: true
    validates :version_gap, inclusion: { in: GAPS }
    validates :retired_reason, inclusion: { in: RETIRED_REASONS }, allow_nil: true
    validates :upgrade_effort, inclusion: { in: Assessment::EFFORT_LEVELS }, allow_nil: true
    validates :relevance_score, :expected_value_score, numericality: { only_integer: true, in: 0..100 }, allow_nil: true
    validates :content_sha256, format: { with: /\A[a-f0-9]{64}\z/ }
    validate { validate_same_enterprise(:company, :scan, :source, :superseded_by) }

    scope :current, -> { where(retired_at: nil) }

    def age_days(now = Time.current)
      [ ((now - retrieved_at) / 1.day).floor, 0 ].max
    end

    def freshness(now = Time.current)
      return "retired" if retired_at
      now - retrieved_at <= FRESH_DAYS.days ? "fresh" : "stale"
    end
  end
end
