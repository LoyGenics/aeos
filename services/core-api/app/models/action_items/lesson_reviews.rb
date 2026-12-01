module ActionItems
  # Lessons past their review date (ADR-0031): `stale`, or verified/monitored
  # with a passed or missing review date (stale at read before the sweep
  # records it). Never retrieved, exported or briefed until re-verified.
  module LessonReviews
    KIND = "lesson_review".freeze

    module_function

    def collect(context, limit:)
      base = context.scope(Experience::Lesson)
      total, lessons, facts = LessonItems.load(context, base.where(status: "stale").or(base.review_due(context.now)), limit:)
      [ total, lessons.map { item(context, _1, facts) } ]
    end

    def item(context, lesson, facts)
      action =
        if lesson.status_stale?
          "Re-evaluate it on fresh held-out episodes (stale → evaluated), then verify it, or retire it (lesson page). " \
            "Until then it is never retrieved, exported or briefed."
        else
          due = lesson.review_by ? "its review date #{lesson.review_by.utc.to_date.iso8601} has passed" : "it has no review date"
          "#{due.upcase_first}, so it is already withheld from agents: mark it stale, then re-evaluate and verify it on fresh " \
            "held-out episodes, or retire it (lesson page)."
        end
      rule = "#{LessonItems.evaluation_rule} #{LessonItems.verification_rule} Re-verification sets a new review date " \
             "(default #{Aeos::LessonGates::REVIEW_DEFAULT_DAYS} days, at most #{Aeos::LessonGates::REVIEW_MAX_DAYS}; ADR-0031)."
      LessonItems.item(context, lesson, facts, kind: KIND, step: "review_lesson", action:, rule:, blockers: LessonItems.common_blockers(lesson, facts))
    end
  end
end
