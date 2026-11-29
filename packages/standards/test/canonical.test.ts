import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canonicalJson, digestOf } from '../src/canonical.ts';
import { repoRoot } from '../src/paths.ts';

describe('canonical JSON', () => {
  const vector = JSON.parse(readFileSync(`${repoRoot}packages/contracts/test-vectors/canonical-json.json`, 'utf8'));

  it('matches the shared test vector (also checked by core-api in Ruby)', () => {
    expect(canonicalJson(vector.input)).toBe(vector.canonical);
    expect(digestOf(vector.input)).toBe(vector.digest);
  });

  it('is independent of key insertion order and drops undefined members', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, 2], c: undefined } })).toBe(canonicalJson({ a: { d: [1, 2] }, b: 1 }));
  });

  it('rejects values the Ruby implementation could encode differently', () => {
    expect(() => canonicalJson({ ratio: 0.5 })).toThrow(/integers/);
    expect(() => canonicalJson({ 'tên': 1 })).toThrow(/ASCII/);
  });
});
