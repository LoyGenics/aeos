import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ApplicationFailure } from '@temporalio/common';
import { MockActivityEnvironment } from '@temporalio/testing';
import { ModelCallError, type ConnectionRecord, type ExecutionBackend } from '@aeos/execution';
import { createActivities } from '../src/activities.ts';
import { main } from '../src/cli.ts';
import { loadConfig } from '../src/config.ts';
import { CoreApiClient, type FetchFn } from '../src/coreApi.ts';
import {
  ANTHROPIC_PLANNING_BACKEND,
  createHttpPlanningCaller,
  HTTP_PLANNING_KEY_ENVS,
  HTTP_PLANNING_PROVIDERS,
  httpPlanningDescriptor,
  isHttpPlanningPreflightFailure,
  type HttpPlanningProvider,
} from '../src/httpPlanning.ts';
import type { SlicePartial } from '../src/types.ts';
import { createRepo, fakeClaude, fakeCoreApi, SUPERVISED_HOST_ISOLATION, startInput } from './helpers.ts';

/**
 * ADR-0038 (generalizing the ADR-0022 amendment): supervised HTTP planning on every
 * provider adapter — Anthropic Messages, OpenAI, DeepSeek and Kimi chat completions,
 * Gemini generateContent — against one loopback fake provider server. Production
 * requests always target the fixed provider origin; the test seam only rewrites that
 * origin to the loopback server and records the URL the worker asked for.
 */

interface Recorded {
  requestedUrl: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: Record<string, unknown>;
}

const recorded: Recorded[] = [];
let server: Server;
let loopback = '';
let failProvider = false;

const BA_OUTPUT = {
  schema: 'aeos.requirements-analysis/v1',
  request_summary: 'Restore addition.',
  scope: 'src/math.mjs',
  requirements: [{ id: 'REQ-1', statement: 'Add the arguments.', priority: 'must', source: 'requester' }],
  acceptance_criteria: [{ id: 'AC-1', statement: '2 plus 3 equals 5.', requirement_ids: ['REQ-1'], verification: { method: 'automated_test', evidence: 'Run math tests.' } }],
  assumptions: [], constraints: [], out_of_scope: [], open_questions: [],
};
const ARCHITECT_OUTPUT = { summary: 'Restore addition.', targets: [], constraints: [], invariants_at_risk: [], qa_checks: [{ ac_ids: ['AC-1'], command_index: 0, description: 'Run math tests.' }] };

/** Text of a string or of Anthropic content blocks (used when prompt-cache breakpoints are set, ADR-0033). */
function blockText(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap((block) => (typeof (block as { text?: unknown }).text === 'string' ? [(block as { text: string }).text] : []));
  return [];
}

function promptText(body: Record<string, unknown>): string {
  const messages = (body['messages'] ?? []) as Array<{ content: unknown }>;
  const contents = (body['contents'] ?? []) as Array<{ parts: Array<{ text: string }> }>;
  // Anthropic carries the system message in `system`, Gemini in `systemInstruction`.
  const system = blockText(body['system']);
  const instruction = ((body['systemInstruction'] as { parts?: Array<{ text: string }> } | undefined)?.parts ?? []).map((p) => p.text);
  return [...system, ...instruction, ...messages.flatMap((m) => blockText(m.content)), ...contents.flatMap((c) => c.parts.map((p) => p.text))].join('\n');
}

