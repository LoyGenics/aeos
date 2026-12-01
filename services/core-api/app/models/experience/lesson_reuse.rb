module Experience
  # Classification and retention of a lesson's source evidence (ADR-0040),
  # evaluated at read from its source episodes (Experience::LessonSource):
  #
  #   source_classification  highest access.classification of the source episodes
  #                          (`internal` without sources: no episode data in it)
  #   evidence_retain_until  latest retention date of the source episodes; null when
  #                          there are none or one is retained indefinitely
  #   evidence_expired       every source episode is past its retention date: the
  #                          lesson relies only on expired evidence and is never reused
  #
  # A Work Order receives a lesson only when the lesson's evidence has not expired
  # and its source classification does not exceed the Work Order's.
  module LessonReuse
    module_function

    # { lesson_id => facts } for many lessons in one query.
    def facts(lessons, today: Episode.today)
      ids = lessons.map(&:id)
      rows = ids.empty? ? [] : LessonSource.where(lesson_id: ids).joins(:episode)
                                           .pluck(:lesson_id, "experience_episodes.classification", Arel.sql(Episode::RETAIN_UNTIL_SQL))
      by_lesson = rows.group_by(&:first)
      ids.index_with do |id|
        sources = by_lesson.fetch(id, [])
        dates = sources.map(&:last)
        retain_until = sources.any? && dates.none?(&:nil?) ? dates.max : nil
        {
          "source_classification" => Aeos::DataClassification.highest(sources.map { _1[1] }),
          "evidence_retain_until" => retain_until,
          "evidence_expired" => retain_until.present? && retain_until < today.iso8601
        }
      end
    end

    def facts_for(lesson, today: Episode.today) = facts([ lesson ], today:).fetch(lesson.id)

    # Why the Work Order may not receive a lesson with these facts, or nil.
    def work_order_refusal(facts, work_order)
      return "evidence_retention_expired" if facts["evidence_expired"]
      return "classification_exceeds_work_order" if Aeos::DataClassification.exceeds?(facts["source_classification"], work_order.data_classification)

      nil
    end

    # Why a lesson's content may not leave in a capability package, or nil: it relies
    # only on expired evidence, or a source episode is expired or lacks a person's
    # reuse consent (Experience::Episode#export_refusal).
    def export_refusal(lesson, today: Episode.today)
      return "evidence_retention_expired" if facts_for(lesson, today:)["evidence_expired"]

      refusals = lesson.source_episodes.includes(:rights).map { _1.export_refusal(today:) }
      return "source_reuse_consent_missing" if refusals.include?("reuse_consent_missing")
      return "source_retention_expired" if refusals.include?("retention_expired")

      nil
    end
  end
end
