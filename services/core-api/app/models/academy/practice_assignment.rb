module Academy
  # Links a learner and an immutable brief version to the Work Order that records practice.
  class PracticeAssignment < ApplicationRecord
    self.table_name = "academy_practice_assignments"

    include EnterpriseScoped

    belongs_to :brief, class_name: "Academy::Brief"
    belongs_to :work_order, class_name: "WorkManagement::WorkOrder"
    belongs_to :learner, class_name: "Workforce::Agent"

    validate { validate_same_enterprise(:brief, :work_order, :learner) }
    validate :company_matches
    validates :idempotency_key, presence: true, length: { maximum: 128 }
    validates :request_digest, format: { with: /\A[a-f0-9]{64}\z/ }

    def self.for_work_order(work_order)
      find_by(enterprise_id: work_order.enterprise_id, work_order_id: work_order.id)
    end

    def learner_eligible?
      learner.status_active? && learner.current_company_ids.include?(work_order.company_id)
    end

    def readonly? = persisted?

    private

    def company_matches
      return if brief.nil? || work_order.nil? || brief.company_id == work_order.company_id

      errors.add(:work_order, "must belong to the brief's company")
    end
  end
end
