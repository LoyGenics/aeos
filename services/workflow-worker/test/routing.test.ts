import { spawn, type SpawnOptions } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MockActivityEnvironment } from '@temporalio/testing';
import { renderContextSupply } from '@aeos/context-intelligence';
import { probeCliBackends, type ConnectionRecord, type ExecutionBackend } from '@aeos/execution';
import { createActivities } from '../src/activities.ts';
import { smokeBackend } from '../src/cli.ts';
import { DEFAULT_COMMAND_ISOLATION } from '../src/config.ts';
import { CoreApiClient } from '../src/coreApi.ts';
import {
  ANTHROPIC_PLANNING_BACKEND,
  ANTHROPIC_PLANNING_KEY_ENV,
  httpPlanningDescriptor,
} from '../src/httpPlanning.ts';
import { createRepo, fakeClaude, fakeCoreApi, startInput } from './helpers.ts';

function geminiDescriptor(status: 'unverified' | 'unavailable' = 'unverified'): ExecutionBackend {
  const probe = probeCliBackends({ probeFn: () => ({ status: 0, stdout: '0.46.0\n', stderr: '' }), verifiedAt: '2026-11-29' }).find((p) => p.descriptor.key === 'gemini-cli');
  if (!probe) throw new Error('no gemini descriptor');
  return { ...probe.descriptor, availability: { ...probe.descriptor.availability, status } };
}

const geminiConnection: ConnectionRecord = {
  key: 'gemini-google-login',
  provider: 'google',
  status: 'active',
  auth_method: 'official_cli_login',
  execution_backend_key: 'gemini-cli',
  capabilities: ['coding_agent_session', 'structured_text'],
  health_status: 'healthy',
  quota_status: 'available',
  max_data_classification: 'confidential',
  data_residency: 'us',
  max_risk: 'high',
  billing_mode: 'subscription',
  pricing: null,
  model_defaults: { coding_agent_session: 'gemini-3-pro', structured_text: 'gemini-3-flash' },
  backend_performance: { completed: 4, unsuccessful: 0 },
};

