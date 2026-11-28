module Experience
  # Distilled organizational lesson tracked through the evidence-gated
  # promotion pipeline: candidate -> evaluated -> verified -> promoted ->
  # monitored -> deprecated | retired.
  class Lesson < ApplicationRecord
    self.table_name = "experience_lessons"

    include EnterpriseScoped

    DISTILLATION_LEVELS = %w[L1 L2 L3].freeze
    STATUSES = %w[candidate evaluated verified promoted monitored deprecated retired].freeze
    EVIDENCE_LEVELS = %w[hypothesis supported].freeze

    enum :distillation_level, DISTILLATION_LEVELS.index_by(&:itself), prefix: :level, validate: true
    enum :status, STATUSES.index_by(&:itself), prefix: true, validate: true
    enum :evidence_level, EVIDENCE_LEVELS.index_by(&:itself), prefix: :evidence, validate: true

    belongs_to :company, class_name: "Organizations::Company", optional: true
    belongs_to :source_episode, class_name: "Experience::Episode", optional: true, inverse_of: :lessons

    validates :key, :title, :mechanism, presence: true
    validates :key, format: { with: EnterpriseScoped::KEY_FORMAT }
    validates :version, numericality: { only_integer: true, greater_than_or_equal_to: 1 }, uniqueness: { scope: [ :enterprise_id, :key ] }
    validate { validate_same_enterprise(:company, :source_episode) }

    scope :newest_first, -> { order(updated_at: :desc, created_at: :desc) }
  end
end
