import { digestOf } from '@aeos/contracts';
import type { DataOrigin, Seal } from './cee.ts';

// ---------------------------------------------------------------------------
// AEOS-CEB Research Benchmark Harness (Milestone 11, Constitution v3.0 §22-23)
// ---------------------------------------------------------------------------

export type BenchmarkTrack = 'model_capability' | 'adaptive_agent' | 'organizational';
export type EvaluationMode = 'end_to_end_evolution' | 'controlled_experience';
export type BenchmarkFindingStatus = 'positive' | 'negative' | 'inconclusive';

export type ResearchProtocolErrorCode =
  | 'invalid_timestamp'
  | 'unpinned_model_for_capability_track'
  | 'invalid_manifest'
  | 'manifest_seal_mismatch'
  | 'data_leakage_detected'
  | 'mixed_evaluation_modes'
  | 'synthetic_fixture_in_evaluation'
  | 'self_evaluation_forbidden'
  | 'uncontrolled_comparison'
  | 'unknown_condition'
  | 'empty_runs';

export class ResearchProtocolError extends Error {
  readonly code: ResearchProtocolErrorCode;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(code: ResearchProtocolErrorCode, message: string, details: Readonly<Record<string, unknown>> = {}) {
    super(message);
    this.name = 'ResearchProtocolError';
    this.code = code;
    this.details = details;
  }
}

export interface ManifestModelConfig {
  readonly provider: string;
  readonly requested: string;
  readonly resolved: string | null;
  readonly pinned: boolean;
}

export interface ManifestBudgetControls {
  readonly tokenLimit: number | null;
  /** Normalized decimal string (e.g. "5" or "12.5") for canonical JSON compatibility. */
  readonly costLimitUsd: string | null;
  readonly maxWallClockMinutes: number;
}

export interface DatasetSplit {
  readonly datasetVersion: string;
  readonly devTaskIds: readonly string[];
  readonly heldOutTaskIds: readonly string[];
  readonly memorySourceTaskIds: readonly string[];
}

export interface ExperimentManifestInput {
  readonly schema: 'aeos.experiment-manifest/v1';
  readonly experimentId: string;
  readonly version: string;
  readonly lockedAt: string;
  readonly track: BenchmarkTrack;
  readonly evaluationMode: EvaluationMode;
  readonly codeRevision: string;
  readonly harnessVersion: string;
  readonly modelConfig: ManifestModelConfig;
  readonly budgets: ManifestBudgetControls;
  readonly hypotheses: readonly string[];
  readonly conditions: readonly string[];
  readonly datasetSplit: DatasetSplit;
  readonly seed: number;
  readonly bootstrapResamples: number;
  readonly limitations?: readonly string[];
}

export interface LockedExperimentManifest extends ExperimentManifestInput {
  readonly seal: Seal;
}

const CANONICAL_UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const NORMALIZED_DECIMAL = /^(0|[1-9][0-9]*)(\.[0-9]*[1-9])?$/;

// ---------------------------------------------------------------------------
// Data Leakage Detection (Constitution v3.0 §22.10 & §23.2)
// ---------------------------------------------------------------------------

export interface DataLeakageInput {
  readonly devTaskIds: readonly string[];
  readonly heldOutTaskIds: readonly string[];
  readonly memorySourceTaskIds: readonly string[];
}

export interface DataLeakageReport {
  readonly ok: boolean;
  readonly hasLeakage: boolean;
  readonly devHeldOutOverlap: readonly string[];
  readonly memoryHeldOutOverlap: readonly string[];
  readonly leakedTaskIds: readonly string[];
  readonly summary: string;
}

