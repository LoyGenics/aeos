module Governance
  # Transactional outbox row. Written in the same transaction as the business
  # change; a relay (introduced with the first consumer) publishes and marks
  # published_at. Consumers must deduplicate on the event id.
  class OutboxEvent < ApplicationRecord
    include EnterpriseScoped

    validates :event_type, :schema_version, :aggregate_type, :aggregate_id, :envelope, :occurred_at, presence: true

    scope :unpublished, -> { where(published_at: nil).order(:occurred_at) }
  end
end
