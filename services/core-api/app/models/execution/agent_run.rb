module Execution
  # One ephemeral execution of an AI employee against a Work Order on a
  # registered Execution::Backend. Ending or cancelling a run never alters the
  # persistent Workforce::Agent identity.
  class AgentRun < ApplicationRecord
    self.table_name = "agent_runs"

    include EnterpriseScoped

    STATUSES = %w[queued running completed failed cancelled timed_out blocked].freeze
    ACTIVE_STATUSES = %w[queued running].freeze
    TERMINAL_STATUSES = %w[completed failed cancelled timed_out blocked].freeze
    RISKS = %w[low medium high critical].freeze
    DIGEST_FORMAT = /\Asha256:[0-9a-f]{64}\z/

    enum :status, STATUSES.index_by(&:itself), prefix: true, validate: true
    enum :governing_risk, RISKS.index_by(&:itself), prefix: :risk, validate: true

    belongs_to :company, class_name: "Organizations::Company"
    belongs_to :work_order, class_name: "WorkManagement::WorkOrder", inverse_of: :agent_runs
    belongs_to :agent, class_name: "Workforce::Agent"
    belongs_to :execution_backend, class_name: "Execution::Backend", inverse_of: :agent_runs

    has_many :impact_predictions, class_name: "Experience::ImpactPrediction", inverse_of: :agent_run
    has_many :usage_events, class_name: "Finance::UsageEvent", inverse_of: :agent_run

    validates :standards_lock_digest, presence: true, format: { with: DIGEST_FORMAT }
    validates :context_packet_digest, format: { with: DIGEST_FORMAT }, allow_nil: true
    validates :execution_metadata_digest, format: { with: DIGEST_FORMAT }, allow_nil: true
    validate { validate_same_enterprise(:company, :work_order, :agent, :execution_backend) }
    validate :company_matches_work_order

    scope :active, -> { where(status: ACTIVE_STATUSES) }
    scope :newest_first, -> { order(created_at: :desc) }

    def terminal?
      TERMINAL_STATUSES.include?(status)
    end

    def active?
      ACTIVE_STATUSES.include?(status)
    end

    private

    def company_matches_work_order
      return if work_order.nil? || company_id == work_order.company_id

      errors.add(:company, "must match the work order's lead company")
    end
  end
end
