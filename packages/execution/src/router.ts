import { compareRiskLevel, type BackendContract, type ExecutionBackend, type RiskLevel } from './types.ts';
import type { DataSensitivity } from './adapters.ts';

/**
 * Capability-based execution router (ADR-0022).
 *
 * Chooses a backend + connection for one task from what the task needs
 * (capability, risk, data classification and residency, supervision) and what
 * each candidate has shown (availability evidence, unattended-use terms, health,
 * quota, price, latency and recorded run outcomes). Hard requirements filter;
 * observed qualities rank. When nothing qualifies the router refuses with every
 * reason instead of falling back to a default provider.
 *
 * The router never reads credentials: a candidate carries only the connection's
 * credential *reference* status, never a secret.
 */

export type TaskCapability =
  | 'coding_agent_session'
  | 'structured_text'
  | 'vision'
  | 'image_generation'
  | 'speech_synthesis'
  | 'video_generation'
  | 'embedding'
  | 'research';

export const TASK_CAPABILITIES: ReadonlyArray<TaskCapability> = [
  'coding_agent_session',
  'structured_text',
  'vision',
  'image_generation',
  'speech_synthesis',
  'video_generation',
  'embedding',
  'research',
];

export type ConnectionAuthMethod = 'api_key_env' | 'official_cli_login' | 'oauth_via_official_tool' | 'byor' | 'local_model';
export type ConnectionHealth = 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
export type ConnectionQuota = 'available' | 'limited' | 'exhausted' | 'unknown';
export type BillingMode = 'metered_api' | 'subscription' | 'local_compute' | 'free_tier' | 'unknown';

export interface RoutingCandidate {
  backendKey: string;
  /** Connection record key, or null when the candidate comes from a backend descriptor alone. */
  connectionKey: string | null;
  provider: string;
  contract: BackendContract;
  integrationKind: ExecutionBackend['integration']['kind'];
  capabilities: ReadonlyArray<TaskCapability>;
  availability: ExecutionBackend['availability']['status'];
  unattendedUse: ExecutionBackend['terms']['unattended_use'];
  health: ConnectionHealth;
  quota: ConnectionQuota;
  retired: boolean;
  /** Highest data classification this candidate may receive. */
  maxDataClassification: DataSensitivity;
  /** Where the provider processes data (`us`, `eu`, `local`, …); null when unknown. */
  dataResidency: string | null;
  /** Highest governing risk this candidate may serve. */
  maxRisk: RiskLevel;
  billing: BillingMode;
  /** USD per million tokens; null when not configured. Only meaningful for metered billing. */
  price: { inputPerMTokUsd: number | null; outputPerMTokUsd: number | null } | null;
  /** Observed median latency in ms; null when not measured. */
  latencyP50Ms: number | null;
  /** Recorded run outcomes on this backend (completed vs failed/timed out). */
  performance: { completed: number; unsuccessful: number } | null;
  /** Default model for the requested capability (from the connection's model defaults). */
  model: string | null;
}

export interface RoutingRequest {
  capability: TaskCapability;
  risk: RiskLevel;
  dataClassification: DataSensitivity;
  /** True when no person supervises the run. */
  unattended: boolean;
  /** Allowed processing residencies; omitted means any (unknown residency then still qualifies). */
  allowedResidencies?: ReadonlyArray<string>;
  /** Ceiling on the blended metered price (USD per million tokens, input + output averaged). */
  maxBlendedPricePerMTokUsd?: number;
  /** Rejects candidates whose observed median latency exceeds this budget. */
  maxLatencyMs?: number;
  preferredBackendKey?: string | null;
  excludedBackendKeys?: ReadonlyArray<string>;
  /** Backends this runner can drive (an adapter exists here). Omitted means no restriction. */
  supportedBackendKeys?: ReadonlyArray<string>;
  /** Number of ranked fallbacks returned after the primary (default 2). */
  maxFallbacks?: number;
}

export type RejectionCode =
  | 'retired'
  | 'capability_missing'
  | 'unavailable'
  | 'unverified_requires_supervision'
  | 'unattended_not_permitted'
  | 'unhealthy'
  | 'quota_exhausted'
  | 'risk_exceeds_connection'
  | 'data_classification_exceeds_connection'
  | 'restricted_data_requires_local'
  | 'confidential_data_remote_runner'
  | 'residency_not_allowed'
  | 'price_unknown'
  | 'price_exceeds_ceiling'
  | 'latency_exceeds_budget'
  | 'no_adapter_on_runner'
  | 'excluded';