describe('capability routing in the workflow worker (ADR-0022)', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  function setup(options: Parameters<typeof fakeCoreApi>[0]) {
    const repo = createRepo();
    const claude = fakeClaude('success');
    cleanups.push(repo.cleanup, claude.cleanup);
    const api = fakeCoreApi(options);
    const activities = createActivities({
      coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: api.fetchFn }),
      claude: { binary: 'claude', env: {}, bare: false },
      registryRoot: new URL('../../..', import.meta.url).pathname,
      spawnFn: claude.spawnFn,
    });
    return { repo, api, activities, env: new MockActivityEnvironment() };
  }

  it('routes engineer and planning runs to the best qualified connection instead of a fixed provider', async () => {
    const { repo, api, activities, env } = setup({ extraBackends: [geminiDescriptor()], connections: [geminiConnection] });
    const input = startInput(repo.dir);
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    expect(prepared.engineerBackend).toMatchObject({ key: 'gemini-cli', connectionKey: 'gemini-google-login', model: 'gemini-3-pro' });
    expect(prepared.planningBackend).toMatchObject({ key: 'gemini-cli', model: 'gemini-3-flash' });
    expect(prepared.engineerBackend.fallbacks).toEqual(['claude-code-cli']);
    expect(api.runs.get(input.engineerRunId)?.backend_key).toBe('gemini-cli');
    expect(api.runs.get(input.businessAnalystRunId)?.backend_key).toBe('gemini-cli');
    expect(api.runs.get(input.qaRunId)?.backend_key).toBe('deterministic-local-runner');
  });

  it('honours a preferred backend only when it qualifies', async () => {
    const preferClaude = setup({ extraBackends: [geminiDescriptor()], connections: [geminiConnection] });
    const prepared = await preferClaude.env.run(preferClaude.activities.prepareSoftwareWorkOrder, startInput(preferClaude.repo.dir, { preferredBackendKey: 'claude-code-cli' }));
    expect(prepared.engineerBackend.key).toBe('claude-code-cli');

    const preferBroken = setup({ extraBackends: [geminiDescriptor('unavailable')] });
    const fallback = await preferBroken.env.run(preferBroken.activities.prepareSoftwareWorkOrder, startInput(preferBroken.repo.dir, { preferredBackendKey: 'gemini-cli' }));
    expect(fallback.engineerBackend.key).toBe('claude-code-cli');
  });

  it('routes to Codex only when the operator accepted its unconfined reads (ADR-0021 amendment 1)', async () => {
    const probe = probeCliBackends({ probeFn: () => ({ status: 0, stdout: '0.116.0\n', stderr: '' }), verifiedAt: '2026-11-29' }).find((p) => p.descriptor.key === 'codex-cli');
    if (!probe) throw new Error('no codex descriptor');
    const codexConnection: ConnectionRecord = {
      ...geminiConnection, key: 'codex-chatgpt-login', provider: 'openai', execution_backend_key: 'codex-cli',
      model_defaults: { coding_agent_session: 'gpt-5-codex', structured_text: 'gpt-5-codex' },
    };
    const refused = setup({ extraBackends: [probe.descriptor], connections: [codexConnection] });
    await expect(refused.env.run(refused.activities.prepareSoftwareWorkOrder, startInput(refused.repo.dir, { preferredBackendKey: 'codex-cli' }))).rejects.toMatchObject({
      type: 'BackendIsolationUnavailable',
      nonRetryable: true,
      message: expect.stringContaining('does not confine reads'),
    });
    expect(refused.api.runs.size).toBe(0);

    const accepted = setup({ extraBackends: [probe.descriptor], connections: [codexConnection] });
    const acceptingActivities = createActivities({
      coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: accepted.api.fetchFn }),
      claude: { binary: 'claude', env: {}, bare: false },
      codex: { binary: 'codex', env: {}, allowUnconfinedReads: true },
      registryRoot: new URL('../../..', import.meta.url).pathname,
    });
    const prepared = await accepted.env.run(acceptingActivities.prepareSoftwareWorkOrder, startInput(accepted.repo.dir, { preferredBackendKey: 'codex-cli' }));
    expect(prepared.engineerBackend.key).toBe('codex-cli');
  });

  it('refuses explicitly when nothing qualifies, naming why', async () => {
    const none = setup({ claudeAvailability: 'unregistered' });
    await expect(none.env.run(none.activities.prepareSoftwareWorkOrder, startInput(none.repo.dir))).rejects.toMatchObject({ type: 'BackendNotRegistered', nonRetryable: true });
    expect(none.api.runs.size).toBe(0);

    const down = setup({ claudeAvailability: 'unavailable', extraBackends: [geminiDescriptor('unavailable')] });
    await expect(down.env.run(down.activities.prepareSoftwareWorkOrder, startInput(down.repo.dir))).rejects.toMatchObject({ type: 'BackendUnavailable' });

    const lowRiskOnly = setup({ claudeAvailability: 'unregistered', extraBackends: [geminiDescriptor()], connections: [{ ...geminiConnection, max_risk: 'low' }] });
    await expect(lowRiskOnly.env.run(lowRiskOnly.activities.prepareSoftwareWorkOrder, startInput(lowRiskOnly.repo.dir))).resolves.toMatchObject({ engineerBackend: { key: 'gemini-cli' } });
    const tooRisky = setup({ claudeAvailability: 'unregistered', extraBackends: [geminiDescriptor()], connections: [{ ...geminiConnection, max_risk: 'low' }], risk: 'medium' });
    await expect(tooRisky.env.run(tooRisky.activities.prepareSoftwareWorkOrder, startInput(tooRisky.repo.dir))).rejects.toMatchObject({
      type: 'NoQualifiedBackend',
      message: expect.stringContaining('exceeds the connection'),
    });
  });
});

