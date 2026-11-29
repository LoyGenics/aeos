import { computePairedBootstrapCi } from '@aeos/intelligence';
import type { ExperimentManifest, ManifestCondition } from './manifest.ts';
import { isExecuted, type RunRecord } from './runner.ts';
import { clopperPearson95, dec, decOrNull, exactSignTest, mean, ratio } from './stats.ts';

/**
 * Analysis of recorded runs (executed runs only). The independent unit is the
 * task in Controlled Experience Evaluation and the whole stream in End-to-End
 * Evolution Evaluation (correlated steps of one stream are never treated as
 * independent, §23.6). Every comparison is a condition against the no-memory
 * baseline on paired units; a finding is positive or negative only when the
 * paired bootstrap interval excludes zero AND the exact sign test gives
 * p < 0.05 — which needs at least six paired units — otherwise inconclusive.
 */

export const BOOTSTRAP_RESAMPLES = 10_000;
export const PRIMARY_METRIC = 'oracle_accepted_rate';

export type FindingStatus = 'positive' | 'negative' | 'inconclusive';

export interface ArmMetrics {
  condition: string;
  arm: ManifestCondition['arm'];
  runs_executed: number;
  accepted: number;
  accepted_rate: string | null;
  accepted_rate_ci95: { lower: string; upper: string } | null;
  regression_runs: number;
  regression_rate: string | null;
  retention_checks: number;
  retention_checks_kept: number;
  consequence_checks: number;
  consequence_checks_passed: number;
  prediction_runs: number;
  prediction_file_precision: string | null;
  prediction_file_recall: string | null;
  consequence_recall: string | null;
  tokens: { input: number; cached_input: number; output: number; unknown_items: number };
  cost_usd: { actual: string; estimated: string; unknown_items: number };
  wall_clock_seconds: string;
  evaluation_seconds: string;
  learning_overhead: { experience_tokens_estimated: number; corpus_cost_usd: string | null; distillation_cost_usd: string | null };
  lifecycle_cost_usd_lower_bound: string;
  cost_per_accepted_task: string | null;
}

export interface Comparison {
  treatment: string;
  baseline: string;
  paired_units: number;
  experience_gain: string | null;
  ci95: { lower: string; upper: string } | null;
  exact_test: { method: 'mcnemar_exact_binomial'; treatment_only: number; baseline_only: number; p_value: string | null };
  transfer_units: number;
  transfer_gain: string | null;
  transfer_ci95: { lower: string; upper: string } | null;
  negative_transfer_units: number;
  negative_transfer_rate: string | null;
  regression_rate_delta: string | null;
  incremental_cost_usd: string | null;
  cost_per_additional_accepted_task: string | null;
  status: FindingStatus;
  rationale: string;
}

export interface ExperimentAnalysis {
  status: FindingStatus | 'not_evaluable';
  status_rationale: string;
  primary_metric: string;
  statistics: {
    independent_unit: 'task' | 'stream';
    proportion_ci: 'clopper_pearson_95';
    paired_ci: 'paired_bootstrap_95';
    exact_test: 'mcnemar_exact_binomial';
    bootstrap_resamples: number;
    bootstrap_seed: number;
  };
  arms: ArmMetrics[];
  comparisons: Comparison[];
}

const accepted = (record: RunRecord) => record.oracle.passed === true;

function costOf(records: ReadonlyArray<RunRecord>): { actual: number; estimated: number; unknown: number } {
  let actual = 0;
  let estimated = 0;
  let unknown = 0;
  for (const item of records.flatMap((r) => r.usage).filter((u) => u.kind === 'cost')) {
    if (item.amount === null || item.measurement === 'unknown') unknown += 1;
    else if (item.measurement === 'actual') actual += Number(item.amount);
    else estimated += Number(item.amount);
  }
  return { actual, estimated, unknown };
}

function tokensOf(records: ReadonlyArray<RunRecord>): ArmMetrics['tokens'] {
  const usage = records.flatMap((r) => r.usage);
  const sum = (kind: string) => usage.filter((u) => u.kind === kind && u.amount !== null).reduce((s, u) => s + Number(u.amount), 0);
  return {
    input: sum('input_tokens'),
    cached_input: sum('cached_input_tokens'),
    output: sum('output_tokens'),
    unknown_items: usage.filter((u) => ['input_tokens', 'cached_input_tokens', 'output_tokens'].includes(u.kind) && u.amount === null).length,
  };
}

function interval(ci: { lower: number; upper: number } | null): { lower: string; upper: string } | null {
  return ci ? { lower: dec(ci.lower), upper: dec(ci.upper) } : null;
}

