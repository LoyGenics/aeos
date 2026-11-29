module Identity
  # Provisions a non-human service principal (e.g. services/workflow-worker)
  # with least-privilege company_manager grants and a fresh API token.
  # Re-running rotates the token (older active tokens with the same name are
  # revoked) and narrows grants to exactly the listed companies. Nothing is
  # deleted: grants and tokens are revoked, and every change is audited.
  module ServiceProvisioner
    Result = Data.define(:principal, :token, :plaintext)

    module_function

    def provision!(enterprise:, display_name:, company_keys:, token_name:, actor:, ttl: ApiToken::DEFAULT_TTL)
      raise ArgumentError, "at least one company key is required" if company_keys.blank?

      ApplicationRecord.transaction do
        companies = company_keys.map { |key| Organizations::Company.find_by!(enterprise:, key:) }
        principal = Principal.find_by(enterprise:, kind: "service", display_name:)
        if principal.nil?
          principal = Principal.create!(enterprise:, kind: "service", display_name:)
          Governance::AuditEvent.record!(enterprise:, action: "identity.principal_created", actor:, subject: principal,
                                         subject_key: display_name, data: { kind: "service" })
        end

        sync_company_grants!(principal, companies, actor)

        principal.api_tokens.active.where(name: token_name).find_each do |old|
          old.revoke!
          Governance::AuditEvent.record!(enterprise:, action: "identity.api_token_revoked", actor:, subject: old,
                                         subject_key: old.token_prefix, data: { principal_id: principal.id, reason: "rotated" })
        end
        token, plaintext = ApiToken.issue!(principal:, name: token_name, ttl:)
        Governance::AuditEvent.record!(enterprise:, action: "identity.api_token_issued", actor:, subject: token,
                                       subject_key: token.token_prefix,
                                       data: { principal_id: principal.id, name: token_name, expires_at: token.expires_at.iso8601 })

        Result.new(principal:, token:, plaintext:)
      end
    end

    def sync_company_grants!(principal, companies, actor)
      enterprise = principal.enterprise
      wanted = companies.index_by(&:id)
      principal.access_grants.active.where(role: "company_manager").find_each do |grant|
        next if wanted.delete(grant.company_id)

        grant.update!(revoked_at: Time.current)
        Governance::AuditEvent.record!(enterprise:, action: "identity.access_revoked", actor:, subject: grant,
                                       data: { principal_id: principal.id, role: grant.role, company_id: grant.company_id })
      end
      wanted.each_value do |company|
        grant = AccessGrant.create!(enterprise:, principal:, role: "company_manager", company:)
        Governance::AuditEvent.record!(enterprise:, action: "identity.access_granted", actor:, subject: grant,
                                       subject_key: company.key, data: { principal_id: principal.id, role: "company_manager", company_id: company.id })
      end
    end
  end
end
