import { describe, expect, it } from 'vitest';
import { main } from '../src/cli.ts';
import {
  pairedTaskPower,
  requiredDiscordantPairs,
  requiredForRatePrecision,
  requiredPairedTasks,
  signTestCriticalValue,
  signTestPower,
} from '../src/power.ts';
import { binomialCdf, clopperPearson95 } from '../src/stats.ts';

// Planning arithmetic only: these numbers are assumptions turned into sample sizes, never findings.

describe('exact sign-test planning', () => {
  it('finds the two-sided critical value and agrees with binomialCdf', () => {
    expect(signTestCriticalValue(5)).toBe(-1); // 5 of 5 gives p = 0.0625
    expect(signTestCriticalValue(6)).toBe(0); // 6 of 6 gives p = 0.03125
    expect(signTestCriticalValue(12)).toBe(2);
    expect(signTestCriticalValue(20)).toBe(5);
    for (const n of [6, 12, 20, 33]) {
      const k = signTestCriticalValue(n);
      expect(2 * binomialCdf(n, k, 0.5)).toBeLessThanOrEqual(0.05);
      expect(2 * binomialCdf(n, k + 1, 0.5)).toBeGreaterThan(0.05);
    }
  });

  it('computes exact power in the favourable direction only', () => {
    // n = 12, critical 2: P(Binomial(12, 0.1) <= 2).
    expect(signTestPower(12, 0.9)).toBeCloseTo(0.889130022255, 10);
    expect(signTestPower(5, 1)).toBe(0); // no outcome of 5 pairs is significant
    expect(signTestPower(20, 0.5)).toBeLessThan(0.025); // no effect: at most alpha/2 in one direction
    expect(signTestPower(20, 0.1)).toBeLessThan(1e-3); // harm is not counted as power
  });

  it('reports both the first and the stable sample size because exact power is a sawtooth', () => {
    expect(requiredDiscordantPairs(0.9)).toMatchObject({ n: 12, firstReached: 12 });
    const eighty = requiredDiscordantPairs(0.8);
    expect(eighty).toMatchObject({ n: 23, firstReached: 20 });
    expect(signTestPower(21, 0.8)).toBeLessThan(0.8); // the dip that makes 20 unstable
    expect(requiredDiscordantPairs(0.7)).toMatchObject({ n: 54, firstReached: 49 });
  });

  it('plans independent tasks from discordance and direction assumptions', () => {
    const plan = requiredPairedTasks(0.5, 0.8);
    expect(plan.n).toBe(46);
    expect(pairedTaskPower(46, 0.5, 0.8)).toBeGreaterThanOrEqual(0.8);
    expect(pairedTaskPower(45, 0.5, 0.8)).toBeLessThan(0.8);
    expect(requiredPairedTasks(0.3, 0.8).n).toBe(77);
    // The pilot had 2 paired units: no outcome can reach significance.
    expect(pairedTaskPower(2, 0.5, 1)).toBe(0);
  });

  it('returns null rather than extrapolating past the search limit', () => {
    expect(requiredPairedTasks(0.05, 0.6, { searchLimit: 50 })).toMatchObject({ n: null, power: null });
    expect(() => requiredPairedTasks(1.2, 0.8)).toThrow(RangeError);
    expect(() => requiredDiscordantPairs(0.8, { searchLimit: 0 })).toThrow(RangeError);
  });

  it('sizes rate estimates from an interval half-width', () => {
    expect(requiredForRatePrecision(0.5, 0.1, clopperPearson95)).toBe(104);
    expect(requiredForRatePrecision(0.1, 0.05, clopperPearson95)).toBe(159);
    expect(() => requiredForRatePrecision(0.5, 0.6, clopperPearson95)).toThrow(RangeError);
  });
});

describe('research cli power', () => {
  it('prints a plan with its stated assumptions', async () => {
    const lines: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => {
      lines.push(args.join(' '));
    };
    try {
      expect(await main(['power', '--p-discordant', '0.5', '--p-favor', '0.8'])).toBe(0);
    } finally {
      console.log = original;
    }
    const output = lines.join('\n');
    expect(output).toContain('46 paired tasks');
    expect(output).toContain('assumption');
  });

  it('refuses missing assumptions', async () => {
    await expect(main(['power', '--p-favor', '0.8'])).rejects.toThrow('--p-discordant');
  });
});
