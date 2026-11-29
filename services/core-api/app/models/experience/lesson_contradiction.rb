module Experience
  # Two lessons with overlapping applicability and conflicting recommendations
  # (ADR-0020). An open contradiction blocks verification and promotion of both
  # lessons until a person resolves it, the lesson is revised, or the
  # counterpart becomes inactive. Rows are resolved, never deleted.
  class LessonContradiction < ApplicationRecord
    self.table_name = "experience_lesson_contradictions"

    include EnterpriseScoped

    RESOLUTIONS = %w[not_conflicting superseded_by_revision counterpart_inactive].freeze

    enum :status, { open: "open", resolved: "resolved" }, prefix: true, validate: true

    belongs_to :lesson, class_name: "Experience::Lesson"
    belongs_to :conflicting_lesson, class_name: "Experience::Lesson"
    belongs_to :resolved_by_principal, class_name: "Identity::Principal", optional: true

    validates :resolution, inclusion: { in: RESOLUTIONS }, allow_nil: true
    validates :conflicting_lesson_id, uniqueness: { scope: [ :lesson_id, :lesson_version ] }
    validate { validate_same_enterprise(:lesson, :conflicting_lesson, :resolved_by_principal) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "lesson contradictions are never deleted" }

    def resolve!(resolution:, at:, principal_id: nil, note: nil)
      update!(status: "resolved", resolution:, note:, resolved_at: at, resolved_by_principal_id: principal_id)
    end
  end
end
