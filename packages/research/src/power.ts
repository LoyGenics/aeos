/**
 * Sample-size planning for paired binary outcomes, the main AEOS-CEB design
 * (one held-out task = one independent unit, each task run once per arm).
 *
 * The primary test is the exact two-sided sign test on the discordant pairs
 * (McNemar's exact test), as in `exactSignTest`. Its power is computed exactly
 * from the binomial distribution, not from a normal approximation, because
 * planned studies are small. Exact-test power is not monotone in n (it has a
 * sawtooth), so a plan reports the smallest n whose power reaches the target
 * AND stays at or above it for every larger n up to the search limit, as well
 * as the first n that reaches it.
 *
 * These functions plan a study; they never estimate an effect. The inputs
 * (discordance rate, share of discordant pairs that favour the treatment) are
 * assumptions that must be stated, ideally from a pilot with enough units.
 */

function assertProbability(value: number, name: string, open = false): void {
  const ok = Number.isFinite(value) && (open ? value > 0 && value < 1 : value >= 0 && value <= 1);
  if (!ok) throw new RangeError(`${name} must be a probability${open ? ' strictly between 0 and 1' : ''}, got ${value}`);
}

function assertCount(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative integer, got ${value}`);
}

/** Binomial(n, p) probability mass for k = 0..n, computed in log space. */
function binomialPmfTable(n: number, p: number): Float64Array {
  const table = new Float64Array(n + 1);
  if (p <= 0) {
    table[0] = 1;
    return table;
  }
  if (p >= 1) {
    table[n] = 1;
    return table;
  }
  const logP = Math.log(p);
  const logQ = Math.log(1 - p);
  let logCoeff = 0;
  for (let k = 0; k <= n; k++) {
    if (k > 0) logCoeff += Math.log(n - k + 1) - Math.log(k);
    table[k] = Math.exp(logCoeff + k * logP + (n - k) * logQ);
  }
  return table;
}

function lowerTail(table: Float64Array, k: number): number {
  let sum = 0;
  for (let i = 0; i <= k; i++) sum += table[i] ?? 0;
  return Math.min(1, sum);
}

/**
 * Largest k such that the exact two-sided sign test on n discordant pairs
 * rejects at level alpha when min(positive, negative) ≤ k; −1 when no outcome
 * of n pairs can reach significance (n ≤ 5 at alpha 0.05).
 */
export function signTestCriticalValue(n: number, alpha = 0.05): number {
  assertCount(n, 'n');
  assertProbability(alpha, 'alpha', true);
  const table = binomialPmfTable(n, 0.5);
  let critical = -1;
  let tail = 0;
  for (let k = 0; k <= Math.floor(n / 2); k++) {
    tail += table[k] ?? 0;
    if (Math.min(1, 2 * tail) <= alpha) critical = k;
    else break;
  }
  return critical;
}

/**
 * Exact power of the two-sided sign test with n discordant pairs when each
 * discordant pair favours the treatment with probability pFavor. Counts only
 * rejections in the treatment direction (a significant harm is not success).
 */
export function signTestPower(n: number, pFavor: number, alpha = 0.05): number {
  assertProbability(pFavor, 'pFavor');
  const critical = signTestCriticalValue(n, alpha);
  if (critical < 0) return 0;
  // Reject in the favourable direction when negatives ≤ critical.
  return lowerTail(binomialPmfTable(n, 1 - pFavor), critical);
}

function signTestPowers(limit: number, pFavor: number, alpha: number): Float64Array {
  const powers = new Float64Array(limit + 1);
  for (let n = 0; n <= limit; n++) powers[n] = signTestPower(n, pFavor, alpha);
  return powers;
}

function mixPower(tasks: number, pDiscordant: number, powersByDiscordant: Float64Array): number {
  const weights = binomialPmfTable(tasks, pDiscordant);
  let power = 0;
  for (let d = 0; d <= tasks; d++) power += (weights[d] ?? 0) * (powersByDiscordant[d] ?? 0);
  return Math.min(1, power);
}

/**
 * Exact unconditional power of McNemar's exact test with N paired tasks:
 * the number of discordant pairs is itself Binomial(N, pDiscordant).
 */
export function pairedTaskPower(tasks: number, pDiscordant: number, pFavor: number, alpha = 0.05): number {
  assertCount(tasks, 'tasks');
  assertProbability(pDiscordant, 'pDiscordant');
  assertProbability(pFavor, 'pFavor');
  return mixPower(tasks, pDiscordant, signTestPowers(tasks, pFavor, alpha));
}

export interface SampleSizePlan {
  /** Smallest n whose power reaches the target and stays there up to `searchLimit`; null when not shown. */
  n: number | null;
  /** Power at `n`. */
  power: number | null;
  /** Smallest n that reaches the target at least once (lower than `n` when the sawtooth dips again). */
  firstReached: number | null;
  searchLimit: number;
}

interface PlanOptions {
  alpha?: number;
  targetPower?: number;
  searchLimit?: number;
}

function plan(powers: ArrayLike<number>, target: number, searchLimit: number): SampleSizePlan {
  assertProbability(target, 'target power', true);
  let firstReached: number | null = null;
  for (let n = 0; n <= searchLimit; n++) {
    if ((powers[n] ?? 0) >= target) {
      firstReached = n;
      break;
    }
  }
  let stable: number | null = null;
  for (let n = searchLimit; n >= 0 && (powers[n] ?? 0) >= target; n--) stable = n;
  // A target first met at the search limit is not shown to hold for larger n.
  if (stable === searchLimit) stable = null;
  return { n: stable, power: stable === null ? null : (powers[stable] ?? null), firstReached, searchLimit };
}

function limitFrom(options: PlanOptions, fallback: number): number {
  const limit = options.searchLimit ?? fallback;
  if (!Number.isInteger(limit) || limit < 1 || limit > 5000) throw new RangeError(`searchLimit must be an integer in 1..5000, got ${limit}`);
  return limit;
}

/** Discordant pairs needed for the exact sign test to reach `targetPower` (default 0.8). */
export function requiredDiscordantPairs(pFavor: number, options: PlanOptions = {}): SampleSizePlan {
  assertProbability(pFavor, 'pFavor');
  const limit = limitFrom(options, 500);
  return plan(signTestPowers(limit, pFavor, options.alpha ?? 0.05), options.targetPower ?? 0.8, limit);
}

/** Paired tasks (independent units) needed for McNemar's exact test to reach `targetPower` (default 0.8). */
export function requiredPairedTasks(pDiscordant: number, pFavor: number, options: PlanOptions = {}): SampleSizePlan {
  assertProbability(pDiscordant, 'pDiscordant');
  assertProbability(pFavor, 'pFavor');
  const limit = limitFrom(options, 1000);
  const byDiscordant = signTestPowers(limit, pFavor, options.alpha ?? 0.05);
  const powers = new Float64Array(limit + 1);
  for (let n = 0; n <= limit; n++) powers[n] = mixPower(n, pDiscordant, byDiscordant);
  return plan(powers, options.targetPower ?? 0.8, limit);
}

/**
 * Smallest n whose exact 95% interval half-width is at most `halfWidth` when
 * the observed rate equals `expectedRate`: a precision target for rates such
 * as regression rate or pass rate when no hypothesis test is planned.
 */
export function requiredForRatePrecision(
  expectedRate: number,
  halfWidth: number,
  interval: (k: number, n: number) => { lower: number; upper: number } | null,
  searchLimit = 2000,
): number | null {
  assertProbability(expectedRate, 'expectedRate');
  if (!(halfWidth > 0 && halfWidth < 0.5)) throw new RangeError(`halfWidth must be in (0, 0.5), got ${halfWidth}`);
  for (let n = 1; n <= searchLimit; n++) {
    const bounds = interval(Math.round(expectedRate * n), n);
    if (bounds && (bounds.upper - bounds.lower) / 2 <= halfWidth) return n;
  }
  return null;
}
