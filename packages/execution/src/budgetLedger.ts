import type {
  AgentSessionAdapter,
  AgentSessionContext,
  AgentSessionEnforcementReport,
  AgentSessionOutcome,
  PromptCacheUsage,
} from './adapters.ts';
import type { StructuredCaller, StructuredCallResult } from './claudeAgents.ts';
import type {
  BudgetCostMeasurement,
  ImpactPrediction,
  UsageItem,
  WorkflowBudgetEntry,
  WorkflowBudgetRecord,
  WorkflowBudgetStage,
} from './types.ts';

/**
 * Workflow-wide budget ledger (ADR-0030).
 *
 * Every model call of a workflow (planning, impact prediction, the engineer
 * session) reserves budget before it starts and is reconciled with the usage
 * the backend reports afterwards. A reservation that would take the workflow
 * past the Work Order's `token_limit` or USD `limit` is refused, the ledger
 * becomes `exhausted`, and every later reservation is refused too.
 *
 * Conservative rules:
 * - Tokens are every token the provider reports (uncached input, cached input
 *   and output). A call that reports no token count is charged its reservation
 *   when the call was bounded (one request with a fixed output cap), otherwise
 *   (multi-turn CLI calls and sessions) the tokens that were left under the
 *   limit when it started.
 * - Cost comes from the best evidence available: a provider-reported cost
 *   (`actual`), a client estimate such as Claude Code's `total_cost_usd`
 *   (`estimated`), the routed connection's configured per-token prices applied
 *   to the reported tokens (`estimated`, `rate_card`), or a subscription
 *   connection (`allocated_subscription`, no marginal USD). A call that ends with
 *   none of these is charged the USD that was left under the limit when it
 *   started (`unknown`, `remaining_budget`): it could have spent that much.
 * - Under a USD limit a call whose cost the ledger could never learn (no
 *   reported cost, no rate, no subscription) is refused before it starts.
 *
 * The state is plain JSON: the worker carries it through Temporal history
 * (activity results, heartbeat details and failure details), and reserving or
 * reconciling a key that is already recorded changes nothing, so a replayed or
 * retried record is never counted twice.
 */

export const WORKFLOW_BUDGET_LEDGER_SCHEMA = 'aeos.workflow-budget-ledger/v1' as const;

/** How a backend's cost becomes known (from the routed backend and its AI connection). */
export interface BudgetCostSource {
  kind: 'reported' | 'rate_card' | 'subscription' | 'none';
  /** USD per million tokens (rate cards only). */
  inputPerMTokUsd?: number | null;
  outputPerMTokUsd?: number | null;
  /** Where the rate or report comes from, e.g. `ai_connection:anthropic-planning`. */
  ref: string | null;
}

export interface WorkflowBudgetState extends WorkflowBudgetRecord {
  schema: typeof WORKFLOW_BUDGET_LEDGER_SCHEMA;
}

export interface BudgetReservationRequest {
  /** Stable, unique id of this call (e.g. `business_analyst:<run id>:1`); reserving it again returns the first entry. */
  key: string;
  stage: WorkflowBudgetStage;
  executionId: string | null;
  /** Estimated input tokens (prompt and schema; a lower bound for multi-turn calls). */
  inputTokens: number;
  /** Output tokens the call may produce (its hard cap when `bounded`, otherwise an estimate). */
  maxOutputTokens: number;
  /** True when input and output are fixed by the request (one HTTP call with a max output), false for CLI calls and sessions. */
  bounded: boolean;
  cost: BudgetCostSource;
  /** The call asks the provider to write a prompt cache (ADR-0033): its input is reserved at the 5-minute write rate. */
  promptCaching?: boolean;
}

/** A refused reservation: non-retryable, the Work Order budget would be exceeded. */
export class BudgetExhaustedError extends Error {
  readonly code = 'budget.exhausted';
  readonly retryable = false;

  constructor(message: string) {
    super(message.slice(0, 500));
    this.name = 'BudgetExhaustedError';
  }
}

const MICROS = 1_000_000;
const DECIMAL = /^(0|[1-9][0-9]*)(\.[0-9]+)?$/;
const TOKEN_KINDS: ReadonlyArray<UsageItem['kind']> = ['input_tokens', 'cached_input_tokens', 'output_tokens'];

/** Non-negative decimal string → integer micro-units (rounded up: never under-charges). */
export function decimalToMicros(value: string): number {
  if (!DECIMAL.test(value)) throw new RangeError(`Not a non-negative decimal: ${value}`);
  const [whole = '0', fraction = ''] = value.split('.');
  const head = fraction.slice(0, 6).padEnd(6, '0');
  const rest = fraction.slice(6);
  return Number(whole) * MICROS + Number(head) + (/[1-9]/.test(rest) ? 1 : 0);
}

