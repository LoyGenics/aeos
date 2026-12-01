module WorkManagement
  # One revision of a Business Analyst question about a Work Order (ADR-0032).
  # Revision 1 is the question as a run asked it; each answer by a person is the
  # next revision, superseding the previous one. Rows are append-only (database
  # trigger, Governance::AppendOnlyGuard); nothing is edited.
  class Clarification < ApplicationRecord
    self.table_name = "work_order_clarifications"

    include EnterpriseScoped

    QUESTION_LENGTH = (5..1000)
    ANSWER_LENGTH = (1..4000)
    DIGEST_FORMAT = /\Asha256:[0-9a-f]{64}\z/
    ANSWERABLE_STATES = %w[draft clarifying blocked].freeze

    belongs_to :work_order, class_name: "WorkManagement::WorkOrder", inverse_of: :clarifications
    belongs_to :asked_by_agent_run, class_name: "Execution::AgentRun"
    belongs_to :answered_by, class_name: "Identity::Principal", foreign_key: :answered_by_principal_id, optional: true
    belongs_to :supersedes, class_name: "WorkManagement::Clarification", foreign_key: :supersedes_clarification_id, optional: true

    validates :sequence, :revision, numericality: { only_integer: true, greater_than_or_equal_to: 1 }
    validates :question, length: { in: QUESTION_LENGTH }
    validates :blocking, inclusion: { in: [ true, false ] }
    validates :analysis_digest, format: { with: DIGEST_FORMAT }
    validates :asked_at, presence: true
    validates :answer, length: { in: ANSWER_LENGTH }, allow_nil: true
    validates :revision, uniqueness: { scope: %i[work_order_id sequence] }
    validate { validate_same_enterprise(:work_order, :asked_by_agent_run, :answered_by, :supersedes) }
    validate :validate_revision_shape

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "work order clarifications are append-only" }

    # Current revisions: not superseded by any later revision.
    scope :current, lambda {
      where.not(id: unscoped.where.not(supersedes_clarification_id: nil).select(:supersedes_clarification_id))
    }
    scope :open, -> { where(answer: nil) }

    def readonly?
      persisted? || super
    end

    def label = "Q-#{sequence}"

    def status = answer.nil? ? "open" : "answered"

    private

    def validate_revision_shape
      if revision == 1
        errors.add(:supersedes_clarification_id, "must be empty on the first revision") if supersedes_clarification_id
        errors.add(:answer, "is recorded as a later revision, never with the question") unless answer.nil?
      else
        errors.add(:supersedes_clarification_id, "is required after the first revision") unless supersedes_clarification_id
        errors.add(:answer, "is required after the first revision") if answer.nil?
      end
      return if answer.nil? == answered_by_principal_id.nil? && answer.nil? == answered_at.nil?

      errors.add(:answer, "needs the answering principal and time")
    end
  end
end
