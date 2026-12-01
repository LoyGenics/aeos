import { metrics, SpanKind, SpanStatusCode, trace, type Attributes, type AttributeValue, type Span, type SpanContext } from '@opentelemetry/api';
import type { Resource } from '@opentelemetry/resources';
import type { ReadableSpan, SpanProcessor, TimedEvent } from '@opentelemetry/sdk-trace';
import { SECRET_PATTERNS } from '@aeos/contracts';
import { redactSecrets } from '@aeos/execution';

/**
 * OpenTelemetry for the workflow worker (ADR-0038): traces (Temporal workflow and
 * activity spans, model-call spans, outbound core-api requests with W3C
 * `traceparent`) and a few metrics (run duration, model tokens, cost, budget
 * exhaustion).
 *
 * Off by default. A signal is exported only when its standard variable names an
 * exporter explicitly (`OTEL_TRACES_EXPORTER`, `OTEL_METRICS_EXPORTER` = `otlp` or
 * `console`) and `OTEL_SDK_DISABLED` is not `true`; endpoints and headers come from the
 * standard `OTEL_EXPORTER_OTLP_*` variables. (The specification defaults exporters to
 * `otlp`; AEOS requires an explicit value so nothing is contacted by accident.) With a
 * signal off, the `@opentelemetry/api` calls below are no-ops and no `traceparent` is sent.
 *
 * Every finished span passes {@link sanitizeSpan} before any exporter sees it: only
 * allow-listed attribute keys with identifier-shaped values survive, exception events keep
 * their type, status messages and link attributes are dropped. Prompts, model outputs,
 * requester text, credentials and tokens therefore never leave the worker in a span, even
 * when a library (the Temporal interceptor records error messages) puts them there.
 */

export type TelemetryExporter = 'otlp' | 'console';

export interface TelemetryConfig {
  traces: TelemetryExporter | null;
  metrics: TelemetryExporter | null;
  serviceName: string;
}

export class TelemetryConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TelemetryConfigError';
  }
}

export const DEFAULT_SERVICE_NAME = 'aeos-workflow-worker';
const INSTRUMENTATION_SCOPE = '@aeos/workflow-worker';
// The SDK, exporters and Temporal interceptors live in telemetrySdk.ts, loaded only when a signal is on.

function exporterFrom(name: string, value: string | undefined): TelemetryExporter | null {
  const values = (value ?? '').split(',').map((v) => v.trim().toLowerCase()).filter((v) => v.length > 0);
  if (values.length === 0 || (values.length === 1 && values[0] === 'none')) return null;
  const [only] = values;
  if (values.length > 1 || (only !== 'otlp' && only !== 'console')) {
    throw new TelemetryConfigError(`${name} must be otlp, console or none (got ${values.join(',')})`);
  }
  return only;
}

/** Reads the standard variables; unsupported values fail loudly so a typo never changes where telemetry goes. */
export function telemetryConfigFromEnv(env: NodeJS.ProcessEnv = process.env): TelemetryConfig {
  const disabled = (env['OTEL_SDK_DISABLED'] ?? '').trim().toLowerCase() === 'true';
  const serviceName = env['OTEL_SERVICE_NAME']?.trim() || DEFAULT_SERVICE_NAME;
  if (disabled) return { traces: null, metrics: null, serviceName };
  return {
    traces: exporterFrom('OTEL_TRACES_EXPORTER', env['OTEL_TRACES_EXPORTER']),
    metrics: exporterFrom('OTEL_METRICS_EXPORTER', env['OTEL_METRICS_EXPORTER']),
    serviceName,
  };
}

// ------------------------------------------------------------------ sanitization

/** Span attributes allowed to leave the worker; anything else is dropped before export. */
export const ALLOWED_SPAN_ATTRIBUTES: ReadonlySet<string> = new Set([
  // Temporal interceptor (activity, workflow and client spans) and the workflow info its sink adds.
  'temporalWorkflowId',
  'temporalActivityId',
  'temporalUpdateId',
  'run_id',
  'workflowId',
  'runId',
  'workflowType',
  'taskQueue',
  'namespace',
  'attempt',
  // Outbound core-api requests (HTTP client semantic conventions, stable keys).
  'http.request.method',
  'http.response.status_code',
  'url.template',
  'server.address',
  'server.port',
  'error.type',
  // AEOS model calls: identifiers and counts only.
  'aeos.stage',
  'aeos.backend',
  'aeos.model.requested',
  'aeos.model.resolved',
  'aeos.outcome',
  'aeos.failure_type',
  'aeos.risk',
  'aeos.tokens.input',
  'aeos.tokens.cached_input',
  'aeos.tokens.output',
]);

/** Exception messages and stack traces can quote prompts, outputs or credentials: only the type is kept. */
export const ALLOWED_EVENT_ATTRIBUTES: ReadonlySet<string> = new Set(['exception.type']);

/** Identifier-shaped values only: no whitespace, so free text cannot pass even under an allowed key. */
const SAFE_VALUE = /^[A-Za-z0-9._:/@+(){}[\]-]{1,200}$/;
const SAFE_NAME = /^[A-Za-z0-9 ._:/@+(){}[\]#-]{1,160}$/;

/** The contract patterns plus everything the worker's own redactor treats as a credential (QA4-RT-4). */
function looksSecret(value: string): boolean {
  return SECRET_PATTERNS.some(({ pattern }) => pattern.test(value)) || redactSecrets(value) !== value;
}

function safeValue(value: AttributeValue | undefined): value is AttributeValue {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'boolean') return true;
  return typeof value === 'string' && SAFE_VALUE.test(value) && !looksSecret(value);
}

