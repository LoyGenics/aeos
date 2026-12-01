# OpenTelemetry tracing (ADR-0038). Off by default: nothing is loaded or exported unless
# OTEL_TRACES_EXPORTER is "otlp" or "console" (and OTEL_SDK_DISABLED is not "true").
# See docs/runbooks/LOCAL_DEVELOPMENT.md for pointing it at a local collector.
#
# Installing the Action Pack instrumentation here also inserts the Rack server-span middleware
# at the top of the stack (its railtie's before_initialize hook runs immediately), which
# continues the caller's W3C traceparent (the workflow worker sends one).
require Rails.root.join("lib/aeos/telemetry").to_s

if (exporter_name = Aeos::Telemetry.traces_exporter(ENV))
  Aeos::Telemetry.configure!(exporter_name:)
  Rails.application.config.after_initialize { Aeos::Telemetry.secret_patterns = Aeos::ExperienceInvariants::SECRET_PATTERNS }
end
