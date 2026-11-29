/**
 * Small-sample statistics for AEOS-CEB (Constitution v3.0 §23.6). Paired
 * bootstrap intervals come from the Research Lab (`computePairedBootstrapCi`);
 * this module adds exact methods that stay valid at the tiny n of pilots:
 * Clopper–Pearson intervals for proportions and the exact sign test on paired
 * unit deltas (McNemar's exact test when each unit has one run per arm).
 */

/** Normalized decimal string (no trailing zeros, no "-0") for canonical JSON. */
export function dec(value: number, digits = 6): string {
  if (!Number.isFinite(value)) throw new RangeError(`Cannot encode ${value} as a decimal`);
  const fixed = value.toFixed(digits);
  const trimmed = fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
  return trimmed === '-0' ? '0' : trimmed;
}

export function decOrNull(value: number | null, digits = 6): string | null {
  return value === null ? null : dec(value, digits);
}

function logFactorial(n: number): number {
  let sum = 0;
  for (let i = 2; i <= n; i++) sum += Math.log(i);
  return sum;
}

function binomialPmf(n: number, k: number, p: number): number {
  if (p <= 0) return k === 0 ? 1 : 0;
  if (p >= 1) return k === n ? 1 : 0;
  return Math.exp(logFactorial(n) - logFactorial(k) - logFactorial(n - k) + k * Math.log(p) + (n - k) * Math.log(1 - p));
}

/** P(X <= k) for X ~ Binomial(n, p). */
export function binomialCdf(n: number, k: number, p: number): number {
  let sum = 0;
  for (let i = 0; i <= k; i++) sum += binomialPmf(n, i, p);
  return Math.min(1, sum);
}

function bisect(fn: (p: number) => number, target: number, increasing: boolean): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const value = fn(mid);
    if (value < target === increasing) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Exact (Clopper–Pearson) 95% interval for k successes in n trials; null when n = 0. */
export function clopperPearson95(k: number, n: number): { lower: number; upper: number } | null {
  if (!Number.isInteger(k) || !Number.isInteger(n) || k < 0 || n < 0 || k > n) throw new RangeError(`Invalid proportion ${k}/${n}`);
  if (n === 0) return null;
  const alpha = 0.05;
  // Lower: P(X >= k | p) = alpha/2  ⇔  1 - cdf(k-1) = alpha/2 (increasing in p).
  const lower = k === 0 ? 0 : bisect((p) => 1 - binomialCdf(n, k - 1, p), alpha / 2, true);
  // Upper: P(X <= k | p) = alpha/2 (decreasing in p).
  const upper = k === n ? 1 : bisect((p) => binomialCdf(n, k, p), alpha / 2, false);
  return { lower, upper };
}

/**
 * Exact two-sided sign test on paired deltas (ties dropped). With one binary
 * outcome per unit and arm this is McNemar's exact test on the discordant pairs.
 */
export function exactSignTest(deltas: ReadonlyArray<number>): { positive: number; negative: number; pValue: number } {
  const positive = deltas.filter((d) => d > 0).length;
  const negative = deltas.filter((d) => d < 0).length;
  const n = positive + negative;
  if (n === 0) return { positive, negative, pValue: 1 };
  const tail = binomialCdf(n, Math.min(positive, negative), 0.5);
  return { positive, negative, pValue: Math.min(1, 2 * tail) };
}

export function mean(values: ReadonlyArray<number>): number | null {
  return values.length === 0 ? null : values.reduce((sum, v) => sum + v, 0) / values.length;
}

export function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

/** Deterministic Fisher–Yates shuffle with a 32-bit seed (mulberry32). */
export function seededShuffle<T>(items: ReadonlyArray<T>, seed: number): T[] {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}
