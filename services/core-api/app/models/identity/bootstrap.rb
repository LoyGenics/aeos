module Identity
  # Creates initial human principals. Used by seeds (development) and the
  # aeos:principals:create_admin task (any environment).
  module Bootstrap
    module_function

    def create_admin!(enterprise:, email:, display_name:, password:, actor: Governance::Actor.system("bootstrap"))
      ApplicationRecord.transaction do
        principal = Principal.create!(enterprise:, kind: "human", email:, display_name:, password:)
        AccessGrant.create!(enterprise:, principal:, role: "enterprise_admin")
        Governance::AuditEvent.record!(enterprise:, action: "identity.principal_created", actor:, subject: principal,
                                       subject_key: principal.email, data: { kind: "human", grants: [ "enterprise_admin" ] })
        principal
      end
    end
  end
end