const NUMERIC = /^\+?(?:([0-9]+)(?:\.([0-9]*))?|\.([0-9]+))(?:[eE]([+-]?[0-9]+))?$/;

/**
 * A finite, non-negative numeric string (`9e-1`, `0.90`, `.5`, `+1`) as a plain decimal
 * (`0.9`, `0.9`, `0.5`, `1`) without going through binary floating point; null when the
 * text is not such a number (negative, `NaN`, `Infinity`, an exponent beyond ±400, words).
 */
export function normalizeDecimalString(value: string): string | null {
  const match = NUMERIC.exec(value.trim());
  if (!match) return null;
  const exponent = Number(match[4] ?? '0');
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 400) return null;
  const integerDigits = match[1] ?? '';
  const digits = `${integerDigits}${match[2] ?? match[3] ?? ''}`;
  const point = integerDigits.length + exponent;
  let whole: string;
  let fraction: string;
  if (point <= 0) {
    whole = '0';
    fraction = `${'0'.repeat(-point)}${digits}`;
  } else if (point >= digits.length) {
    whole = `${digits}${'0'.repeat(point - digits.length)}`;
    fraction = '';
  } else {
    whole = digits.slice(0, point);
    fraction = digits.slice(point);
  }
  whole = whole.replace(/^0+(?=[0-9])/, '');
  fraction = fraction.replace(/0+$/, '');
  return fraction.length > 0 ? `${whole}.${fraction}` : whole;
}

/** Integer micro-units → normalized decimal string (`execution-metadata.v1` decimal). */
export function microsToDecimal(micros: number): string {
  const value = Math.max(0, Math.round(micros));
  const whole = Math.floor(value / MICROS);
  const fraction = String(value % MICROS).padStart(6, '0').replace(/0+$/, '');
  return fraction.length > 0 ? `${whole}.${fraction}` : String(whole);
}

/** Rough token estimate for reservations (≈ 4 characters per token); never presented as a measurement. */
export function estimateTokenCount(text: string): number {
  return Math.ceil(text.length / 4);
}

function tokensOf(usage: ReadonlyArray<UsageItem>): number | null {
  const items = usage.filter((item) => TOKEN_KINDS.includes(item.kind));
  if (items.length === 0 || items.some((item) => item.amount === null)) return null;
  // Normalized token counts are integers; anything else is not a usable count.
  const amounts = items.map((item) => Number(item.amount));
  if (amounts.some((n) => !Number.isSafeInteger(n) || n < 0)) return null;
  return amounts.reduce((sum, n) => sum + n, 0);
}

function tokenSplitOf(usage: ReadonlyArray<UsageItem>, cache: PromptCacheUsage | null = null): { input: number; output: number } | null {
  if (tokensOf(usage) === null) return null;
  const sum = (kinds: ReadonlyArray<UsageItem['kind']>) =>
    usage.filter((item) => kinds.includes(item.kind)).reduce((total, item) => total + Number(item.amount), 0);
  // With explicit prompt caching the input side is weighted by the provider's cache prices (ADR-0033).
  const input = cache ? cacheWeightedInput(sum(['input_tokens']), sum(['cached_input_tokens']), cache) : sum(['input_tokens', 'cached_input_tokens']);
  return { input, output: sum(['output_tokens']) };
}

/**
 * The cost the backend reported. `canonical` is false when an amount is a number but not a
 * contract decimal (e.g. `9e-1`): such a report is not trusted as the measurement, only as a
 * lower bound. `unreadable` when an amount is no usable number at all.
 */
type ReportedCost = { micros: number; measurement: 'actual' | 'estimated'; canonical: boolean } | 'unreadable' | null;

function reportedCostOf(usage: ReadonlyArray<UsageItem>, currency: string): ReportedCost {
  const items = usage.filter((item) => item.kind === 'cost' && item.unit === currency && item.amount !== null);
  if (items.length === 0) return null;
  const actual = items.filter((item) => item.measurement === 'actual');
  const chosen = actual.length > 0 ? actual : items.filter((item) => item.measurement === 'estimated');
  if (chosen.length === 0) return null;
  let micros = 0;
  let canonical = true;
  for (const item of chosen) {
    const amount: unknown = item.amount;
    const text = typeof amount === 'number' ? String(amount) : amount;
    if (typeof text !== 'string') return 'unreadable';
    const exact = typeof amount === 'string' && DECIMAL.test(text);
    const normalized = exact ? text : normalizeDecimalString(text);
    if (normalized === null) return 'unreadable';
    if (!exact) canonical = false;
    micros += decimalToMicros(normalized);
  }
  if (!Number.isSafeInteger(micros)) return 'unreadable';
  return { micros, measurement: actual.length > 0 ? 'actual' : 'estimated', canonical };
}

