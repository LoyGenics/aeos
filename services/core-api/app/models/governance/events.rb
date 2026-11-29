module Governance
  # Publishes integration events through the transactional outbox. Call inside
  # the same transaction as the state change it describes. Every event is
  # validated against packages/contracts before it is persisted; an event type
  # without a schema cannot be published.
  module Events
    module_function

    def publish!(event_type:, enterprise:, subject:, data:, actor:, schema_version: 1, company_id: nil, work_order_id: nil, causation_id: nil, occurred_at: Time.current)
      envelope = {
        event_id: SecureRandom.uuid_v7,
        event_type:,
        schema_version:,
        occurred_at: occurred_at.utc.iso8601(6),
        enterprise_id: enterprise.id,
        company_id:,
        work_order_id:,
        correlation_id: Current.correlation_id,
        causation_id:,
        actor: actor.to_envelope,
        subject: { type: subject.class.name, id: subject.id, key: subject.try(:key) },
        data:
      }
      normalized = Aeos::Contracts.validate_event!(envelope)

      OutboxEvent.create!(
        id: normalized["event_id"], enterprise:, event_type:, schema_version:,
        aggregate_type: subject.class.name, aggregate_id: subject.id,
        envelope: normalized, occurred_at:
      )
    end
  end
end
