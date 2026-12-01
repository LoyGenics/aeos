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
    validate do
      validate_same_enterprise(:package, :recipient_agent, :recipient_company, :recipient_skill, :source_company,
                               :imported_by_principal, :quarantined_by_principal, :rolled_back_by_principal)
    end

    def quarantined? = quarantined_at.present?

    def self.quarantined_for?(enterprise_id:, company_id:, package_digest:)
      where(enterprise_id:, recipient_company_id: company_id, package_digest:).where.not(quarantined_at: nil).exists?
    end
  end
end
