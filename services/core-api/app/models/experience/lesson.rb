module Experience
  # A distilled lesson (ADR-0012 §8, ADR-0020). The row carries the lesson's
  # current version, digest and lifecycle status; every content version is an
  # immutable Experience::LessonVersion document, and every change is an
  # append-only Experience::LessonEvent. Lessons are retired, never deleted.
  class Lesson < ApplicationRecord
    self.table_name = "experience_lessons"

    include EnterpriseScoped

    DISTILLATION_LEVELS = Aeos::LessonGates::LEVELS
    STATUSES = Aeos::LessonGates::STATUSES
    EVIDENCE_LEVELS = %w[hypothesis supported].freeze
    DATA_ORIGINS = Aeos::LessonGates::DATA_ORIGINS
    INACTIVE_STATUSES = %w[deprecated retired rejected].freeze

    enum :distillation_level, DISTILLATION_LEVELS.index_by(&:itself), prefix: :level, validate: true
    enum :status, STATUSES.index_by(&:itself), prefix: true, validate: true
    enum :evidence_level, EVIDENCE_LEVELS.index_by(&:itself), prefix: :evidence, validate: true

    belongs_to :company, class_name: "Organizations::Company", optional: true
    belongs_to :source_episode, class_name: "Experience::Episode", optional: true, inverse_of: :lessons
    belongs_to :author_principal, class_name: "Identity::Principal", optional: true
    belongs_to :verified_by_principal, class_name: "Identity::Principal", optional: true
    belongs_to :registry_item_version, class_name: "Standards::RegistryItemVersion", optional: true

    # Timestamps are stored to the second; the UUIDv7 id (monotonic within a PostgreSQL 18
    # session) breaks ties so rows written in the same second keep their insertion order.
    has_many :versions, -> { order(:version) }, class_name: "Experience::LessonVersion", inverse_of: :lesson
    has_many :sources, class_name: "Experience::LessonSource", inverse_of: :lesson
    has_many :source_episodes, through: :sources, source: :episode
    has_many :evaluations, -> { order(:evaluated_at, :created_at, :id) }, class_name: "Experience::LessonEvaluation", inverse_of: :lesson
    has_many :events, -> { order(:occurred_at, :created_at, :id) }, class_name: "Experience::LessonEvent", inverse_of: :lesson
    has_many :outcomes, -> { order(:observed_at, :created_at, :id) }, class_name: "Experience::LessonOutcome", inverse_of: :lesson

    validates :key, :title, :mechanism, presence: true
    validates :key, format: { with: EnterpriseScoped::KEY_FORMAT }
    validates :key, uniqueness: { scope: :enterprise_id, conditions: -> { where.not(status: "retired") } }, unless: :status_retired?
    validates :version, numericality: { only_integer: true, greater_than_or_equal_to: 1 }
    validates :data_origin, inclusion: { in: DATA_ORIGINS }
    validates :digest, presence: true, format: { with: Aeos::LessonGates::DIGEST_FORMAT }
    validates :registry_item_version, presence: true, if: -> { %w[L2 L3].include?(distillation_level) && !status_retired? }
    validate { validate_same_enterprise(:company, :source_episode, :author_principal, :verified_by_principal, :registry_item_version) }

    scope :newest_first, -> { order(updated_at: :desc, created_at: :desc) }

    def retrievable? = Aeos::LessonGates::RETRIEVABLE_STATUSES.include?(status)
    def inactive? = INACTIVE_STATUSES.include?(status)

    # Evaluation at read (ADR-0031): stale once the review date has passed, even
    # before the review sweep records the `stale` status.
    def review_decision(now: Time.current)
      Aeos::LessonGates.review_decision(
        "status" => status, "registry_ref" => registry_item_version_id.present?, "review_by" => review_by&.utc, "now" => now.utc
      )
    end

    def stale?(now: Time.current) = review_decision(now:)["stale"]

    # Lessons whose review date has passed (or is missing) but whose status still says
    # they reach agents: what the review sweep marks stale.
    scope :review_due, lambda { |now|
      where(status: Aeos::LessonGates::REVIEWED_STATUSES, registry_item_version_id: nil)
        .where(arel_table[:review_by].eq(nil).or(arel_table[:review_by].lteq(now)))
    }

    # Contradictions this lesson takes part in, on either side.
    def contradictions
      LessonContradiction.where(enterprise_id:).where("lesson_id = :id OR conflicting_lesson_id = :id", id:)
    end

    # Open contradictions whose counterpart is still active block verification
    # and promotion of both lessons.
    def open_contradiction_count
      contradictions.status_open.includes(:lesson, :conflicting_lesson).count do |contradiction|
        counterpart = contradiction.lesson_id == id ? contradiction.conflicting_lesson : contradiction.lesson
        !counterpart.inactive?
      end
    end

    # Bulk form of #open_contradiction_count for list endpoints: { lesson_id => count }.
    def self.open_contradiction_counts(lessons)
      ids = lessons.map(&:id)
      return {} if ids.empty?

      rows = LessonContradiction.status_open.where(lesson_id: ids).or(LessonContradiction.status_open.where(conflicting_lesson_id: ids))
                                .pluck(:lesson_id, :conflicting_lesson_id)
      statuses = where(id: rows.flatten.uniq).pluck(:id, :status).to_h
      counts = Hash.new(0)
      rows.each do |lesson_id, conflicting_id|
        counts[lesson_id] += 1 unless INACTIVE_STATUSES.include?(statuses[conflicting_id])
        counts[conflicting_id] += 1 unless INACTIVE_STATUSES.include?(statuses[lesson_id])
      end
      ids.index_with { counts[_1] }
    end

    # Bulk latest evaluation per lesson: { lesson_id => LessonEvaluation }.
    def self.latest_evaluations(lessons)
      LessonEvaluation.where(lesson_id: lessons.map(&:id)).order(:evaluated_at, :created_at, :id).group_by(&:lesson_id).transform_values(&:last)
    end

    def current_version_record
      versions.find_by(version:)
    end

    HISTORY_COLUMNS = %i[version change_kind created_by_principal_id rolled_back_to_version].freeze

    # Revisions can inherit content. A rollback resumes the restored version's lineage.
    def content_author_principal_ids(at_version: version)
      history = versions.pluck(*HISTORY_COLUMNS).index_by(&:first)
      self.class.content_authors_from(history, author_principal_id, at_version)
    end

    # Bulk form for lists (one query): { lesson_id => content author principal ids at the current version }.
    def self.content_author_principal_ids_for(lessons)
      return {} if lessons.empty?

      histories = LessonVersion.where(lesson_id: lessons.map(&:id)).pluck(:lesson_id, *HISTORY_COLUMNS)
                               .group_by(&:first).transform_values { |rows| rows.map { _1.drop(1) }.index_by(&:first) }
      lessons.to_h { [ _1.id, content_authors_from(histories.fetch(_1.id, {}), _1.author_principal_id, _1.version) ] }
    end

    def self.content_authors_from(history, author_principal_id, at_version)
      authors = [ author_principal_id ]
      while (entry = history[at_version])
        _, kind, principal_id, restored_version = entry
        authors << principal_id if kind == "revised"
        at_version = restored_version || at_version - 1
      end
      authors.compact.uniq
    end

    def latest_evaluation
      evaluations.reorder(evaluated_at: :desc, created_at: :desc, id: :desc).first
    end
  end
end
