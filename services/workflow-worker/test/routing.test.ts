import { spawn, type SpawnOptions } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MockActivityEnvironment } from '@temporalio/testing';
import { probeCliBackends, type ConnectionRecord, type ExecutionBackend } from '@aeos/execution';
import { createActivities } from '../src/activities.ts';
import { smokeBackend } from '../src/cli.ts';
import { CoreApiClient } from '../src/coreApi.ts';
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
