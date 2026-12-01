import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { bundleWorkflowCode } from '@temporalio/worker';
import { WORKFLOW_TRACING_MODULE } from '../src/telemetrySdk.ts';

/**
 * ADR-0038: with traces on, the worker adds Temporal's OpenTelemetry workflow interceptor
 * module to the workflow sandbox. This bundles the real workflows with it (no Temporal
 * server needed), so a resolution or sandbox-determinism problem fails here rather than at
 * worker start. Running workflows with tracing is covered by the opt-in Temporal e2e suite.
 */
describe('workflow bundle with the tracing interceptor', () => {
  it('bundles softwareWorkOrderWorkflow with the OpenTelemetry workflow interceptors', async () => {
    const bundle = await bundleWorkflowCode({
      workflowsPath: fileURLToPath(new URL('../src/workflows.ts', import.meta.url)),
      workflowInterceptorModules: [WORKFLOW_TRACING_MODULE],
      logger: { trace() {}, debug() {}, info() {}, warn() {}, error() {}, log() {} },
    });
    expect(bundle.code).toContain('softwareWorkOrderWorkflow');
    expect(bundle.code).toContain('OpenTelemetryInboundInterceptor');
  }, 120_000);
});
