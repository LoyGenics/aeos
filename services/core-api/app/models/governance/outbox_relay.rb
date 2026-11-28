module Governance
  # Idempotent transactional outbox relay. Processes unpublished outbox events
  # in chronological order under row-level locks (`FOR UPDATE SKIP LOCKED`),
  # marking `published_at` on success or recording `last_error` and incrementing
  # `attempts` on failure without losing events.
  class OutboxRelay
    Result = Data.define(:processed, :published, :failed, :events)

    def self.relay_batch(enterprise: nil, limit: 100, &dispatcher)
      new(enterprise:, limit:).relay_batch(&dispatcher)
    end

    def initialize(enterprise: nil, limit: 100)
      @enterprise = enterprise
      @limit = limit
    end

    def relay_batch(&dispatcher)
      processed = 0
      published = 0
      failed = 0
      handled_events = []

      OutboxEvent.transaction do
        scope = OutboxEvent.unpublished
        scope = scope.where(enterprise: @enterprise) if @enterprise
        events = scope.limit(@limit).lock("FOR UPDATE SKIP LOCKED").to_a

        events.each do |event|
          next if event.published_at.present?

          processed += 1
          attempts = event.attempts + 1
          begin
            dispatcher&.call(event)
            event.update!(published_at: Time.current, attempts:, last_error: nil)
            published += 1
          rescue StandardError => error
            event.update!(attempts:, last_error: "#{error.class}: #{error.message}")
            failed += 1
          end
          handled_events << event
        end
      end

      Result.new(processed:, published:, failed:, events: handled_events)
    end
  end
end