export interface CandidateRejection {
  backendKey: string;
  connectionKey: string | null;
  reasons: Array<{ code: RejectionCode; message: string }>;
}

export interface RankedCandidate {
  candidate: RoutingCandidate;
  /** Human-readable ranking facts, in ranking order. */
  rationale: string[];
}

export type RoutingDecision =
  | { kind: 'routed'; primary: RankedCandidate; fallbacks: RankedCandidate[]; rejected: CandidateRejection[] }
  | { kind: 'refused'; reasons: string[]; rejected: CandidateRejection[] };

/** Data classifications, lowest first (ADR-0022; Work Orders and episodes use the same vocabulary, ADR-0040). */
export const DATA_CLASSIFICATIONS: ReadonlyArray<DataSensitivity> = ['internal', 'confidential', 'restricted'];
const CLASSIFICATION_ORDER = DATA_CLASSIFICATIONS;

export function isDataClassification(value: unknown): value is DataSensitivity {
  return typeof value === 'string' && (DATA_CLASSIFICATIONS as ReadonlyArray<string>).includes(value);
}

/** True when `level` is above `ceiling`; an unknown level always exceeds (fails closed). */
export function exceedsDataClassification(level: unknown, ceiling: DataSensitivity): boolean {
  if (!isDataClassification(level)) return true;
  return CLASSIFICATION_ORDER.indexOf(level) > CLASSIFICATION_ORDER.indexOf(ceiling);
}
const LOCAL_KINDS = new Set<ExecutionBackend['integration']['kind']>(['internal_runtime', 'local_model']);
const HEALTH_RANK: Readonly<Record<ConnectionHealth, number>> = { healthy: 3, unknown: 2, degraded: 1, unhealthy: 0 };
const QUOTA_RANK: Readonly<Record<ConnectionQuota, number>> = { available: 3, unknown: 2, limited: 1, exhausted: 0 };

function candidateId(candidate: RoutingCandidate): string {
  return candidate.connectionKey ? `${candidate.backendKey}/${candidate.connectionKey}` : candidate.backendKey;
}

/**
 * Blended metered price, or null when it cannot be computed. Subscription,
 * local and free-tier billing have no marginal token price (0); unknown billing
 * is unknown, never assumed free.
 */
export function blendedPricePerMTok(candidate: RoutingCandidate): number | null {
  if (candidate.billing === 'unknown') return null;
  if (candidate.billing !== 'metered_api') return 0;
  const input = candidate.price?.inputPerMTokUsd;
  const output = candidate.price?.outputPerMTokUsd;
  if (typeof input !== 'number' || typeof output !== 'number') return null;
  return (input + output) / 2;
}

/** Laplace-smoothed success rate of recorded runs (0.5 with no history). */
export function smoothedSuccessRate(candidate: RoutingCandidate): number {
  const completed = candidate.performance?.completed ?? 0;
  const unsuccessful = candidate.performance?.unsuccessful ?? 0;
  return (completed + 1) / (completed + unsuccessful + 2);
}