function rateMicros(source: BudgetCostSource, input: number, output: number): number | null {
  const inPrice = source.inputPerMTokUsd;
  const outPrice = source.outputPerMTokUsd;
  if (typeof inPrice !== 'number' || typeof outPrice !== 'number') return null;
  // USD per million tokens × tokens = micro-USD per token × tokens.
  return Math.ceil(input * inPrice + output * outPrice);
}

/**
 * Anthropic prompt-caching prices relative to the base input price (Claude prompt caching
 * documentation, platform.claude.com/docs/en/build-with-claude/prompt-caching, read
 * 2026-12-01): 5-minute cache writes 1.25×, 1-hour writes 2×, reads 0.1×. Some current
 * models read at 0.05× or 0.025×; 0.1× is the highest documented read multiplier, so the
 * ledger never under-charges a read (ADR-0033).
 */
export const ANTHROPIC_PROMPT_CACHE_MULTIPLIERS = { write5m: 1.25, write1h: 2, read: 0.1 } as const;

/**
 * Input tokens priced at the base rate that the call's cache activity is worth: writes at
 * their premium, reads at the read rate. `inputTokens` (reported input, writes included) and
 * `cachedTokens` (reported reads) must agree with the cache record; otherwise every input
 * token is priced at the 1-hour write rate and reads at the full input rate (conservative).
 */
function cacheWeightedInput(inputTokens: number, cachedTokens: number, cache: PromptCacheUsage): number {
  const writes = cache.writeTokens5m + cache.writeTokens1h;
  const m = ANTHROPIC_PROMPT_CACHE_MULTIPLIERS;
  if (cache.readTokens !== cachedTokens || writes > inputTokens) return inputTokens * m.write1h + cachedTokens;
  return inputTokens - writes + cache.writeTokens5m * m.write5m + cache.writeTokens1h * m.write1h + cache.readTokens * m.read;
}

export class WorkflowBudgetLedger {
  private readonly state: WorkflowBudgetState;

  private constructor(state: WorkflowBudgetState) {
    this.state = state;
  }

  static open(params: { workflowRef: string; tokenLimit: number | null; costLimit: string | null; currency: string }): WorkflowBudgetLedger {
    if (params.tokenLimit !== null && !(Number.isSafeInteger(params.tokenLimit) && params.tokenLimit >= 0)) {
      throw new RangeError(`A workflow token limit must be a non-negative integer or null; got ${String(params.tokenLimit)}`);
    }
    return new WorkflowBudgetLedger({
      schema: WORKFLOW_BUDGET_LEDGER_SCHEMA,
      workflow_ref: params.workflowRef.slice(0, 200),
      limits: { token_limit: params.tokenLimit, cost_limit: params.costLimit, currency: params.currency },
      entries: [],
      totals: emptyTotals(),
      state: 'open',
      refusal: null,
    });
  }

  /** Restores a ledger from a recorded snapshot (activity result, heartbeat or failure details). */
  static restore(state: WorkflowBudgetState): WorkflowBudgetLedger {
    if (state?.schema !== WORKFLOW_BUDGET_LEDGER_SCHEMA) throw new Error('Not a workflow budget ledger snapshot');
    const ledger = new WorkflowBudgetLedger(structuredClone(state));
    ledger.recompute();
    return ledger;
  }

  get exhausted(): boolean {
    return this.state.state === 'exhausted';
  }

  get refusal(): string | null {
    return this.state.refusal;
  }

  get limits(): WorkflowBudgetState['limits'] {
    return { ...this.state.limits };
  }

  entry(key: string): WorkflowBudgetEntry | undefined {
    const found = this.state.entries.find((e) => e.key === key);
    return found ? { ...found } : undefined;
  }

  /** Plain JSON state (for Temporal payloads). */
  snapshot(): WorkflowBudgetState {
    return structuredClone(this.state);
  }

  /** The record written to `execution-metadata.v1` `enforcement.workflow_budget` (no internal schema marker). */
  record(): WorkflowBudgetRecord {
    const record: Partial<WorkflowBudgetState> = this.snapshot();
    delete record.schema;
    return record as WorkflowBudgetRecord;
  }

