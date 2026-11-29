module Evolution
  # Append-only record of applying an Organization Change Proposal to the real
  # organization, or of reversing such an application (ADR-0024). `effects` is
  # the ordered list of row-level changes; a reversal undoes them in reverse
  # order with new rows and lifecycle changes, never by deleting history.
  class ChangeApplication < ApplicationRecord
    self.table_name = "organization_change_applications"

    include EnterpriseScoped

    KINDS = %w[apply revert].freeze
    IMPACTS = %w[low high].freeze

    enum :kind, KINDS.index_by(&:itself), prefix: true, validate: true

    belongs_to :proposal, class_name: "Evolution::OrganizationChangeProposal", foreign_key: :organization_change_proposal_id,
                          inverse_of: :applications
    belongs_to :reverses, class_name: "Evolution::ChangeApplication", foreign_key: :reverses_application_id, optional: true
    belongs_to :actor_principal, class_name: "Identity::Principal", optional: true
    has_one :reversal, class_name: "Evolution::ChangeApplication", foreign_key: :reverses_application_id, inverse_of: :reverses

    validates :impact, inclusion: { in: IMPACTS }
    validates :actor_display, :occurred_at, presence: true
    validates :interventions_digest, format: { with: /\Asha256:[0-9a-f]{64}\z/ }
    validates :reason, presence: true, if: :kind_revert?
    validates :reverses, presence: true, if: :kind_revert?
    validate { validate_same_enterprise(:proposal, :reverses, :actor_principal) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "organization change applications are append-only" }

    def readonly?
      persisted? || super
    end
  end
end