function rejectionsFor(candidate: RoutingCandidate, request: RoutingRequest): CandidateRejection['reasons'] {
  const reasons: CandidateRejection['reasons'] = [];
  const add = (code: RejectionCode, message: string) => reasons.push({ code, message });

  if (request.excludedBackendKeys?.includes(candidate.backendKey)) add('excluded', 'excluded by the request');
  if (request.supportedBackendKeys && !request.supportedBackendKeys.includes(candidate.backendKey)) {
    add('no_adapter_on_runner', `this runner has no adapter for "${candidate.backendKey}"`);
  }
  if (candidate.retired) add('retired', 'connection is retired');
  if (!candidate.capabilities.includes(request.capability)) add('capability_missing', `does not offer "${request.capability}"`);
  if (candidate.availability === 'unavailable') add('unavailable', 'availability is "unavailable"');
  if (candidate.availability === 'unverified' && request.unattended) {
    add('unverified_requires_supervision', 'availability is "unverified": only supervised runs may use it');
  }
  if (request.unattended && candidate.unattendedUse !== 'permitted') {
    add('unattended_not_permitted', `unattended_use is "${candidate.unattendedUse}" (must be "permitted" for unattended dispatch)`);
  }
  if (candidate.health === 'unhealthy') add('unhealthy', 'last health check reported "unhealthy"');
  if (candidate.quota === 'exhausted') add('quota_exhausted', 'quota is exhausted');
  if (compareRiskLevel(request.risk, candidate.maxRisk) > 0) {
    add('risk_exceeds_connection', `governing risk "${request.risk}" exceeds the connection's maximum "${candidate.maxRisk}"`);
  }
  if (CLASSIFICATION_ORDER.indexOf(request.dataClassification) > CLASSIFICATION_ORDER.indexOf(candidate.maxDataClassification)) {
    add(
      'data_classification_exceeds_connection',
      `"${request.dataClassification}" data exceeds the connection's maximum "${candidate.maxDataClassification}"`,
    );
  }
  if (request.dataClassification === 'restricted' && !LOCAL_KINDS.has(candidate.integrationKind)) {
    add('restricted_data_requires_local', `restricted data requires internal_runtime or local_model (got "${candidate.integrationKind}")`);
  } else if (request.dataClassification === 'confidential' && candidate.integrationKind === 'remote_runner') {
    add('confidential_data_remote_runner', 'confidential data cannot route to remote_runner');
  }
  if (request.allowedResidencies && !(candidate.dataResidency && request.allowedResidencies.includes(candidate.dataResidency))) {
    add('residency_not_allowed', `data residency "${candidate.dataResidency ?? 'unknown'}" is not in [${request.allowedResidencies.join(', ')}]`);
  }
  if (request.maxBlendedPricePerMTokUsd !== undefined) {
    const price = blendedPricePerMTok(candidate);
    if (price === null) add('price_unknown', 'metered price is not configured, so a price ceiling cannot be checked');
    else if (price > request.maxBlendedPricePerMTokUsd) {
      add('price_exceeds_ceiling', `blended price $${price}/MTok exceeds the ceiling $${request.maxBlendedPricePerMTokUsd}/MTok`);
    }
  }
  if (request.maxLatencyMs !== undefined && candidate.latencyP50Ms !== null && candidate.latencyP50Ms > request.maxLatencyMs) {
    add('latency_exceeds_budget', `median latency ${candidate.latencyP50Ms} ms exceeds the budget ${request.maxLatencyMs} ms`);
  }
  return reasons;
}

/** Sort keys, highest priority first; each returns a number where larger is better. */
function rankKeys(request: RoutingRequest): Array<{ name: string; value: (c: RoutingCandidate) => number; describe: (c: RoutingCandidate) => string }> {
  return [
    {
      name: 'preferred',
      value: (c) => (request.preferredBackendKey && c.backendKey === request.preferredBackendKey ? 1 : 0),
      describe: (c) => (request.preferredBackendKey === c.backendKey ? 'preferred by the request' : 'not preferred'),
    },
    { name: 'availability', value: (c) => (c.availability === 'available' ? 1 : 0), describe: (c) => `availability ${c.availability}` },
    { name: 'health', value: (c) => HEALTH_RANK[c.health], describe: (c) => `health ${c.health}` },
    { name: 'quota', value: (c) => QUOTA_RANK[c.quota], describe: (c) => `quota ${c.quota}` },
    {
      // Tiers of 0.1 so cost and latency still decide between similarly performing candidates.
      name: 'performance',
      value: (c) => Math.floor(smoothedSuccessRate(c) * 10),
      describe: (c) =>
        `recorded runs ${c.performance?.completed ?? 0} completed / ${c.performance?.unsuccessful ?? 0} unsuccessful (smoothed ${smoothedSuccessRate(c).toFixed(2)})`,
    },
    {
      name: 'locality',
      value: (c) => (request.dataClassification !== 'internal' && LOCAL_KINDS.has(c.integrationKind) ? 1 : 0),
      describe: (c) => `integration ${c.integrationKind}`,
    },
    {
      name: 'price',
      value: (c) => {
        const price = blendedPricePerMTok(c);
        return price === null ? -Number.MAX_SAFE_INTEGER : -price;
      },
      describe: (c) => {
        const price = blendedPricePerMTok(c);
        if (price === null) return c.billing === 'unknown' ? 'billing unknown' : 'price unknown';
        return c.billing !== 'metered_api' ? `billing ${c.billing} (no marginal token price)` : `blended price $${price}/MTok`;
      },
    },
    {
      name: 'latency',
      value: (c) => (c.latencyP50Ms === null ? -Number.MAX_SAFE_INTEGER : -c.latencyP50Ms),
      describe: (c) => (c.latencyP50Ms === null ? 'latency not measured' : `median latency ${c.latencyP50Ms} ms`),
    },
  ];
}

/**
 * Selects a primary candidate and ranked fallbacks for one task, or refuses.
 * Deterministic: equal candidates are ordered by backend key, then connection key.
 */