  private outstanding(): { tokens: number; micros: number } {
    let tokens = 0;
    let micros = 0;
    for (const e of this.state.entries) {
      if (e.status !== 'reserved') continue;
      tokens += e.reserved_tokens;
      micros += e.reserved_cost !== null ? decimalToMicros(e.reserved_cost) : 0;
    }
    return { tokens, micros };
  }

  private chargedTokens(): number {
    return this.state.entries.reduce((sum, e) => sum + (e.status === 'reconciled' ? (e.charged_tokens ?? 0) : 0), 0);
  }

  private chargedMicros(): number {
    return this.state.entries.reduce(
      (sum, e) => sum + (e.status === 'reconciled' && e.charged_cost !== null ? decimalToMicros(e.charged_cost) : 0),
      0,
    );
  }

  /** Tokens left under the limit (after outstanding reservations), or null without a token limit. */
  remainingTokens(): number | null {
    const limit = this.state.limits.token_limit;
    if (limit === null) return null;
    const left = limit - this.chargedTokens() - this.outstanding().tokens;
    // Fail closed: a value that is not a number (e.g. from a corrupted snapshot) leaves nothing.
    return Number.isFinite(left) ? Math.max(0, left) : 0;
  }

  /** USD left under the limit (after outstanding reservations), or null without a cost limit. */
  remainingCost(): string | null {
    const micros = this.remainingCostMicros();
    return micros === null ? null : microsToDecimal(micros);
  }

  private remainingCostMicros(): number | null {
    const limit = this.state.limits.cost_limit;
    if (limit === null) return null;
    return Math.max(0, decimalToMicros(limit) - this.chargedMicros() - this.outstanding().micros);
  }

  private refuse(request: BudgetReservationRequest, reason: string, tokenCap: number | null, costCap: string | null): never {
    const message = `Work Order budget exhausted before ${request.stage}: ${reason}`;
    if (!this.state.entries.some((e) => e.key === request.key)) {
      this.state.entries.push({
        key: request.key,
        stage: request.stage,
        execution_id: request.executionId,
        status: 'refused',
        reserved_tokens: Math.max(0, Math.ceil(request.inputTokens)) + Math.max(0, Math.ceil(request.maxOutputTokens)),
        token_cap: tokenCap,
        reserved_cost: null,
        cost_cap: costCap,
        charged_tokens: 0,
        charged_cost: '0',
        token_measurement: null,
        cost_measurement: null,
        basis: 'not_charged',
      });
    }
    this.state.state = 'exhausted';
    this.state.refusal ??= message.slice(0, 500);
    this.recompute();
    throw new BudgetExhaustedError(message);
  }

