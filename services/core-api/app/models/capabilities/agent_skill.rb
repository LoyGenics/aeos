module Capabilities
  # One skill of one AI agent (ADR-0029): a Standards registry skill key or an
  # enterprise capability key, with a status backed by evidence and held-out
  # assessments. Distinct from Capabilities::Capability, which is what an org
  # unit is accountable for. A skill name never implies proficiency; it is
  # derived from assessments (Aeos::CapabilityGates.proficiency).
  class AgentSkill < ApplicationRecord
    self.table_name = "agent_skills"

    include EnterpriseScoped

    enum :status, Aeos::CapabilityGates::STATUSES.index_by(&:itself), prefix: true, validate: true
    enum :origin, Aeos::CapabilityGates::ORIGINS.index_by(&:itself), prefix: true, validate: true
    enum :skill_source, { registry_skill: "registry_skill", capability: "capability" }, prefix: :source, validate: true

    belongs_to :agent, class_name: "Workforce::Agent"
    belongs_to :company, class_name: "Organizations::Company"
    belongs_to :registry_item_version, class_name: "Standards::RegistryItemVersion", optional: true
    belongs_to :capability, class_name: "Capabilities::Capability", optional: true
    belongs_to :practice_assignment, class_name: "Academy::PracticeAssignment", optional: true
    belongs_to :opened_by_principal, class_name: "Identity::Principal"
    belongs_to :verified_by_principal, class_name: "Identity::Principal", optional: true

    has_many :events, -> { order(:occurred_at, :id) }, class_name: "Capabilities::SkillEvent", inverse_of: :agent_skill
    has_many :evidence, -> { order(:recorded_at, :id) }, class_name: "Capabilities::Evidence", inverse_of: :agent_skill
    has_many :assessments, -> { order(:assessed_at, :id) }, class_name: "Capabilities::Assessment", inverse_of: :agent_skill
    has_one :transfer, class_name: "Capabilities::Transfer", foreign_key: :recipient_skill_id, inverse_of: :recipient_skill

    validates :skill_key, presence: true, length: { maximum: 200 }, format: { with: EnterpriseScoped::KEY_FORMAT }
    validates :registry_item_version, presence: true, if: :source_registry_skill?
    validates :capability, presence: true, if: :source_capability?
    validates :practice_assignment, presence: true, if: :origin_practice?
    validate { validate_same_enterprise(:agent, :company, :registry_item_version, :capability, :practice_assignment, :opened_by_principal, :verified_by_principal) }

    scope :live, -> { where.not(status: "revoked") }

    def latest_assessment
      assessments.max_by { [ _1.assessed_at, _1.id ] }
    end

    def proficiency
      latest = latest_assessment
      Aeos::CapabilityGates.proficiency(latest && { "id" => latest.id, "passed" => latest.passed, "case_count" => latest.case_count,
                                                    "passed_case_count" => latest.passed_case_count })
    end

    def latest_passed_assessment
      assessments.select(&:passed).max_by { [ _1.assessed_at, _1.id ] }
    end

    def known_weaknesses
      assessments.flat_map do |assessment|
        assessment.cases.select { _1.result == "fail" }.map do |kase|
          { "assessment_id" => assessment.id, "work_order_id" => kase.work_order_id, "failure_codes" => kase.failure_codes }
        end
      end.sort_by { [ _1["assessment_id"], _1["work_order_id"] ] }
    end

    def registry_version = registry_item_version&.version
    def registry_digest = registry_item_version&.digest

    def audit_key = "#{agent.handle}:#{skill_key}"
  end
end