export function safeAttributes(attributes: Attributes | undefined, allowed: ReadonlySet<string>): Attributes {
  const out: Attributes = {};
  for (const [key, value] of Object.entries(attributes ?? {})) {
    if (allowed.has(key) && safeValue(value)) out[key] = value;
  }
  return out;
}

export function safeSpanName(name: unknown): string {
  return typeof name === 'string' && SAFE_NAME.test(name) && !looksSecret(name) ? name : 'span';
}

/**
 * Spans from the Temporal workflow sandbox arrive in the 1.x SDK shape
 * (`parentSpanId`, `instrumentationLibrary`); both shapes are accepted.
 */
interface AnySpanShape extends Omit<ReadableSpan, 'parentSpanContext' | 'instrumentationScope' | 'resource'> {
  parentSpanContext?: SpanContext;
  parentSpanId?: string;
  instrumentationScope?: ReadableSpan['instrumentationScope'];
  instrumentationLibrary?: ReadableSpan['instrumentationScope'];
  resource?: Resource;
}

/** A copy of `span` holding only allow-listed, identifier-shaped data (what exporters receive). */
export function sanitizeSpan(span: ReadableSpan, fallbackResource: Resource): ReadableSpan {
  const raw = span as unknown as AnySpanShape;
  const spanContext = raw.spanContext();
  const parentSpanContext: SpanContext | undefined =
    raw.parentSpanContext ?? (raw.parentSpanId ? { traceId: spanContext.traceId, spanId: raw.parentSpanId, traceFlags: spanContext.traceFlags } : undefined);
  const events: TimedEvent[] = (raw.events ?? []).map((event) => ({
    name: safeSpanName(event.name),
    time: event.time,
    attributes: safeAttributes(event.attributes, ALLOWED_EVENT_ATTRIBUTES),
    droppedAttributesCount: 0,
  }));
  return {
    name: safeSpanName(raw.name),
    kind: raw.kind,
    spanContext: () => spanContext,
    ...(parentSpanContext ? { parentSpanContext } : {}),
    startTime: raw.startTime,
    endTime: raw.endTime,
    duration: raw.duration,
    ended: raw.ended,
    // The status message is often an exception message: only the code leaves the worker.
    status: { code: raw.status.code },
    attributes: safeAttributes(raw.attributes, ALLOWED_SPAN_ATTRIBUTES),
    links: (raw.links ?? []).map((link) => ({ context: link.context })),
    events,
    resource: raw.resource ?? fallbackResource,
    instrumentationScope: raw.instrumentationScope ?? raw.instrumentationLibrary ?? { name: 'unknown' },
    droppedAttributesCount: raw.droppedAttributesCount ?? 0,
    droppedEventsCount: raw.droppedEventsCount ?? 0,
    droppedLinksCount: raw.droppedLinksCount ?? 0,
  };
}

/** Sanitizes every ended span (SDK spans and Temporal workflow spans) before the delegate exports it. */
export class SanitizingSpanProcessor implements SpanProcessor {
  private readonly delegate: SpanProcessor;
  private readonly resource: Resource;

  constructor(delegate: SpanProcessor, resource: Resource) {
    this.delegate = delegate;
    this.resource = resource;
  }

  onStart(span: Parameters<SpanProcessor['onStart']>[0], parentContext: Parameters<SpanProcessor['onStart']>[1]): void {
    this.delegate.onStart(span, parentContext);
  }

  onEnd(span: ReadableSpan): void {
    if ((span.spanContext().traceFlags & 1) === 0) return;
    this.delegate.onEnd(sanitizeSpan(span, this.resource));
  }

  forceFlush(): Promise<void> {
    return this.delegate.forceFlush();
  }

  shutdown(): Promise<void> {
    return this.delegate.shutdown();
  }
}

// ------------------------------------------------------------------ instrumentation helpers

export function tracer() {
  return trace.getTracer(INSTRUMENTATION_SCOPE);
}

export function meter() {
  return metrics.getMeter(INSTRUMENTATION_SCOPE);
}

/** core-api collections whose next path segment is a record id or key (see coreApi.ts). */
const ID_COLLECTIONS = new Set(['agent_runs', 'agents', 'companies', 'episodes', 'execution_requests', 'lessons', 'schedule_occurrences', 'work_orders']);
const COLLECTION_ACTIONS = new Set(['claim']);

/** Path template of a core-api request: ids and keys become `:id`, the query string is dropped. */
export function urlTemplate(path: string): string {
  const segments = (path.split('?')[0] ?? '').split('/');
  return segments
    .map((segment, index) => (index > 0 && ID_COLLECTIONS.has(segments[index - 1] ?? '') && !COLLECTION_ACTIONS.has(segment) ? ':id' : segment))
    .join('/');
}

/**
 * Runs `fn` in an active span. Failures set the status to ERROR with the error's
 * name as `error.type` (never its message) and are rethrown.
 */
export async function inSpan<T>(name: string, kind: SpanKind, attributes: Attributes, fn: (span: Span) => Promise<T>): Promise<T> {
  return tracer().startActiveSpan(name, { kind, attributes }, async (span) => {
    try {
      return await fn(span);
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR });
      span.setAttribute('error.type', errorType(error));
      throw error;
    } finally {
      span.end();
    }
  });
}

function errorType(error: unknown): string {
  if (error && typeof error === 'object') {
    const typed = error as { type?: unknown; code?: unknown; name?: unknown };
    for (const candidate of [typed.type, typed.code, typed.name]) {
      if (typeof candidate === 'string' && SAFE_VALUE.test(candidate)) return candidate;
    }
  }
  return 'Error';
}

export { SpanKind, SpanStatusCode };
