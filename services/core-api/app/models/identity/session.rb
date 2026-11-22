module Identity
  # Server-side browser session. The encrypted session cookie stores only the
  # id; revoking or expiring this row ends the session immediately.
  class Session < ApplicationRecord
    self.table_name = "identity_sessions"

    include EnterpriseScoped

    LIFETIME = 12.hours
    TOUCH_INTERVAL = 5.minutes

    belongs_to :principal, class_name: "Identity::Principal", inverse_of: :sessions

    scope :active, -> { where(revoked_at: nil).where("expires_at > ?", Time.current) }

    def self.start!(principal:, ip_address:, user_agent:)
      create!(
        principal:, enterprise_id: principal.enterprise_id,
        ip_address:, user_agent: user_agent&.truncate(255),
        expires_at: LIFETIME.from_now, last_seen_at: Time.current
      )
    end

    def revoke!
      update!(revoked_at: Time.current)
    end

    def touch_last_seen!
      return if last_seen_at && last_seen_at > TOUCH_INTERVAL.ago

      update_column(:last_seen_at, Time.current)
    end
  end
end
