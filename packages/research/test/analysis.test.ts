import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { analyzeExperiment } from '../src/analysis.ts';
import type { RunRecord } from '../src/runner.ts';
import { binomialCdf, clopperPearson95, dec, exactSignTest, seededShuffle } from '../src/stats.ts';
import { fixtureDataset, fixtureDraft, lockFixture } from './helpers.ts';

// TEST FIXTURE records: constructed to check the arithmetic, never findings.

describe('small-n statistics', () => {
  it('computes exact Clopper–Pearson intervals', () => {
    const near = (actual: { lower: number; upper: number } | null, lower: number, upper: number) => {
      expect(actual?.lower).toBeCloseTo(lower, 4);
      expect(actual?.upper).toBeCloseTo(upper, 4);
    };
    near(clopperPearson95(0, 2), 0, 0.841886);
    near(clopperPearson95(2, 2), 0.158114, 1);
    near(clopperPearson95(5, 10), 0.187086, 0.812914);
    near(clopperPearson95(1, 4), 0.006309, 0.805879);
    expect(clopperPearson95(0, 0)).toBeNull();
  });

  it('computes the exact two-sided sign test (McNemar exact on discordant pairs)', () => {
    expect(exactSignTest([1, 1, 1, 1, 1, 1]).pValue).toBeCloseTo(0.03125, 10);
    expect(exactSignTest([1, 1, 1, 1, 1]).pValue).toBeCloseTo(0.0625, 10);
    expect(exactSignTest([1, -1, 0]).pValue).toBe(1);
    expect(exactSignTest([]).pValue).toBe(1);
    expect(binomialCdf(4, 1, 0.5)).toBeCloseTo(5 / 16, 10);
  });

  it('formats canonical decimals and shuffles deterministically', () => {
    expect([dec(0.5), dec(-0), dec(1 / 3), dec(2), dec(-0.25)]).toEqual(['0.5', '0', '0.333333', '2', '-0.25']);
    expect(seededShuffle([1, 2, 3, 4, 5], 7)).toEqual(seededShuffle([1, 2, 3, 4, 5], 7));
    expect(seededShuffle([1, 2, 3, 4, 5], 7)).not.toEqual(seededShuffle([1, 2, 3, 4, 5], 8));
  });
});

function record(unit: string, condition: string, arm: RunRecord['arm'], passed: boolean, extra: Partial<RunRecord> = {}): RunRecord {
  return {
    run_id: randomUUID(),
    sequence: 0,
    task_id: unit,
    condition,
    arm,
    seed: 7,
    repetition: 0,
    unit_id: unit,
    held_out: true,
    transfer: unit === 'T4',
    status: 'completed',
    failure: null,
    start_revision: null,
    head_revision: null,
    oracle: { evaluated: true, passed, regressions: passed ? 0 : 1, checks: [] },
    pipeline: { engineer_status: 'completed', qa_verdict: 'accepted', regressions_detected: 0, changed_files: [], tool_calls: null },
    prediction: { made: false, file_targets: 0, file_precision: null, file_recall: null, consequence_recall: null },
    experience: { memory_mode: 'none', skip_reason: null, refs: [], source_task_ids: [], supplied_context_digest: null, experience_tokens_estimated: arm === 'no_memory' ? 0 : 200 },
    usage: [{ kind: 'cost', amount: arm === 'no_memory' ? '0.1' : '0.15', unit: 'USD', measurement: 'estimated', phase: 'inference' }],
    wall_clock_seconds: '10',
    evaluation_seconds: '1',
    episode_digest: null,
    engineer_model_resolved: null,
    started_at: null,
    ended_at: null,
    ...extra,
  };
}

describe('experiment analysis', () => {
  const manifest = lockFixture(fixtureDraft({ arms: ['no_memory', 'consequence_aware'] }), fixtureDataset());

  it('reports a positive finding only with ≥ 6 paired units, a CI above 0 and exact p < 0.05', () => {
    const units = ['U1', 'U2', 'U3', 'U4', 'U5', 'U6'];
    const records = units.flatMap((u) => [record(u, 'no-memory', 'no_memory', false), record(u, 'consequence-aware', 'consequence_aware', true)]);
    const analysis = analyzeExperiment(manifest, records);
    const comparison = analysis.comparisons[0];
    expect(comparison).toMatchObject({ paired_units: 6, experience_gain: '1', status: 'positive', negative_transfer_units: 0 });
    expect(comparison?.exact_test.p_value).toBe('0.03125');
    // 6 runs × $0.05 more, 6 extra accepted tasks: $0.05 per additional accepted task.
    expect(comparison).toMatchObject({ incremental_cost_usd: '0.3', cost_per_additional_accepted_task: '0.05' });
    expect(analysis.status).toBe('positive');
    const treatment = analysis.arms.find((a) => a.arm === 'consequence_aware');
    expect(treatment).toMatchObject({ accepted: 6, accepted_rate: '1', cost_per_accepted_task: '0.15', lifecycle_cost_usd_lower_bound: '0.9' });
    expect(treatment?.learning_overhead).toEqual({ experience_tokens_estimated: 1200, corpus_cost_usd: null, distillation_cost_usd: '0' });
  });

  it('keeps five consistent improvements inconclusive (exact p = 0.0625) and counts negative transfer', () => {
    const units = ['U1', 'U2', 'U3', 'U4', 'U5'];
    const better = units.flatMap((u) => [record(u, 'no-memory', 'no_memory', false), record(u, 'consequence-aware', 'consequence_aware', true)]);
    expect(analyzeExperiment(manifest, better).comparisons[0]).toMatchObject({ status: 'inconclusive', paired_units: 5 });

    const mixed = [
      record('T2', 'no-memory', 'no_memory', true),
      record('T2', 'consequence-aware', 'consequence_aware', false),
      record('T4', 'no-memory', 'no_memory', false),
      record('T4', 'consequence-aware', 'consequence_aware', true),
    ];
    const comparison = analyzeExperiment(manifest, mixed).comparisons[0];
    expect(comparison).toMatchObject({ experience_gain: '0', negative_transfer_units: 1, negative_transfer_rate: '0.5', transfer_units: 1, transfer_gain: '1', status: 'inconclusive' });
    expect(comparison?.cost_per_additional_accepted_task).toBeNull();
  });

  it('reports a negative finding when the treatment is consistently worse', () => {
    const units = ['U1', 'U2', 'U3', 'U4', 'U5', 'U6', 'U7'];
    const worse = units.flatMap((u) => [record(u, 'no-memory', 'no_memory', true), record(u, 'consequence-aware', 'consequence_aware', false)]);
    expect(analyzeExperiment(manifest, worse).comparisons[0]).toMatchObject({ status: 'negative', experience_gain: '-1', negative_transfer_units: 7 });
  });

  it('ignores runs that did not execute and says when nothing is evaluable', () => {
    const notRun = [record('T2', 'no-memory', 'no_memory', false, { status: 'not_run', oracle: { evaluated: false, passed: null, regressions: null, checks: [] }, usage: [] })];
    const analysis = analyzeExperiment(manifest, notRun);
    expect(analysis.status).toBe('not_evaluable');
    expect(analysis.arms.every((a) => a.runs_executed === 0 && a.accepted_rate === null && a.accepted_rate_ci95 === null)).toBe(true);
  });
});
