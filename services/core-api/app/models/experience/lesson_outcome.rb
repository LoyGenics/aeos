module Experience
  # Observed outcome of a completed run that pinned the lesson. Whether it
  # regressed is read from the recorded episode (append-only, ADR-0020).
  class LessonOutcome < ApplicationRecord
    self.table_name = "experience_lesson_outcomes"

    include EnterpriseScoped

    belongs_to :lesson, class_name: "Experience::Lesson", inverse_of: :outcomes
    belongs_to :agent_run, class_name: "Execution::AgentRun"
    belongs_to :episode, class_name: "Experience::Episode"
    belongs_to :recorded_by_principal, class_name: "Identity::Principal", optional: true

    validates :action, inclusion: { in: %w[none deprecated] }
    validates :agent_run_id, uniqueness: { scope: :lesson_id }
    validates :observed_at, presence: true
    validate { validate_same_enterprise(:lesson, :agent_run, :episode, :recorded_by_principal) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "lesson outcomes are append-only" }

    def readonly? = persisted? || super
  end
end
