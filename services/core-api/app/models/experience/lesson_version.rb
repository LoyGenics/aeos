module Experience
  # One immutable content version of a lesson: the verbatim
  # aeos.experience-lesson-version/v1 document and its canonical digest. Runs pin
  # (lesson id, version, digest) in harness.experience_refs (ADR-0020).
  class LessonVersion < ApplicationRecord
    self.table_name = "experience_lesson_versions"

    include EnterpriseScoped

    CHANGE_KINDS = %w[created revised promoted rolled_back].freeze

    belongs_to :lesson, class_name: "Experience::Lesson", inverse_of: :versions
    belongs_to :registry_item_version, class_name: "Standards::RegistryItemVersion", optional: true
    belongs_to :created_by_principal, class_name: "Identity::Principal", optional: true

    validates :version, numericality: { only_integer: true, greater_than_or_equal_to: 1 }, uniqueness: { scope: :lesson_id }
    validates :change_kind, inclusion: { in: CHANGE_KINDS }
    validates :distillation_level, inclusion: { in: Aeos::LessonGates::LEVELS }
    validates :digest, format: { with: Aeos::LessonGates::DIGEST_FORMAT }
    validates :document, presence: true
    validate { validate_same_enterprise(:lesson, :registry_item_version, :created_by_principal) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "lesson versions are append-only" }

    def readonly? = persisted? || super
  end
end
