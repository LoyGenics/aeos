# Applied-lesson attribution (ADR-0031): an outcome names the exact digest of the
# pinned lesson version and records, from the run's metadata and the episode,
# what was supplied and what was observed (an association, never a cause).
class AddAttributionToExperienceLessonOutcomes < ActiveRecord::Migration[8.1]
  def change
    add_column :experience_lesson_outcomes, :pinned_digest, :string
    add_column :experience_lesson_outcomes, :attribution, :jsonb, null: false, default: {}
    add_check_constraint :experience_lesson_outcomes, "pinned_digest IS NULL OR pinned_digest ~ '^sha256:[0-9a-f]{64}$'",
                         name: "experience_lesson_outcomes_pinned_digest_format"
  end
end
