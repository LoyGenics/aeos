module WorkManagement
  # Primary business contract for actionable work (master prompt §6.1).
  # Owned by the Control Plane and portable across execution backends.
  class WorkOrder < ApplicationRecord
    self.table_name = "work_orders"

    include EnterpriseScoped

    STATES = %w[
      draft clarifying ready approved queued running review rework_required
      accepted delivered blocked failed rejected cancelled
    ].freeze

    RISK_CLASSIFICATIONS = %w[low medium high critical].freeze
    DATA_CLASSIFICATIONS = Aeos::DataClassification::LEVELS
    # A person may change the data classification only before execution is approved (ADR-0040).
    CLASSIFICATION_MUTABLE_STATES = %w[draft clarifying ready].freeze
    INDEPENDENCE_REQUIRED_RISKS = %w[medium high critical].freeze
    KEY_FORMAT = /\AWO-[0-9]{4,}\z/

    DEFAULT_BUDGET = {
      "currency" => "USD",
      "limit" => "50",
      "token_limit" => nil,
      "max_retries" => 2,
      "max_rework_cycles" => 3,
      "max_delegation_depth" => 3,
      "max_wall_clock_minutes" => 60
    }.freeze

    DEFAULT_RISK = {
      "classification" => "low",
      "domains" => []
    }.freeze

    DEFAULT_APPROVAL_POLICY = {
      "key" => "standard-review",
      "required_approvals" => [
        { "stage" => "before_execution", "approver" => "company_manager", "role_key" => nil }
      ],
      "independent_review_required" => true
    }.freeze

    enum :state, STATES.index_by(&:itself), prefix: true, validate: true

    belongs_to :parent_work_order, class_name: "WorkManagement::WorkOrder", optional: true, inverse_of: :child_work_orders
    has_many :child_work_orders, class_name: "WorkManagement::WorkOrder", foreign_key: :parent_work_order_id, inverse_of: :parent_work_order
    belongs_to :company, class_name: "Organizations::Company"
    belongs_to :requesting_company, class_name: "Organizations::Company", optional: true
    belongs_to :requester_principal, class_name: "Identity::Principal"
    belongs_to :responsible_org_unit, class_name: "Organizations::OrgUnit", optional: true
    belongs_to :responsible_agent, class_name: "Workforce::Agent", optional: true

    has_many :transitions, class_name: "WorkManagement::WorkOrderTransition", inverse_of: :work_order
    has_many :approvals, class_name: "Governance::Approval", inverse_of: :work_order
    has_many :agent_runs, class_name: "Execution::AgentRun", inverse_of: :work_order
    has_many :usage_events, class_name: "Finance::UsageEvent", inverse_of: :work_order
    has_many :clarifications, class_name: "WorkManagement::Clarification", inverse_of: :work_order

    before_validation :apply_defaults, on: :create

    validates :key, presence: true, uniqueness: { scope: :enterprise_id }, format: { with: KEY_FORMAT }
    validates :title, presence: true, length: { in: 3..200 }
    validates :idempotency_key, uniqueness: { scope: :enterprise_id }, allow_nil: true
    validates :data_classification, inclusion: { in: DATA_CLASSIFICATIONS, message: "must be one of #{DATA_CLASSIFICATIONS.join(', ')}" }
    validates :retries_used, :rework_cycles_used, :delegation_depth, numericality: { only_integer: true, greater_than_or_equal_to: 0 }
    validate { validate_same_enterprise(:parent_work_order, :company, :requesting_company, :requester_principal, :responsible_org_unit, :responsible_agent) }
    validate :validate_structured_fields
    validate :validate_classification_floor, if: -> { new_record? || data_classification_changed? }
    validate :validate_independence_waiver, on: :create

    def self.next_key(enterprise)
      max_number = where(enterprise:).pluck(:key).filter_map { |k| k[/\AWO-([0-9]+)\z/, 1]&.to_i }.max || 0
      format("WO-%04d", max_number + 1)
    end

    def risk_classification
      (risk || {})["classification"].presence || "low"
    end

    # Work that is done (accepted or delivered) or closed (rejected, cancelled)
    # can no longer miss its deadline (ADR-0037).
    DEADLINE_SETTLED_STATES = %w[accepted delivered rejected cancelled].freeze

    def deadline_overdue?(now = Time.current)
      deadline_at.present? && deadline_at < now && !DEADLINE_SETTLED_STATES.include?(state)
    end

    def max_retries
      Integer((budget || {}).fetch("max_retries", DEFAULT_BUDGET["max_retries"]))
    end

    def max_rework_cycles
      Integer((budget || {}).fetch("max_rework_cycles", DEFAULT_BUDGET["max_rework_cycles"]))
    end

    def max_delegation_depth
      Integer((budget || {}).fetch("max_delegation_depth", DEFAULT_BUDGET["max_delegation_depth"]))
    end

    # The classification is part of what a person approves (ADR-0040): it is locked
    # outside draft, clarifying and ready, and once any before_execution approval of
    # this Work Order was approved (a blocked Work Order unblocked back to ready
    # keeps that approval).
    def data_classification_locked?
      return true unless CLASSIFICATION_MUTABLE_STATES.include?(state)

      approvals.where(kind: "before_execution", status: "approved").exists?
    end

    # Independent review can be waived only for low-risk work: from medium risk
    # up it is always required, whatever the stored approval policy says (rows
    # written before that rule included).
    def independent_review_required?
      return true if INDEPENDENCE_REQUIRED_RISKS.include?(risk_classification)

      (approval_policy || {}).fetch("independent_review_required", true) != false
    end

    private

    def apply_defaults
      self.budget = DEFAULT_BUDGET.merge((budget || {}).stringify_keys)
      self.risk = DEFAULT_RISK.merge((risk || {}).stringify_keys)
      self.approval_policy = DEFAULT_APPROVAL_POLICY.merge((approval_policy || {}).stringify_keys)
      self.delegation_depth = parent_work_order ? parent_work_order.delegation_depth + 1 : 0
    end

    # Rows written before this rule keep their stored policy; independent_review_required?
    # still forces independence for them.
    def validate_independence_waiver
      return unless INDEPENDENCE_REQUIRED_RISKS.include?(risk_classification) && (approval_policy || {})["independent_review_required"] == false

      errors.add(:approval_policy, "cannot waive independent review for #{risk_classification}-risk work (only low-risk work may)")
    end

    # A child Work Order handles its parent's data: never classified below it.
    def validate_classification_floor
      return unless parent_work_order && Aeos::DataClassification.exceeds?(parent_work_order.data_classification, data_classification)

      errors.add(:data_classification, "cannot be lower than the parent Work Order's (#{parent_work_order.data_classification})")
    end

    def validate_structured_fields
      unless RISK_CLASSIFICATIONS.include?(risk_classification)
        errors.add(:risk, "classification must be one of #{RISK_CLASSIFICATIONS.join(', ')}")
      end
      if responsible_org_unit.present? && responsible_org_unit.company_id != company_id
        errors.add(:responsible_org_unit, "must belong to the lead company")
      end
    end
  end
end
