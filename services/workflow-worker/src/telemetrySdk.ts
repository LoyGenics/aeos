import { fileURLToPath } from 'node:url';
import { context, metrics, propagation, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes, type Resource } from '@opentelemetry/resources';
import { ConsoleMetricExporter, MeterProvider, PeriodicExportingMetricReader, type MetricReader } from '@opentelemetry/sdk-metrics';
import { BatchSpanProcessor, ConsoleSpanExporter, SimpleSpanProcessor, TracerProvider, type SpanExporter, type SpanProcessor } from '@opentelemetry/sdk-trace';
import {
  makeWorkflowExporter,
  OpenTelemetryActivityInboundInterceptor,
  OpenTelemetryActivityOutboundInterceptor,
  OpenTelemetryWorkflowClientInterceptor,
} from '@temporalio/interceptors-opentelemetry';
import type { ClientInterceptors } from '@temporalio/client';
import type { WorkerOptions } from '@temporalio/worker';
import { SanitizingSpanProcessor, type TelemetryConfig } from './telemetry.ts';

/**
 * The OpenTelemetry SDK side of ADR-0038: providers, exporters and the Temporal
 * interceptors. Imported only when `OTEL_TRACES_EXPORTER` or `OTEL_METRICS_EXPORTER`
 * turns a signal on (see telemetry.ts for the rules and the span allow-list).
 */

export interface TelemetryHandle {
  config: TelemetryConfig;
  /** Processor every span goes through (SDK spans and Temporal workflow spans); null when traces are off. */
  spanProcessor: SpanProcessor | null;
  resource: Resource;
  forceFlush(): Promise<void>;
  shutdown(): Promise<void>;
}

export interface TelemetryOverrides {
  /** Replaces the configured span exporter (tests use an in-memory exporter, exported synchronously). */
  spanExporter?: SpanExporter;
  /** Replaces the configured metric reader (tests collect on demand). */
  metricReader?: MetricReader;
}

/**
 * Registers the global tracer provider, context manager, W3C propagator and meter
 * provider for the signals that are on; with both off it registers nothing.
 */
export function startTelemetry(config: TelemetryConfig, overrides: TelemetryOverrides = {}): TelemetryHandle {
  const resource = resourceFromAttributes({ 'service.name': config.serviceName });
  let tracerProvider: TracerProvider | null = null;
  let spanProcessor: SpanProcessor | null = null;
  let meterProvider: MeterProvider | null = null;
  let contextManager: AsyncLocalStorageContextManager | null = null;

  if (config.traces) {
    // OTLP endpoint, headers, compression and timeout come from OTEL_EXPORTER_OTLP_* variables.
    const exporter = overrides.spanExporter ?? (config.traces === 'otlp' ? new OTLPTraceExporter() : new ConsoleSpanExporter());
    const inner = overrides.spanExporter ? new SimpleSpanProcessor({ exporter }) : new BatchSpanProcessor({ exporter });
    spanProcessor = new SanitizingSpanProcessor(inner, resource);
    tracerProvider = new TracerProvider({ resource, spanProcessors: [spanProcessor] });
    contextManager = new AsyncLocalStorageContextManager().enable();
    context.setGlobalContextManager(contextManager);
    propagation.setGlobalPropagator(new W3CTraceContextPropagator());
    trace.setGlobalTracerProvider(tracerProvider);
  }
  if (config.metrics) {
    const reader =
      overrides.metricReader ??
      new PeriodicExportingMetricReader({ exporter: config.metrics === 'otlp' ? new OTLPMetricExporter() : new ConsoleMetricExporter() });
    meterProvider = new MeterProvider({ resource, readers: [reader] });
    metrics.setGlobalMeterProvider(meterProvider);
  }

  return {
    config,
    spanProcessor,
    resource,
    async forceFlush() {
      await Promise.all([tracerProvider?.forceFlush(), meterProvider?.forceFlush()]);
    },
    async shutdown() {
      await Promise.all([tracerProvider?.shutdown(), meterProvider?.shutdown()]);
      if (tracerProvider) {
        trace.disable();
        propagation.disable();
        context.disable();
        contextManager?.disable();
      }
      if (meterProvider) metrics.disable();
    },
  };
}

/** Workflow-sandbox module of the Temporal interceptor (workflow spans, context into activity headers). */
export const WORKFLOW_TRACING_MODULE = fileURLToPath(import.meta.resolve('@temporalio/interceptors-opentelemetry/lib/workflow-interceptors'));

type WorkflowExporterProcessor = Parameters<typeof makeWorkflowExporter>[0];
type WorkflowExporterResource = Parameters<typeof makeWorkflowExporter>[1];

/**
 * Worker options adding workflow and activity spans (Temporal's OpenTelemetry interceptors).
 * Workflow spans leave the sandbox through a sink into the same sanitizing processor.
 * Empty when traces are off, so the worker runs exactly as before.
 */
export function workerTracingOptions(handle: TelemetryHandle | null): Pick<WorkerOptions, 'interceptors' | 'sinks'> {
  if (!handle?.spanProcessor) return {};
  return {
    interceptors: {
      workflowModules: [WORKFLOW_TRACING_MODULE],
      activity: [(ctx) => ({ inbound: new OpenTelemetryActivityInboundInterceptor(ctx), outbound: new OpenTelemetryActivityOutboundInterceptor(ctx) })],
    },
    // The interceptor package is built against the 1.x SDK types; the processor sanitizes both span shapes.
    sinks: {
      exporter: makeWorkflowExporter(handle.spanProcessor as unknown as WorkflowExporterProcessor, handle.resource as unknown as WorkflowExporterResource),
    },
  };
}

/** Client interceptors: a span for starting a workflow, its context passed to the workflow in headers. */
export function clientTracingInterceptors(handle: TelemetryHandle | null): ClientInterceptors | undefined {
  return handle?.spanProcessor ? { workflow: [new OpenTelemetryWorkflowClientInterceptor()] } : undefined;
}