export function detectDataLeakage(input: DataLeakageInput): DataLeakageReport {
  const heldOutSet = new Set(input.heldOutTaskIds);
  const devOverlap = [...new Set(input.devTaskIds.filter((id) => heldOutSet.has(id)))].sort();
  const memoryOverlap = [...new Set(input.memorySourceTaskIds.filter((id) => heldOutSet.has(id)))].sort();
  const leakedTaskIds = [...new Set([...devOverlap, ...memoryOverlap])].sort();
  const hasLeakage = leakedTaskIds.length > 0;

  let summary = 'No data leakage detected between held-out tasks and dev/memory-selection task sets.';
  if (hasLeakage) {
    const parts: string[] = [];
    if (devOverlap.length > 0) parts.push(`dev∩heldOut=[${devOverlap.join(', ')}]`);
    if (memoryOverlap.length > 0) parts.push(`memorySource∩heldOut=[${memoryOverlap.join(', ')}]`);
    summary = `Data leakage detected: ${parts.join('; ')}`;
  }

  return {
    ok: !hasLeakage,
    hasLeakage,
    devHeldOutOverlap: devOverlap,
    memoryHeldOutOverlap: memoryOverlap,
    leakedTaskIds,
    summary,
  };
}

export function assertNoDataLeakage(input: DataLeakageInput): void {
  const report = detectDataLeakage(input);
  if (report.hasLeakage) {
    throw new ResearchProtocolError('data_leakage_detected', report.summary, {
      devHeldOutOverlap: report.devHeldOutOverlap,
      memoryHeldOutOverlap: report.memoryHeldOutOverlap,
      leakedTaskIds: report.leakedTaskIds,
    });
  }
}

// ---------------------------------------------------------------------------
// Manifest Locking & Seal Verification
// ---------------------------------------------------------------------------

export function lockExperimentManifest(manifest: ExperimentManifestInput): LockedExperimentManifest {
  if (manifest.schema !== 'aeos.experiment-manifest/v1') {
    throw new ResearchProtocolError('invalid_manifest', `Unsupported manifest schema "${String(manifest.schema)}"`);
  }
  if (!CANONICAL_UTC_TIMESTAMP.test(manifest.lockedAt)) {
    throw new ResearchProtocolError(
      'invalid_timestamp',
      `Manifest lockedAt "${manifest.lockedAt}" must match canonical UTC second format YYYY-MM-DDTHH:MM:SSZ`,
    );
  }
  if (manifest.track === 'model_capability' && !manifest.modelConfig.pinned) {
    throw new ResearchProtocolError(
      'unpinned_model_for_capability_track',
      `Experiment "${manifest.experimentId}" on track "model_capability" requires modelConfig.pinned === true`,
    );
  }
  if (!Number.isSafeInteger(manifest.seed) || manifest.seed < 0) {
    throw new ResearchProtocolError('invalid_manifest', `Manifest seed must be a non-negative safe integer`);
  }
  if (!Number.isSafeInteger(manifest.bootstrapResamples) || manifest.bootstrapResamples < 100) {
    throw new ResearchProtocolError('invalid_manifest', `bootstrapResamples must be a safe integer >= 100`);
  }
  if (manifest.budgets.costLimitUsd !== null && !NORMALIZED_DECIMAL.test(manifest.budgets.costLimitUsd)) {
    throw new ResearchProtocolError(
      'invalid_manifest',
      `costLimitUsd "${manifest.budgets.costLimitUsd}" must be a normalized decimal string`,
    );
  }
  if (manifest.hypotheses.length === 0 || manifest.conditions.length === 0 || manifest.datasetSplit.heldOutTaskIds.length === 0) {
    throw new ResearchProtocolError(
      'invalid_manifest',
      `Manifest must specify non-empty hypotheses, conditions, and datasetSplit.heldOutTaskIds`,
    );
  }

  assertNoDataLeakage({
    devTaskIds: manifest.datasetSplit.devTaskIds,
    heldOutTaskIds: manifest.datasetSplit.heldOutTaskIds,
    memorySourceTaskIds: manifest.datasetSplit.memorySourceTaskIds,
  });

  const digest = digestOf(manifest);
  return {
    ...manifest,
    seal: {
      algorithm: 'sha256-canonical-json',
      digest,
    },
  };
}

export function verifyLockedManifest(manifest: LockedExperimentManifest): boolean {
  const { seal, ...body } = manifest;
  if (seal.algorithm !== 'sha256-canonical-json') return false;
  return seal.digest === digestOf(body);
}

// ---------------------------------------------------------------------------
// Deterministic Seeded Paired Bootstrap 95% CI
// ---------------------------------------------------------------------------

