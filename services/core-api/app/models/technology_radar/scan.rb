module TechnologyRadar
  # One recorded radar scan of a repository and its stored report (ADR-0023).
  class Scan < ApplicationRecord
    self.table_name = "radar_scans"

    include EnterpriseScoped

    STATUSES = %w[completed partial failed].freeze

    enum :status, STATUSES.index_by(&:itself), prefix: true, validate: true

    belongs_to :company, class_name: "Organizations::Company"
    belongs_to :recorded_by, class_name: "Identity::Principal", foreign_key: :recorded_by_principal_id
    belongs_to :schedule_occurrence, class_name: "Scheduling::Occurrence", optional: true
    has_many :entries, class_name: "TechnologyRadar::Entry", foreign_key: :radar_scan_id, inverse_of: :scan
    has_many :advisories, class_name: "TechnologyRadar::Advisory", foreign_key: :radar_scan_id, inverse_of: :scan

    validates :repository_key, format: { with: Scheduling::Schedule::REPOSITORY_KEY_FORMAT }
    validates :started_at, :finished_at, :document_sha256, presence: true
    validate { validate_same_enterprise(:company, :recorded_by, :schedule_occurrence) }

    scope :newest_first, -> { order(created_at: :desc) }
  end
end