describe('supervised Anthropic Messages planning', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  /** Text of a Messages request's first user turn (a string, or text blocks when caching is used). */
  const firstUserText = (body: Record<string, unknown>): string => {
    const content = (body['messages'] as Array<{ content: string | Array<{ text: string }> }>)[0]?.content;
    return typeof content === 'string' ? content : (content ?? []).map((block) => block.text).join('');
  };

  function setup(options: { keyConfigured?: boolean; connectionRef?: string; usage?: { ba: Record<string, unknown>; architect: Record<string, unknown> } } = {}) {
    const repo = createRepo();
    const claude = fakeClaude();
    cleanups.push(repo.cleanup, claude.cleanup);
    const connection: ConnectionRecord = {
      ...geminiConnection,
      key: 'anthropic-planning',
      provider: 'anthropic',
      auth_method: 'api_key_env',
      billing_mode: 'metered_api',
      credential_ref: options.connectionRef ?? `env:${ANTHROPIC_PLANNING_KEY_ENV}`,
      // Metered pricing lets the workflow ledger enforce the USD budget (ADR-0030).
      pricing: { input_per_mtok_usd: '3', output_per_mtok_usd: '15' },
      execution_backend_key: ANTHROPIC_PLANNING_BACKEND,
      capabilities: ['structured_text'],
      model_defaults: { structured_text: 'claude-test-model' },
    };
    const api = fakeCoreApi({ extraBackends: [httpPlanningDescriptor(ANTHROPIC_PLANNING_BACKEND, true)], connections: [connection] });
    const requests: Array<{ url: string; init: RequestInit; body: Record<string, unknown> }> = [];
    let providerError = false;
    const activities = createActivities({
      coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: api.fetchFn }),
      claude: { binary: 'claude', env: {}, bare: false },
      registryRoot: new URL('../../..', import.meta.url).pathname,
      spawnFn: claude.spawnFn,
      isolation: { ...DEFAULT_COMMAND_ISOLATION, dockerBinary: '/nonexistent/aeos-docker', allowSupervisedHost: true },
      ...(options.keyConfigured === false ? {} : { httpPlanningKeys: { [ANTHROPIC_PLANNING_BACKEND]: 'test-only-planning-credential' } }),
      planningFetchFn: async (url, init) => {
        const body = JSON.parse(init.body as string) as Record<string, unknown>;
        requests.push({ url, init, body });
        if (providerError) return Response.json({ error: { message: 'Echoed test-only-planning-credential' } }, { status: 429 });
        const isBusinessAnalyst = firstUserText(body).includes('Business Analyst');
        const output = isBusinessAnalyst
          ? {
              schema: 'aeos.requirements-analysis/v1',
              request_summary: 'Restore addition.',
              scope: 'src/math.mjs',
              requirements: [{ id: 'REQ-1', statement: 'Add the arguments.', priority: 'must', source: 'requester' }],
              acceptance_criteria: [{ id: 'AC-1', statement: '2 plus 3 equals 5.', requirement_ids: ['REQ-1'], verification: { method: 'automated_test', evidence: 'Run math tests.' } }],
              assumptions: [], constraints: [], out_of_scope: [], open_questions: [],
            }
          : { summary: 'Restore addition.', targets: [], constraints: [], invariants_at_risk: [], qa_checks: [{ ac_ids: ['AC-1'], command_index: 0, description: 'Run math tests.' }] };
        return Response.json({
          model: 'claude-test-model-resolved',
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: JSON.stringify(output) }],
          usage: options.usage ? options.usage[isBusinessAnalyst ? 'ba' : 'architect'] : { input_tokens: 75, cache_read_input_tokens: 10, output_tokens: 16 },
        });
      },
    });
    const input = startInput(repo.dir, { preferredBackendKey: ANTHROPIC_PLANNING_BACKEND });
    return { api, activities, claude, connection, input, requests, failProvider: () => { providerError = true; }, env: new MockActivityEnvironment() };
  }

  it('executes the two planning calls over HTTP and records their backend and usage', async () => {
    const { api, activities, claude, input, requests, env } = setup();
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    expect(prepared.planningBackend).toMatchObject({ key: ANTHROPIC_PLANNING_BACKEND, connectionKey: 'anthropic-planning', model: 'claude-test-model' });
    expect(api.runs.get(input.businessAnalystRunId)?.backend_key).toBe(ANTHROPIC_PLANNING_BACKEND);
    expect(prepared.engineerBackend.key).toBe('claude-code-cli');
    expect(JSON.stringify(prepared)).not.toContain('test-only-planning-credential');

    const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
    expect(outcome.kind).toBe('completed');
    await env.run(activities.recordSliceOutcome, prepared, outcome);
    expect(api.problems).toEqual([]);
    expect(claude.takeInvocations().map((invocation) => invocation.kind)).toEqual(['impact_prediction', 'engineer_session']);
    expect(requests).toHaveLength(2);
    for (const { url, init, body } of requests) {
      expect(url).toBe('https://api.anthropic.com/v1/messages');
      expect(init).toMatchObject({ method: 'POST', redirect: 'manual', headers: { 'x-api-key': 'test-only-planning-credential' } });
      expect(body).toMatchObject({
        model: 'claude-test-model', max_tokens: 4096,
        // Explicit prompt caching (ADR-0033): the system text and the stable context prefix end in cache breakpoints.
        system: [{ type: 'text', text: expect.stringContaining('No repository tools'), cache_control: { type: 'ephemeral' } }],
        output_config: { format: { type: 'json_schema' } },
      });
      expect(body['tools']).toBeUndefined();
      expect(init.body).not.toContain('test-only-planning-credential');
    }
    for (const id of [input.businessAnalystRunId, input.architectRunId]) {
      expect(api.runs.get(id)?.completions).toEqual([expect.objectContaining({
        status: 'completed',
        execution_metadata: expect.objectContaining({
          backend: { key: ANTHROPIC_PLANNING_BACKEND, contract: 'model_execution', client_version: null },
          harness: expect.objectContaining({ name: '@aeos/execution-anthropic-http-structured', tools: [] }),
          usage: expect.arrayContaining([expect.objectContaining({ kind: 'input_tokens', amount: '75', measurement: 'actual' })]),
        }),
      })]);
    }
  });

  it.each([
    { keyConfigured: false, supervised: true },
    { keyConfigured: true, supervised: false },
    { keyConfigured: true, supervised: true, connectionRef: 'env:AEOS_API_TOKEN' },
  ])('does not register runs or call HTTP with an ineligible configuration %j', async ({ supervised, ...options }) => {
    const { api, activities, input, requests, env } = setup(options);
    await expect(env.run(activities.prepareSoftwareWorkOrder, { ...input, supervised })).rejects.toMatchObject({
      type: 'PlanningBackendUnavailable', nonRetryable: true,
    });
    expect(api.runs.size).toBe(0);
    expect(requests).toEqual([]);
  });

  it('refuses research work before registering runs or contacting the provider', async () => {
    const { api, activities, input, requests, env } = setup();
    await expect(env.run(activities.prepareSoftwareWorkOrder, { ...input, dataOrigin: 'research' })).rejects.toMatchObject({
      type: 'PlanningBackendUnavailable', nonRetryable: true, message: expect.stringContaining('experiment manifest'),
    });
    expect(api.runs.size).toBe(0);
    expect(requests).toEqual([]);
  });

  it('refuses a zero Work Order budget before registering runs or contacting the provider', async () => {
    const { api, activities, input, requests, env } = setup();
    api.workOrder.budget['limit'] = '0.00';
    await expect(env.run(activities.prepareSoftwareWorkOrder, input)).rejects.toMatchObject({
      type: 'PlanningBackendUnavailable', nonRetryable: true, message: expect.stringContaining('positive USD Work Order budget'),
    });
    expect(api.runs.size).toBe(0);
    expect(requests).toEqual([]);
  });

  it('caches the stable prefix chosen by the packet cache hint and prices cache writes and reads in the ledger', async () => {
    const { activities, input, requests, env } = setup({
      usage: {
        ba: { input_tokens: 75, cache_creation_input_tokens: 1000, cache_read_input_tokens: 0, cache_creation: { ephemeral_5m_input_tokens: 1000, ephemeral_1h_input_tokens: 0 }, output_tokens: 16 },
        architect: { input_tokens: 75, cache_creation_input_tokens: 0, cache_read_input_tokens: 1000, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 }, output_tokens: 16 },
      },
    });
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
    expect(outcome.kind).toBe('completed');
    expect(requests).toHaveLength(2);
    const stableBlocks = requests.map(({ body }) => {
      const turns = body['messages'] as Array<{ role: string; content: Array<{ type: string; text: string; cache_control?: unknown }> }>;
      expect(turns).toHaveLength(1);
      const [stable, dynamic] = turns[0]?.content ?? [];
      expect(stable?.cache_control).toEqual({ type: 'ephemeral' });
      expect(dynamic?.cache_control).toBeUndefined();
      // The cached prefix is the verified block's governance only: no packet, Work Order or role specifics.
      expect(stable?.text.startsWith('AEOS context for this work order')).toBe(true);
      expect(stable?.text).toContain('<<<AEOS CONTEXT>>>\n## Trusted instructions (AEOS governance; follow them)\n### Mandatory policies');
      for (const dynamicText of [prepared.contextPacketRef.id, 'WO-1', 'Fix add()', 'Business Analyst', 'Solution Architect']) expect(stable?.text).not.toContain(dynamicText);
      expect(dynamic?.text.startsWith(`## Context packet ${prepared.contextPacketRef.id}`)).toBe(true);
      return stable?.text;
    });
    // Both roles send the same stable prefix (the cache is still per output schema: a changed format invalidates it).
    expect(stableBlocks[0]).toBe(stableBlocks[1]);
    const rendered = renderContextSupply(prepared.contextSupply);
    expect(rendered.stable_prefix?.cache_hint_digest).toBe(prepared.contextSupply.packet.cache_hint.stable_prefix_digest);
    expect(stableBlocks[0]?.endsWith(rendered.text.slice(0, rendered.stable_prefix?.length))).toBe(true);

    // Ledger (ADR-0033): $3 / $15 per MTok; writes 1.25x, reads 0.1x of the input price.
    // BA: (75 + 1000 * 1.25) * 3 + 16 * 15 = 4215 micro-USD; architect: (75 + 1000 * 0.1) * 3 + 16 * 15 = 765 micro-USD.
    const entries = outcome.budgetLedger?.entries ?? [];
    expect(entries.find((e) => e.stage === 'business_analyst')).toMatchObject({ charged_tokens: 1091, charged_cost: '0.004215', cost_measurement: 'estimated', basis: 'rate_card' });
    expect(entries.find((e) => e.stage === 'solution_architect')).toMatchObject({ charged_tokens: 1091, charged_cost: '0.000765', cost_measurement: 'estimated', basis: 'rate_card' });
    // Telemetry: cache writes count as input tokens, reads as cached input tokens.
    const usage = (stage: string) => outcome.planningCalls.find((c) => c.stage === stage)?.usage;
    expect(usage('business_analyst')).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'input_tokens', amount: '1075' }), expect.objectContaining({ kind: 'cached_input_tokens', amount: '0' })]));
    expect(usage('solution_architect')).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'input_tokens', amount: '75' }), expect.objectContaining({ kind: 'cached_input_tokens', amount: '1000' })]));
  });

  it('rechecks the bound connection before sending model context', async () => {
    const { activities, claude, connection, input, requests, env } = setup();
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    connection.status = 'retired';
    await expect(env.run(activities.executeVerticalSlice, input, prepared)).rejects.toMatchObject({
      type: 'PlanningBackendUnavailable', nonRetryable: true,
    });
    expect(requests).toEqual([]);
    expect(claude.takeInvocations()).toEqual([]);
  });

  it('does not send model context for a Work Order that stopped running after preparation', async () => {
    const { api, activities, input, requests, env } = setup();
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    api.workOrder.state = 'cancelled';
    await expect(env.run(activities.executeVerticalSlice, input, prepared)).rejects.toMatchObject({
      type: 'PlanningBackendUnavailable', nonRetryable: true,
    });
    expect(requests).toEqual([]);
  });

  it('does not send model context when the Work Order classification no longer matches the prepared route (ADR-0040)', async () => {
    const { api, activities, input, requests, env } = setup();
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    expect(prepared.dataClassification).toBe('internal');
    api.workOrder.data_classification = 'confidential';
    await expect(env.run(activities.executeVerticalSlice, input, prepared)).rejects.toMatchObject({
      type: 'PlanningBackendUnavailable', nonRetryable: true,
    });
    expect(requests).toEqual([]);
  });

  it('reports a provider failure without retrying, falling back or recording echoed content', async () => {
    const { activities, claude, input, requests, failProvider, env } = setup();
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    failProvider();
    await expect(env.run(activities.executeVerticalSlice, input, prepared)).rejects.toMatchObject({
      type: 'provider.rate_limited', message: 'Provider returned HTTP 429', nonRetryable: true,
    });
    expect(requests).toHaveLength(1);
    expect(claude.takeInvocations()).toEqual([]);
  });
});