  /**
   * Reserves budget for one call, or throws `BudgetExhaustedError` (and records the
   * refusal) when the call would take the workflow past a limit. Idempotent by key.
   */
  reserve(request: BudgetReservationRequest): WorkflowBudgetEntry {
    // A NaN or infinite estimate would compare false against every limit and poison the totals (QA2-R4).
    for (const [name, value] of [['inputTokens', request.inputTokens], ['maxOutputTokens', request.maxOutputTokens]] as const) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw new RangeError(`Budget reservation ${request.key} needs a finite, non-negative ${name}; got ${String(value)}`);
      }
    }
    const existing = this.state.entries.find((e) => e.key === request.key);
    if (existing) {
      if (existing.status === 'refused') throw new BudgetExhaustedError(`Work Order budget exhausted before ${existing.stage}: ${this.state.refusal ?? 'refused'}`);
      return { ...existing };
    }
    const tokenCap = this.remainingTokens();
    const costCapMicros = this.remainingCostMicros();
    const costCap = costCapMicros === null ? null : microsToDecimal(costCapMicros);
    if (this.state.state === 'exhausted') {
      this.refuse(request, this.state.refusal ?? 'the ledger is already exhausted', tokenCap, costCap);
    }
    const { limits } = this.state;
    const reservedTokens = Math.max(0, Math.ceil(request.inputTokens)) + Math.max(0, Math.ceil(request.maxOutputTokens));
    if (tokenCap !== null && reservedTokens > tokenCap) {
      this.refuse(
        request,
        `it needs about ${reservedTokens} tokens and ${tokenCap} of the ${limits.token_limit} token limit remain`,
        tokenCap,
        costCap,
      );
    }
    let reservedCostMicros: number | null = null;
    if (request.cost.kind === 'rate_card') {
      const inputWeight = request.promptCaching ? ANTHROPIC_PROMPT_CACHE_MULTIPLIERS.write5m : 1;
      reservedCostMicros = rateMicros(request.cost, Math.ceil(request.inputTokens * inputWeight), Math.ceil(request.maxOutputTokens));
    } else if (request.cost.kind === 'subscription') {
      reservedCostMicros = 0;
    }
    if (costCapMicros !== null) {
      if (limits.currency !== 'USD') {
        this.refuse(request, `the ${limits.currency} limit cannot be checked: backends report and price costs in USD only`, tokenCap, costCap);
      }
      if (costCapMicros <= 0) {
        this.refuse(request, `no USD remains under the ${limits.cost_limit} USD limit`, tokenCap, costCap);
      }
      if (request.cost.kind === 'none' || (request.cost.kind === 'rate_card' && reservedCostMicros === null)) {
        this.refuse(request, 'its backend reports no cost and has no configured rate, so a USD limit cannot be enforced for it', tokenCap, costCap);
      }
      if (reservedCostMicros !== null && reservedCostMicros > costCapMicros) {
        this.refuse(
          request,
          `it may cost ${microsToDecimal(reservedCostMicros)} USD and ${costCap} of the ${limits.cost_limit} USD limit remain`,
          tokenCap,
          costCap,
        );
      }
    }
    const entry: WorkflowBudgetEntry = {
      key: request.key,
      stage: request.stage,
      execution_id: request.executionId,
      status: 'reserved',
      reserved_tokens: reservedTokens,
      token_cap: tokenCap,
      reserved_cost: reservedCostMicros === null ? null : microsToDecimal(reservedCostMicros),
      cost_cap: costCap,
      charged_tokens: null,
      charged_cost: null,
      token_measurement: null,
      cost_measurement: null,
      basis: null,
    };
    this.state.entries.push(entry);
    this.costSources.set(request.key, { source: request.cost, bounded: request.bounded });
    this.recompute();
    return { ...entry };
  }

  /** Cost sources of reservations made by this instance (restored entries reconcile from their recorded fields). */
  private readonly costSources = new Map<string, { source: BudgetCostSource; bounded: boolean }>();

  /**
   * Charges a reserved call with the usage its backend reported (empty when it
   * reported nothing). Idempotent: a reconciled, released or refused key is
   * returned unchanged, so a replayed record is never counted twice.
   */
  reconcile(key: string, usage: ReadonlyArray<UsageItem>, detail: { promptCache?: PromptCacheUsage | null } = {}): WorkflowBudgetEntry {
    const entry = this.state.entries.find((e) => e.key === key);
    if (!entry) throw new Error(`No budget reservation ${key}`);
    if (entry.status !== 'reserved') return { ...entry };
    const { source, bounded } = this.costSources.get(key) ?? { source: { kind: 'none', ref: null } as BudgetCostSource, bounded: false };
    const { limits } = this.state;

    // Tokens: reported, or conservatively what the call could have used.
    const tokens = tokensOf(usage);
    let chargedTokens: number;
    let tokenMeasurement: 'actual' | 'unknown';
    let basis: NonNullable<WorkflowBudgetEntry['basis']>;
    if (tokens !== null) {
      chargedTokens = tokens;
      tokenMeasurement = 'actual';
      basis = 'reported';
    } else {
      tokenMeasurement = 'unknown';
      if (!bounded && entry.token_cap !== null) {
        chargedTokens = Math.max(entry.reserved_tokens, entry.token_cap);
        basis = 'remaining_budget';
      } else {
        chargedTokens = entry.reserved_tokens;
        basis = 'reservation';
      }
    }

    // Cost: reported > rate card > subscription > conservative.
    let chargedCost: number | null;
    let costMeasurement: BudgetCostMeasurement;
    const reported = reportedCostOf(usage, limits.currency);
    const split = tokenSplitOf(usage, detail.promptCache ?? null);
    if (reported !== null && reported !== 'unreadable' && reported.canonical) {
      chargedCost = reported.micros;
      costMeasurement = reported.measurement;
    } else if (reported === null && source.kind === 'subscription') {
      chargedCost = 0;
      costMeasurement = 'allocated_subscription';
      if (basis === 'reported') basis = 'subscription';
    } else if (reported === null && source.kind === 'rate_card' && split && rateMicros(source, split.input, split.output) !== null) {
      chargedCost = rateMicros(source, split.input, split.output);
      costMeasurement = 'estimated';
      basis = 'rate_card';
    } else {
      // No cost evidence, or a reported cost that is not a contract decimal (QA2-R5): unknown cost.
      costMeasurement = 'unknown';
      if (limits.cost_limit === null) {
        chargedCost = null;
      } else if (bounded && source.kind === 'rate_card' && entry.reserved_cost !== null) {
        chargedCost = decimalToMicros(entry.reserved_cost);
        if (basis === 'reported') basis = 'reservation';
      } else {
        // It could have spent everything that was left when it started.
        chargedCost = entry.cost_cap !== null ? decimalToMicros(entry.cost_cap) : null;
        basis = 'remaining_budget';
      }
      // A non-canonical report still says at least this much was spent: never charge less.
      if (reported !== null && reported !== 'unreadable') chargedCost = Math.max(chargedCost ?? 0, reported.micros);
    }

    entry.status = 'reconciled';
    entry.charged_tokens = chargedTokens;
    entry.charged_cost = chargedCost === null ? null : microsToDecimal(chargedCost);
    entry.token_measurement = tokenMeasurement;
    entry.cost_measurement = costMeasurement;
    entry.basis = basis;
    this.costSources.delete(key);
    this.recompute();
    this.checkLimits(entry.stage);
    return { ...entry };
  }

  /**
   * Charges every reservation of `stage` for `executionId` that is still in flight as a call
   * that reported nothing (conservatively, like an aborted session). Used when calls are
   * aborted: the run is recorded at once, without waiting for a killed process to report;
   * a later reconcile of the same key is then a no-op.
   */
  chargeInFlight(stage: WorkflowBudgetStage, executionId: string | null): WorkflowBudgetEntry[] {
    return this.state.entries
      .filter((e) => e.status === 'reserved' && e.stage === stage && e.execution_id === executionId)
      .map((e) => e.key)
      .map((key) => this.reconcile(key, []));
  }

  /** A call that failed before reaching the provider: nothing was spent. Idempotent. */
  release(key: string): WorkflowBudgetEntry {
    const entry = this.state.entries.find((e) => e.key === key);
    if (!entry) throw new Error(`No budget reservation ${key}`);
    if (entry.status !== 'reserved') return { ...entry };
    entry.status = 'released';
    entry.charged_tokens = 0;
    entry.charged_cost = '0';
    entry.basis = 'not_charged';
    this.costSources.delete(key);
    this.recompute();
    return { ...entry };
  }

  private checkLimits(stage: WorkflowBudgetStage): void {
    if (this.state.state === 'exhausted') return;
    const { limits } = this.state;
    const reasons: string[] = [];
    if (limits.token_limit !== null && this.chargedTokens() >= limits.token_limit) {
      reasons.push(`${this.chargedTokens()} of ${limits.token_limit} tokens charged`);
    }
    if (limits.cost_limit !== null && this.chargedMicros() >= decimalToMicros(limits.cost_limit)) {
      reasons.push(`${microsToDecimal(this.chargedMicros())} of ${limits.cost_limit} ${limits.currency} charged`);
    }
    if (reasons.length > 0) {
      const unknown = this.state.totals.unknown_cost_calls + this.state.totals.unknown_token_calls;
      this.state.state = 'exhausted';
      this.state.refusal = `Work Order budget reached after ${stage}: ${reasons.join(' and ')}${unknown > 0 ? ` (calls without reported usage are charged what they could have spent)` : ''}.`.slice(0, 500);
    }
  }

  private recompute(): void {
    const totals = emptyTotals();
    const byMeasurement: Record<BudgetCostMeasurement, number> = { actual: 0, estimated: 0, allocated_subscription: 0, unknown: 0 };
    for (const e of this.state.entries) {
      if (e.status !== 'reconciled') continue;
      totals.charged_tokens += e.charged_tokens ?? 0;
      if (e.token_measurement === 'unknown') totals.unknown_token_calls += 1;
      if (e.cost_measurement === 'unknown') totals.unknown_cost_calls += 1;
      if (e.cost_measurement && e.charged_cost !== null) byMeasurement[e.cost_measurement] += decimalToMicros(e.charged_cost);
    }
    totals.charged_cost = microsToDecimal(byMeasurement.actual + byMeasurement.estimated + byMeasurement.allocated_subscription + byMeasurement.unknown);
    totals.cost_by_measurement = {
      actual: microsToDecimal(byMeasurement.actual),
      estimated: microsToDecimal(byMeasurement.estimated),
      allocated_subscription: microsToDecimal(byMeasurement.allocated_subscription),
      unknown: microsToDecimal(byMeasurement.unknown),
    };
    this.state.totals = totals;
  }
}

