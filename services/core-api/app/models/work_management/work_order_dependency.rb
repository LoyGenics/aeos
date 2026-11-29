module WorkManagement
  # Explicit edge "work_order depends on depends_on" (ADR-0025). `blocks` edges
  # keep the dependent from being queued or started until the dependency is
  # accepted; `informs` edges are recorded for planning only. Edges are retired
  # with a reason, never deleted.
  class WorkOrderDependency < ApplicationRecord
    self.table_name = "work_order_dependencies"

    include EnterpriseScoped

    KINDS = %w[blocks informs].freeze

    enum :kind, KINDS.index_by(&:itself), prefix: true, validate: true

    belongs_to :work_order, class_name: "WorkManagement::WorkOrder"
    belongs_to :depends_on, class_name: "WorkManagement::WorkOrder", foreign_key: :depends_on_work_order_id
    belongs_to :created_by, class_name: "Identity::Principal", foreign_key: :created_by_principal_id, optional: true

    validates :origin, :created_by_display, presence: true
    validate { validate_same_enterprise(:work_order, :depends_on, :created_by) }
    validate :not_self

    scope :active, -> { where(retired_at: nil) }

    def active?
      retired_at.nil?
    end

    private

    def not_self
      errors.add(:depends_on, "cannot be the work order itself") if work_order_id.present? && work_order_id == depends_on_work_order_id
    end
  end
end
