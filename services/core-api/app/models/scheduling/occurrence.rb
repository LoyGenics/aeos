module Scheduling
  # One firing of a schedule (ADR-0023). Its key is unique per schedule
  # (`at:<UTC time>`, `event:<event id>`, `manual:<uuid>`), so a run time or an
  # event becomes at most one occurrence; a worker leases it with a fencing
  # attempt number and reports the outcome. Rows are never deleted.
  class Occurrence < ApplicationRecord
    self.table_name = "schedule_occurrences"

    include EnterpriseScoped

    STATUSES = %w[pending claimed succeeded failed skipped cancelled].freeze
    TERMINAL = %w[succeeded failed skipped cancelled].freeze
    TRIGGERS = %w[schedule event manual].freeze

    enum :status, STATUSES.index_by(&:itself), prefix: true, validate: true
    enum :trigger, TRIGGERS.index_by(&:itself), prefix: :triggered_by, validate: true

    belongs_to :company, class_name: "Organizations::Company"
    belongs_to :schedule, class_name: "Scheduling::Schedule", inverse_of: :occurrences
    belongs_to :claimed_by, class_name: "Identity::Principal", foreign_key: :claimed_by_principal_id, optional: true
    belongs_to :requested_by, class_name: "Identity::Principal", foreign_key: :requested_by_principal_id, optional: true
    belongs_to :work_order, class_name: "WorkManagement::WorkOrder", optional: true
    belongs_to :radar_scan, class_name: "TechnologyRadar::Scan", optional: true

    validates :occurrence_key, presence: true, length: { maximum: 200 }, uniqueness: { scope: :schedule_id }
    validates :scheduled_for, presence: true
    validates :attempts, numericality: { only_integer: true, greater_than_or_equal_to: 0 }
    validate { validate_same_enterprise(:company, :schedule, :claimed_by, :requested_by, :work_order, :radar_scan) }

    scope :newest_first, -> { order(scheduled_for: :desc, created_at: :desc) }
    scope :in_flight, -> { where(status: %w[pending claimed]) }

    def terminal?
      TERMINAL.include?(status)
    end
  end
end
