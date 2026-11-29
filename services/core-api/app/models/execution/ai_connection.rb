module Execution
  # One way AEOS reaches an AI provider (ADR-0022). A provider may have several
  # connections (an API key, an official CLI login, a local model). The record
  # names *where* the credential lives — an environment variable on the runner,
  # a keychain label or the official CLI holding the login — and never stores a
  # secret. Connections are retired, never deleted.
  class AiConnection < ApplicationRecord
    self.table_name = "ai_connections"

    include EnterpriseScoped

    AUTH_METHODS = %w[api_key_env official_cli_login oauth_via_official_tool byor local_model].freeze
    CAPABILITIES = %w[coding_agent_session structured_text vision image_generation speech_synthesis video_generation embedding research].freeze
    CLASSIFICATIONS = %w[internal confidential restricted].freeze
    RISKS = %w[low medium high].freeze
    BILLING_MODES = %w[metered_api subscription local_compute free_tier unknown].freeze
    HEALTH_STATUSES = %w[unknown healthy degraded unhealthy].freeze
    QUOTA_STATUSES = %w[unknown available limited exhausted].freeze

    CREDENTIAL_REF_FORMAT = %r{\A(?:env:[A-Z_][A-Z0-9_]{0,127}|keychain:[A-Za-z0-9][A-Za-z0-9 ._@/-]{0,127}|cli:[a-z0-9][a-z0-9._-]{0,63})\z}
    # Which reference kinds each auth method may use (nil: no reference).
    CREDENTIAL_REF_KINDS = {
      "api_key_env" => %w[env],
      "official_cli_login" => %w[cli],
      "oauth_via_official_tool" => %w[cli keychain],
      "byor" => %w[cli keychain env] + [ nil ],
      "local_model" => [ nil ]
    }.freeze
    # A long unbroken run of letters and digits reads as a token, not a label.
    TOKEN_LIKE = /[A-Za-z0-9_\-]{32,}/
    PRICE_FORMAT = /\A(?:0|[1-9]\d{0,5})(?:\.\d{1,6})?\z/
    MODEL_NAME_FORMAT = %r{\A[A-Za-z0-9][A-Za-z0-9._:/@-]{0,119}\z}

    enum :status, { active: "active", retired: "retired" }, prefix: true, validate: true

    belongs_to :cost_company, class_name: "Organizations::Company"
    belongs_to :execution_backend, class_name: "Execution::Backend", optional: true
    belongs_to :created_by, class_name: "Identity::Principal", foreign_key: :created_by_principal_id
    belongs_to :retired_by, class_name: "Identity::Principal", foreign_key: :retired_by_principal_id, optional: true

    before_destroy { throw :abort }

    validates :key, presence: true, uniqueness: { scope: :enterprise_id }, format: { with: EnterpriseScoped::KEY_FORMAT }, length: { maximum: 80 }
    validates :display_name, presence: true, length: { maximum: 120 }
    validates :provider, format: { with: /\A[a-z0-9][a-z0-9._-]{0,62}\z/ }
    validates :auth_method, inclusion: { in: AUTH_METHODS }
    validates :max_data_classification, inclusion: { in: CLASSIFICATIONS }
    validates :max_risk, inclusion: { in: RISKS }
    validates :billing_mode, inclusion: { in: BILLING_MODES }
    validates :health_status, inclusion: { in: HEALTH_STATUSES }
    validates :quota_status, inclusion: { in: QUOTA_STATUSES }
    validates :data_residency, format: { with: /\A[a-z0-9][a-z0-9-]{1,31}\z/ }, allow_nil: true
    validates :health_detail, :quota_detail, length: { maximum: 500 }
    validates :retirement_reason, presence: true, length: { maximum: 500 }, if: :status_retired?
    validate :credential_ref_is_a_reference
    validate :capabilities_are_known
    validate :model_defaults_are_valid
    validate :pricing_is_valid
    validate :retired_connections_are_frozen, on: :update
    validate { validate_same_enterprise(:cost_company, :execution_backend, :created_by, :retired_by) }

    scope :ordered, -> { order(:provider, :key) }

    def credential_ref_kind
      credential_ref&.split(":", 2)&.first
    end

    private

    def credential_ref_is_a_reference
      allowed = CREDENTIAL_REF_KINDS.fetch(auth_method.to_s, [])
      if credential_ref.nil?
        errors.add(:credential_ref, "is required for #{auth_method}") unless allowed.include?(nil)
        return
      end
      unless credential_ref.match?(CREDENTIAL_REF_FORMAT)
        return errors.add(:credential_ref, "must be a reference (env:VARIABLE_NAME, keychain:label or cli:binary), never a secret")
      end

      errors.add(:credential_ref, "kind #{credential_ref_kind}: is not allowed for #{auth_method}") unless allowed.include?(credential_ref_kind)
      value = credential_ref.split(":", 2).last
      # Environment variable names are upper-case identifiers; labels and binaries are checked for token-like runs.
      token_like = credential_ref_kind != "env" && value.match?(TOKEN_LIKE)
      looks_secret = token_like || Aeos::ExperienceInvariants::SECRET_PATTERNS.any? { |_, pattern| value.match?(pattern) }
      errors.add(:credential_ref, "looks like a secret; store only where the credential lives") if looks_secret
    end

    def capabilities_are_known
      list = capabilities
      return errors.add(:capabilities, "must be a non-empty list") unless list.is_a?(Array) && list.any?

      unknown = list.reject { CAPABILITIES.include?(_1) }
      errors.add(:capabilities, "unknown: #{unknown.join(', ')}") if unknown.any?
      errors.add(:capabilities, "must not repeat") if list.uniq.size != list.size
    end

    def model_defaults_are_valid
      return errors.add(:model_defaults, "must be an object") unless model_defaults.is_a?(Hash)

      model_defaults.each do |capability, model|
        errors.add(:model_defaults, "#{capability} is not a declared capability") unless Array(capabilities).include?(capability)
        errors.add(:model_defaults, "#{capability} must name a model") unless model.is_a?(String) && model.match?(MODEL_NAME_FORMAT)
      end
    end

    def pricing_is_valid
      return errors.add(:pricing, "must be an object") unless pricing.is_a?(Hash)

      unknown = pricing.keys - %w[input_per_mtok_usd output_per_mtok_usd]
      errors.add(:pricing, "unknown fields: #{unknown.join(', ')}") if unknown.any?
      pricing.slice("input_per_mtok_usd", "output_per_mtok_usd").each do |field, value|
        next if value.nil?

        errors.add(:pricing, "#{field} must be a decimal string") unless value.is_a?(String) && value.match?(PRICE_FORMAT)
      end
    end

    def retired_connections_are_frozen
      return unless status_in_database == "retired"

      errors.add(:base, "retired connections cannot change") if changed?
    end
  end
end
