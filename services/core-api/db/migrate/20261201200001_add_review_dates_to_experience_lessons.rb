# Lesson review dates (ADR-0031): a verified lesson carries the date by which a
# person must re-verify it; past that date it is `stale`, is no longer supplied to
# agents, and returns to verified only through a fresh held-out evaluation.
class AddReviewDatesToExperienceLessons < ActiveRecord::Migration[8.1]
  OLD_STATUSES = "status IN ('candidate', 'evaluated', 'verified', 'promoted', 'monitored', 'deprecated', 'retired', 'rejected')".freeze
  NEW_STATUSES = "status IN ('candidate', 'evaluated', 'verified', 'promoted', 'monitored', 'stale', 'deprecated', 'retired', 'rejected')".freeze

  def change
    add_column :experience_lessons, :review_by, :datetime
    add_index :experience_lessons, [ :enterprise_id, :review_by ], where: "status IN ('verified', 'monitored')"
    remove_check_constraint :experience_lessons, OLD_STATUSES, name: "experience_lessons_status_check"
    add_check_constraint :experience_lessons, NEW_STATUSES, name: "experience_lessons_status_check"
  end
end
