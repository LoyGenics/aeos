module ActionItems
  # Candidate and evaluated lessons awaiting a held-out evaluation and an
  # independent person's verification (ADR-0020).
  module LessonVerifications
    KIND = "lesson_verification".freeze
    STATUSES = %w[candidate evaluated].freeze

    module_function

    def collect(context, limit:)
      total, lessons, facts = LessonItems.load(context, context.scope(Experience::Lesson).where(status: STATUSES), limit:)
      [ total, lessons.map { item(context, _1, facts) } ]
    end

    def item(context, lesson, facts)
      evaluation = facts[:evaluations][lesson.id]
      current_passed = evaluation && evaluation.lesson_version == lesson.version && evaluation.passed
      action =
        if lesson.status_candidate?
          "Record a held-out evaluation of version #{lesson.version} on recorded episodes of other Work Orders, then verify it, " \
            "or reject it (lesson page)."
        elsif current_passed
          "Its held-out evaluation of version #{lesson.version} passed: verify it, or reject it (lesson page)."
        else
          "Its latest held-out evaluation did not pass for version #{lesson.version}: record a new evaluation on other held-out " \
            "episodes, revise it, or reject it (lesson page)."
        end
      blockers = LessonItems.common_blockers(lesson, facts)
      blockers << "an L0 raw lesson must be revised into an L1 insight before it can be verified" if lesson.level_L0?
      unless Aeos::LessonGates.normalized_recommendation(lesson.recommendation).present?
        blockers << "it needs a structured recommendation (revise) before it can be verified"
      end
      LessonItems.item(context, lesson, facts, kind: KIND, step: current_passed ? "verify_lesson" : "evaluate_lesson", action:, blockers:,
                                               rule: "#{LessonItems.evaluation_rule} #{LessonItems.verification_rule}")
    end
  end
end
