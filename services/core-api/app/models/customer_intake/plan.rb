module CustomerIntake
  # One version of the plan for a customer request (ADR-0025): items that become
  # dependency-aware child Work Orders under the request's parent Work Order.
  # Content is immutable once submitted; a person other than the author approves
  # it (database-enforced), after which `work_order_map` records which Work Order
  # each item maps to. Approving a new version supersedes the previous one.
  class Plan < ApplicationRecord
    self.table_name = "customer_request_plans"

    include EnterpriseScoped

    STATUSES = %w[draft approved rejected superseded].freeze
    AUTHOR_KINDS = %w[human ai service].freeze
    SEALED_ATTRIBUTES = %w[version summary items digest revision_reason supersedes_plan_id trigger_work_order_id authored_by_principal_id author_kind].freeze

    enum :status, STATUSES.index_by(&:itself), prefix: true, validate: true

    belongs_to :customer_request, class_name: "CustomerIntake::CustomerRequest", inverse_of: :plans
    belongs_to :supersedes, class_name: "CustomerIntake::Plan", foreign_key: :supersedes_plan_id, optional: true
    belongs_to :trigger_work_order, class_name: "WorkManagement::WorkOrder", optional: true
    belongs_to :authored_by, class_name: "Identity::Principal", foreign_key: :authored_by_principal_id
    belongs_to :decided_by, class_name: "Identity::Principal", foreign_key: :decided_by_principal_id, optional: true

    validates :version, numericality: { only_integer: true, greater_than: 0 }, uniqueness: { scope: :customer_request_id }
    validates :summary, presence: true, length: { in: 3..4000 }
    validates :digest, format: { with: /\Asha256:[0-9a-f]{64}\z/ }
    validates :author_kind, inclusion: { in: AUTHOR_KINDS }
    validate { validate_same_enterprise(:customer_request, :supersedes, :trigger_work_order, :authored_by, :decided_by) }
    validate :sealed_content, on: :update
    validate :not_approved_by_author

    scope :newest_first, -> { order(version: :desc) }

    def items_list
      Array(items)
    end

    private

    def sealed_content
      changed = SEALED_ATTRIBUTES & changed_attribute_names_to_save
      errors.add(:base, "plan content is sealed once submitted (#{changed.join(', ')}); submit a new version instead") if changed.any?
    end

    def not_approved_by_author
      return unless %w[approved superseded].include?(status) && decided_by_principal_id.present?

      errors.add(:decided_by, "cannot be the plan's author") if decided_by_principal_id == authored_by_principal_id
    end
  end
end