function armMetrics(condition: ManifestCondition, records: ReadonlyArray<RunRecord>, mode: ExperimentManifest['evaluation_mode']): ArmMetrics {
  const runs = records.filter((r) => r.condition === condition.key && isExecuted(r));
  const acceptedCount = runs.filter(accepted).length;
  const regressionRuns = runs.filter((r) => (r.oracle.regressions ?? 0) > 0).length;
  const checks = runs.flatMap((r) => r.oracle.checks);
  const retention = checks.filter((c) => c.kind === 'retention' && c.passed_at_start === true);
  const consequence = checks.filter((c) => c.kind === 'consequence');
  const predicted = runs.filter((r) => r.prediction.made);
  const cost = costOf(runs);
  const usesCorpus = mode === 'controlled_experience' && condition.arm !== 'no_memory';
  const lifecycle = cost.actual + cost.estimated;
  // Prediction metrics: macro average over the runs that sealed a prediction.
  const avg = (values: Array<string | null>) => mean(values.filter((v): v is string => v !== null).map(Number));
  return {
    condition: condition.key,
    arm: condition.arm,
    runs_executed: runs.length,
    accepted: acceptedCount,
    accepted_rate: decOrNull(ratio(acceptedCount, runs.length)),
    accepted_rate_ci95: interval(clopperPearson95(acceptedCount, runs.length)),
    regression_runs: regressionRuns,
    regression_rate: decOrNull(ratio(regressionRuns, runs.length)),
    retention_checks: retention.length,
    retention_checks_kept: retention.filter((c) => c.passed).length,
    consequence_checks: consequence.length,
    consequence_checks_passed: consequence.filter((c) => c.passed).length,
    prediction_runs: predicted.length,
    prediction_file_precision: decOrNull(avg(predicted.map((r) => r.prediction.file_precision))),
    prediction_file_recall: decOrNull(avg(predicted.map((r) => r.prediction.file_recall))),
    consequence_recall: decOrNull(avg(predicted.map((r) => r.prediction.consequence_recall))),
    tokens: tokensOf(runs),
    cost_usd: { actual: dec(cost.actual), estimated: dec(cost.estimated), unknown_items: cost.unknown },
    wall_clock_seconds: dec(runs.reduce((s, r) => s + Number(r.wall_clock_seconds ?? 0), 0), 3),
    evaluation_seconds: dec(runs.reduce((s, r) => s + Number(r.evaluation_seconds ?? 0), 0), 3),
    learning_overhead: {
      experience_tokens_estimated: runs.reduce((s, r) => s + (r.experience.experience_tokens_estimated ?? 0), 0),
      // The fixed corpus and static instructions were authored offline; their cost was not measured.
      corpus_cost_usd: usesCorpus ? null : '0',
      // Distillation is deterministic over recorded facts (no model calls).
      distillation_cost_usd: '0',
    },
    lifecycle_cost_usd_lower_bound: dec(lifecycle),
    cost_per_accepted_task: decOrNull(acceptedCount > 0 ? lifecycle / acceptedCount : null),
  };
}

function unitScores(records: ReadonlyArray<RunRecord>, condition: string): Map<string, number> {
  const byUnit = new Map<string, number[]>();
  for (const record of records.filter((r) => r.condition === condition && isExecuted(r))) {
    const list = byUnit.get(record.unit_id) ?? [];
    list.push(accepted(record) ? 1 : 0);
    byUnit.set(record.unit_id, list);
  }
  return new Map([...byUnit.entries()].map(([unit, scores]) => [unit, (mean(scores) as number)]));
}

