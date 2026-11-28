import { describe, expect, it } from 'vitest';
import * as intelligence from '../src/index.ts';
import {
  computePairedBootstrapCi,
  detectDataLeakage,
  exportBenchmarkReportJson,
  lockExperimentManifest,
  ResearchProtocolError,
  runBenchmarkEvaluation,
  verifyLockedManifest,
  type BenchmarkRunRecord,
  type ExperimentManifestInput,
} from '../src/researchLab.ts';

function baseManifestInput(overrides?: Partial<ExperimentManifestInput>): ExperimentManifestInput {
  return {
    schema: 'aeos.experiment-manifest/v1',
    experimentId: 'EXP-A',
    version: '1.0.0',
    lockedAt: '2026-11-26T08:00:00Z',
    track: 'model_capability',
    evaluationMode: 'controlled_experience',
    codeRevision: '9b3e7d1',
    harnessVersion: '0.1.0',
    modelConfig: {
      provider: 'anthropic',
      requested: 'claude-sonnet-4-20250514',
      resolved: 'claude-sonnet-4-20250514',
      pinned: true,
    },
    budgets: {
      tokenLimit: 100000,
      costLimitUsd: '5',
      maxWallClockMinutes: 30,
    },
    hypotheses: ['Verified consequence-aware experience improves held-out acceptance rate without net cost regression.'],
    conditions: ['EXP-A/no-experience', 'EXP-A/with-experience'],
    datasetSplit: {
      datasetVersion: 'aeos-ceb-v0.1',
      devTaskIds: ['DEV-1', 'DEV-2', 'DEV-3'],
      heldOutTaskIds: ['HO-1', 'HO-2', 'HO-3', 'HO-4', 'HO-5', 'HO-6'],
      memorySourceTaskIds: ['DEV-1', 'DEV-2', 'TRAIN-9'],
    },
    seed: 20261126,
    bootstrapResamples: 1000,
    ...overrides,
  };
}

function makeRun(overrides: Partial<BenchmarkRunRecord> & { runId: string; taskId: string; condition: string }): BenchmarkRunRecord {
  return {
    evaluationMode: 'controlled_experience',
    hasExperience: overrides.condition.includes('with-experience'),
    isTransferTask: false,
    dataOrigin: 'research',
    modelVersion: 'claude-sonnet-4-20250514',
    modelPinned: true,
    harnessVersion: '0.1.0',
    tokenBudget: 100000,
    costBudgetUsd: '5',
    accepted: true,
    authorId: 'agent.executor',
    independentEvaluatorId: 'evaluator.oracle',
    predictionMetrics: {
      materializedCount: 2,
      partiallyMaterializedCount: 0,
      notMaterializedCount: 0,
      unpredictedRegressionCount: 0,
    },
    regressionCount: 0,
    previousTestsTotal: 10,
    previousTestsPassed: 10,
    tokensUsed: 12000,
    costs: {
      executionUsd: 0.4,
      learningOverheadUsd: 0.05,
      evaluationOverheadUsd: 0.05,
      storageOverheadUsd: 0,
      internalChargebackUsd: 100, // must NOT inflate totalCostPerAcceptedTask!
    },
    memorySourceTaskIds: ['DEV-1'],
    ...overrides,
  };
}

