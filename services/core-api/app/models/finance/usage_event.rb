module Finance
  # Append-only FinOps usage & cost ledger row. Distinguishes actual provider
  # telemetry, estimates, allocated subscriptions, and unknown measurements
  # (where amount MUST be NULL — never a fake zero).
  class UsageEvent < ApplicationRecord
    self.table_name = "usage_events"

    include EnterpriseScoped

    MEASUREMENTS = %w[actual estimated allocated_subscription unknown].freeze

    enum :measurement, MEASUREMENTS.index_by(&:itself), prefix: true, validate: true

    belongs_to :company, class_name: "Organizations::Company"
    belongs_to :org_unit, class_name: "Organizations::OrgUnit", optional: true
    belongs_to :agent, class_name: "Workforce::Agent", optional: true
    belongs_to :work_order, class_name: "WorkManagement::WorkOrder", optional: true, inverse_of: :usage_events
    belongs_to :agent_run, class_name: "Execution::AgentRun", optional: true, inverse_of: :usage_events

    validates :kind, :unit, :source, :phase, :occurred_at, presence: true
    validates :amount, absence: true, if: :measurement_unknown?
    validates :amount, numericality: { greater_than_or_equal_to: 0 }, unless: :measurement_unknown?
    validate { validate_same_enterprise(:company, :org_unit, :agent, :work_order, :agent_run) }

    scope :external_only, -> { where(internal_chargeback: false) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "usage events are append-only" }

    def readonly?
      persisted? || super
    end
  end
end