function emptyTotals(): WorkflowBudgetRecord['totals'] {
  return {
    charged_tokens: 0,
    charged_cost: '0',
    cost_by_measurement: { actual: '0', estimated: '0', allocated_subscription: '0', unknown: '0' },
    unknown_token_calls: 0,
    unknown_cost_calls: 0,
  };
}

// ------------------------------------------------------------------ metered calls

export interface MeteredCallOptions {
  ledger: WorkflowBudgetLedger;
  stage: WorkflowBudgetStage;
  executionId: string | null;
  cost: BudgetCostSource;
  /** Output cap (bounded calls) or estimate (CLI calls). */
  maxOutputTokens: number;
  bounded: boolean;
  /** Failures known to happen before the provider is contacted (nothing spent): the reservation is released. */
  isPreflightRefusal?: (error: unknown) => boolean;
  /** The backend writes explicit prompt caches (ADR-0033): reservations price input at the cache-write rate. */
  promptCaching?: boolean;
  /**
   * Charge the reservation as soon as the call is aborted (default true: a killed CLI process
   * reports no usage and the run is recorded without waiting for it). False for calls that settle
   * promptly on abort and know whether they reached the provider (one HTTP request): the
   * settled outcome then decides, so an abort before the request is sent charges nothing.
   */
  chargeOnAbort?: boolean;
}

