import { describe, expect, it } from 'vitest';
import {
  candidatesFromRecords,
  DATA_CLASSIFICATIONS,
  DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
  exceedsDataClassification,
  executeWithFallback,
  isDataClassification,
  probeInstalledCliBackends,
  routeTask,
  RoutingExhaustedError,
  RoutingRefusedError,
  type ConnectionRecord,
  type RoutingCandidate,
  type RoutingRequest,
} from '../src/index.ts';

function candidate(overrides: Partial<RoutingCandidate> = {}): RoutingCandidate {
  return {
    backendKey: 'claude-code-cli',
    connectionKey: null,
    provider: 'anthropic',
    contract: 'agent_session',
    integrationKind: 'local_cli',
    capabilities: ['coding_agent_session', 'structured_text'],
    availability: 'available',
    unattendedUse: 'unverified',
    health: 'unknown',
    quota: 'unknown',
    retired: false,
    maxDataClassification: 'internal',
    dataResidency: null,
    maxRisk: 'high',
    billing: 'subscription',
    price: null,
    latencyP50Ms: null,
    performance: null,
    model: null,
    ...overrides,
  };
}

const supervised: RoutingRequest = { capability: 'coding_agent_session', risk: 'low', dataClassification: 'internal', unattended: false };

describe('capability-based execution router', () => {
  it('refuses with every reason when nothing qualifies, instead of defaulting to a provider', () => {
    const decision = routeTask(
      [
        candidate({ backendKey: 'claude-code-cli', availability: 'unverified' }),
        candidate({ backendKey: 'codex-cli', availability: 'unavailable' }),
        candidate({ backendKey: 'gemini-cli', capabilities: ['structured_text'] }),
      ],
      { ...supervised, unattended: true },
    );
    expect(decision.kind).toBe('refused');
    if (decision.kind !== 'refused') return;
    const codes = Object.fromEntries(decision.rejected.map((r) => [r.backendKey, r.reasons.map((x) => x.code)]));
    expect(codes['claude-code-cli']).toEqual(['unverified_requires_supervision', 'unattended_not_permitted']);
    expect(codes['codex-cli']).toEqual(['unavailable', 'unattended_not_permitted']);
    expect(codes['gemini-cli']).toEqual(['capability_missing', 'unattended_not_permitted']);
    expect(decision.reasons).toHaveLength(3);
    expect(routeTask([], supervised)).toMatchObject({ kind: 'refused', reasons: ['no backend or connection offers "coding_agent_session"'] });
  });

  it('allows unverified backends only for supervised runs and unattended runs only on permitted terms', () => {
    const unverified = candidate({ availability: 'unverified' });
    expect(routeTask([unverified], supervised).kind).toBe('routed');
    const permitted = candidate({ backendKey: 'api-runner', unattendedUse: 'permitted' });
    const decision = routeTask([unverified, permitted], { ...supervised, unattended: true });
    expect(decision.kind === 'routed' && decision.primary.candidate.backendKey).toBe('api-runner');
  });

  it('enforces risk, data classification, residency, health, quota and retirement as hard filters', () => {
    const cases: Array<[Partial<RoutingCandidate>, Partial<RoutingRequest>, string]> = [
      [{ maxRisk: 'medium' }, { risk: 'high' }, 'risk_exceeds_connection'],
      [{ maxDataClassification: 'internal' }, { dataClassification: 'confidential' }, 'data_classification_exceeds_connection'],
      [{ maxDataClassification: 'restricted' }, { dataClassification: 'restricted' }, 'restricted_data_requires_local'],
      [{ maxDataClassification: 'confidential', integrationKind: 'remote_runner' }, { dataClassification: 'confidential' }, 'confidential_data_remote_runner'],
      [{ dataResidency: 'us' }, { allowedResidencies: ['eu'] }, 'residency_not_allowed'],
      [{ dataResidency: null }, { allowedResidencies: ['eu'] }, 'residency_not_allowed'],
      [{ health: 'unhealthy' }, {}, 'unhealthy'],
      [{ quota: 'exhausted' }, {}, 'quota_exhausted'],
      [{ retired: true }, {}, 'retired'],
      [{ billing: 'metered_api', price: { inputPerMTokUsd: 10, outputPerMTokUsd: 50 } }, { maxBlendedPricePerMTokUsd: 5 }, 'price_exceeds_ceiling'],
      [{ billing: 'unknown' }, { maxBlendedPricePerMTokUsd: 5 }, 'price_unknown'],
      [{ latencyP50Ms: 9000 }, { maxLatencyMs: 2000 }, 'latency_exceeds_budget'],
      [{}, { supportedBackendKeys: ['codex-cli'] }, 'no_adapter_on_runner'],
      [{}, { excludedBackendKeys: ['claude-code-cli'] }, 'excluded'],
    ];
    for (const [candidateOverrides, requestOverrides, code] of cases) {
      const decision = routeTask([candidate(candidateOverrides)], { ...supervised, ...requestOverrides });
      expect(decision.kind, code).toBe('refused');
      expect(decision.rejected[0]?.reasons.map((r) => r.code), code).toContain(code);
    }
    const local = candidate({ backendKey: 'local-llm', integrationKind: 'local_model', maxDataClassification: 'restricted', dataResidency: 'local' });
    expect(routeTask([local], { ...supervised, dataClassification: 'restricted', allowedResidencies: ['local'] }).kind).toBe('routed');
  });

  it('ranks by evidence: availability, health, quota, recorded performance, then price and latency', () => {
    const decision = routeTask(
      [
        candidate({ backendKey: 'a-unverified', availability: 'unverified', performance: { completed: 50, unsuccessful: 0 } }),
        candidate({ backendKey: 'b-flaky', performance: { completed: 2, unsuccessful: 8 } }),
        candidate({ backendKey: 'c-reliable-expensive', billing: 'metered_api', price: { inputPerMTokUsd: 4, outputPerMTokUsd: 20 }, performance: { completed: 9, unsuccessful: 1 } }),
        candidate({ backendKey: 'd-reliable-cheap', billing: 'metered_api', price: { inputPerMTokUsd: 1, outputPerMTokUsd: 5 }, performance: { completed: 9, unsuccessful: 1 } }),
        candidate({ backendKey: 'e-degraded', health: 'degraded', performance: { completed: 100, unsuccessful: 0 } }),
      ],
      { ...supervised, maxFallbacks: 4 },
    );
    expect(decision.kind).toBe('routed');
    if (decision.kind !== 'routed') return;
    expect([decision.primary, ...decision.fallbacks].map((r) => r.candidate.backendKey)).toEqual([
      'd-reliable-cheap',
      'c-reliable-expensive',
      'b-flaky',
      'e-degraded',
      'a-unverified',
    ]);
    expect(decision.primary.rationale).toContain('blended price $3/MTok');
    const preferred = routeTask([candidate({ backendKey: 'x' }), candidate({ backendKey: 'y' })], { ...supervised, preferredBackendKey: 'y' });
    expect(preferred.kind === 'routed' && preferred.primary.candidate.backendKey).toBe('y');
  });

  it('builds candidates from connections and backend descriptors without letting a connection widen the backend', () => {
    const [claude, codex, gemini] = probeInstalledCliBackends({
      probeFn: (command) => (command === 'codex' ? { status: 1, stdout: '', stderr: 'broken' } : { status: 0, stdout: `${command} 1.0`, stderr: '' }),
      verifiedAt: '2026-11-29',
    });
    if (!claude || !codex || !gemini) throw new Error('probe');
    const connection: ConnectionRecord = {
      key: 'gemini-google-login',
      provider: 'google',
      status: 'active',
      auth_method: 'official_cli_login',
      execution_backend_key: 'gemini-cli',
      capabilities: ['coding_agent_session', 'structured_text', 'made_up'],
      health_status: 'healthy',
      quota_status: 'available',
      max_data_classification: 'confidential',
      data_residency: 'us',
      max_risk: 'medium',
      billing_mode: 'subscription',
      pricing: null,
      model_defaults: { coding_agent_session: 'gemini-3-pro' },
      backend_performance: { completed: 1, unsuccessful: 0 },
    };
    const orphan: ConnectionRecord = { ...connection, key: 'unregistered', execution_backend_key: 'not-registered' };
    const candidates = candidatesFromRecords(
      [claude, codex, gemini, DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR].map((d) => ({ key: d.key, descriptor: d })),
      [connection, orphan],
      'coding_agent_session',
    );
    expect(candidates.map((c) => `${c.backendKey}/${c.connectionKey ?? '-'}`).sort()).toEqual(['claude-code-cli/-', 'codex-cli/-', 'gemini-cli/gemini-google-login']);
    const geminiCandidate = candidates.find((c) => c.backendKey === 'gemini-cli');
    expect(geminiCandidate).toMatchObject({ availability: 'unverified', unattendedUse: 'unverified', model: 'gemini-3-pro', maxRisk: 'medium' });
    expect(geminiCandidate?.capabilities).toEqual(['coding_agent_session', 'structured_text']);
    // Descriptor-only candidates: unclassified provider, internal data only.
    expect(candidates.find((c) => c.backendKey === 'claude-code-cli')).toMatchObject({ maxDataClassification: 'internal', billing: 'unknown' });

    const decision = routeTask(candidates, { ...supervised, risk: 'medium' });
    expect(decision.kind === 'routed' && decision.primary.candidate.backendKey).toBe('gemini-cli');
    expect(decision.rejected.find((r) => r.backendKey === 'codex-cli')?.reasons[0]?.code).toBe('unavailable');
  });

  it('orders data classifications lowest first and fails closed on unknown levels (ADR-0040)', () => {
    expect(DATA_CLASSIFICATIONS).toEqual(['internal', 'confidential', 'restricted']);
    expect(exceedsDataClassification('confidential', 'internal')).toBe(true);
    expect(exceedsDataClassification('internal', 'confidential')).toBe(false);
    expect(exceedsDataClassification('restricted', 'restricted')).toBe(false);
    expect(exceedsDataClassification('secret', 'restricted')).toBe(true);
    expect(exceedsDataClassification(undefined, 'restricted')).toBe(true);
    expect(isDataClassification('confidential')).toBe(true);
    expect(isDataClassification('public')).toBe(false);
  });
});

