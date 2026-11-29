module Experience
  # Append-only sealed experience episode (ADR-0012).
  # Operational storage strictly forbids `synthetic_fixture` in both Ruby and
  # PostgreSQL CHECK constraints. Payload is stored verbatim and immutable.
  class Episode < ApplicationRecord
    self.table_name = "experience_episodes"

    include EnterpriseScoped

    ALLOWED_ORIGINS = %w[production research].freeze

    belongs_to :company, class_name: "Organizations::Company", optional: true
    belongs_to :work_order, class_name: "WorkManagement::WorkOrder", optional: true
    has_many :lessons, class_name: "Experience::Lesson", foreign_key: :source_episode_id, inverse_of: :source_episode

    validates :episode_id, :version, :governing_risk, :outcome_status, :visibility, :classification, :recorded_at, :payload, :created_at, presence: true
    validates :version, numericality: { only_integer: true, greater_than_or_equal_to: 1 }, uniqueness: { scope: [ :enterprise_id, :episode_id ] }
    validates :data_origin, inclusion: { in: ALLOWED_ORIGINS, message: "must be 'production' or 'research' (synthetic_fixture is forbidden)" }
    validates :digest, presence: true, format: { with: /\Asha256:[0-9a-f]{64}\z/ }
    validate { validate_same_enterprise(:company, :work_order) }

    scope :newest_first, -> { order(recorded_at: :desc, created_at: :desc) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "experience episodes are append-only" }

    def readonly?
      persisted? || super
    end
  end
end