export interface PairedBootstrapCi {
  readonly pointEstimate: number;
  readonly lower95: number;
  readonly upper95: number;
  readonly sampleSize: number;
  readonly resamples: number;
  readonly seed: number;
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round6(value: number): number {
  return Number(value.toFixed(6));
}

export function computePairedBootstrapCi(
  deltas: readonly number[],
  options: { readonly resamples: number; readonly seed: number },
): PairedBootstrapCi | null {
  const n = deltas.length;
  if (n === 0) return null;

  const pointEstimate = deltas.reduce((s, d) => s + d, 0) / n;
  if (n === 1) {
    return {
      pointEstimate: round6(pointEstimate),
      lower95: round6(pointEstimate),
      upper95: round6(pointEstimate),
      sampleSize: 1,
      resamples: options.resamples,
      seed: options.seed,
    };
  }

  const rng = createMulberry32(options.seed);
  const means: number[] = new Array<number>(options.resamples);
  for (let b = 0; b < options.resamples; b++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const idx = Math.floor(rng() * n);
      sum += deltas[idx] ?? 0;
    }
    means[b] = sum / n;
  }
  means.sort((a, b) => a - b);

  const lowerIdx = Math.floor(0.025 * (options.resamples - 1));
  const upperIdx = Math.ceil(0.975 * (options.resamples - 1));

  return {
    pointEstimate: round6(pointEstimate),
    lower95: round6(means[lowerIdx] ?? pointEstimate),
    upper95: round6(means[upperIdx] ?? pointEstimate),
    sampleSize: n,
    resamples: options.resamples,
    seed: options.seed,
  };
}

// ---------------------------------------------------------------------------
// Multidimensional Benchmark Evaluation (AEOS-CEB)
// ---------------------------------------------------------------------------

export interface BenchmarkRunPredictionMetrics {
  readonly materializedCount: number;
  readonly partiallyMaterializedCount: number;
  readonly notMaterializedCount: number;
  readonly unpredictedRegressionCount: number;
}

export interface BenchmarkRunCosts {
  readonly executionUsd: number;
  readonly learningOverheadUsd: number;
  readonly evaluationOverheadUsd: number;
  readonly storageOverheadUsd?: number;
  /** Internal chargebacks are excluded from external economic totals. */
  readonly internalChargebackUsd?: number;
}

export interface BenchmarkRunRecord {
  readonly runId: string;
  readonly taskId: string;
  /** Independent experimental unit id (defaults to taskId; groups correlated steps within a stream per §23.6). */
  readonly unitId?: string;
  readonly condition: string;
  readonly evaluationMode: EvaluationMode;
  readonly hasExperience: boolean;
  readonly isTransferTask?: boolean;
  readonly dataOrigin: DataOrigin;
  readonly modelVersion: string;
  readonly modelPinned: boolean;
  readonly harnessVersion: string;
  readonly tokenBudget: number | null;
  readonly costBudgetUsd: string | null;
  readonly accepted: boolean;
  readonly authorId: string;
  readonly independentEvaluatorId: string;
  readonly predictionMetrics: BenchmarkRunPredictionMetrics;
  readonly regressionCount: number;
  readonly previousTestsTotal: number;
  readonly previousTestsPassed: number;
  readonly tokensUsed: number;
  readonly costs: BenchmarkRunCosts;
  /** Task IDs whose episodes/lessons were injected into this run (checked for held-out leakage). */
  readonly memorySourceTaskIds?: readonly string[];
}

export interface RunBenchmarkEvaluationInput {
  readonly manifest: LockedExperimentManifest;
  readonly runs: readonly BenchmarkRunRecord[];
  readonly partialMaterializedWeight?: number;
}

export interface ConditionMetrics {
  readonly condition: string;
  readonly runCount: number;
  readonly acceptedCount: number;
  readonly acceptedTaskRate: number | null;
  readonly predictionPrecision: number | null;
  readonly predictionRecall: number | null;
  readonly regressionRate: number | null;
  readonly previousTestRetention: number | null;
  readonly totalCostUsd: number;
  readonly totalLearningAndEvalOverheadUsd: number;
  readonly totalCostPerAcceptedTask: number | null;
  readonly totalTokens: number;
  readonly tokensPerAcceptedTask: number | null;
}