describe('executeWithFallback', () => {
  const decision = routeTask([candidate({ backendKey: 'a' }), candidate({ backendKey: 'b' })], supervised);
  const retryable = (error: unknown) => error instanceof Error && error.message.startsWith('retry');
  const noSleep = async () => undefined;

  it('retries retryable failures, then falls back, recording every attempt', async () => {
    const seen: string[] = [];
    const out = await executeWithFallback(
      decision,
      async (c, n) => {
        seen.push(`${c.backendKey}#${n}`);
        if (c.backendKey === 'a') throw new Error('retry: 503');
        return 'ok';
      },
      { isRetryable: retryable, canFallback: () => true, sleep: noSleep },
    );
    expect(out.result).toBe('ok');
    expect(out.candidate.backendKey).toBe('b');
    expect(seen).toEqual(['a#1', 'a#2', 'b#1']);
    expect(out.attempts.map((a) => a.outcome)).toEqual(['failed', 'failed', 'succeeded']);
  });

  it('stops at failures another backend cannot fix and refuses refused decisions', async () => {
    await expect(
      executeWithFallback(decision, async () => {
        throw new Error('invalid input');
      }, { isRetryable: retryable, canFallback: () => false, sleep: noSleep }),
    ).rejects.toThrow('invalid input');
    await expect(
      executeWithFallback(decision, async () => {
        throw new Error('retry: down');
      }, { isRetryable: retryable, canFallback: () => true, sleep: noSleep, policy: { maxAttemptsPerCandidate: 1, baseDelayMs: 0, maxDelayMs: 0 } }),
    ).rejects.toBeInstanceOf(RoutingExhaustedError);
    await expect(executeWithFallback(routeTask([], supervised), async () => 'x', { isRetryable: retryable, canFallback: () => true })).rejects.toBeInstanceOf(
      RoutingRefusedError,
    );
  });
});