function compare(
  treatment: ManifestCondition,
  baseline: ManifestCondition,
  records: ReadonlyArray<RunRecord>,
  manifest: ExperimentManifest,
  arms: ReadonlyArray<ArmMetrics>,
): Comparison {
  const seed = manifest.seeds[0] ?? 0;
  const t = unitScores(records, treatment.key);
  const b = unitScores(records, baseline.key);
  const units = [...t.keys()].filter((unit) => b.has(unit)).sort();
  const deltas = units.map((unit) => (t.get(unit) as number) - (b.get(unit) as number));
  const ci = computePairedBootstrapCi(deltas, { resamples: BOOTSTRAP_RESAMPLES, seed });
  const sign = exactSignTest(deltas);
  const transferUnits = manifest.evaluation_mode === 'controlled_experience' ? units.filter((u) => manifest.dataset.transfer_task_ids.includes(u)) : [];
  const transferDeltas = transferUnits.map((unit) => (t.get(unit) as number) - (b.get(unit) as number));
  const transferCi = computePairedBootstrapCi(transferDeltas, { resamples: BOOTSTRAP_RESAMPLES, seed: seed + 1 });
  const negative = deltas.filter((d) => d < 0).length;

  const onUnits = (key: string) => records.filter((r) => r.condition === key && isExecuted(r) && units.includes(r.unit_id));
  const tRuns = onUnits(treatment.key);
  const bRuns = onUnits(baseline.key);
  const tCost = costOf(tRuns);
  const bCost = costOf(bRuns);
  const incremental = tCost.actual + tCost.estimated - (bCost.actual + bCost.estimated);
  const extraAccepted = tRuns.filter(accepted).length - bRuns.filter(accepted).length;
  const tArm = arms.find((a) => a.condition === treatment.key);
  const bArm = arms.find((a) => a.condition === baseline.key);
  const regressionDelta = tArm?.regression_rate != null && bArm?.regression_rate != null ? Number(tArm.regression_rate) - Number(bArm.regression_rate) : null;

  let status: FindingStatus = 'inconclusive';
  let rationale: string;
  const gain = mean(deltas);
  if (units.length === 0) {
    rationale = 'No paired units: the two conditions have no unit with executed runs in common.';
  } else if (units.length < 2 || !ci) {
    rationale = `Only ${units.length} paired independent unit: no interval or test is meaningful (observation only).`;
  } else if (ci.lower95 > 0 && sign.pValue < 0.05) {
    status = 'positive';
    rationale = `Gain ${dec(gain as number)} over ${units.length} paired units; bootstrap 95% CI [${ci.lower95}, ${ci.upper95}] above 0 and exact sign test p = ${dec(sign.pValue)}.`;
  } else if (ci.upper95 < 0 && sign.pValue < 0.05) {
    status = 'negative';
    rationale = `Gain ${dec(gain as number)} over ${units.length} paired units; bootstrap 95% CI [${ci.lower95}, ${ci.upper95}] below 0 and exact sign test p = ${dec(sign.pValue)}.`;
  } else {
    rationale = `Gain ${dec(gain as number)} over ${units.length} paired units; bootstrap 95% CI [${ci.lower95}, ${ci.upper95}], exact sign test p = ${dec(sign.pValue)} (${sign.positive} better, ${sign.negative} worse): inconclusive.${units.length < 6 ? ' Fewer than 6 paired units cannot reach p < 0.05 with an exact two-sided sign test.' : ''}`;
  }

  return {
    treatment: treatment.key,
    baseline: baseline.key,
    paired_units: units.length,
    experience_gain: decOrNull(gain),
    ci95: ci && units.length >= 2 ? { lower: dec(ci.lower95), upper: dec(ci.upper95) } : null,
    exact_test: { method: 'mcnemar_exact_binomial', treatment_only: sign.positive, baseline_only: sign.negative, p_value: units.length > 0 ? dec(sign.pValue) : null },
    transfer_units: transferUnits.length,
    transfer_gain: decOrNull(mean(transferDeltas)),
    transfer_ci95: transferCi && transferUnits.length >= 2 ? { lower: dec(transferCi.lower95), upper: dec(transferCi.upper95) } : null,
    negative_transfer_units: negative,
    negative_transfer_rate: decOrNull(ratio(negative, units.length)),
    regression_rate_delta: decOrNull(regressionDelta),
    incremental_cost_usd: units.length > 0 ? dec(incremental) : null,
    cost_per_additional_accepted_task: extraAccepted > 0 ? dec(incremental / extraAccepted) : null,
    status,
    rationale,
  };
}

export function analyzeExperiment(manifest: ExperimentManifest, records: ReadonlyArray<RunRecord>): ExperimentAnalysis {
  const arms = manifest.conditions.map((condition) => armMetrics(condition, records, manifest.evaluation_mode));
  const baseline = manifest.conditions.find((c) => c.arm === 'no_memory' && c.kind === 'baseline') as ManifestCondition;
  const comparisons = manifest.conditions.filter((c) => c.key !== baseline.key).map((c) => compare(c, baseline, records, manifest, arms));
  const primaryTreatment = manifest.conditions.find((c) => c.kind === 'treatment') ?? manifest.conditions.find((c) => c.key !== baseline.key);
  const primary = comparisons.find((c) => c.treatment === primaryTreatment?.key);
  const executed = records.filter(isExecuted).length;
  let status: ExperimentAnalysis['status'];
  let statusRationale: string;
  if (executed === 0 || !primary || primary.paired_units === 0) {
    status = 'not_evaluable';
    statusRationale = executed === 0 ? 'No run executed; nothing can be evaluated.' : 'The primary treatment and the baseline share no executed unit.';
  } else {
    status = primary.status;
    statusRationale = `Primary comparison ${primary.treatment} vs ${primary.baseline} on ${PRIMARY_METRIC}: ${primary.rationale}`;
  }
  return {
    status,
    status_rationale: statusRationale,
    primary_metric: PRIMARY_METRIC,
    statistics: {
      independent_unit: manifest.evaluation_mode === 'controlled_experience' ? 'task' : 'stream',
      proportion_ci: 'clopper_pearson_95',
      paired_ci: 'paired_bootstrap_95',
      exact_test: 'mcnemar_exact_binomial',
      bootstrap_resamples: BOOTSTRAP_RESAMPLES,
      bootstrap_seed: manifest.seeds[0] ?? 0,
    },
    arms,
    comparisons,
  };
}
