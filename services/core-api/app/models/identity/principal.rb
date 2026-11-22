module Identity
  # Authorization subject: a human, an AI agent or a service. Being part of the
  # organization never grants access by itself — only AccessGrants do.
  class Principal < ApplicationRecord
    include EnterpriseScoped

    ENTERPRISE_WIDE_ROLES = %w[enterprise_admin viewer auditor].freeze

    has_secure_password validations: false

    enum :kind, { human: "human", ai: "ai", service: "service" }, validate: true
    enum :status, { active: "active", disabled: "disabled" }, prefix: true, validate: true

    belongs_to :agent, class_name: "Workforce::Agent", optional: true
    has_many :access_grants, class_name: "Identity::AccessGrant", inverse_of: :principal
    has_many :active_grants, -> { where(revoked_at: nil) }, class_name: "Identity::AccessGrant", inverse_of: :principal
    has_many :api_tokens, class_name: "Identity::ApiToken", inverse_of: :principal
    has_many :sessions, class_name: "Identity::Session", inverse_of: :principal

    normalizes :email, with: ->(email) { email.strip.downcase }

    validates :display_name, presence: true
    validates :email, presence: true, uniqueness: { case_sensitive: false }, if: :human?
    validates :password, length: { minimum: 12 }, allow_nil: true
    validates :password_digest, presence: true, if: :human?
    validates :password_digest, absence: true, unless: :human?
    validates :agent, presence: true, if: :ai?
    validate { validate_same_enterprise(:agent) }

    def grant_roles
      @grant_roles ||= active_grants.to_a
    end

    def has_role?(role)
      grant_roles.any? { |g| g.role == role.to_s }
    end

    # True when the principal holds any enterprise-scoped (company_id NULL) grant.
    def enterprise_wide_access?
      grant_roles.any? { |g| g.company_id.nil? && ENTERPRISE_WIDE_ROLES.include?(g.role) }
    end

    # Company ids explicitly granted (company-scoped grants only).
    def granted_company_ids
      grant_roles.filter_map(&:company_id).uniq
    end

    def any_access?
      grant_roles.any?
    end
  end
end
