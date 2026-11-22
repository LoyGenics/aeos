module Governance
  # Append-only audit record. Rows cannot be modified or destroyed through the
  # application; the production DB role should also lack UPDATE/DELETE.
  class AuditEvent < ApplicationRecord
    include EnterpriseScoped

    enum :actor_type, { human: "human", ai: "ai", service: "service", system: "system" }, prefix: :actor, validate: true

    validates :action, :actor_display, :occurred_at, presence: true

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "audit events are append-only" }

    def readonly?
      persisted? || super
    end

    def self.record!(enterprise:, action:, actor:, subject: nil, subject_key: nil, data: {}, occurred_at: Time.current)
      create!(
        enterprise:, action:,
        actor_type: actor.type, actor_principal_id: actor.principal_id, actor_display: actor.display_name,
        subject_type: subject&.class&.name, subject_id: subject&.id,
        subject_key: subject_key || (subject.respond_to?(:key) ? subject.key : nil),
        data:, correlation_id: Current.correlation_id, request_id: Current.request_id,
        occurred_at:
      )
    end
  end
end
