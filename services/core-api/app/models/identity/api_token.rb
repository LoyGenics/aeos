module Identity
  # Opaque bearer token for non-browser principals (services, runners, AI
  # principals, CLI). Only a SHA-256 digest is persisted; the plaintext is shown
  # exactly once at creation.
  class ApiToken < ApplicationRecord
    include EnterpriseScoped

    PREFIX = "aeos_"
    DEFAULT_TTL = 90.days

    belongs_to :principal, class_name: "Identity::Principal", inverse_of: :api_tokens

    validates :name, :token_prefix, :token_digest, :expires_at, presence: true

    scope :active, -> { where(revoked_at: nil).where("expires_at > ?", Time.current) }

    # Returns [api_token, plaintext]. The plaintext is not recoverable later.
    def self.issue!(principal:, name:, ttl: DEFAULT_TTL)
      plaintext = "#{PREFIX}#{SecureRandom.base58(40)}"
      token = create!(
        principal:, enterprise_id: principal.enterprise_id, name:,
        token_prefix: plaintext.first(12), token_digest: digest(plaintext),
        expires_at: ttl.from_now
      )
      [ token, plaintext ]
    end

    def self.authenticate(plaintext)
      return nil if plaintext.blank? || !plaintext.start_with?(PREFIX)

      token = active.includes(:principal).find_by(token_digest: digest(plaintext))
      return nil unless token&.principal&.status_active?

      token.update_column(:last_used_at, Time.current) if token.last_used_at.nil? || token.last_used_at < 5.minutes.ago
      token
    end

    def self.digest(plaintext)
      OpenSSL::Digest::SHA256.hexdigest(plaintext)
    end

    def revoke!
      update!(revoked_at: Time.current)
    end
  end
end
