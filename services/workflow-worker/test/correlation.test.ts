import { describe, expect, it } from 'vitest';
import { MockActivityEnvironment } from '@temporalio/testing';
import { CoreApiClient } from '../src/coreApi.ts';
import { activityWorkflowId } from '../src/worker.ts';

function capturingClient(correlationId?: () => string | undefined) {
  const headers: Array<Record<string, string>> = [];
  const client = new CoreApiClient({
    baseUrl: 'http://core-api.test',
    token: 'aeos_test',
    fetchFn: async (_url, init) => {
      headers.push({ ...(init.headers as Record<string, string>) });
      return new Response(JSON.stringify({ data: { id: 'e', key: 'acme', name: 'Acme' } }), { status: 200 });
    },
    ...(correlationId ? { correlationId } : {}),
  });
  return { client, headers };
}

describe('correlation id propagation (STD-OPS-001)', () => {
  it('sends the workflow id of the calling activity as X-Correlation-Id', async () => {
    const { client, headers } = capturingClient(activityWorkflowId);
    const env = new MockActivityEnvironment({ workflowExecution: { workflowId: 'software-work-order-123', runId: 'r1' } });
    await env.run(() => client.getEnterprise());
    expect(headers[0]?.['X-Correlation-Id']).toBe('software-work-order-123');
  });

  it('omits the header outside an activity and drops values outside the token format', async () => {
    expect(activityWorkflowId()).toBeUndefined();
    const outside = capturingClient(activityWorkflowId);
    await outside.client.getEnterprise();
    expect(outside.headers[0]).not.toHaveProperty('X-Correlation-Id');

    const unsafe = capturingClient(() => 'line\nbreak');
    await unsafe.client.getEnterprise();
    expect(unsafe.headers[0]).not.toHaveProperty('X-Correlation-Id');
    const long = capturingClient(() => 'a'.repeat(201));
    await long.client.getEnterprise();
    expect(long.headers[0]).not.toHaveProperty('X-Correlation-Id');
  });
});
