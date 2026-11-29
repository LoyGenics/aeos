module Experience
  # An independent held-out evaluation of one lesson version, computed by
  # Aeos::LessonGates from recorded episodes and runs (append-only; failed
  # evaluations are kept as negative results).
  class LessonEvaluation < ApplicationRecord
    self.table_name = "experience_lesson_evaluations"

    include EnterpriseScoped

    belongs_to :lesson, class_name: "Experience::Lesson", inverse_of: :evaluations
    belongs_to :evaluator_principal, class_name: "Identity::Principal"
    has_many :cases, class_name: "Experience::LessonEvaluationCase", foreign_key: :evaluation_id, inverse_of: :evaluation

    validates :lesson_version, numericality: { only_integer: true, greater_than_or_equal_to: 1 }
    validates :data_origin, inclusion: { in: Aeos::LessonGates::DATA_ORIGINS }
    validates :digest, :lesson_digest, format: { with: Aeos::LessonGates::DIGEST_FORMAT }
    validates :case_count, numericality: { only_integer: true, greater_than_or_equal_to: 1 }
    validates :passed, inclusion: { in: [ true, false ] }
    validate { validate_same_enterprise(:lesson, :evaluator_principal) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "lesson evaluations are append-only" }

    def readonly? = persisted? || super
  end
end
