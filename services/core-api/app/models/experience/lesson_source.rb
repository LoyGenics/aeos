module Experience
  # A recorded episode a lesson was distilled from (append-only).
  class LessonSource < ApplicationRecord
    self.table_name = "experience_lesson_sources"

    include EnterpriseScoped

    belongs_to :lesson, class_name: "Experience::Lesson", inverse_of: :sources
    belongs_to :episode, class_name: "Experience::Episode"

    validates :episode_id, uniqueness: { scope: :lesson_id }
    validate { validate_same_enterprise(:lesson, :episode) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "lesson sources are append-only" }

    def readonly? = persisted? || super
  end
end
