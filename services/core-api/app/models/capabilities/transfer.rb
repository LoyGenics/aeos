module Capabilities
  # Import of a capability package into one recipient agent (ADR-0029). The
  # recipient skill starts as `candidate`; the transfer is `recognized` only
  # after a recipient-side assessment passes the human gate on the recipient's
  # own held-out work, `rejected` (negative transfer) when it fails, and can be
  # quarantined for its company and rolled back by a person.
  class Transfer < ApplicationRecord
    self.table_name = "capability_transfers"

    include EnterpriseScoped

    STATUSES = %w[pending_assessment recognized rejected rolled_back].freeze

    enum :status, STATUSES.index_by(&:itself), prefix: true, validate: true

    belongs_to :package, class_name: "Capabilities::Package", foreign_key: :capability_package_id, inverse_of: :transfers
    belongs_to :recipient_agent, class_name: "Workforce::Agent"
    belongs_to :recipient_company, class_name: "Organizations::Company"
    belongs_to :recipient_skill, class_name: "Capabilities::AgentSkill", inverse_of: :transfer
    belongs_to :source_company, class_name: "Organizations::Company", optional: true
    belongs_to :imported_by_principal, class_name: "Identity::Principal"
    belongs_to :quarantined_by_principal, class_name: "Identity::Principal", optional: true
    belongs_to :rolled_back_by_principal, class_name: "Identity::Principal", optional: true
    has_many :assessments, class_name: "Capabilities::Assessment", foreign_key: :capability_transfer_id, inverse_of: :capability_transfer

    validates :source_kind, inclusion: { in: %w[same_enterprise external] }
    validates :scope, inclusion: { in: Aeos::CapabilityGates::SCOPES - %w[agent] }
    validates :package_digest, format: { with: Aeos::LessonGates::DIGEST_FORMAT }
    validates :compatibility, :cost, presence: true
    # Recorded at import (ADR-0034); nil only for transfers imported before it.
    validates :compatibility_class, inclusion: { in: Aeos::CapabilityGates::IMPORTABLE_CLASSES }, on: :create
    validate do
      validate_same_enterprise(:package, :recipient_agent, :recipient_company, :recipient_skill, :source_company,
                               :imported_by_principal, :quarantined_by_principal, :rolled_back_by_principal)
    end
    # The compatibility evaluated at import is what the recipient's assessment is
    # held to; it never changes afterwards.
    validate(on: :update) do
      errors.add(:compatibility, "is recorded at import and cannot change") if will_save_change_to_compatibility? || will_save_change_to_compatibility_class?
    end

    def quarantined? = quarantined_at.present?

    def rolled_back? = status_rolled_back?

    # The class the recipient's assessment is held to: a transfer imported
    # before ADR-0034 (no class) is treated as cross-technology (fail closed).
    def effective_compatibility_class = compatibility_class || "cross_technology"

    # The negative-transfer monitor found regressions after recognition, and no
    # person has quarantined, rolled back or re-verified the skill since.
    def quarantine_recommended?
      negative_transfer_detected_at.present? && !quarantined? && !rolled_back? && flagged_since_latest_verification?
    end

    # Whether the latest finding was made after the skill's latest passing
    # assessment (a person's re-verification starts a new monitoring window).
    def flagged_since_latest_verification?
      return false unless negative_transfer_finding.is_a?(Hash)

      negative_transfer_finding["verification_assessment_id"] == latest_passed_assessment_id
    end

    def latest_passed_assessment_id
      Assessment.where(enterprise_id:, agent_skill_id: recipient_skill_id, passed: true).order(assessed_at: :desc, id: :desc).pick(:id)
    end

    # Whether the package is quarantined for the company: by its digest, or —
    # given its document — by any package sharing its identity
    # (Package.same_identity: digest, package_id or lesson content).
    def self.quarantined_for?(enterprise_id:, company_id:, package_digest: nil, document: nil)
      quarantined = where(enterprise_id:, recipient_company_id: company_id).where.not(quarantined_at: nil)
      return quarantined.exists?(package_digest:) unless document

      quarantined.exists?(capability_package_id: Package.same_identity(enterprise_id, document).select(:id))
    end
  end
end
