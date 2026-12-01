module Capabilities
  # A person's held-out assessment of an agent skill (ADR-0029), computed by
  # Aeos::CapabilityGates from recorded Work Orders, runs and episodes.
  # Append-only; failed assessments are kept as negative results.
  class Assessment < ApplicationRecord
    self.table_name = "capability_assessments"

    include EnterpriseScoped

    belongs_to :agent_skill, class_name: "Capabilities::AgentSkill", inverse_of: :assessments
    belongs_to :capability_transfer, class_name: "Capabilities::Transfer", optional: true
    belongs_to :assessor_principal, class_name: "Identity::Principal"
    has_many :cases, -> { order(:created_at, :id) }, class_name: "Capabilities::AssessmentCase", inverse_of: :assessment

    validates :case_count, numericality: { only_integer: true, greater_than_or_equal_to: 1 }
    validates :passed_case_count, :regression_count, numericality: { only_integer: true, greater_than_or_equal_to: 0 }
    validates :passed, inclusion: { in: [ true, false ] }
    validates :acceptance_rule, inclusion: { in: Aeos::CapabilityGates::ACCEPTANCE_RULES }
    validates :digest, format: { with: Aeos::LessonGates::DIGEST_FORMAT }
    validates :assessed_at, presence: true
    validate { validate_same_enterprise(:agent_skill, :capability_transfer, :assessor_principal) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "capability assessments are append-only" }

    def readonly? = persisted? || super

    # Normalized decimal string, e.g. "0.8" (never a float).
    def pass_rate
      Aeos::LessonGates.normalize_decimal((BigDecimal(passed_case_count) / case_count).round(4).to_s("F"))
    end
  end
end
