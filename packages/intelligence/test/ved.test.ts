import { describe, expect, it } from 'vitest';
import {
  computeLearningEconomics,
  DISTILLATION_LEVELS,
  LessonLifecycleError,
  LessonLifecycleStore,
  type DistilledArtifact,
  type LearningEconomicsRecord,
} from '../src/ved.ts';

const ENTERPRISE_ID = '0193f3a0-0000-7000-8000-0000000000aa';
const COMPANY_ID = '0193f3a0-0000-7000-8000-000000000101';

const L0_ARTIFACT: DistilledArtifact = {
  level: 'L0',
  episodeId: '0193f3a0-0000-7000-8000-0000000000c1',
  episodeVersion: 1,
  episodeDigest: 'sha256:6851cee02dec25b83b4c22e07f05a144d4abd0ba4ac78593cc694e1d0d838dae',
  evidenceRefs: ['EV-3', 'EV-5', 'EV-8'],
  traceSummary: 'Patch 1 broke dashboard totals; Patch 2 broke midnight UTC+7 rows; Patch 3 unified range helper.',
};

const L1_ARTIFACT: DistilledArtifact = {
  level: 'L1',
  statement: 'List all consumers of a shared query scope and add consumer-equivalence tests before modifying boundaries.',
  mechanism: 'Shared query scopes create hidden coupling across dashboard and export consumers.',
  supportingRelationIds: ['R-2', 'R-5', 'R-9'],
  applicability: {
    technologies: [{ name: 'rails', range: '>=7.0' }],
    conditions: ['Multiple consumers share a query scope with time boundaries'],
    notApplicableWhen: ['Single consumer owns the query privately'],
  },
  limitations: ['Observed in one reporting repository prior to multi-repo transfer eval.'],
};

const L2_ARTIFACT: DistilledArtifact = {
  level: 'L2',
  title: 'Shared Query Scope Change Diagnostic Checklist',
  diagnosticChecklist: [
    'Enumerate all callers via static grep/AST before editing scope predicates.',
    'Compare boundary inclusivity (end-exclusive vs end-inclusive) across every caller.',
    'Check UTC vs account-timezone midnight handling.',
  ],
  decisionSteps: ['Extract shared boundary helper when >= 2 consumers compute identical intervals.'],
  preventionMethods: ['Write cross-consumer equivalence test before patching.'],
  regressionChecks: ['Run dashboard vs CSV export totals equivalence test across UTC-12..UTC+14 boundaries.'],
  applicability: L1_ARTIFACT.applicability,
  limitations: L1_ARTIFACT.limitations,
};

const L3_ARTIFACT: DistilledArtifact = {
  level: 'L3',
  capabilityKey: 'shared-scope-equivalence-check',
  kind: 'test_template',
  language: 'ruby',
  commandTemplate: 'bin/rails test test/integration/totals_equivalence_test.rb',
  templateBody: 'assert_equal dashboard_total(month, tz), csv_export_total(month, tz)',
  expectedExitCode: 0,
  deterministic: true,
  applicability: L1_ARTIFACT.applicability,
  limitations: L1_ARTIFACT.limitations,
};

function createStoreWithCandidate(store: LessonLifecycleStore, id = 'LES-001', artifact: DistilledArtifact = L1_ARTIFACT) {
  return store.createCandidate({
    id,
    enterpriseId: ENTERPRISE_ID,
    companyId: COMPANY_ID,
    authorId: 'agent.backend-engineer',
    sourceEpisodes: [
      {
        episodeId: '0193f3a0-0000-7000-8000-0000000000c1',
        version: 1,
        digest: 'sha256:6851cee02dec25b83b4c22e07f05a144d4abd0ba4ac78593cc694e1d0d838dae',
        workOrderId: 'WO-100',
      },
    ],
    sourceEpisodeWorkOrders: ['WO-100'],
    dataOrigin: 'production',
    artifact,
    createdAt: '2026-11-23T09:00:00Z',
  });
}