export interface MeteredStructuredCaller {
  caller: StructuredCaller;
  /** Usage the last completed call reported (null before any). */
  lastUsage(): UsageItem[] | null;
}

/**
 * Wraps a structured caller so every call reserves budget first (passing the USD
 * that remains as `maxBudgetUsd`, which Claude Code enforces with
 * `--max-budget-usd`) and is reconciled with its reported usage afterwards.
 * A call that fails after it started is reconciled with no usage (conservative).
 */
export function meterStructuredCaller(caller: StructuredCaller, options: MeteredCallOptions): MeteredStructuredCaller {
  let calls = 0;
  let last: UsageItem[] | null = null;
  const metered: StructuredCaller = async <T>(prompt: string, schema: unknown, callOptions: { cwd: string; signal?: AbortSignal; maxBudgetUsd?: string; stablePrefix?: string }) => {
    const { signal } = callOptions;
    // Nothing starts after an abort: its reservation could only be charged after the run was recorded.
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error(`${options.stage} call aborted before it started`);
    calls += 1;
    const key = `${options.stage}:${options.executionId ?? 'workflow'}:${calls}`;
    const entry = options.ledger.reserve({
      key,
      stage: options.stage,
      executionId: options.executionId,
      inputTokens: estimateTokenCount(prompt) + estimateTokenCount(JSON.stringify(schema) ?? ''),
      maxOutputTokens: options.maxOutputTokens,
      bounded: options.bounded,
      cost: options.cost,
      ...(options.promptCaching ? { promptCaching: true } : {}),
    });
    // An aborted call is charged at once (as an aborted session is): the run is recorded without waiting for
    // the killed process, which reports no usage. The reconcile after it settles is then a no-op.
    const onAbort = () => options.ledger.reconcile(key, []);
    if (options.chargeOnAbort !== false) signal?.addEventListener('abort', onAbort, { once: true });
    let result: StructuredCallResult<T>;
    try {
      result = await caller<T>(prompt, schema, { ...callOptions, ...(entry.cost_cap !== null ? { maxBudgetUsd: entry.cost_cap } : {}) });
    } catch (error) {
      if (options.isPreflightRefusal?.(error)) options.ledger.release(key);
      else options.ledger.reconcile(key, []);
      throw error;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
    options.ledger.reconcile(key, result.usage, { promptCache: result.promptCache ?? null });
    last = result.usage;
    return result;
  };
  return { caller: metered, lastUsage: () => last };
}

/**
 * Session usage without the impact prediction's usage, which the adapters append
 * to the session's usage. When the tail does not match, the whole list is
 * returned: the prediction is then counted twice, which over-charges (safe side).
 */
export function sessionUsageOf(total: ReadonlyArray<UsageItem>, prediction: ReadonlyArray<UsageItem> | null): UsageItem[] {
  if (!prediction || prediction.length === 0 || prediction.length > total.length) return [...total];
  const tail = total.slice(total.length - prediction.length);
  return JSON.stringify(tail) === JSON.stringify(prediction) ? total.slice(0, total.length - prediction.length) : [...total];
}

function minDecimal(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return decimalToMicros(a) <= decimalToMicros(b) ? a : b;
}

/**
 * Agent session adapter that meters the engineer session against the workflow
 * ledger: the session is refused when the budget is exhausted, its request is
 * capped at what remains (Claude Code enforces the USD cap with
 * `--max-budget-usd`), and its reported usage is reconciled afterwards. A
 * prediction refused for budget fails the run instead of being treated as a
 * missing prediction.
 */
export class MeteredSessionAdapter implements AgentSessionAdapter {
  readonly contract = 'agent_session' as const;
  readonly descriptor: AgentSessionAdapter['descriptor'];
  private readonly inner: AgentSessionAdapter;
  private readonly options: {
    ledger: WorkflowBudgetLedger;
    executionId: string;
    cost: BudgetCostSource;
    inputTokens: number;
    outputReserveTokens: number;
    predictionUsage: () => UsageItem[] | null;
  };

  /** Present only when the wrapped adapter describes its enforcement. */
  readonly describeEnforcement?: (context: AgentSessionContext) => AgentSessionEnforcementReport;

  constructor(inner: AgentSessionAdapter, options: MeteredSessionAdapter['options']) {
    this.inner = inner;
    this.descriptor = inner.descriptor;
    this.options = options;
    if (inner.describeEnforcement) {
      const describe = inner.describeEnforcement.bind(inner);
      this.describeEnforcement = (context) => {
        const current = this.options.ledger.entry(this.key);
        const caps = current ?? { token_cap: this.options.ledger.remainingTokens(), cost_cap: this.options.ledger.remainingCost() };
        return describe(this.capped(context, caps));
      };
    }
  }

  get key(): string {
    return `engineer_session:${this.options.executionId}`;
  }

  async preparePrediction(input: Parameters<NonNullable<AgentSessionAdapter['preparePrediction']>>[0]): Promise<ImpactPrediction | null> {
    if (!this.inner.preparePrediction) return null;
    // The runner has already recorded an aborted run: a prediction started now could never be charged in it.
    if (input.signal.aborted) return null;
    // A prediction aborted by cancellation or the wall clock is charged at once, like an aborted session
    // (QA2-R6): the runner records the run without waiting for the killed call, which reports no usage.
    const onAbort = () => this.options.ledger.chargeInFlight('impact_prediction', this.options.executionId);
    input.signal.addEventListener('abort', onAbort, { once: true });
    let prediction: ImpactPrediction | null;
    try {
      prediction = await this.inner.preparePrediction(input);
    } finally {
      input.signal.removeEventListener('abort', onAbort);
    }
    if (prediction === null && this.options.ledger.exhausted) {
      throw new BudgetExhaustedError(`Work Order budget exhausted before impact_prediction: ${this.options.ledger.refusal ?? 'refused'}`);
    }
    return prediction;
  }

  private capped(context: AgentSessionContext, entry: Pick<WorkflowBudgetEntry, 'token_cap' | 'cost_cap'>): AgentSessionContext {
    const budgets = { ...context.request.budgets };
    if (entry.cost_cap !== null && budgets.currency === 'USD') budgets.cost_limit = minDecimal(budgets.cost_limit, entry.cost_cap) ?? budgets.cost_limit;
    if (entry.token_cap !== null) budgets.token_limit = budgets.token_limit === null ? entry.token_cap : Math.min(budgets.token_limit, entry.token_cap);
    return { ...context, request: { ...context.request, budgets } };
  }

  async execute(context: AgentSessionContext): Promise<AgentSessionOutcome> {
    const entry = this.options.ledger.reserve({
      key: this.key,
      stage: 'engineer_session',
      executionId: this.options.executionId,
      // The code block (ADR-0033) is built after the prediction, so it is added to the estimate here.
      inputTokens: this.options.inputTokens + (context.codeContext?.record.estimated_tokens ?? 0),
      maxOutputTokens: this.options.outputReserveTokens,
      bounded: false,
      cost: this.options.cost,
    });
    // An aborted session (cancellation or wall clock) is charged at once: the runner records the run without
    // waiting for the CLI, and a killed CLI reports no usage. A later reconcile with real usage is then a no-op.
    const onAbort = () => this.options.ledger.reconcile(this.key, []);
    if (context.signal.aborted) onAbort();
    else context.signal.addEventListener('abort', onAbort, { once: true });
    let outcome: AgentSessionOutcome;
    try {
      outcome = await this.inner.execute(this.capped(context, entry));
    } catch (error) {
      this.options.ledger.reconcile(this.key, []);
      throw error;
    } finally {
      context.signal.removeEventListener('abort', onAbort);
    }
    this.options.ledger.reconcile(this.key, sessionUsageOf(outcome.usage ?? [], this.options.predictionUsage()));
    return outcome;
  }
}
