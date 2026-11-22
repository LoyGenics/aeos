# Request-scoped context. Set by Api::V1::BaseController (or explicitly by
# rake tasks / jobs); never read from user input directly.
class Current < ActiveSupport::CurrentAttributes
  attribute :principal, :identity_session, :correlation_id, :request_id

  delegate :enterprise, to: :principal, allow_nil: true

  def actor
    principal ? Governance::Actor.for_principal(principal) : Governance::Actor.system("unattributed")
  end
end