export interface BenchmarkMultidimensionalMetrics {
  readonly acceptedTaskRate: number | null;
  readonly predictionPrecision: number | null;
  readonly predictionRecall: number | null;
  readonly regressionRate: number | null;
  readonly previousTestRetention: number | null;
  readonly experienceGain: number | null;
  readonly transferGain: number | null;
  readonly negativeTransferRate: number | null;
  readonly totalCostUsd: number;
  readonly totalLearningAndEvalOverheadUsd: number;
  readonly totalCostPerAcceptedTask: number | null;
  readonly tokensPerAcceptedTask: number | null;
}

export interface BenchmarkEvaluationReport {
  readonly schema: 'aeos.ceb-evaluation-report/v1';
  readonly experimentId: string;
  readonly manifestVersion: string;
  readonly manifestDigest: string;
  readonly track: BenchmarkTrack;
  readonly evaluationMode: EvaluationMode;
  readonly status: BenchmarkFindingStatus;
  readonly statusRationale: string;
  readonly totalRuns: number;
  readonly pairedUnitCount: number;
  readonly metrics: BenchmarkMultidimensionalMetrics;
  readonly pairedBootstrapCi: PairedBootstrapCi | null;
  readonly transferBootstrapCi: PairedBootstrapCi | null;
  readonly byCondition: readonly ConditionMetrics[];
  readonly integrityChecks: {
    readonly manifestSealVerified: true;
    readonly dataLeakageDetected: false;
    readonly syntheticFixturesExcluded: true;
    readonly mixedEvaluationModesRejected: true;
    readonly independentEvaluatorsVerified: true;
  };
  readonly limitations: readonly string[];
  readonly reportDigest: string;
}

function aggregateRuns(runs: readonly BenchmarkRunRecord[], partialWeight: number): Omit<ConditionMetrics, 'condition'> {
  let acceptedCount = 0;
  let materialized = 0;
  let partial = 0;
  let notMaterialized = 0;
  let unpredicted = 0;
  let runsWithRegression = 0;
  let prevTotal = 0;
  let prevPassed = 0;
  let totalCostUsd = 0;
  let totalLearningAndEvalOverheadUsd = 0;
  let totalTokens = 0;

  for (const r of runs) {
    if (r.accepted) acceptedCount += 1;
    materialized += r.predictionMetrics.materializedCount;
    partial += r.predictionMetrics.partiallyMaterializedCount;
    notMaterialized += r.predictionMetrics.notMaterializedCount;
    unpredicted += r.predictionMetrics.unpredictedRegressionCount;
    if (r.regressionCount > 0) runsWithRegression += 1;
    prevTotal += r.previousTestsTotal;
    prevPassed += r.previousTestsPassed;

    const learningAndEval =
      r.costs.learningOverheadUsd + r.costs.evaluationOverheadUsd + (r.costs.storageOverheadUsd ?? 0);
    totalLearningAndEvalOverheadUsd += learningAndEval;
    totalCostUsd += r.costs.executionUsd + learningAndEval;
    totalTokens += r.tokensUsed;
  }

  const totalPredEffects = materialized + partial + notMaterialized;
  const effectiveHits = materialized + partialWeight * partial;
  const recallDenom = materialized + partial + unpredicted;

  return {
    runCount: runs.length,
    acceptedCount,
    acceptedTaskRate: runs.length > 0 ? round6(acceptedCount / runs.length) : null,
    predictionPrecision: totalPredEffects > 0 ? round6(effectiveHits / totalPredEffects) : null,
    predictionRecall: recallDenom > 0 ? round6(effectiveHits / recallDenom) : null,
    regressionRate: runs.length > 0 ? round6(runsWithRegression / runs.length) : null,
    previousTestRetention: prevTotal > 0 ? round6(prevPassed / prevTotal) : null,
    totalCostUsd: round6(totalCostUsd),
    totalLearningAndEvalOverheadUsd: round6(totalLearningAndEvalOverheadUsd),
    totalCostPerAcceptedTask: acceptedCount > 0 ? round6(totalCostUsd / acceptedCount) : null,
    totalTokens,
    tokensPerAcceptedTask: acceptedCount > 0 ? round6(totalTokens / acceptedCount) : null,
  };
}

