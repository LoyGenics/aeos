module CustomerIntake
  # Append-only ledger of a customer request: intake, state changes, plan
  # submissions and decisions, deliveries and customer acceptance (ADR-0025).
  # Rows are immutable once persisted (also enforced by Governance::AppendOnlyGuard).
  class RequestEvent < ApplicationRecord
    self.table_name = "customer_request_events"

    include EnterpriseScoped

    belongs_to :customer_request, class_name: "CustomerIntake::CustomerRequest", inverse_of: :events
    belongs_to :actor_principal, class_name: "Identity::Principal", optional: true

    validates :from_state, :to_state, inclusion: { in: CustomerRequest::STATES }
    validates :event, :actor_display, :occurred_at, presence: true
    validate { validate_same_enterprise(:customer_request, :actor_principal) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "customer request events are append-only" }

    def readonly?
      persisted? || super
    end
  end
end