function providerResponse(path: string, body: Record<string, unknown>): unknown {
  const output = JSON.stringify(promptText(body).includes('Business Analyst') ? BA_OUTPUT : ARCHITECT_OUTPUT);
  if (path === '/v1/messages') {
    return { model: 'resolved-model', stop_reason: 'end_turn', content: [{ type: 'text', text: output }], usage: { input_tokens: 75, cache_read_input_tokens: 10, output_tokens: 16 } };
  }
  if (path.endsWith('/chat/completions')) {
    return {
      model: 'resolved-model', choices: [{ message: { role: 'assistant', content: output }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 85, completion_tokens: 16, prompt_tokens_details: { cached_tokens: 10 } },
    };
  }
  return {
    modelVersion: 'resolved-model', candidates: [{ content: { parts: [{ text: output }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 85, cachedContentTokenCount: 10, candidatesTokenCount: 12, thoughtsTokenCount: 4 },
  };
}

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (raw += chunk));
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0] ?? '';
      const body = JSON.parse(raw || '{}') as Record<string, unknown>;
      recorded.push({ requestedUrl: String(req.headers['x-test-requested-url'] ?? ''), path, headers: req.headers, body });
      if (failProvider) {
        res.writeHead(429, { 'content-type': 'application/json', connection: 'close' }).end(JSON.stringify({ error: { message: 'Echoed test-only-key' } }));
        return;
      }
      // No keep-alive: a reused socket the server already closed would surface as an unreachable provider (CI flake).
      res.writeHead(200, { 'content-type': 'application/json', connection: 'close' }).end(JSON.stringify(providerResponse(path, body)));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  loopback = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** Test seam: the worker's fixed provider origin is redirected to the loopback fake server. */
function loopbackFetch(provider: HttpPlanningProvider) {
  return async (url: string, init: RequestInit) => {
    expect(url.startsWith(provider.origin), `the worker asked for ${url}`).toBe(true);
    return fetch(`${loopback}${url.slice(provider.origin.length)}`, { ...init, headers: { ...(init.headers as Record<string, string>), 'x-test-requested-url': url } });
  };
}

function connectionFor(provider: HttpPlanningProvider, overrides: Partial<ConnectionRecord> = {}): ConnectionRecord {
  return {
    key: `${provider.provider}-planning`,
    provider: provider.provider,
    status: 'active',
    auth_method: 'api_key_env',
    credential_ref: `env:${provider.keyEnv}`,
    execution_backend_key: provider.backendKey,
    capabilities: ['structured_text'],
    health_status: 'healthy',
    quota_status: 'available',
    max_data_classification: 'confidential',
    data_residency: 'us',
    max_risk: 'high',
    billing_mode: 'metered_api',
    pricing: { input_per_mtok_usd: '2', output_per_mtok_usd: '8' },
    model_defaults: { structured_text: `${provider.provider}-test-model` },
    backend_performance: { completed: 0, unsuccessful: 0 },
    ...overrides,
  } as ConnectionRecord;
}

const PROVIDERS = Object.values(HTTP_PLANNING_PROVIDERS);
const EXPECTED: Record<string, { url: (model: string) => string; auth: [string, string]; maxTokens: (body: Record<string, unknown>) => unknown; harness: string }> = {
  'anthropic-messages-api': {
    url: () => 'https://api.anthropic.com/v1/messages', auth: ['x-api-key', 'test-only-key'], maxTokens: (b) => b['max_tokens'], harness: '@aeos/execution-anthropic-http-structured',
  },
  'openai-chat-completions-api': {
    url: () => 'https://api.openai.com/v1/chat/completions', auth: ['authorization', 'Bearer test-only-key'], maxTokens: (b) => b['max_completion_tokens'], harness: '@aeos/execution-openai-http-structured',
  },
  'deepseek-chat-completions-api': {
    url: () => 'https://api.deepseek.com/v1/chat/completions', auth: ['authorization', 'Bearer test-only-key'], maxTokens: (b) => b['max_tokens'], harness: '@aeos/execution-deepseek-http-structured',
  },
  'kimi-chat-completions-api': {
    url: () => 'https://api.moonshot.ai/v1/chat/completions', auth: ['authorization', 'Bearer test-only-key'], maxTokens: (b) => b['max_tokens'], harness: '@aeos/execution-moonshot-http-structured',
  },
  'gemini-generate-content-api': {
    url: (model) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, auth: ['x-goog-api-key', 'test-only-key'],
    maxTokens: (b) => (b['generationConfig'] as Record<string, unknown>)['maxOutputTokens'], harness: '@aeos/execution-google-http-structured',
  },
};

describe('supervised HTTP planning on every provider adapter (ADR-0038)', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
    recorded.length = 0;
    failProvider = false;
  });

  function setup(provider: HttpPlanningProvider, options: { keys?: Record<string, string>; connection?: Partial<ConnectionRecord>; coreApiFetch?: (inner: FetchFn) => FetchFn } = {}) {
    const repo = createRepo();
    const claude = fakeClaude();
    cleanups.push(repo.cleanup, claude.cleanup);
    const connection = connectionFor(provider, options.connection);
    const api = fakeCoreApi({ extraBackends: [httpPlanningDescriptor(provider.backendKey, true)], connections: [connection] });
    const activities = createActivities({
      coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: options.coreApiFetch ? options.coreApiFetch(api.fetchFn) : api.fetchFn }),
      claude: { binary: 'claude', env: {}, bare: false },
      registryRoot: new URL('../../..', import.meta.url).pathname,
      spawnFn: claude.spawnFn,
      isolation: SUPERVISED_HOST_ISOLATION,
      httpPlanningKeys: options.keys ?? { [provider.backendKey]: 'test-only-key' },
      planningFetchFn: loopbackFetch(provider),
    });
    return { api, claude, connection, activities, input: startInput(repo.dir, { preferredBackendKey: provider.backendKey }), env: new MockActivityEnvironment() };
  }

  it.each(PROVIDERS)('runs the BA and Architect calls on $backendKey with its own key, caps and metered usage', async (provider) => {
    const { api, claude, connection, activities, input, env } = setup(provider);
    const expected = EXPECTED[provider.backendKey];
    if (!expected) throw new Error(`no expectation for ${provider.backendKey}`);
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    expect(prepared.planningBackend).toMatchObject({ key: provider.backendKey, connectionKey: connection.key, model: `${provider.provider}-test-model` });
    expect(prepared.engineerBackend.key).toBe('claude-code-cli');
    expect(api.runs.get(input.businessAnalystRunId)?.backend_key).toBe(provider.backendKey);

    const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
    expect(outcome.kind).toBe('completed');
    await env.run(activities.recordSliceOutcome, prepared, outcome);
    expect(api.problems).toEqual([]);
    // Prediction and engineer session stay on Claude Code; only the two planning calls went over HTTP.
    expect(claude.takeInvocations().map((i) => i.kind)).toEqual(['impact_prediction', 'engineer_session']);
    expect(recorded).toHaveLength(2);
    for (const request of recorded) {
      expect(request.requestedUrl).toBe(expected.url(`${provider.provider}-test-model`));
      expect(request.headers[expected.auth[0]]).toBe(expected.auth[1]);
      expect(expected.maxTokens(request.body)).toBe(4096);
      expect(request.body['tools']).toBeUndefined();
      expect(promptText(request.body)).toContain('No repository tools');
      expect(JSON.stringify(request.body)).not.toContain('test-only-key');
    }
    for (const id of [input.businessAnalystRunId, input.architectRunId]) {
      expect(api.runs.get(id)?.completions).toEqual([expect.objectContaining({
        status: 'completed',
        execution_metadata: expect.objectContaining({
          backend: { key: provider.backendKey, contract: 'model_execution', client_version: null },
          harness: expect.objectContaining({ name: expected.harness, tools: [] }),
          usage: expect.arrayContaining([expect.objectContaining({ kind: 'output_tokens', measurement: 'actual' })]),
        }),
      })]);
    }
    // Metered billing: the workflow ledger priced both calls from the connection's rate card.
    const ledger = outcome.kind === 'completed' ? outcome.budgetLedger : null;
    const planningEntries = ledger?.entries.filter((e) => e.stage === 'business_analyst' || e.stage === 'solution_architect') ?? [];
    expect(planningEntries.map((e) => [e.status, e.basis, e.cost_measurement])).toEqual([
      ['reconciled', 'rate_card', 'estimated'], ['reconciled', 'rate_card', 'estimated'],
    ]);
    expect(JSON.stringify(prepared)).not.toContain('test-only-key');
  });

  it.each(PROVIDERS)('refuses $backendKey before any run without its own key, an eligible connection or a positive budget', async (provider) => {
    const other = PROVIDERS.find((p) => p.backendKey !== provider.backendKey) as HttpPlanningProvider;
    const cases: Array<Parameters<typeof setup>[1]> = [
      { keys: { [other.backendKey]: 'test-only-key' } },
      { connection: { credential_ref: `env:${other.keyEnv}` } },
      { connection: { billing_mode: 'subscription' } },
      { connection: { provider: other.provider } },
      { connection: { model_defaults: {} } },
    ];
    for (const options of cases) {
      const { api, activities, input, env } = setup(provider, options);
      await expect(env.run(activities.prepareSoftwareWorkOrder, input), JSON.stringify(options)).rejects.toMatchObject({ type: 'PlanningBackendUnavailable', nonRetryable: true });
      expect(api.runs.size).toBe(0);
    }
    const unsupervised = setup(provider);
    await expect(unsupervised.env.run(unsupervised.activities.prepareSoftwareWorkOrder, { ...unsupervised.input, supervised: false })).rejects.toMatchObject({ type: 'PlanningBackendUnavailable' });
    const zero = setup(provider);
    zero.api.workOrder.budget['limit'] = '0';
    await expect(zero.env.run(zero.activities.prepareSoftwareWorkOrder, zero.input)).rejects.toMatchObject({ type: 'PlanningBackendUnavailable', message: expect.stringContaining('positive USD') });
    expect(recorded).toEqual([]);
  });

  it.each(PROVIDERS)('releases the reservation when $backendKey planning fails before the request is sent (QA3-B1)', async (provider) => {
    let outage = false;
    const { activities, input, env } = setup(provider, {
      coreApiFetch: (inner) => async (url, init) =>
        outage && url.includes('/api/v1/ai_connections') ? new Response(JSON.stringify({ title: 'Service Unavailable', status: 503 }), { status: 503 }) : inner(url, init),
    });
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    outage = true;
    const failure = await env.run(activities.executeVerticalSlice, input, prepared).then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(ApplicationFailure);
    expect(recorded).toEqual([]);
    const ledger = ((failure as ApplicationFailure).details?.[0] as SlicePartial).budgetLedger;
    expect(ledger?.entries.map((e) => [e.stage, e.status, e.charged_cost])).toEqual([['business_analyst', 'released', '0']]);
    expect(ledger?.totals.charged_cost).toBe('0');
  });

  it.each(PROVIDERS)('charges a $backendKey call the provider answered with an error, without retry or fallback', async (provider) => {
    const { claude, activities, input, env } = setup(provider);
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    failProvider = true;
    const failure = await env.run(activities.executeVerticalSlice, input, prepared).then(() => null, (error: unknown) => error);
    expect(failure).toMatchObject({ type: 'provider.rate_limited', message: 'Provider returned HTTP 429', nonRetryable: true });
    expect(recorded).toHaveLength(1);
    expect(claude.takeInvocations()).toEqual([]);
    const ledger = ((failure as ApplicationFailure).details?.[0] as SlicePartial).budgetLedger;
    expect(ledger?.entries.map((e) => [e.stage, e.status])).toEqual([['business_analyst', 'reconciled']]);
  });
});

