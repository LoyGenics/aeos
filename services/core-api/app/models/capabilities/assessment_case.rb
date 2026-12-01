module Capabilities
  # One held-out Work Order of a capability assessment (append-only).
  class AssessmentCase < ApplicationRecord
    self.table_name = "capability_assessment_cases"

    include EnterpriseScoped

    belongs_to :assessment, class_name: "Capabilities::Assessment", inverse_of: :cases
    belongs_to :work_order, class_name: "WorkManagement::WorkOrder"

    validates :result, inclusion: { in: %w[pass fail] }
    validates :work_order_id, uniqueness: { scope: :assessment_id }
    validate { validate_same_enterprise(:assessment, :work_order) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "capability assessment cases are append-only" }

    def readonly? = persisted? || super
  end
end