describe('VED L0-L3 & LessonLifecycleStore (M9)', () => {
  it('represents L0, L1, L2, and L3 distillation levels and preserves version history on upgrades', () => {
    expect(DISTILLATION_LEVELS).toEqual(['L0', 'L1', 'L2', 'L3']);
    const store = new LessonLifecycleStore();

    const l0 = createStoreWithCandidate(store, 'LES-DISTILL', L0_ARTIFACT);
    expect(l0.level).toBe('L0');
    expect(l0.version).toBe(1);

    const l1 = store.upgradeDistillationLevel('LES-DISTILL', {
      artifact: L1_ARTIFACT,
      actorId: 'agent.learning-architect',
      recordedAt: '2026-11-23T10:00:00Z',
      reason: 'distilled_verified_insight',
    });
    expect(l1.level).toBe('L1');
    expect(l1.version).toBe(2);

    const l2 = store.upgradeDistillationLevel('LES-DISTILL', {
      artifact: L2_ARTIFACT,
      actorId: 'agent.learning-architect',
      recordedAt: '2026-11-23T11:00:00Z',
      reason: 'distilled_procedural_checklist',
    });
    expect(l2.level).toBe('L2');
    expect(l2.version).toBe(3);

    const l3 = store.upgradeDistillationLevel('LES-DISTILL', {
      artifact: L3_ARTIFACT,
      actorId: 'agent.learning-architect',
      recordedAt: '2026-11-23T12:00:00Z',
      reason: 'distilled_executable_test_template',
    });
    expect(l3.level).toBe('L3');
    expect(l3.version).toBe(4);
    expect(store.getVersionHistory('LES-DISTILL').map((v) => v.level)).toEqual(['L0', 'L1', 'L2', 'L3']);
  });

  it('rejects candidate -> verified without independent held-out evaluation, self-verification, held-out leakage, or low pass rate', () => {
    const store = new LessonLifecycleStore({ defaultMinPassRate: 0.8 });
    createStoreWithCandidate(store, 'LES-STRICT');

    // 1. Direct candidate -> verified is strictly forbidden
    expect(store.canTransition('candidate', 'verified')).toBe(false);
    expect(() =>
      store.verifyLesson('LES-STRICT', {
        verifierId: 'agent.independent-qa',
        verifiedAt: '2026-11-23T10:00:00Z',
      }),
    ).toThrow(LessonLifecycleError);

    // 2. Self-evaluation (evaluatorId === authorId) is forbidden
    try {
      store.evaluateLesson('LES-STRICT', {
        evaluatorId: 'agent.backend-engineer',
        heldOutTaskIds: ['HO-1', 'HO-2'],
        passedTaskIds: ['HO-1', 'HO-2'],
        failedTaskIds: [],
        regressionTaskIds: [],
        evaluatedAt: '2026-11-23T10:00:00Z',
        evidenceRefs: ['EV-EVAL-1'],
        dataOrigin: 'production',
      });
      expect.unreachable('should reject self-evaluation');
    } catch (err) {
      expect((err as LessonLifecycleError).code).toBe('self_verification_forbidden');
    }

    // 3. Held-out task overlapping sourceEpisodeWorkOrders ('WO-100') is rejected
    try {
      store.evaluateLesson('LES-STRICT', {
        evaluatorId: 'agent.independent-eval',
        heldOutTaskIds: ['WO-100', 'HO-2'],
        passedTaskIds: ['WO-100', 'HO-2'],
        failedTaskIds: [],
        regressionTaskIds: [],
        evaluatedAt: '2026-11-23T10:00:00Z',
        evidenceRefs: ['EV-EVAL-2'],
        dataOrigin: 'production',
      });
      expect.unreachable('should reject held-out leakage');
    } catch (err) {
      expect((err as LessonLifecycleError).code).toBe('held_out_leakage');
    }

    // 4. Synthetic fixture evaluation is rejected
    try {
      store.evaluateLesson('LES-STRICT', {
        evaluatorId: 'agent.independent-eval',
        heldOutTaskIds: ['HO-1', 'HO-2'],
        passedTaskIds: ['HO-1', 'HO-2'],
        failedTaskIds: [],
        regressionTaskIds: [],
        evaluatedAt: '2026-11-23T10:00:00Z',
        evidenceRefs: ['EV-EVAL-3'],
        dataOrigin: 'synthetic_fixture',
      });
      expect.unreachable('should reject synthetic_fixture');
    } catch (err) {
      expect((err as LessonLifecycleError).code).toBe('synthetic_fixture_rejected');
    }

    // 5. Passing rate below threshold fails verifyLesson
    store.evaluateLesson('LES-STRICT', {
      evaluatorId: 'agent.independent-eval',
      heldOutTaskIds: ['HO-1', 'HO-2', 'HO-3', 'HO-4'],
      passedTaskIds: ['HO-1', 'HO-2'],
      failedTaskIds: ['HO-3', 'HO-4'],
      regressionTaskIds: [],
      evaluatedAt: '2026-11-23T10:00:00Z',
      evidenceRefs: ['EV-EVAL-4'],
      dataOrigin: 'production',
    });

    try {
      store.verifyLesson('LES-STRICT', {
        verifierId: 'agent.qa-lead',
        verifiedAt: '2026-11-23T10:05:00Z',
        minPassRate: 0.8,
      });
      expect.unreachable('should reject pass rate 0.5 < 0.8');
    } catch (err) {
      expect((err as LessonLifecycleError).code).toBe('pass_rate_below_threshold');
    }
  });

  it('produces a deterministic non-mutating Registry Promotion Proposal and auto-deprecates regressing lessons while preserving history', () => {
    const store = new LessonLifecycleStore({
      monitorMaxConsecutiveRegressions: 2,
      monitorMaxRegressionRate: 0.25,
      monitorMinObservationsForRateDeprecation: 3,
      autoDeprecateOnRegression: true,
    });

    createStoreWithCandidate(store, 'LES-PROMO', L3_ARTIFACT);

    store.evaluateLesson('LES-PROMO', {
      evaluatorId: 'agent.independent-eval',
      heldOutTaskIds: ['HO-1', 'HO-2', 'HO-3', 'HO-4', 'HO-5'],
      passedTaskIds: ['HO-1', 'HO-2', 'HO-3', 'HO-4', 'HO-5'],
      failedTaskIds: [],
      regressionTaskIds: [],
      evaluatedAt: '2026-11-24T09:00:00Z',
      evidenceRefs: ['artifact://eval/run-501.json'],
      dataOrigin: 'production',
    });

    const verified = store.verifyLesson('LES-PROMO', {
      verifierId: 'agent.qa-lead',
      verifiedAt: '2026-11-24T09:30:00Z',
    });
    expect(verified.status).toBe('verified');

    const proposal = store.promoteToRegistry('LES-PROMO', {
      targetKind: 'skill',
      targetKey: 'shared-scope-equivalence',
      currentRegistryVersion: '0.3.0',
      bump: 'minor',
      proposedBy: 'agent.standards-maintainer',
      proposedAt: '2026-11-24T10:00:00Z',
    });

    expect(proposal.schema).toBe('aeos.registry-promotion-proposal/v1');
    expect(proposal.mutatesRuntimeDirectly).toBe(false);
    expect(proposal.reviewStatus).toBe('pending_pr_review');
    expect(proposal.proposedRegistryVersion).toBe('0.4.0');
    expect(proposal.registryPatch.requiresPrReview).toBe(true);
    expect(proposal.registryPatch.requiresSnapshotRefresh).toBe(true);
    expect(proposal.registryPatch.snapshotCommand).toBe('pnpm --filter @aeos/standards snapshot');
    expect(proposal.provenance.authorId).toBe('agent.backend-engineer');
    expect(proposal.provenance.evaluatorId).toBe('agent.independent-eval');
    expect(proposal.provenance.verifierId).toBe('agent.qa-lead');
    expect(proposal.regressionTests.length).toBeGreaterThanOrEqual(1);
    expect(proposal.digest).toMatch(/^sha256:[0-9a-f]{64}$/);

    // Determinism: an identical independent store produces the exact same proposal digest
    const store2 = new LessonLifecycleStore();
    createStoreWithCandidate(store2, 'LES-PROMO', L3_ARTIFACT);
    store2.evaluateLesson('LES-PROMO', {
      evaluatorId: 'agent.independent-eval',
      heldOutTaskIds: ['HO-1', 'HO-2', 'HO-3', 'HO-4', 'HO-5'],
      passedTaskIds: ['HO-1', 'HO-2', 'HO-3', 'HO-4', 'HO-5'],
      failedTaskIds: [],
      regressionTaskIds: [],
      evaluatedAt: '2026-11-24T09:00:00Z',
      evidenceRefs: ['artifact://eval/run-501.json'],
      dataOrigin: 'production',
    });
    store2.verifyLesson('LES-PROMO', {
      verifierId: 'agent.qa-lead',
      verifiedAt: '2026-11-24T09:30:00Z',
    });
    const proposal2 = store2.promoteToRegistry('LES-PROMO', {
      targetKind: 'skill',
      targetKey: 'shared-scope-equivalence',
      currentRegistryVersion: '0.3.0',
      bump: 'minor',
      proposedBy: 'agent.standards-maintainer',
      proposedAt: '2026-11-24T10:00:00Z',
    });
    expect(proposal2.digest).toBe(proposal.digest);

    // Longitudinal monitoring: 1st clean run, then 2 consecutive regressions -> auto-deprecated!
    const m1 = store.recordMonitorOutcome('LES-PROMO', {
      taskId: 'PROD-1',
      regressed: false,
      costDelta: -1.2,
      observedAt: '2026-11-25T08:00:00Z',
    });
    expect(m1.lesson.status).toBe('monitored');
    expect(m1.autoDeprecated).toBe(false);

    const m2 = store.recordMonitorOutcome('LES-PROMO', {
      taskId: 'PROD-2',
      regressed: true,
      costDelta: 0.8,
      observedAt: '2026-11-25T09:00:00Z',
    });
    expect(m2.autoDeprecated).toBe(false);
    expect(m2.consecutiveRegressions).toBe(1);

    const m3 = store.recordMonitorOutcome('LES-PROMO', {
      taskId: 'PROD-3',
      regressed: true,
      costDelta: 1.5,
      observedAt: '2026-11-25T10:00:00Z',
    });
    expect(m3.flagged).toBe(true);
    expect(m3.autoDeprecated).toBe(true);
    expect(m3.lesson.status).toBe('deprecated');
    expect(m3.lesson.degradationFlagged).toBe(true);

    // Retire cleanly, preserving full immutable version history
    const retired = store.retireLesson('LES-PROMO', {
      actorId: 'agent.learning-architect',
      recordedAt: '2026-11-26T00:00:00Z',
      reason: 'Superseded by updated timezone-aware boundary check',
      supersededBy: 'LES-PROMO-V2',
    });
    expect(retired.status).toBe('retired');
    expect(retired.supersededBy).toBe('LES-PROMO-V2');

    const history = store.getVersionHistory('LES-PROMO');
    expect(history.map((h) => h.status)).toEqual([
      'candidate',
      'evaluated',
      'verified',
      'promoted',
      'monitored',
      'deprecated',
      'retired',
    ]);
    // Terminal retired state cannot transition further
    expect(store.canTransition('retired', 'verified')).toBe(false);
  });

  it('retains structured FailedApproachRecord negative experience with conditions and alternatives', () => {
    const store = new LessonLifecycleStore();
    const failed = store.recordFailedApproach({
      id: 'FAIL-001',
      enterpriseId: ENTERPRISE_ID,
      companyId: COMPANY_ID,
      sourceEpisodeId: '0193f3a0-0000-7000-8000-0000000000c1',
      sourceWorkOrderId: 'WO-100',
      dataOrigin: 'production',
      attempted: 'Switched MonthlyActivityQuery directly to inclusive local-midnight range without unifying export helper.',
      failureReason: 'Export omitted 3 activities recorded exactly at UTC midnight for UTC+7 accounts.',
      evidenceRefs: ['EV-5'],
      observedConditions: ['Account timezone offset != UTC', 'Separate export and dashboard range helpers'],
      couldApplyWhen: ['All timestamps and queries are strictly UTC with a single shared consumer'],
      alternativesFound: ['Single shared end-exclusive MonthRange helper verified by totals-equivalence test'],
      recordedAt: '2026-11-22T10:35:00Z',
    });

    expect(failed.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(failed.couldApplyWhen).toHaveLength(1);
    expect(failed.alternativesFound).toHaveLength(1);
    expect(store.listFailedApproaches({ enterpriseId: ENTERPRISE_ID })).toHaveLength(1);

    // Must reject failed approach without evidence
    expect(() =>
      store.recordFailedApproach({
        ...failed,
        id: 'FAIL-002',
        evidenceRefs: [],
      }),
    ).toThrow(LessonLifecycleError);
  });
});

describe('computeLearningEconomics (v3.0 §13.3 & §20.3)', () => {
  it('sums all 8 external cost categories, strictly excludes internal chargebacks, and computes held-out learningRoi', () => {
    const records: LearningEconomicsRecord[] = [
      // Non-held-out training/distillation overhead task
      {
        taskId: 'DEV-1',
        accepted: true,
        isHeldOut: false,
        dataOrigin: 'production',
        costs: {
          inference: 2,
          retrieval: 0.5,
          tool: 0.5,
          rework: 0,
          regression_remediation: 0,
          learning: 6,
          evaluation: 3,
          storage: 1,
          internal_chargeback: 500, // MUST be excluded!
        },
      },
      // Held-out task 1: baseline cost $20, with experience operational cost $8 -> $12 saved
      {
        taskId: 'HO-1',
        accepted: true,
        isHeldOut: true,
        dataOrigin: 'production',
        costs: {
          inference: 5,
          retrieval: 1,
          tool: 1,
          rework: 1,
          regression_remediation: 0,
          internal_chargeback: 250, // MUST be excluded!
        },
        baselineTotalCost: 20,
        baselineAccepted: true,
      },
      // Held-out task 2: baseline cost $22, with experience operational cost $9 -> $13 saved
      {
        taskId: 'HO-2',
        accepted: true,
        isHeldOut: true,
        dataOrigin: 'production',
        costs: {
          inference: 6,
          retrieval: 1,
          tool: 1,
          rework: 0,
          regression_remediation: 1,
          internal_chargeback: 250, // MUST be excluded!
        },
        baselineTotalCost: 22,
        baselineAccepted: true,
      },
      // Held-out task 3 (rejected): adds cost without incrementing acceptedDeliverableCount
      {
        taskId: 'HO-3',
        accepted: false,
        isHeldOut: true,
        dataOrigin: 'production',
        costs: {
          inference: 4,
          retrieval: 1,
          tool: 0,
          rework: 2,
          regression_remediation: 3,
        },
        baselineTotalCost: 10,
        baselineAccepted: false,
      },
      // Synthetic fixture record -> MUST be excluded!
      {
        taskId: 'SYNTH-1',
        accepted: true,
        isHeldOut: true,
        dataOrigin: 'synthetic_fixture',
        costs: { inference: 999 },
        baselineTotalCost: 9999,
      },
    ];

    const report = computeLearningEconomics(records);

    expect(report.excludedSyntheticCount).toBe(1);
    expect(report.excludedInternalChargebackTotal).toBe(1000);
    // Total external cost = (2+0.5+0.5+6+3+1) + (5+1+1+1) + (6+1+1+1) + (4+1+2+3) = 13 + 8 + 9 + 10 = 40
    expect(report.totalExternalCost).toBe(40);
    expect(report.acceptedDeliverableCount).toBe(3);
    expect(report.totalCostPerAcceptedDeliverable).toBeCloseTo(40 / 3, 5);

    // Learning investment = learning(6) + evaluation(3) + storage(1) = 10
    expect(report.totalLearningInvestment).toBe(10);
    // Held-out savings = (20-8) + (22-9) + (10-10) = 12 + 13 + 0 = 25
    expect(report.heldOutCostSavings).toBe(25);
    expect(report.netLearningBenefit).toBe(15);
    // ROI = 15 / 10 = 1.5
    expect(report.learningRoi).toBe(1.5);
  });

  it('honestly reports negative learningRoi when learning/evaluation investment exceeds held-out savings', () => {
    const report = computeLearningEconomics([
      {
        taskId: 'HO-NEG',
        accepted: true,
        isHeldOut: true,
        costs: {
          inference: 8,
          retrieval: 2,
          learning: 15,
          evaluation: 5,
          storage: 0,
        },
        baselineTotalCost: 12,
      },
    ]);
    // Investment = 20, savings = 12 - 10 = 2, net = -18, ROI = -18 / 20 = -0.9
    expect(report.totalLearningInvestment).toBe(20);
    expect(report.netLearningBenefit).toBe(-18);
    expect(report.learningRoi).toBe(-0.9);
  });
});