export function routeTask(candidates: ReadonlyArray<RoutingCandidate>, request: RoutingRequest): RoutingDecision {
  const eligible: RoutingCandidate[] = [];
  const rejected: CandidateRejection[] = [];
  for (const candidate of candidates) {
    const reasons = rejectionsFor(candidate, request);
    if (reasons.length === 0) eligible.push(candidate);
    else rejected.push({ backendKey: candidate.backendKey, connectionKey: candidate.connectionKey, reasons });
  }

  if (eligible.length === 0) {
    const reasons =
      candidates.length === 0
        ? [`no backend or connection offers "${request.capability}"`]
        : rejected.map((r) => `${r.connectionKey ? `${r.backendKey}/${r.connectionKey}` : r.backendKey}: ${r.reasons.map((x) => x.message).join('; ')}`);
    return { kind: 'refused', reasons, rejected };
  }

  const keys = rankKeys(request);
  eligible.sort((a, b) => {
    for (const key of keys) {
      const diff = key.value(b) - key.value(a);
      if (diff !== 0) return diff;
    }
    return candidateId(a) < candidateId(b) ? -1 : candidateId(a) > candidateId(b) ? 1 : 0;
  });
  const ranked = eligible.map((candidate) => ({ candidate, rationale: keys.map((key) => key.describe(candidate)) }));
  const [primary, ...rest] = ranked as [RankedCandidate, ...RankedCandidate[]];
  return { kind: 'routed', primary, fallbacks: rest.slice(0, request.maxFallbacks ?? 2), rejected };
}

// ------------------------------------------------------------------ Retry and fallback

export interface RetryPolicy {
  /** Attempts per candidate (1 = no retry). */
  maxAttemptsPerCandidate: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = { maxAttemptsPerCandidate: 2, baseDelayMs: 1_000, maxDelayMs: 15_000 };

export interface AttemptRecord {
  backendKey: string;
  connectionKey: string | null;
  attempt: number;
  outcome: 'succeeded' | 'failed';
  error: string | null;
  retryable: boolean | null;
}

export class RoutingRefusedError extends Error {
  readonly reasons: string[];
  constructor(reasons: string[]) {
    super(`No backend qualifies: ${reasons.join(' | ')}`.slice(0, 2000));
    this.name = 'RoutingRefusedError';
    this.reasons = reasons;
  }
}

export class RoutingExhaustedError extends Error {
  readonly attempts: AttemptRecord[];
  constructor(attempts: AttemptRecord[]) {
    super(`Every routed backend failed: ${attempts.map((a) => `${a.backendKey}#${a.attempt}: ${a.error ?? 'error'}`).join(' | ')}`.slice(0, 2000));
    this.name = 'RoutingExhaustedError';
    this.attempts = attempts;
  }
}

export interface FallbackOptions {
  policy?: RetryPolicy;
  /** Whether a failure may succeed on retry with the same candidate (e.g. HTTP 429/5xx, process crash). */
  isRetryable: (error: unknown) => boolean;
  /**
   * Whether the next candidate may be tried after this failure. Return false for
   * failures a different provider cannot fix (invalid input, policy refusals) or
   * once a side effect happened (a session that already changed files).
   */
  canFallback: (error: unknown) => boolean;
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<void>;
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 300);
}

/**
 * Runs `attempt` on the primary candidate, retrying retryable failures with
 * exponential backoff, then on each fallback while `canFallback` allows it.
 * Every attempt is returned so callers can record what actually ran.
 */
export async function executeWithFallback<T>(
  decision: RoutingDecision,
  attempt: (candidate: RoutingCandidate, attemptNumber: number) => Promise<T>,
  options: FallbackOptions,
): Promise<{ result: T; candidate: RoutingCandidate; attempts: AttemptRecord[] }> {
  if (decision.kind === 'refused') throw new RoutingRefusedError(decision.reasons);
  const policy = options.policy ?? DEFAULT_RETRY_POLICY;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const attempts: AttemptRecord[] = [];

  for (const { candidate } of [decision.primary, ...decision.fallbacks]) {
    for (let n = 1; n <= Math.max(1, policy.maxAttemptsPerCandidate); n += 1) {
      if (options.signal?.aborted) throw new RoutingExhaustedError(attempts);
      try {
        const result = await attempt(candidate, n);
        attempts.push({ backendKey: candidate.backendKey, connectionKey: candidate.connectionKey, attempt: n, outcome: 'succeeded', error: null, retryable: null });
        return { result, candidate, attempts };
      } catch (error) {
        const retryable = options.isRetryable(error);
        attempts.push({ backendKey: candidate.backendKey, connectionKey: candidate.connectionKey, attempt: n, outcome: 'failed', error: errorText(error), retryable });
        if (!options.canFallback(error)) throw error;
        if (!retryable || n >= policy.maxAttemptsPerCandidate) break;
        await sleep(Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** (n - 1)));
      }
    }
  }
  throw new RoutingExhaustedError(attempts);
}