function reportCanonicalSeal(value: unknown): string {
  const normalize = (v: unknown): unknown => {
    if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
    if (typeof v === 'number') {
      if (Number.isSafeInteger(v)) return v;
      const fixed = v.toFixed(6).replace(/\.?0+$/, '');
      return fixed === '-0' ? '0' : fixed;
    }
    if (Array.isArray(v)) return v.map(normalize);
    if (typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (val !== undefined) out[k] = normalize(val);
      }
      return out;
    }
    throw new TypeError(`Cannot seal ${typeof v}`);
  };
  return digestOf(normalize(value));
}

export function runBenchmarkEvaluation(input: RunBenchmarkEvaluationInput): BenchmarkEvaluationReport {
  const { manifest, runs } = input;
  const partialWeight = input.partialMaterializedWeight ?? 0.5;

  // 1. Verify sealed manifest integrity
  if (!verifyLockedManifest(manifest)) {
    throw new ResearchProtocolError(
      'manifest_seal_mismatch',
      `Experiment manifest "${manifest.experimentId}" seal does not match its canonical digest (modified after locking)`,
    );
  }

  if (runs.length === 0) {
    throw new ResearchProtocolError('empty_runs', `Cannot evaluate experiment "${manifest.experimentId}" with zero runs`);
  }

  // 2. Re-verify manifest dataset split has zero leakage
  assertNoDataLeakage({
    devTaskIds: manifest.datasetSplit.devTaskIds,
    heldOutTaskIds: manifest.datasetSplit.heldOutTaskIds,
    memorySourceTaskIds: manifest.datasetSplit.memorySourceTaskIds,
  });

  const allowedConditions = new Set(manifest.conditions);
  const allRuntimeMemorySources: string[] = [];

  // 3. Validate EVERY run before computing any metric
  const observedModes = new Set<EvaluationMode>();
  for (const run of runs) {
    observedModes.add(run.evaluationMode);

    if (run.dataOrigin === 'synthetic_fixture') {
      throw new ResearchProtocolError(
        'synthetic_fixture_in_evaluation',
        `Run ${run.runId} has dataOrigin "synthetic_fixture", which is forbidden in benchmark evaluation`,
      );
    }

    if (run.evaluationMode !== manifest.evaluationMode) {
      throw new ResearchProtocolError(
        'mixed_evaluation_modes',
        `Run ${run.runId} has evaluationMode "${run.evaluationMode}" which mismatches manifest mode "${manifest.evaluationMode}"; end_to_end_evolution and controlled_experience must never be mixed into one metric`,
        { manifestMode: manifest.evaluationMode, runMode: run.evaluationMode, runId: run.runId },
      );
    }

    if (!allowedConditions.has(run.condition)) {
      throw new ResearchProtocolError(
        'unknown_condition',
        `Run ${run.runId} condition "${run.condition}" is not declared in locked manifest conditions`,
      );
    }

    if (manifest.track === 'model_capability' && !run.modelPinned) {
      throw new ResearchProtocolError(
        'unpinned_model_for_capability_track',
        `Run ${run.runId} on track "model_capability" must use a pinned model`,
      );
    }

    if (!run.independentEvaluatorId || run.independentEvaluatorId === run.authorId) {
      throw new ResearchProtocolError(
        'self_evaluation_forbidden',
        `Run ${run.runId} evaluator "${run.independentEvaluatorId}" must be independent of author "${run.authorId}"`,
      );
    }

    if (run.memorySourceTaskIds) {
      allRuntimeMemorySources.push(...run.memorySourceTaskIds);
    }
  }

  if (observedModes.size > 1) {
    throw new ResearchProtocolError(
      'mixed_evaluation_modes',
      `Runs contain multiple evaluation modes [${[...observedModes].join(', ')}]; end_to_end_evolution and controlled_experience must be reported separately`,
    );
  }

  // Check runtime injected memory sources against held-out tasks
  if (allRuntimeMemorySources.length > 0) {
    assertNoDataLeakage({
      devTaskIds: manifest.datasetSplit.devTaskIds,
      heldOutTaskIds: manifest.datasetSplit.heldOutTaskIds,
      memorySourceTaskIds: [...manifest.datasetSplit.memorySourceTaskIds, ...allRuntimeMemorySources],
    });
  }

  // 4. Per-condition aggregation
  const conditionGroups = new Map<string, BenchmarkRunRecord[]>();
  for (const run of runs) {
    const list = conditionGroups.get(run.condition) ?? [];
    list.push(run);
    conditionGroups.set(run.condition, list);
  }
  const byCondition: ConditionMetrics[] = [...conditionGroups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([condition, condRuns]) => ({
      condition,
      ...aggregateRuns(condRuns, partialWeight),
    }));

  // 5. Overall multidimensional aggregation
  const overall = aggregateRuns(runs, partialWeight);

  // 6. Controlled Experience paired analysis (ONLY for controlled_experience mode!)
  let experienceGain: number | null = null;
  let transferGain: number | null = null;
  let negativeTransferRate: number | null = null;
  let pairedBootstrapCi: PairedBootstrapCi | null = null;
  let transferBootstrapCi: PairedBootstrapCi | null = null;
  let pairedUnitCount = 0;

  const limitations: string[] = [...(manifest.limitations ?? [])];

  if (manifest.evaluationMode === 'controlled_experience') {
    const withoutByTask = new Map<string, BenchmarkRunRecord>();
    const withByTask = new Map<string, BenchmarkRunRecord>();

    for (const run of runs) {
      if (run.hasExperience) {
        withByTask.set(run.taskId, run);
      } else {
        withoutByTask.set(run.taskId, run);
      }
    }

    const unitWithScores = new Map<string, number[]>();
    const unitWithoutScores = new Map<string, number[]>();
    const transferUnitWith = new Map<string, number[]>();
    const transferUnitWithout = new Map<string, number[]>();

    let pairedTaskCount = 0;
    let negativeTransferCount = 0;

    for (const [taskId, withRun] of withByTask.entries()) {
      const withoutRun = withoutByTask.get(taskId);
      if (!withoutRun) continue;

      // Enforce controlled model, harness, and resource budgets across paired arms (v3.0 §22.8)
      if (
        withRun.modelVersion !== withoutRun.modelVersion ||
        withRun.harnessVersion !== withoutRun.harnessVersion ||
        withRun.tokenBudget !== withoutRun.tokenBudget ||
        withRun.costBudgetUsd !== withoutRun.costBudgetUsd
      ) {
        throw new ResearchProtocolError(
          'uncontrolled_comparison',
          `Paired runs for task ${taskId} differ in controlled variables (model, harness, or budget)`,
          {
            taskId,
            withControls: {
              modelVersion: withRun.modelVersion,
              harnessVersion: withRun.harnessVersion,
              tokenBudget: withRun.tokenBudget,
              costBudgetUsd: withRun.costBudgetUsd,
            },
            withoutControls: {
              modelVersion: withoutRun.modelVersion,
              harnessVersion: withoutRun.harnessVersion,
              tokenBudget: withoutRun.tokenBudget,
              costBudgetUsd: withoutRun.costBudgetUsd,
            },
          },
        );
      }

      pairedTaskCount += 1;
      if (withoutRun.accepted && !withRun.accepted) {
        negativeTransferCount += 1;
      }

      const unitId = withRun.unitId ?? withoutRun.unitId ?? taskId;
      const wList = unitWithScores.get(unitId) ?? [];
      wList.push(withRun.accepted ? 1 : 0);
      unitWithScores.set(unitId, wList);

      const woList = unitWithoutScores.get(unitId) ?? [];
      woList.push(withoutRun.accepted ? 1 : 0);
      unitWithoutScores.set(unitId, woList);

      if (withRun.isTransferTask || withoutRun.isTransferTask) {
        const tw = transferUnitWith.get(unitId) ?? [];
        tw.push(withRun.accepted ? 1 : 0);
        transferUnitWith.set(unitId, tw);

        const two = transferUnitWithout.get(unitId) ?? [];
        two.push(withoutRun.accepted ? 1 : 0);
        transferUnitWithout.set(unitId, two);
      }
    }

    const sortedUnitIds = [...unitWithScores.keys()].sort();
    pairedUnitCount = sortedUnitIds.length;
    const unitDeltas = sortedUnitIds.map((unitId) => {
      const w = unitWithScores.get(unitId) ?? [];
      const wo = unitWithoutScores.get(unitId) ?? [];
      const wMean = w.reduce((s, x) => s + x, 0) / w.length;
      const woMean = wo.reduce((s, x) => s + x, 0) / wo.length;
      return wMean - woMean;
    });

    if (unitDeltas.length > 0) {
      experienceGain = round6(unitDeltas.reduce((s, d) => s + d, 0) / unitDeltas.length);
      pairedBootstrapCi = computePairedBootstrapCi(unitDeltas, {
        resamples: manifest.bootstrapResamples,
        seed: manifest.seed,
      });
    }

    if (pairedTaskCount > 0) {
      negativeTransferRate = round6(negativeTransferCount / pairedTaskCount);
      if (negativeTransferRate > 0) {
        limitations.push(
          `Observed negative transfer on ${negativeTransferCount}/${pairedTaskCount} paired tasks (${(negativeTransferRate * 100).toFixed(1)}%).`,
        );
      }
    }

    const sortedTransferUnits = [...transferUnitWith.keys()].sort();
    const transferDeltas = sortedTransferUnits.map((unitId) => {
      const w = transferUnitWith.get(unitId) ?? [];
      const wo = transferUnitWithout.get(unitId) ?? [];
      const wMean = w.reduce((s, x) => s + x, 0) / w.length;
      const woMean = wo.reduce((s, x) => s + x, 0) / wo.length;
      return wMean - woMean;
    });
    if (transferDeltas.length > 0) {
      transferGain = round6(transferDeltas.reduce((s, d) => s + d, 0) / transferDeltas.length);
      transferBootstrapCi = computePairedBootstrapCi(transferDeltas, {
        resamples: manifest.bootstrapResamples,
        seed: manifest.seed + 1,
      });
    }
  } else {
    // End-to-End Evolution Evaluation: explicitly do NOT confound cumulative repository state with controlled experience gain
    limitations.push(
      'End-to-End Evolution Evaluation measures cumulative operational state across sequential tasks; experienceGain and transferGain are intentionally null and must be measured separately in controlled_experience mode.',
    );
  }

  // 7. Determine honest finding status (positive | negative | inconclusive)
  let status: BenchmarkFindingStatus = 'inconclusive';
  let statusRationale: string;

  if (pairedBootstrapCi && pairedBootstrapCi.sampleSize >= 2) {
    if (pairedBootstrapCi.lower95 > 0) {
      status = 'positive';
      statusRationale = `Controlled Experience Gain (${pairedBootstrapCi.pointEstimate}) has 95% paired bootstrap CI [${pairedBootstrapCi.lower95}, ${pairedBootstrapCi.upper95}] strictly above 0 across ${pairedBootstrapCi.sampleSize} independent units.`;
    } else if (pairedBootstrapCi.upper95 < 0) {
      status = 'negative';
      statusRationale = `Controlled Experience Gain (${pairedBootstrapCi.pointEstimate}) has 95% paired bootstrap CI [${pairedBootstrapCi.lower95}, ${pairedBootstrapCi.upper95}] strictly below 0 (net degradation / negative transfer).`;
    } else {
      status = 'inconclusive';
      statusRationale = `Controlled Experience Gain (${pairedBootstrapCi.pointEstimate}) has 95% paired bootstrap CI [${pairedBootstrapCi.lower95}, ${pairedBootstrapCi.upper95}] spanning 0; effect is statistically inconclusive.`;
    }
  } else if (manifest.evaluationMode === 'end_to_end_evolution' && byCondition.length >= 2) {
    // Compare primary treatment (last condition) vs baseline (first condition) via paired unit deltas when available
    const baseCond = manifest.conditions[0];
    const treatCond = manifest.conditions[manifest.conditions.length - 1];
    const baseMap = new Map<string, number[]>();
    const treatMap = new Map<string, number[]>();
    for (const r of runs) {
      const uid = r.unitId ?? r.taskId;
      if (r.condition === baseCond) {
        const arr = baseMap.get(uid) ?? [];
        arr.push(r.accepted ? 1 : 0);
        baseMap.set(uid, arr);
      } else if (r.condition === treatCond) {
        const arr = treatMap.get(uid) ?? [];
        arr.push(r.accepted ? 1 : 0);
        treatMap.set(uid, arr);
      }
    }
    const commonUnits = [...treatMap.keys()].filter((u) => baseMap.has(u)).sort();
    pairedUnitCount = commonUnits.length;
    const deltas = commonUnits.map((u) => {
      const t = treatMap.get(u) ?? [];
      const b = baseMap.get(u) ?? [];
      return t.reduce((s, x) => s + x, 0) / t.length - b.reduce((s, x) => s + x, 0) / b.length;
    });
    pairedBootstrapCi = computePairedBootstrapCi(deltas, {
      resamples: manifest.bootstrapResamples,
      seed: manifest.seed,
    });
    if (pairedBootstrapCi && pairedBootstrapCi.sampleSize >= 2) {
      if (pairedBootstrapCi.lower95 > 0) {
        status = 'positive';
        statusRationale = `End-to-end condition "${treatCond}" outperformed "${baseCond}" with 95% CI [${pairedBootstrapCi.lower95}, ${pairedBootstrapCi.upper95}].`;
      } else if (pairedBootstrapCi.upper95 < 0) {
        status = 'negative';
        statusRationale = `End-to-end condition "${treatCond}" underperformed "${baseCond}" with 95% CI [${pairedBootstrapCi.lower95}, ${pairedBootstrapCi.upper95}].`;
      } else {
        status = 'inconclusive';
        statusRationale = `End-to-end difference between "${treatCond}" and "${baseCond}" has 95% CI [${pairedBootstrapCi.lower95}, ${pairedBootstrapCi.upper95}] spanning 0.`;
      }
    } else {
      statusRationale = 'Insufficient paired independent units (< 2) to establish statistical significance.';
    }
  } else {
    statusRationale = 'Insufficient paired independent units (< 2) to establish statistical significance.';
  }

  if (manifest.track === 'adaptive_agent') {
    limitations.push('Adaptive Agent Track results reflect system-level performance, not pure foundation-model capability.');
  }

  const reportBody = {
    schema: 'aeos.ceb-evaluation-report/v1' as const,
    experimentId: manifest.experimentId,
    manifestVersion: manifest.version,
    manifestDigest: manifest.seal.digest,
    track: manifest.track,
    evaluationMode: manifest.evaluationMode,
    status,
    statusRationale,
    totalRuns: runs.length,
    pairedUnitCount,
    metrics: {
      acceptedTaskRate: overall.acceptedTaskRate,
      predictionPrecision: overall.predictionPrecision,
      predictionRecall: overall.predictionRecall,
      regressionRate: overall.regressionRate,
      previousTestRetention: overall.previousTestRetention,
      experienceGain,
      transferGain,
      negativeTransferRate,
      totalCostUsd: overall.totalCostUsd,
      totalLearningAndEvalOverheadUsd: overall.totalLearningAndEvalOverheadUsd,
      totalCostPerAcceptedTask: overall.totalCostPerAcceptedTask,
      tokensPerAcceptedTask: overall.tokensPerAcceptedTask,
    },
    pairedBootstrapCi,
    transferBootstrapCi,
    byCondition,
    integrityChecks: {
      manifestSealVerified: true as const,
      dataLeakageDetected: false as const,
      syntheticFixturesExcluded: true as const,
      mixedEvaluationModesRejected: true as const,
      independentEvaluatorsVerified: true as const,
    },
    limitations,
  };

  return {
    ...reportBody,
    reportDigest: reportCanonicalSeal(reportBody),
  };
}

/**
 * Exports a deterministic, auditable JSON string preserving positive, negative, and inconclusive findings.
 */
export function exportBenchmarkReportJson(report: BenchmarkEvaluationReport): string {
  return JSON.stringify(report, null, 2);
}