describe('HTTP planning caller limits (ADR-0038)', () => {
  it('refuses oversized input, a missing key or a cancelled call before authorizing or sending anything', async () => {
    const provider = HTTP_PLANNING_PROVIDERS['openai-chat-completions-api'] as HttpPlanningProvider;
    let authorized = 0;
    let sent = 0;
    const caller = (apiKey: string | undefined) => createHttpPlanningCaller({
      backendKey: provider.backendKey, apiKey, timeoutMs: 5_000,
      authorize: async () => {
        authorized += 1;
        return { descriptor: httpPlanningDescriptor(provider.backendKey, true) as ExecutionBackend, model: 'm' };
      },
      fetchFn: async () => {
        sent += 1;
        throw new Error('not reached');
      },
    });
    const oversized = await caller('k')('x'.repeat(64 * 1024), { type: 'object' }, { cwd: '/tmp' }).catch((e: unknown) => e);
    expect(oversized).toMatchObject({ code: 'input.limit_exceeded' });
    expect(isHttpPlanningPreflightFailure(oversized)).toBe(true);
    const missing = await caller(' ')('p', {}, { cwd: '/tmp' }).catch((e: unknown) => e);
    expect(missing).toBeInstanceOf(ModelCallError);
    expect(missing).toMatchObject({ code: 'credential.missing', message: expect.stringContaining('AEOS_HTTP_PLANNING_OPENAI_API_KEY') });
    const cancelled = await caller('k')('p', {}, { cwd: '/tmp', signal: AbortSignal.abort() }).catch((e: unknown) => e);
    expect(isHttpPlanningPreflightFailure(cancelled)).toBe(true);
    expect([authorized, sent]).toEqual([0, 0]);
  });

  it('reads one dedicated key per provider and keeps them out of the worker environment config', () => {
    expect(new Set(HTTP_PLANNING_KEY_ENVS).size).toBe(PROVIDERS.length);
    const config = loadConfig({
      AEOS_API_TOKEN: 'aeos_test',
      AEOS_HTTP_PLANNING_OPENAI_API_KEY: ' openai-test ',
      AEOS_HTTP_PLANNING_GEMINI_API_KEY: 'gemini-test',
      OPENAI_API_KEY: 'not-for-planning',
      GEMINI_API_KEY: 'cli-only',
    });
    expect(config.httpPlanningKeys).toEqual({ 'openai-chat-completions-api': 'openai-test', 'gemini-generate-content-api': 'gemini-test' });
    expect(config.httpPlanningKeys[ANTHROPIC_PLANNING_BACKEND]).toBeUndefined();
  });

  it('probe-backends --http-planning registers every provider, unavailable until its key is set, without a provider call', async () => {
    const saved = Object.fromEntries(HTTP_PLANNING_KEY_ENVS.map((name) => [name, process.env[name]]));
    const output: string[] = [];
    const write = process.stdout.write.bind(process.stdout);
    try {
      for (const name of HTTP_PLANNING_KEY_ENVS) Reflect.deleteProperty(process.env, name);
      process.env['AEOS_HTTP_PLANNING_DEEPSEEK_API_KEY'] = 'deepseek-test';
      process.stdout.write = ((chunk: string) => {
        output.push(chunk);
        return true;
      }) as typeof process.stdout.write;
      await main(['probe-backends', '--http-planning']);
    } finally {
      process.stdout.write = write;
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) Reflect.deleteProperty(process.env, name);
        else process.env[name] = value;
      }
    }
    const descriptors = JSON.parse(output.join('')) as ExecutionBackend[];
    expect(descriptors.map((d) => [d.key, d.provider, d.availability.status])).toEqual([
      ['anthropic-messages-api', 'anthropic', 'unavailable'],
      ['openai-chat-completions-api', 'openai', 'unavailable'],
      ['deepseek-chat-completions-api', 'deepseek', 'unverified'],
      ['kimi-chat-completions-api', 'moonshot', 'unavailable'],
      ['gemini-generate-content-api', 'google', 'unavailable'],
    ]);
    expect(output.join('')).not.toContain('deepseek-test');
  });
});
