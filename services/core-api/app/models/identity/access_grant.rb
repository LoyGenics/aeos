module Identity
  # Explicit, scoped permission. company_id NULL means enterprise-wide scope.
  #
  #   enterprise_admin — full administration of the enterprise (unscoped)
  #   auditor          — read audit/security records (unscoped)
  #   viewer           — read organization data (enterprise-wide or one company)
  #   company_manager  — manage one company (scoped; write actions arrive in M3+)
  class AccessGrant < ApplicationRecord
    include EnterpriseScoped

    ROLES = %w[enterprise_admin company_manager viewer auditor].freeze

    enum :role, ROLES.index_by(&:itself), validate: true

    belongs_to :principal, class_name: "Identity::Principal", inverse_of: :access_grants
    belongs_to :company, class_name: "Organizations::Company", optional: true
    belongs_to :granted_by, class_name: "Identity::Principal", foreign_key: :granted_by_principal_id, optional: true

    validates :company, absence: true, if: -> { enterprise_admin? || auditor? }
    validates :company, presence: true, if: :company_manager?
    validate { validate_same_enterprise(:principal, :company) }

    scope :active, -> { where(revoked_at: nil) }

    def scope_type
      company_id.nil? ? "enterprise" : "company"
    end
  end
end
