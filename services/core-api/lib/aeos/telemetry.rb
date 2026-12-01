module Aeos
  # OpenTelemetry tracing for core-api (ADR-0038): request spans (Rack and Action Pack)
  # and database spans (Active Record and PG).
  #
  # Off by default. Tracing starts only when OTEL_TRACES_EXPORTER is set to "otlp" or
  # "console" and OTEL_SDK_DISABLED is not "true"; the OTLP endpoint and headers come from
  # the standard OTEL_EXPORTER_OTLP_* variables. Nothing here contacts a collector unless
  # an operator sets them. (The OpenTelemetry specification defaults the exporter to
  # "otlp"; AEOS deliberately requires an explicit value.)
  #
  # Every span passes through SafeSpanExporter before export: only allow-listed attribute
  # keys with token-shaped values survive, exception events keep their type only, and
  # status descriptions are dropped. SQL text is never captured (db_statement: :omit).
  # Prompts, model outputs, requester text, credentials and tokens therefore never leave
  # the process in a span, even when an instrumentation library records them.
  #
  # Loaded explicitly by config/initializers/opentelemetry.rb (not autoloaded: the
  # initializer runs before reloadable constants may be used).
  module Telemetry
    class ConfigurationError < StandardError; end

    EXPORTERS = %w[otlp console].freeze
    DEFAULT_SERVICE_NAME = "aeos-core-api".freeze

    # Span attributes allowed to leave the process. Everything else is dropped.
    ALLOWED_ATTRIBUTES = %w[
      http.request.method
      http.response.status_code
      http.route
      url.scheme
      server.address
      server.port
      code.namespace
      code.function
      db.system
      db.name
      db.operation
      db.collection.name
      error.type
    ].freeze

    # Event attributes allowed to leave the process. Exception messages and stack traces can
    # quote SQL, request bodies or credentials; only the exception class is kept.
    ALLOWED_EVENT_ATTRIBUTES = %w[exception.type].freeze

    # Identifier-shaped values only: no whitespace, so free text (prompts, titles, problem
    # statements) cannot pass even under an allowed key.
    SAFE_VALUE = %r{\A[A-Za-z0-9._:/@+(){}\[\]-]{1,200}\z}
    SAFE_NAME = %r{\A[A-Za-z0-9 ._:/@+(){}\[\]#-]{1,160}\z}

    module_function

    # Exporter name ("otlp" or "console") when tracing is enabled, nil when it is off.
    # Raises ConfigurationError for a value AEOS does not support, so a typo never
    # silently changes where spans go.
    def traces_exporter(env = ENV)
      return nil if env["OTEL_SDK_DISABLED"].to_s.strip.casecmp?("true")

      values = env["OTEL_TRACES_EXPORTER"].to_s.split(",").map { _1.strip.downcase }.reject(&:empty?)
      return nil if values.empty? || values == [ "none" ]

      unsupported = values - EXPORTERS
      if unsupported.any? || values.size > 1
        raise ConfigurationError, "OTEL_TRACES_EXPORTER must be one of #{EXPORTERS.join(', ')} or none (got #{values.join(',')})"
      end

      values.first
    end

    # Starts the SDK with the instrumentations and a sanitizing exporter. `exporter` replaces the
    # exporter named by `exporter_name` (tests pass an in-memory exporter). Returns the tracer provider.
    def configure!(exporter_name:, exporter: nil, logger: Rails.logger, service_name: ENV.fetch("OTEL_SERVICE_NAME", DEFAULT_SERVICE_NAME))
      require "opentelemetry-sdk"
      require "opentelemetry-instrumentation-rack"
      require "opentelemetry-instrumentation-action_pack"
      require "opentelemetry-instrumentation-active_record"
      require "opentelemetry-instrumentation-pg"

      inner = exporter || build_exporter(exporter_name)
      safe = SafeSpanExporter.new(inner)
      processor =
        if exporter
          OpenTelemetry::SDK::Trace::Export::SimpleSpanProcessor.new(safe)
        else
          OpenTelemetry::SDK::Trace::Export::BatchSpanProcessor.new(safe)
        end

      OpenTelemetry::SDK.configure do |c|
        c.logger = logger
        c.service_name = service_name
        c.add_span_processor(processor)
        # No request or response headers, no frontend span; query strings and client details are
        # recorded by the library but dropped by SafeSpanExporter.
        c.use "OpenTelemetry::Instrumentation::Rack", { allowed_request_headers: [], allowed_response_headers: [], record_frontend_span: false }
        c.use "OpenTelemetry::Instrumentation::ActionPack", { span_naming: :semconv }
        c.use "OpenTelemetry::Instrumentation::ActiveRecord"
        # SQL text can contain requester text in literals: never captured. No context in SQL comments.
        c.use "OpenTelemetry::Instrumentation::PG", { db_statement: :omit, propagator: "none" }
      end
      OpenTelemetry.tracer_provider
    end

    # [middleware, *args] for the Rack server span (W3C traceparent extracted from the request).
    def rack_middleware
      OpenTelemetry::Instrumentation::Rack::Instrumentation.instance.middleware_args
    end

    def build_exporter(exporter_name)
      case exporter_name
      when "otlp"
        require "opentelemetry-exporter-otlp"
        # Endpoint, headers, compression and timeout come from OTEL_EXPORTER_OTLP_* variables.
        OpenTelemetry::Exporter::OTLP::Exporter.new
      when "console"
        OpenTelemetry::SDK::Trace::Export::ConsoleSpanExporter.new
      else
        raise ConfigurationError, "unsupported trace exporter #{exporter_name.inspect}"
      end
    end

    def safe_attributes(attributes, allowed)
      (attributes || {}).each_with_object({}) do |(key, value), safe|
        next unless allowed.include?(key)

        safe[key] = value if safe_value?(value)
      end
    end

    def safe_value?(value)
      case value
      when Integer, Float, true, false then true
      when String then value.match?(SAFE_VALUE) && !looks_secret?(value)
      else false
      end
    end

    def safe_name(name)
      name.is_a?(String) && name.match?(SAFE_NAME) && !looks_secret?(name) ? name : "span"
    end

    def looks_secret?(value)
      secret_patterns.any? { |_, pattern| value.match?(pattern) }
    end

    # The shared credential patterns (Aeos::ExperienceInvariants, mirrored from @aeos/contracts),
    # captured once after boot so the export thread never autoloads reloadable code.
    def secret_patterns
      @secret_patterns ||= Aeos::ExperienceInvariants::SECRET_PATTERNS
    end

    def secret_patterns=(patterns)
      @secret_patterns = patterns.freeze
    end

    # Wraps the real exporter: every span is reduced to allow-listed, identifier-shaped data first.
    class SafeSpanExporter
      def initialize(inner)
        @inner = inner
      end

      def export(spans, timeout: nil)
        @inner.export(spans.map { sanitize(_1) }, timeout: timeout)
      end

      def force_flush(timeout: nil)
        @inner.force_flush(timeout: timeout)
      end

      def shutdown(timeout: nil)
        @inner.shutdown(timeout: timeout)
      end

      def sanitize(span)
        copy = span.dup
        copy.name = Telemetry.safe_name(span.name)
        copy.attributes = Telemetry.safe_attributes(span.attributes, ALLOWED_ATTRIBUTES).freeze
        copy.events = span.events&.map { |event| sanitize_event(event) }
        # Status descriptions carry exception messages; only the code is kept.
        copy.status = status_without_description(span.status) if span.status
        copy.links = span.links&.map { |link| OpenTelemetry::Trace::Link.new(link.span_context, {}) }
        copy
      end

      private

      def status_without_description(status)
        case status.code
        when OpenTelemetry::Trace::Status::ERROR then OpenTelemetry::Trace::Status.error
        when OpenTelemetry::Trace::Status::OK then OpenTelemetry::Trace::Status.ok
        else OpenTelemetry::Trace::Status.unset
        end
      end

      def sanitize_event(event)
        event.class.new(
          name: Telemetry.safe_name(event.name),
          attributes: Telemetry.safe_attributes(event.attributes, ALLOWED_EVENT_ATTRIBUTES).freeze,
          timestamp: event.timestamp
        )
      end
    end
  end
end