// ------------------------------------------------------------------ Candidates from control-plane records

/** Capabilities of backends AEOS has adapters for, used when no connection record declares them. */
export const KNOWN_BACKEND_CAPABILITIES: Readonly<Record<string, ReadonlyArray<TaskCapability>>> = {
  'claude-code-cli': ['coding_agent_session', 'structured_text'],
  'codex-cli': ['coding_agent_session', 'structured_text'],
  'gemini-cli': ['coding_agent_session', 'structured_text'],
};

/** A connection as served by core-api `GET /api/v1/ai_connections` (fields the router needs). */
export interface ConnectionRecord {
  key: string;
  provider: string;
  status: 'active' | 'retired';
  auth_method: ConnectionAuthMethod;
  credential_ref?: string | null;
  execution_backend_key: string | null;
  capabilities: string[];
  health_status: ConnectionHealth;
  quota_status: ConnectionQuota;
  max_data_classification: DataSensitivity;
  data_residency: string | null;
  max_risk: RiskLevel;
  billing_mode: BillingMode;
  pricing: { input_per_mtok_usd?: string | null; output_per_mtok_usd?: string | null } | null;
  model_defaults: Record<string, string>;
  latency_p50_ms?: number | null;
  backend_performance?: { completed: number; unsuccessful: number } | null;
}

/** A registered execution backend (core-api `GET /api/v1/execution_backends`). */
export interface BackendRecord {
  key: string;
  descriptor: ExecutionBackend;
}

function decimalOrNull(value: string | null | undefined): number | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function isTaskCapability(value: string): value is TaskCapability {
  return (TASK_CAPABILITIES as ReadonlyArray<string>).includes(value);
}

/**
 * Builds routing candidates: one per connection bound to a registered backend,
 * plus one descriptor-only candidate for each known backend without any
 * connection. A connection never makes an unregistered backend routable, and
 * the backend descriptor's availability and terms always apply.
 */
export function candidatesFromRecords(
  backends: ReadonlyArray<BackendRecord>,
  connections: ReadonlyArray<ConnectionRecord>,
  capability: TaskCapability,
): RoutingCandidate[] {
  const byKey = new Map(backends.map((b) => [b.key, b.descriptor]));
  const candidates: RoutingCandidate[] = [];
  const connected = new Set<string>();

  for (const connection of connections) {
    const descriptor = connection.execution_backend_key ? byKey.get(connection.execution_backend_key) : undefined;
    if (!descriptor) continue;
    connected.add(descriptor.key);
    candidates.push({
      backendKey: descriptor.key,
      connectionKey: connection.key,
      provider: connection.provider,
      contract: descriptor.contract,
      integrationKind: descriptor.integration.kind,
      capabilities: connection.capabilities.filter(isTaskCapability),
      availability: descriptor.availability.status,
      unattendedUse: descriptor.terms.unattended_use,
      health: connection.health_status,
      quota: connection.quota_status,
      retired: connection.status === 'retired',
      maxDataClassification: connection.max_data_classification,
      dataResidency: connection.data_residency,
      maxRisk: connection.max_risk,
      billing: connection.billing_mode,
      price: {
        inputPerMTokUsd: decimalOrNull(connection.pricing?.input_per_mtok_usd),
        outputPerMTokUsd: decimalOrNull(connection.pricing?.output_per_mtok_usd),
      },
      latencyP50Ms: connection.latency_p50_ms ?? null,
      performance: connection.backend_performance ?? null,
      model: connection.model_defaults[capability] ?? null,
    });
  }

  for (const descriptor of byKey.values()) {
    if (connected.has(descriptor.key)) continue;
    const known = KNOWN_BACKEND_CAPABILITIES[descriptor.key];
    if (!known) continue;
    candidates.push({
      backendKey: descriptor.key,
      connectionKey: null,
      provider: descriptor.provider,
      contract: descriptor.contract,
      integrationKind: descriptor.integration.kind,
      capabilities: known,
      availability: descriptor.availability.status,
      unattendedUse: descriptor.terms.unattended_use,
      health: 'unknown',
      quota: 'unknown',
      retired: false,
      // Without a connection record nobody has classified the provider: internal data only.
      maxDataClassification: 'internal',
      dataResidency: null,
      maxRisk: 'high',
      billing: 'unknown',
      price: null,
      latencyP50Ms: null,
      performance: null,
      model: null,
    });
  }
  return candidates;
}
