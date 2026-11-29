module WorkManagement
  # Append-only state transition ledger for a Work Order. Rows are immutable
  # once persisted.
  class WorkOrderTransition < ApplicationRecord
    self.table_name = "work_order_transitions"

    include EnterpriseScoped

    belongs_to :work_order, class_name: "WorkManagement::WorkOrder", inverse_of: :transitions
    belongs_to :actor_principal, class_name: "Identity::Principal", optional: true

    validates :from_state, :to_state, inclusion: { in: WorkOrder::STATES }
    validates :event, :actor_display, :occurred_at, presence: true
    validate { validate_same_enterprise(:work_order, :actor_principal) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "work order transitions are append-only" }

    def readonly?
      persisted? || super
    end
  end
end
