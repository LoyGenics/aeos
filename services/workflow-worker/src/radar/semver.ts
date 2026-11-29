/**
 * Minimal version parsing for the Technology Radar (no dependency): enough of
 * SemVer 2.0.0 to order registry releases and to recognise prereleases. Versions
 * may have fewer than three numeric components ("26" pins a Node.js major line).
 */

export interface ParsedVersion {
  /** Numeric components as written (1 to 4 of them). */
  numbers: number[];
  /** Dot-separated prerelease identifiers; empty for a stable release. */
  prerelease: string[];
}

const VERSION = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseVersion(value: string): ParsedVersion | null {
  const match = VERSION.exec(value.trim());
  if (!match) return null;
  const numbers = match.slice(1, 5).filter((part): part is string => part !== undefined).map(Number);
  if (numbers.some((n) => !Number.isSafeInteger(n))) return null;
  return { numbers, prerelease: match[5] ? match[5].split('.') : [] };
}

export function isStable(value: string): boolean {
  const parsed = parseVersion(value);
  return parsed !== null && parsed.prerelease.length === 0;
}

export function majorOf(value: string): number | null {
  return parseVersion(value)?.numbers[0] ?? null;
}

function comparePrerelease(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return a.length === b.length ? 0 : a.length === 0 ? 1 : -1;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const x = a[i];
    const y = b[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xn = /^\d+$/.test(x);
    const yn = /^\d+$/.test(y);
    if (xn && yn) {
      const d = Number(x) - Number(y);
      if (d !== 0) return Math.sign(d);
    } else if (xn !== yn) {
      return xn ? -1 : 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

/** Orders two versions (missing numeric components count as 0); unparseable versions sort first. */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return x ? 1 : y ? -1 : 0;
  for (let i = 0; i < Math.max(x.numbers.length, y.numbers.length); i += 1) {
    const d = (x.numbers[i] ?? 0) - (y.numbers[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return comparePrerelease(x.prerelease, y.prerelease);
}

/**
 * True when `candidate` is the version `current` refers to. A partial current
 * version ("26", "3.4") matches on the components it names only.
 */
export function matchesVersion(current: string, candidate: string): boolean {
  const c = parseVersion(current);
  const v = parseVersion(candidate);
  if (!c || !v) return current === candidate;
  if (c.prerelease.join('.') !== v.prerelease.join('.')) return false;
  return c.numbers.every((n, i) => (v.numbers[i] ?? 0) === n);
}

/** Highest of the given versions, or null for an empty list. */
export function maxVersion(versions: readonly string[]): string | null {
  return versions.reduce<string | null>((best, v) => (best === null || compareVersions(v, best) > 0 ? v : best), null);
}
