module Experience
  # Marks lessons `stale` whose review date has passed (ADR-0031). Evaluation at read
  # already keeps such lessons away from agents; the sweep records the status and an
  # event so a person sees which lessons need re-verification. Idempotent. Runs with
  # the enterprise's daily expiry sweep (schedule target `evolution_expire_temporary`,
  # ADR-0024 amendment) or by hand with `bin/rails aeos:experience:mark_stale_lessons`.
  class LessonReviewSweeper
    def self.call(enterprise:, actor:, now: Time.current, context: {})
      Lesson.where(enterprise:).review_due(now).order(:review_by, :id).to_a.count do |lesson|
        LessonManager.mark_stale!(lesson:, actor:, now:, context:)
      end
    end
  end
end
