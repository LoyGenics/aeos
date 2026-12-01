import { afterEach, describe, expect, it } from 'vitest';
import { ApplicationFailure } from '@temporalio/common';
import { MockActivityEnvironment } from '@temporalio/testing';
import type { ConnectionRecord } from '@aeos/execution';
import { createActivities } from '../src/activities.ts';
import { DEFAULT_COMMAND_ISOLATION } from '../src/config.ts';
import { CoreApiClient, type FetchFn } from '../src/coreApi.ts';
import { ANTHROPIC_PLANNING_BACKEND, ANTHROPIC_PLANNING_KEY_ENV, httpPlanningDescriptor } from '../src/httpPlanning.ts';
import type { SlicePartial } from '../src/types.ts';
import { createRepo, fakeClaude, fakeCoreApi, startInput } from './helpers.ts';

/**
 * QA3 (independent AI review of the v5 branch at fe71faf): the supervised Anthropic HTTP
 * planning route (services/workflow-worker/src/httpPlanning.ts) and the workflow budget
 * ledger (ADR-0030). The ledger's own rule is "A call that failed before reaching the
 * provider: nothing was spent" (WorkflowBudgetLedger.release). createAnthropicPlanningCaller
 * runs `authorize()` — three core-api round trips — after the meter has reserved the call
 * and before the provider is contacted. A transient core-api failure there is neither an
 * ApplicationFailure nor a ModelCallError preflight code, so isPreflightRefusal() is false
 * and meterStructuredCaller reconciles the reservation with no usage: the Work Order is
 * charged (as "unknown" spend) for a call that never left the worker.
 */

const connection: ConnectionRecord = {
  key: 'anthropic-planning',
  provider: 'anthropic',
  status: 'active',
  auth_method: 'api_key_env',
  credential_ref: `env:${ANTHROPIC_PLANNING_KEY_ENV}`,
  execution_backend_key: ANTHROPIC_PLANNING_BACKEND,
  capabilities: ['structured_text'],
  health_status: 'healthy',
  quota_status: 'available',
  max_data_classification: 'confidential',
  data_residency: 'us',
  max_risk: 'high',
  billing_mode: 'metered_api',
  pricing: { input_per_mtok_usd: '3', output_per_mtok_usd: '15' },
  model_defaults: { structured_text: 'claude-test-model' },
  backend_performance: { completed: 0, unsuccessful: 0 },
} as ConnectionRecord;

describe('QA3 HTTP planning budget', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it('QA3-B1 does not charge the Work Order for a planning call that a core-api outage stopped before the provider', async () => {
    const repo = createRepo();
    const claude = fakeClaude();
    cleanups.push(repo.cleanup, claude.cleanup);
    const api = fakeCoreApi({ extraBackends: [httpPlanningDescriptor(ANTHROPIC_PLANNING_BACKEND, true)], connections: [connection] });
    let outage = false;
    // core-api answers 503 for the connection list once the slice has started (a transient outage).
    const fetchFn: FetchFn = async (url, init) => {
      if (outage && url.includes('/api/v1/ai_connections')) {
        return new Response(JSON.stringify({ type: 'urn:aeos:problem:unavailable', title: 'Service Unavailable', status: 503 }), {
          status: 503,
          headers: { 'content-type': 'application/problem+json' },
        });
      }
      return api.fetchFn(url, init);
    };
    const providerRequests: string[] = [];
    const activities = createActivities({
      coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn }),
      claude: { binary: 'claude', env: {}, bare: false },
      registryRoot: new URL('../../..', import.meta.url).pathname,
      spawnFn: claude.spawnFn,
      isolation: { ...DEFAULT_COMMAND_ISOLATION, dockerBinary: '/nonexistent/aeos-docker', allowSupervisedHost: true },
      // Adapted to the generalized route (ADR-0038): planning keys are per HTTP planning backend.
      httpPlanningKeys: { [ANTHROPIC_PLANNING_BACKEND]: 'test-only-planning-credential' },
      planningFetchFn: async (url) => {
        providerRequests.push(url);
        throw new Error('the provider must not be contacted in this test');
      },
    });
    const env = new MockActivityEnvironment();
    const input = startInput(repo.dir, { preferredBackendKey: ANTHROPIC_PLANNING_BACKEND });
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);

    outage = true;
    const failure = await env.run(activities.executeVerticalSlice, input, prepared).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(ApplicationFailure);
    expect(providerRequests, 'precondition: nothing reached the provider').toEqual([]);

    const partial = (failure as ApplicationFailure).details?.[0] as SlicePartial;
    const ledger = partial.budgetLedger;
    expect(ledger, 'precondition: the failure carries the workflow ledger').not.toBeNull();
    const baEntry = ledger?.entries.find((entry) => entry.stage === 'business_analyst');
    expect(baEntry, 'precondition: the BA call was reserved').toBeDefined();
    expect(
      { status: baEntry?.status, charged_cost: baEntry?.charged_cost, total: ledger?.totals.charged_cost },
      'a planning call that never reached the provider was charged to the Work Order budget',
    ).toEqual({ status: 'released', charged_cost: '0', total: '0' });
  });
});
