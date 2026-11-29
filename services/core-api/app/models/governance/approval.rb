module Governance
  # Approval gate for Work Orders and Organization Change Proposals.
  # Independent review prevents authors from approving their own work, enforced
  # in both Ruby and the PostgreSQL CHECK constraint.
  class Approval < ApplicationRecord
    self.table_name = "approvals"

    include EnterpriseScoped

    enum :status, { pending: "pending", approved: "approved", rejected: "rejected" }, prefix: true, validate: true

    belongs_to :company, class_name: "Organizations::Company", optional: true
    belongs_to :work_order, class_name: "WorkManagement::WorkOrder", optional: true, inverse_of: :approvals
    belongs_to :requested_by, class_name: "Identity::Principal", foreign_key: :requested_by_principal_id, optional: true
    belongs_to :author, class_name: "Identity::Principal", foreign_key: :author_principal_id, optional: true
    belongs_to :resolved_by, class_name: "Identity::Principal", foreign_key: :resolved_by_principal_id, optional: true

    validates :subject_type, :subject_id, :kind, :requested_at, presence: true
    validate { validate_same_enterprise(:company, :work_order, :requested_by, :author, :resolved_by) }
    validate :independent_reviewer_must_not_be_author

    scope :newest_first, -> { order(requested_at: :desc, created_at: :desc) }

    private

    def independent_reviewer_must_not_be_author
      return unless independent_review_required?
      return if resolved_by_principal_id.blank? || author_principal_id.blank?
      return unless resolved_by_principal_id == author_principal_id

      errors.add(:resolved_by_principal_id, "cannot equal author when independent review is required")
    end
  end
end
