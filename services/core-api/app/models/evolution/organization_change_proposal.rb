module Evolution
  # Evidence-backed structural organizational change proposal (Constitution
  # §14.2–14.6). Validated against organization-change-proposal.v1.schema.json.
  class OrganizationChangeProposal < ApplicationRecord
    self.table_name = "organization_change_proposals"

    include EnterpriseScoped

    STATES = %w[proposed review pilot active reassessment merged retired].freeze
    PROPOSAL_TYPES = %w[
      temporary_specialist temporary_team permanent_role department_create
      department_merge department_retire subsidiary_create reassignment
    ].freeze

    ALLOWED_TRANSITIONS = {
      "proposed" => %w[review retired],
      "review" => %w[pilot retired],
      "pilot" => %w[active reassessment retired],
      "active" => %w[reassessment merged retired],
      "reassessment" => %w[active merged retired],
      "merged" => %w[retired],
      "retired" => []
    }.freeze

    enum :state, STATES.index_by(&:itself), prefix: true, validate: true

    belongs_to :company, class_name: "Organizations::Company", optional: true
    belongs_to :approval, class_name: "Governance::Approval", optional: true
    belongs_to :proposed_by, class_name: "Identity::Principal", foreign_key: :proposed_by_principal_id, optional: true
    has_many :applications, class_name: "Evolution::ChangeApplication", foreign_key: :organization_change_proposal_id, inverse_of: :proposal

    validates :key, presence: true, uniqueness: { scope: :enterprise_id }, format: { with: /\AOCP-[0-9]+\z/ }
    validates :proposal_type, inclusion: { in: PROPOSAL_TYPES }
    validates :title, :capability_gap, presence: true
    validates :version, numericality: { only_integer: true, greater_than_or_equal_to: 1 }
    validate { validate_same_enterprise(:company, :approval, :proposed_by) }
    validate :subsidiary_requires_human_authorization
    validate :payload_conforms_to_contract

    scope :newest_first, -> { order(created_at: :desc) }

    def interventions
      Interventions.list(self)
    end

    # Requires preloaded applications for list views.
    def apply_record
      applications.find(&:kind_apply?)
    end

    def revert_record
      applications.find(&:kind_revert?)
    end

    private

    def subsidiary_requires_human_authorization
      return unless proposal_type == "subsidiary_create" && !human_authorization_required?

      errors.add(:human_authorization_required, "must be true for subsidiary_create proposals")
    end

    def payload_conforms_to_contract
      self.payload = Aeos::Contracts.validate!("organization/organization-change-proposal.v1.schema.json", payload)
    rescue Aeos::Contracts::ValidationError => error
      errors.add(:payload, error.message)
    end
  end
end
