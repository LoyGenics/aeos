module Experience
  # Append-only change event of a lesson: every status change, appended version,
  # evaluation, contradiction and monitored outcome (ADR-0020).
  class LessonEvent < ApplicationRecord
    self.table_name = "experience_lesson_events"

    include EnterpriseScoped

    EVENT_TYPES = %w[created transitioned evaluated revised promoted rolled_back contradiction_flagged contradiction_resolved outcome_recorded].freeze

    belongs_to :lesson, class_name: "Experience::Lesson", inverse_of: :events
    belongs_to :actor_principal, class_name: "Identity::Principal", optional: true

    validates :event_type, inclusion: { in: EVENT_TYPES }
    validates :actor_type, inclusion: { in: %w[human ai service system] }
    validates :occurred_at, presence: true
    validate { validate_same_enterprise(:lesson, :actor_principal) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "lesson events are append-only" }

    def readonly? = persisted? || super

    def self.record!(lesson:, event_type:, actor:, occurred_at:, from_status: nil, to_status: nil, reason: nil, data: {})
      create!(
        enterprise_id: lesson.enterprise_id, lesson:, event_type:, from_status:, to_status:,
        lesson_version: lesson.version, actor_type: actor.type, actor_principal_id: actor.principal_id,
        reason:, data:, occurred_at:, created_at: occurred_at
      )
    end
  end
end
