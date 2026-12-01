module Finance
  # A budget alert (ADR-0037): month-to-date company cost crossed 80% or 100% of
  # the company budget, a run recorded more cost than its budget, or a schedule
  # exceeded or exhausted its budget. Raised once per dedupe key
  # and never edited; also published as `budget_alert.raised`.
  class BudgetAlert < ApplicationRecord
    self.table_name = "budget_alerts"

    include EnterpriseScoped

    KINDS = %w[company_budget_threshold run_budget_exceeded schedule_budget_exceeded schedule_budget_exhausted].freeze

    enum :kind, KINDS.index_by(&:itself), prefix: true, validate: true

    belongs_to :company, class_name: "Organizations::Company"
    belongs_to :company_budget, class_name: "Finance::CompanyBudget", optional: true
    belongs_to :work_order, class_name: "WorkManagement::WorkOrder", optional: true
    belongs_to :agent_run, class_name: "Execution::AgentRun", optional: true
    belongs_to :schedule, class_name: "Scheduling::Schedule", optional: true

    validates :dedupe_key, :message, :raised_at, presence: true
    validates :threshold_percent, inclusion: { in: [ 80, 100 ] }, allow_nil: true
    validate { validate_same_enterprise(:company, :company_budget, :work_order, :agent_run, :schedule) }

    scope :newest_first, -> { order(raised_at: :desc, id: :desc) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "budget alerts are append-only" }

    def readonly?
      persisted? || super
    end
  end
end
