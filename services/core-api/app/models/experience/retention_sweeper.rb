module Experience
  # Records retention expiry of sealed episodes (ADR-0040). Evaluation at read
  # already keeps an episode past its retention date (and a lesson relying only on
  # such episodes) away from retrieval, Academy briefs and exports; the sweep makes
  # it visible: it sets `retention_expired_at` on the episode's rights row with an
  # audit event, and retires the current Academy briefs of lessons that now rely
  # only on expired evidence (the next brief build would not rebuild them). Nothing
  # is deleted. Idempotent. Runs with the enterprise's daily expiry operation
  # (schedule target `evolution_expire_temporary`) or by hand with
  # `bin/rails aeos:experience:mark_expired_episodes`.
  class RetentionSweeper
    Result = Data.define(:episodes_marked_expired, :lesson_briefs_retired)

    def self.call(enterprise:, actor:, now: Time.current, context: {})
      now = now.utc.change(usec: 0)
      today = Episode.today(now)
      recorded = EpisodeRights.where(enterprise_id: enterprise.id).where.not(retention_expired_at: nil).select(:episode_id)
      episodes = Episode.where(enterprise:).retention_expired(today).where.not(id: recorded).order(:recorded_at, :id).to_a
      marked = episodes.count do |episode|
        EpisodeRights.transaction do
          rights = EpisodeRights.for!(episode).lock!
          next false if rights.retention_expired_at

          rights.update!(retention_expired_at: now)
          Governance::AuditEvent.record!(
            enterprise:, action: "experience.episode_retention_expired", actor:, subject: episode, subject_key: episode.episode_id,
            data: { retain_until: episode.retain_until.iso8601, legal_hold: episode.legal_hold?, data_origin: episode.data_origin }.merge(context),
            occurred_at: now
          )
          true
        end
      end
      Result.new(episodes_marked_expired: marked, lesson_briefs_retired: retire_lesson_briefs(enterprise, today:, now:))
    end

    def self.retire_lesson_briefs(enterprise, today:, now:)
      lessons = Lesson.where(enterprise:).to_a
      facts = LessonReuse.facts(lessons, today:)
      expired_keys = lessons.select { facts[_1.id]["evidence_expired"] }.map(&:key)
      Academy::BriefBuilder.retire_lesson_topics!(enterprise_id: enterprise.id, lesson_keys: expired_keys, now:)
    end
    private_class_method :retire_lesson_briefs
  end
end
