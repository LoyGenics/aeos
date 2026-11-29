module TechnologyRadar
  # A security advisory an authorized advisory source returned for a version a
  # repository uses (ADR-0028), with the severity and range check core-api
  # derived. Exists only for a recorded query (request and response digests);
  # retired (superseded, resolved, dependency removed or stale), never deleted.
  class Advisory < ApplicationRecord
    self.table_name = "radar_advisories"

    include EnterpriseScoped

    ECOSYSTEMS = %w[npm rubygems].freeze
    RANGE_CHECKS = %w[in_range listed not_confirmed withdrawn].freeze
    SEVERITY_BASES = %w[database cvss_v3 none].freeze
    RETIRED_REASONS = %w[superseded resolved dependency_removed stale].freeze

    belongs_to :company, class_name: "Organizations::Company"
    belongs_to :scan, class_name: "TechnologyRadar::Scan", foreign_key: :radar_scan_id, inverse_of: :advisories
    belongs_to :source, class_name: "TechnologyRadar::Source", foreign_key: :radar_source_id
    belongs_to :entry, class_name: "TechnologyRadar::Entry", foreign_key: :radar_entry_id, optional: true, inverse_of: :advisories
    belongs_to :superseded_by, class_name: "TechnologyRadar::Advisory", foreign_key: :superseded_by_advisory_id, optional: true

    validates :package_name, :version, :advisory_id, :advisory_url, :source_url, :retrieved_at, presence: true
    validates :ecosystem, inclusion: { in: ECOSYSTEMS }
    validates :severity, inclusion: { in: AdvisoryEvaluation::SEVERITIES }
    validates :severity_basis, inclusion: { in: SEVERITY_BASES }
    validates :range_check, inclusion: { in: RANGE_CHECKS }
    validates :affects_version, inclusion: { in: [ true, false ] }
    validates :retired_reason, inclusion: { in: RETIRED_REASONS }, allow_nil: true
    validates :content_sha256, :request_sha256, format: { with: /\A[a-f0-9]{64}\z/ }
    validate { validate_same_enterprise(:company, :scan, :source, :entry, :superseded_by) }

    scope :current, -> { where(retired_at: nil) }
    scope :most_severe_first, lambda {
      order(Arel.sql("CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'moderate' THEN 2 WHEN 'low' THEN 3 ELSE 4 END"),
            :ecosystem, :package_name, :advisory_id)
    }

    def freshness(now = Time.current)
      return "retired" if retired_at

      now - retrieved_at <= Entry::FRESH_DAYS.days ? "fresh" : "stale"
    end
  end
end
