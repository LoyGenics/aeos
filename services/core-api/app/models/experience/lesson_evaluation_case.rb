module Experience
  # One recorded episode used as a held-out case of an evaluation (append-only).
  class LessonEvaluationCase < ApplicationRecord
    self.table_name = "experience_lesson_evaluation_cases"

    include EnterpriseScoped

    belongs_to :evaluation, class_name: "Experience::LessonEvaluation", inverse_of: :cases
    belongs_to :episode, class_name: "Experience::Episode"
    belongs_to :work_order, class_name: "WorkManagement::WorkOrder"

    validates :result, inclusion: { in: %w[pass fail] }
    validates :episode_id, uniqueness: { scope: :evaluation_id }
    validate { validate_same_enterprise(:evaluation, :episode, :work_order) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "lesson evaluation cases are append-only" }

    def readonly? = persisted? || super
  end
end
