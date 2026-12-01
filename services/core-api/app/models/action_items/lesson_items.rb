module ActionItems
  # Shared loading, rules and eligibility for lesson items (ADR-0020, ADR-0031).
  # The thresholds come from Aeos::LessonGates, which Experience::LessonManager
  # enforces when the step is performed.
  module LessonItems
    MAX_SOURCE_EPISODES = 3

    module_function

    def evaluation_rule
      "Held-out evaluation: at least #{Aeos::LessonGates::MIN_HELD_OUT_CASES} admissible case (a recorded episode of another " \
        "Work Order of the lesson's company and data origin, never one of its source episodes), at least " \
        "#{percent(Aeos::LessonGates::MIN_PASS_RATE)} (#{Aeos::LessonGates::MIN_PASS_RATE.numerator} of " \
        "#{Aeos::LessonGates::MIN_PASS_RATE.denominator}) of cases passing independent verification, and zero regressions."
    end

    def verification_rule
      "Verification: a person who did not author the lesson or any revision it inherits (the verifier is not an author), after a " \
        "passing evaluation of the current version, with a structured recommendation and no open contradiction. Only a person " \
        "verifies; agents and services never do (ADR-0020)."
    end

    def percent(rate) = "#{(rate * 100).to_i}%"

    def load(context, scope, limit:)
      lessons = scope.includes(:company).order(:updated_at, :id).limit(limit).to_a
      total = context.total(scope, lessons, limit)
      return [ total, [], {} ] if lessons.empty?

      facts = {
        authors: Experience::Lesson.content_author_principal_ids_for(lessons),
        evaluations: Experience::Lesson.latest_evaluations(lessons),
        contradictions: Experience::Lesson.open_contradiction_counts(lessons),
        sources: Experience::LessonSource.where(lesson_id: lessons.map(&:id)).order(:created_at, :id).pluck(:lesson_id, :episode_id)
                                         .group_by(&:first).transform_values { _1.map(&:last) }
      }
      [ total, lessons, facts ]
    end

    def item(context, lesson, facts, kind:, step:, action:, rule:, blockers:)
      evaluation = facts[:evaluations][lesson.id]
      evidence = [ Evidence.lesson(lesson) ]
      evidence << Evidence.lesson_evaluation(lesson, evaluation) if evaluation
      facts[:sources].fetch(lesson.id, []).first(MAX_SOURCE_EPISODES).each do |episode_id|
        evidence << Evidence.episode(episode_id, "Source episode #{episode_id.first(8)}")
      end
      Item.new(
        kind:, step:, subject_type: "lesson", subject_id: lesson.id, subject_key: lesson.key, title: lesson.title, company: lesson.company,
        waiting_since: lesson.updated_at, action:, acceptance_rule: rule, evidence:,
        blocker: blockers.presence&.join("; "),
        ineligibility_reason: ineligibility(context, lesson, facts[:authors].fetch(lesson.id, []))
      )
    end

    def common_blockers(lesson, facts)
      blockers = []
      blockers << "the lesson has no recorded author, so independence cannot be shown" if lesson.author_principal_id.nil?
      blockers << "it contradicts an active lesson; resolve the contradiction first" if facts[:contradictions].fetch(lesson.id, 0).positive?
      blockers
    end

    def ineligibility(context, lesson, authors)
      principal = context.principal
      return Eligibility.not_person(principal, "verify a lesson") unless principal.human?
      return Eligibility.no_manage(lesson.company) unless context.policy(lesson).transition?
      return unless authors.include?(principal.id)

      "you authored this lesson or a revision it inherits; an independent person must evaluate and verify it"
    end
  end
end