const FAKE_GEMINI_JSON = String.raw`
const args = process.argv.slice(2);
if (process.env.NO_BROWSER !== 'true') { process.stderr.write('browser login would open'); process.exit(9); }
process.stdout.write(JSON.stringify({ session_id: 's', response: '{"ok": true}', stats: { models: { 'gemini-3-flash': { tokens: { prompt: 12, candidates: 3, cached: 0, thoughts: 5, total: 20 } } } } }));
`;

describe('smoke-backend CLI', () => {
  it('requires --supervised and records only token telemetry and the outcome', async () => {
    await expect(smokeBackend({ backend: 'gemini-cli' }, {})).rejects.toThrow(/--supervised/);
    await expect(smokeBackend({ backend: 'openai-api', supervised: true }, {})).rejects.toThrow(/--backend/);

    const dir = mkdtempSync(join(tmpdir(), 'aeos-fake-gemini-'));
    try {
      const script = join(dir, 'gemini.cjs');
      writeFileSync(script, FAKE_GEMINI_JSON);
      const spawnFn = (_c: string, argv: ReadonlyArray<string>, options: SpawnOptions) => spawn(process.execPath, [script, ...argv], options);
      const evidence = await smokeBackend({ backend: 'gemini-cli', supervised: true }, { GEMINI_API_KEY: 'test-key-not-a-secret' }, spawnFn);
      expect(evidence).toMatchObject({ backend: 'gemini-cli', outcome: 'succeeded', resolved_model: 'gemini-3-flash' });
      expect(evidence['usage']).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'output_tokens', amount: '8', measurement: 'actual' })]));
      expect(JSON.stringify(evidence)).not.toContain('test-key-not-a-secret');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
