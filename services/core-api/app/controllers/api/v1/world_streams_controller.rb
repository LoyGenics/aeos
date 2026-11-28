module Api
  module V1
    # Server-Sent Events push of the Living World visual state projection
    # (ADR-0014, ADR-0015). Every `projection` event carries exactly the
    # document GET /api/v1/world/projection returns — the same builder, the
    # same visibility — so the stream never adds activity the REST snapshot
    # would not show. Events are only sent when the projection changes; the
    # connection is closed after a bounded lifetime so it never holds a Puma
    # thread forever, and the browser's EventSource reconnects on its own.
    class WorldStreamsController < BaseController
      include ActionController::Live

      # Tunables (seconds unless noted). Class attributes so tests can shorten
      # them without touching application configuration.
      class_attribute :max_duration, default: 300
      class_attribute :poll_interval, default: 2.0
      class_attribute :full_refresh_interval, default: 30
      class_attribute :heartbeat_interval, default: 15
      class_attribute :reconnect_delay_ms, default: 3_000

      def show
        authorize :world, :show?
        threshold = staleness_threshold
        return if performed?

        enterprise = current_principal.enterprise
        company_ids = visibility.company_ids.to_a

        response.headers["Content-Type"] = "text/event-stream"
        response.headers["Cache-Control"] = "no-cache"
        response.headers["X-Accel-Buffering"] = "no"
        # Rack::ETag buffers bodies without Last-Modified; streaming must not be buffered.
        response.headers["Last-Modified"] = Time.now.httpdate

        stream_projection(enterprise:, company_ids:, threshold:)
      end

      private

      def staleness_threshold
        return 120 if params[:staleness_threshold_seconds].blank?

        value = Integer(params[:staleness_threshold_seconds], 10)
        if value < 5
          render_problem(:unprocessable_content, "invalid-parameters", "staleness_threshold_seconds must be at least 5")
          return nil
        end
        value
      rescue ArgumentError
        render_problem(:unprocessable_content, "invalid-parameters", "staleness_threshold_seconds must be an integer")
        nil
      end

      def stream_projection(enterprise:, company_ids:, threshold:)
        sse = ActionController::Live::SSE.new(response.stream, retry: reconnect_delay_ms)
        started = monotonic_now
        deadline = started + max_duration
        last_signature = nil
        last_digest = nil
        last_build = nil
        last_write = started

        loop do
          now = monotonic_now
          signature = change_signature(enterprise:, company_ids:)
          if signature != last_signature || last_build.nil? || now - last_build >= full_refresh_interval
            projection = ActiveRecord::Base.connection_pool.with_connection do
              World::ProjectionBuilder.build_projection(enterprise:, visible_company_ids: company_ids,
                                                        staleness_threshold_seconds: threshold)
            end
            digest = Aeos::CanonicalJson.digest(projection.except("projected_at"))
            if digest != last_digest
              event_options = { event: "projection" }
              event_options[:id] = projection["stream_cursor"] if projection["stream_cursor"].present?
              sse.write({ data: projection }, event_options)
              last_digest = digest
              last_write = now
            end
            last_signature = signature
            last_build = now
          end

          if now - last_write >= heartbeat_interval
            response.stream.write(": heartbeat\n\n")
            last_write = now
          end

          remaining = deadline - monotonic_now
          break if remaining <= 0

          sleep [ poll_interval, remaining ].min
        end
      rescue ActionController::Live::ClientDisconnected, IOError
        # The browser went away; nothing to clean up beyond closing the stream.
      ensure
        response.stream.close
      end

      # Cheap per-poll check: the projection can only change when one of these
      # moves (or when evidence ages past the staleness threshold, which the
      # periodic full refresh covers).
      def change_signature(enterprise:, company_ids:)
        ActiveRecord::Base.connection_pool.with_connection do
          [
            Execution::AgentRun.where(enterprise:, company_id: company_ids).maximum(:updated_at),
            Execution::AgentInteraction.where(enterprise:).maximum(:updated_at),
            Governance::OutboxEvent.where(enterprise:).maximum(:created_at),
            Workforce::PositionAssignment.where(enterprise:).maximum(:updated_at),
            Workforce::Agent.where(enterprise:).maximum(:updated_at)
          ]
        end
      end

      def monotonic_now = Process.clock_gettime(Process::CLOCK_MONOTONIC)
    end
  end
end