describe('lockExperimentManifest & detectDataLeakage (M11)', () => {
  it('seals manifest with canonical SHA-256 digest and detects post-lock tampering', () => {
    const locked = lockExperimentManifest(baseManifestInput());
    expect(locked.seal.algorithm).toBe('sha256-canonical-json');
    expect(locked.seal.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(verifyLockedManifest(locked)).toBe(true);

    // Tampering after locking breaks seal verification
    const tampered = { ...locked, seed: 999999 };
    expect(verifyLockedManifest(tampered)).toBe(false);
  });

  it('enforces modelConfig.pinned === true on the model_capability track and canonical UTC timestamps', () => {
    try {
      lockExperimentManifest(
        baseManifestInput({
          track: 'model_capability',
          modelConfig: {
            provider: 'anthropic',
            requested: 'sonnet',
            resolved: null,
            pinned: false,
          },
        }),
      );
      expect.unreachable('should require pinned model for model_capability track');
    } catch (err) {
      expect(err).toBeInstanceOf(ResearchProtocolError);
      expect((err as ResearchProtocolError).code).toBe('unpinned_model_for_capability_track');
    }

    // Adaptive Agent track permits unpinned subscription CLIs (with limitation)
    const adaptive = lockExperimentManifest(
      baseManifestInput({
        track: 'adaptive_agent',
        modelConfig: {
          provider: 'anthropic',
          requested: 'sonnet',
          resolved: null,
          pinned: false,
        },
      }),
    );
    expect(verifyLockedManifest(adaptive)).toBe(true);

    // Non-canonical timestamp rejected
    expect(() =>
      lockExperimentManifest(baseManifestInput({ lockedAt: '2026-11-26T08:00:00.123Z' })),
    ).toThrow(ResearchProtocolError);
  });

  it('detects and rejects any overlap between heldOutTaskIds and dev/memorySource tasks', () => {
    const clean = detectDataLeakage({
      devTaskIds: ['DEV-1', 'DEV-2'],
      heldOutTaskIds: ['HO-1', 'HO-2'],
      memorySourceTaskIds: ['DEV-1', 'HIST-3'],
    });
    expect(clean.ok).toBe(true);
    expect(clean.hasLeakage).toBe(false);
    expect(clean.leakedTaskIds).toEqual([]);

    const leaked = detectDataLeakage({
      devTaskIds: ['DEV-1', 'HO-1'],
      heldOutTaskIds: ['HO-1', 'HO-2', 'HO-3'],
      memorySourceTaskIds: ['HIST-1', 'HO-2'],
    });
    expect(leaked.ok).toBe(false);
    expect(leaked.hasLeakage).toBe(true);
    expect(leaked.devHeldOutOverlap).toEqual(['HO-1']);
    expect(leaked.memoryHeldOutOverlap).toEqual(['HO-2']);
    expect(leaked.leakedTaskIds).toEqual(['HO-1', 'HO-2']);

    // Manifest locking immediately rejects dataset split with leakage
    try {
      lockExperimentManifest(
        baseManifestInput({
          datasetSplit: {
            datasetVersion: 'leaked-v1',
            devTaskIds: ['DEV-1', 'HO-1'],
            heldOutTaskIds: ['HO-1', 'HO-2'],
            memorySourceTaskIds: ['DEV-1'],
          },
        }),
      );
      expect.unreachable('should reject data leakage at lock time');
    } catch (err) {
      expect((err as ResearchProtocolError).code).toBe('data_leakage_detected');
    }
  });
});

describe('runBenchmarkEvaluation (AEOS-CEB Multidimensional Metrics, Mode Separation & Bootstrap CI)', () => {
  it('refuses to mix end_to_end_evolution and controlled_experience runs into one metric', () => {
    const manifest = lockExperimentManifest(baseManifestInput({ evaluationMode: 'controlled_experience' }));
    const runs = [
      makeRun({ runId: 'R1', taskId: 'HO-1', condition: 'EXP-A/no-experience', evaluationMode: 'controlled_experience' }),
      makeRun({ runId: 'R2', taskId: 'HO-1', condition: 'EXP-A/with-experience', evaluationMode: 'end_to_end_evolution' }),
    ];

    try {
      runBenchmarkEvaluation({ manifest, runs });
      expect.unreachable('should refuse mixed evaluation modes');
    } catch (err) {
      expect(err).toBeInstanceOf(ResearchProtocolError);
      expect((err as ResearchProtocolError).code).toBe('mixed_evaluation_modes');
    }
  });

  it('rejects synthetic_fixture runs, runtime held-out memory leakage, self-evaluation, and uncontrolled model/harness/budget comparisons', () => {
    const manifest = lockExperimentManifest(baseManifestInput());

    // Synthetic fixture
    expect(() =>
      runBenchmarkEvaluation({
        manifest,
        runs: [makeRun({ runId: 'R1', taskId: 'HO-1', condition: 'EXP-A/no-experience', dataOrigin: 'synthetic_fixture' })],
      }),
    ).toThrow(ResearchProtocolError);

    // Runtime memory leakage from a held-out task
    try {
      runBenchmarkEvaluation({
        manifest,
        runs: [
          makeRun({
            runId: 'R1',
            taskId: 'HO-1',
            condition: 'EXP-A/with-experience',
            memorySourceTaskIds: ['DEV-1', 'HO-3'], // HO-3 is in heldOutTaskIds!
          }),
        ],
      });
      expect.unreachable('should reject runtime held-out memory leakage');
    } catch (err) {
      expect((err as ResearchProtocolError).code).toBe('data_leakage_detected');
    }

    // Self-evaluation
    try {
      runBenchmarkEvaluation({
        manifest,
        runs: [
          makeRun({
            runId: 'R1',
            taskId: 'HO-1',
            condition: 'EXP-A/no-experience',
            authorId: 'agent.x',
            independentEvaluatorId: 'agent.x',
          }),
        ],
      });
      expect.unreachable('should reject self-evaluation');
    } catch (err) {
      expect((err as ResearchProtocolError).code).toBe('self_evaluation_forbidden');
    }

    // Uncontrolled comparison (different harnessVersion between paired arms)
    try {
      runBenchmarkEvaluation({
        manifest,
        runs: [
          makeRun({
            runId: 'R1',
            taskId: 'HO-1',
            condition: 'EXP-A/no-experience',
            hasExperience: false,
            harnessVersion: '0.1.0',
          }),
          makeRun({
            runId: 'R2',
            taskId: 'HO-1',
            condition: 'EXP-A/with-experience',
            hasExperience: true,
            harnessVersion: '0.2.0', // mismatched harness!
          }),
        ],
      });
      expect.unreachable('should reject uncontrolled paired comparison');
    } catch (err) {
      expect((err as ResearchProtocolError).code).toBe('uncontrolled_comparison');
    }
  });

  it('computes exact multidimensional AEOS-CEB metrics, deterministic seeded paired bootstrap 95% CI, and positive status', () => {
    const manifest = lockExperimentManifest(baseManifestInput());
    const tasks = ['HO-1', 'HO-2', 'HO-3', 'HO-4', 'HO-5', 'HO-6'];

    // Without experience: 1/6 accepted (HO-1 passes, HO-2..HO-6 fail)
    // With experience:    6/6 accepted (all pass, including 2 transfer tasks HO-5 & HO-6)
    const runs: BenchmarkRunRecord[] = [];
    for (const [idx, taskId] of tasks.entries()) {
      const isTransfer = idx >= 4;
      runs.push(
        makeRun({
          runId: `WO-${taskId}`,
          taskId,
          condition: 'EXP-A/no-experience',
          hasExperience: false,
          isTransferTask: isTransfer,
          accepted: idx === 0,
          regressionCount: idx === 0 ? 0 : 1,
          previousTestsTotal: 10,
          previousTestsPassed: idx === 0 ? 10 : 8,
          predictionMetrics: {
            materializedCount: 1,
            partiallyMaterializedCount: 0,
            notMaterializedCount: 1,
            unpredictedRegressionCount: idx === 0 ? 0 : 1,
          },
          tokensUsed: 10000,
          costs: {
            executionUsd: 1.0,
            learningOverheadUsd: 0,
            evaluationOverheadUsd: 0.1,
            storageOverheadUsd: 0,
            internalChargebackUsd: 50,
          },
        }),
      );
      runs.push(
        makeRun({
          runId: `WE-${taskId}`,
          taskId,
          condition: 'EXP-A/with-experience',
          hasExperience: true,
          isTransferTask: isTransfer,
          accepted: true,
          regressionCount: 0,
          previousTestsTotal: 10,
          previousTestsPassed: 10,
          predictionMetrics: {
            materializedCount: 2,
            partiallyMaterializedCount: 0,
            notMaterializedCount: 0,
            unpredictedRegressionCount: 0,
          },
          tokensUsed: 8000,
          costs: {
            executionUsd: 0.6,
            learningOverheadUsd: 0.15,
            evaluationOverheadUsd: 0.1,
            storageOverheadUsd: 0.05,
            internalChargebackUsd: 50,
          },
        }),
      );
    }

    const report1 = runBenchmarkEvaluation({ manifest, runs });
    const report2 = runBenchmarkEvaluation({ manifest, runs });

    // Reproducibility: identical seed + identical inputs -> byte-identical JSON & digest!
    expect(exportBenchmarkReportJson(report1)).toBe(exportBenchmarkReportJson(report2));
    expect(report1.reportDigest).toBe(report2.reportDigest);
    expect(report1.reportDigest).toMatch(/^sha256:[0-9a-f]{64}$/);

    // Multidimensional metrics verification
    // Total runs = 12, accepted = 1 + 6 = 7
    expect(report1.metrics.acceptedTaskRate).toBeCloseTo(7 / 12, 5);
    // Experience gain = (6/6) - (1/6) = 5/6
    expect(report1.metrics.experienceGain).toBeCloseTo(5 / 6, 5);
    // Transfer gain (HO-5, HO-6: 0/2 -> 2/2) = 1.0
    expect(report1.metrics.transferGain).toBe(1);
    // Negative transfer rate = 0
    expect(report1.metrics.negativeTransferRate).toBe(0);
    // Prediction precision: materialized = 6*1 + 6*2 = 18; notMaterialized = 6*1 = 6; precision = 18/24 = 0.75
    expect(report1.metrics.predictionPrecision).toBe(0.75);
    // Prediction recall: unpredicted = 5; recall = 18 / (18 + 5) = 18/23
    expect(report1.metrics.predictionRecall).toBeCloseTo(18 / 23, 5);
    // Regression rate: 5 runs with regressions / 12 runs
    expect(report1.metrics.regressionRate).toBeCloseTo(5 / 12, 5);
    // Previous test retention: (10 + 5*8 + 6*10) / 120 = 110 / 120
    expect(report1.metrics.previousTestRetention).toBeCloseTo(110 / 120, 5);
    // Total cost = 6*(1.1) + 6*(0.9) = 6.6 + 5.4 = 12.0 (internal chargebacks excluded!); per accepted = 12 / 7
    expect(report1.metrics.totalCostUsd).toBe(12);
    expect(report1.metrics.totalCostPerAcceptedTask).toBeCloseTo(12 / 7, 5);
    // Total tokens = 6*10000 + 6*8000 = 108000; per accepted = 108000 / 7
    expect(report1.metrics.tokensPerAcceptedTask).toBeCloseTo(108000 / 7, 4);

    // Paired bootstrap 95% CI strictly > 0 -> status: "positive"
    expect(report1.pairedBootstrapCi).not.toBeNull();
    expect(report1.pairedBootstrapCi?.lower95).toBeGreaterThan(0);
    expect(report1.status).toBe('positive');
    expect(report1.byCondition).toHaveLength(2);
  });

  it('preserves negative and inconclusive findings honestly in exported auditable JSON reports', () => {
    const manifest = lockExperimentManifest(baseManifestInput());
    const tasks = ['HO-1', 'HO-2', 'HO-3', 'HO-4', 'HO-5', 'HO-6'];

    // Negative finding: experience caused negative transfer on 5 of 6 tasks!
    const negativeRuns: BenchmarkRunRecord[] = tasks.flatMap((taskId, idx) => [
      makeRun({
        runId: `N-WO-${taskId}`,
        taskId,
        condition: 'EXP-A/no-experience',
        hasExperience: false,
        accepted: true,
      }),
      makeRun({
        runId: `N-WE-${taskId}`,
        taskId,
        condition: 'EXP-A/with-experience',
        hasExperience: true,
        accepted: idx === 0, // 5/6 regressed due to negative transfer!
      }),
    ]);

    const negReport = runBenchmarkEvaluation({ manifest, runs: negativeRuns });
    expect(negReport.status).toBe('negative');
    expect(negReport.metrics.experienceGain).toBeCloseTo(-5 / 6, 5);
    expect(negReport.metrics.negativeTransferRate).toBeCloseTo(5 / 6, 5);
    expect(negReport.pairedBootstrapCi?.upper95).toBeLessThan(0);

    const parsedNeg = JSON.parse(exportBenchmarkReportJson(negReport)) as { status: string; metrics: { negativeTransferRate: number } };
    expect(parsedNeg.status).toBe('negative');
    expect(parsedNeg.metrics.negativeTransferRate).toBeCloseTo(5 / 6, 5);

    // Inconclusive finding: symmetric +1/-1 outcomes -> CI spans 0
    const inconclusiveRuns: BenchmarkRunRecord[] = tasks.flatMap((taskId, idx) => [
      makeRun({
        runId: `I-WO-${taskId}`,
        taskId,
        condition: 'EXP-A/no-experience',
        hasExperience: false,
        accepted: idx < 3,
      }),
      makeRun({
        runId: `I-WE-${taskId}`,
        taskId,
        condition: 'EXP-A/with-experience',
        hasExperience: true,
        accepted: idx >= 3,
      }),
    ]);

    const incReport = runBenchmarkEvaluation({ manifest, runs: inconclusiveRuns });
    expect(incReport.status).toBe('inconclusive');
    expect(incReport.pairedBootstrapCi?.lower95).toBeLessThanOrEqual(0);
    expect(incReport.pairedBootstrapCi?.upper95).toBeGreaterThanOrEqual(0);
  });

  it('keeps experienceGain null in end_to_end_evolution mode to avoid confounding state evolution with learning', () => {
    const manifest = lockExperimentManifest(
      baseManifestInput({
        experimentId: 'EXP-C',
        evaluationMode: 'end_to_end_evolution',
        conditions: ['EXP-C/sequential'],
      }),
    );

    const runs: BenchmarkRunRecord[] = ['HO-1', 'HO-2', 'HO-3'].map((taskId) =>
      makeRun({
        runId: `E2E-${taskId}`,
        taskId,
        condition: 'EXP-C/sequential',
        evaluationMode: 'end_to_end_evolution',
        hasExperience: true,
        accepted: true,
      }),
    );

    const report = runBenchmarkEvaluation({ manifest, runs });
    expect(report.evaluationMode).toBe('end_to_end_evolution');
    expect(report.metrics.experienceGain).toBeNull();
    expect(report.metrics.transferGain).toBeNull();
    expect(report.limitations.some((l) => l.includes('End-to-End Evolution Evaluation'))).toBe(true);
  });

  it('computePairedBootstrapCi is deterministic for identical seeds', () => {
    const deltas = [1, 0, 1, 1, -1, 1, 0, 1];
    const ci1 = computePairedBootstrapCi(deltas, { resamples: 500, seed: 42 });
    const ci2 = computePairedBootstrapCi(deltas, { resamples: 500, seed: 42 });
    expect(ci1).toEqual(ci2);
  });

  it('exposes clean public API from package entrypoint src/index.ts', () => {
    expect(typeof intelligence.ExperienceGraph).toBe('function');
    expect(typeof intelligence.scoreImpactPredictions).toBe('function');
    expect(typeof intelligence.retrieveExperience).toBe('function');
    expect(typeof intelligence.LessonLifecycleStore).toBe('function');
    expect(typeof intelligence.computeLearningEconomics).toBe('function');
    expect(typeof intelligence.evaluateCapabilityGap).toBe('function');
    expect(typeof intelligence.detectSprawl).toBe('function');
    expect(typeof intelligence.OcpLifecycleEngine).toBe('function');
    expect(typeof intelligence.lockExperimentManifest).toBe('function');
    expect(typeof intelligence.detectDataLeakage).toBe('function');
    expect(typeof intelligence.runBenchmarkEvaluation).toBe('function');
    expect(typeof intelligence.exportBenchmarkReportJson).toBe('function');
  });
});
