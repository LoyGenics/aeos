import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_LESSON_TRANSITIONS,
  checkHeldOutEvaluation,
  checkLessonVerification,
  checkOutcomeObservation,
  checkRegistryPromotion,
  computeLearningEconomics,
  detectLessonContradictions,
  DISTILLATION_LEVELS,
  InMemoryLessonEvidence,
  LESSON_GATE_CONSTANTS,
  LessonLifecycleError,
  LessonLifecycleStore,
  lessonReviewDecision,
  monitorDecision,
  summarizeUsage,
  type ContradictionFacts,
  type DistilledArtifact,
  type ExperienceRefPin,
  type HeldOutEvaluationFacts,
  type LearningEconomicsRecord,
  type LessonGateProblem,
  type LessonRecommendation,
  type OutcomeObservationFacts,
  type PrincipalRef,
  type RegistryPromotionFacts,
  type UsageEntry,
  type VerificationFacts,
} from '../src/ved.ts';

const ENTERPRISE_ID = '0193f3a0-0000-7000-8000-0000000000aa';
const OTHER_ENTERPRISE_ID = '0193f3a0-0000-7000-8000-0000000000bb';
const COMPANY_ID = '0193f3a0-0000-7000-8000-000000000101';
const SKILL_DIGEST = `sha256:${'ab'.repeat(32)}`;
const SKILL_V2_DIGEST = `sha256:${'ac'.repeat(32)}`;

const L0_ARTIFACT: DistilledArtifact = {
  level: 'L0',
  episodeId: 'EP-SRC',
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

const RECOMMENDATION: LessonRecommendation = { action: 'require', subject: 'consumer-equivalence tests before editing shared scopes' };

const AUTHOR: PrincipalRef = { principalId: 'P-author', kind: 'ai', agentHandle: 'software.eng.backend-engineer' };
const EVALUATOR: PrincipalRef = { principalId: 'P-eval', kind: 'human' };
const VERIFIER: PrincipalRef = { principalId: 'P-reviewer', kind: 'human' };
const PROMOTER: PrincipalRef = { principalId: 'P-standards-owner', kind: 'human' };

interface CaseOptions {
  readonly workOrderId?: string;
  readonly enterpriseId?: string;
  readonly companyId?: string | null;
  readonly dataOrigin?: 'production' | 'research' | 'synthetic_fixture';
  readonly outcomeStatus?: 'accepted' | 'rejected';
  readonly verifiedBy?: string | null;
  readonly results?: readonly ('pass' | 'fail' | 'not_verified')[];
  readonly regressionCount?: number;
  readonly engineer?: string;
  readonly reviewer?: string;
  readonly recordedBy?: string;
  readonly pins?: readonly ExperienceRefPin[];
}

/** Records an episode with an engineer run and an independent QA run, the way core-api stores them. */
function recordEpisode(evidence: InMemoryLessonEvidence, id: string, options: CaseOptions = {}): string {
  const enterpriseId = options.enterpriseId ?? ENTERPRISE_ID;
  const companyId = options.companyId === undefined ? COMPANY_ID : options.companyId;
  const workOrderId = options.workOrderId ?? `WO-${id}`;
  const engineer = options.engineer ?? 'software.eng.engineer-2';
  const reviewer = options.reviewer ?? 'software.qa.qa-lead';
  evidence
    .addAgentRun({
      id: `${id}-eng`,
      enterpriseId,
      companyId: companyId ?? COMPANY_ID,
      workOrderId,
      agentHandle: engineer,
      status: 'completed',
      experienceRefs: options.pins ?? [],
      usage: [{ kind: 'cost', unit: 'USD', measurement: 'actual', amount: '0.4', phase: 'inference' }],
    })
    .addAgentRun({
      id: `${id}-qa`,
      enterpriseId,
      companyId: companyId ?? COMPANY_ID,
      workOrderId,
      agentHandle: reviewer,
      status: 'completed',
      experienceRefs: [],
      usage: [
        { kind: 'cost', unit: 'USD', measurement: 'actual', amount: '0.05', phase: 'validation' },
        { kind: 'input_tokens', unit: 'tokens', measurement: 'actual', amount: '900', phase: 'validation' },
      ],
    })
    .addEpisode({
      id,
      version: 1,
      digest: `sha256:${'e0'.repeat(32)}`,
      enterpriseId,
      companyId,
      workOrderId,
      dataOrigin: options.dataOrigin ?? 'production',
      outcomeStatus: options.outcomeStatus ?? 'accepted',
      verifiedBy: options.verifiedBy === undefined ? reviewer : options.verifiedBy,
      verificationResults: options.results ?? ['pass'],
      agents: [
        { handle: engineer, participation: 'author' },
        { handle: reviewer, participation: 'reviewer' },
      ],
      actorHandles: [engineer],
      executionIds: [`${id}-eng`, `${id}-qa`],
      // What the episode's applied_experience records: the engineer run received exactly its pins.
      appliedRefs: { [`${id}-eng`]: options.pins ?? [] },
      regressionCount: options.regressionCount ?? 0,
      recordedByPrincipalId: options.recordedBy ?? 'P-worker',
      usage: [{ kind: 'cost', unit: 'USD', measurement: 'estimated', amount: '0.01', phase: 'learning' }],
    });
  return id;
}

function newWorld() {
  const evidence = new InMemoryLessonEvidence();
  recordEpisode(evidence, 'EP-SRC', { workOrderId: 'WO-100', engineer: 'software.eng.backend-engineer', reviewer: 'software.qa.qa-engineer' });
  evidence
    .addRegistryVersion({ id: 'RIV-skill-1', enterpriseId: ENTERPRISE_ID, itemType: 'skill', key: 'shared-scope-equivalence', version: '0.1.0', digest: SKILL_DIGEST, itemRetired: false })
    .addRegistryVersion({ id: 'RIV-skill-2', enterpriseId: ENTERPRISE_ID, itemType: 'skill', key: 'shared-scope-equivalence', version: '0.2.0', digest: SKILL_V2_DIGEST, itemRetired: false })
    .addRegistryVersion({ id: 'RIV-foreign', enterpriseId: OTHER_ENTERPRISE_ID, itemType: 'skill', key: 'foreign-skill', version: '1.0.0', digest: SKILL_DIGEST, itemRetired: false });
  return { evidence, store: new LessonLifecycleStore(evidence) };
}

function createCandidate(store: LessonLifecycleStore, id = 'LES-001', artifact: DistilledArtifact = L1_ARTIFACT, recommendation: LessonRecommendation | null = RECOMMENDATION) {
  return store.createCandidate({
    id,
    enterpriseId: ENTERPRISE_ID,
    companyId: COMPANY_ID,
    author: AUTHOR,
    sourceEpisodeIds: ['EP-SRC'],
    artifact,
    recommendation,
    createdAt: '2026-11-23T09:00:00Z',
  });
}

function heldOut(evidence: InMemoryLessonEvidence, prefix: string, count: number, options: CaseOptions = {}): string[] {
  return Array.from({ length: count }, (_, i) => recordEpisode(evidence, `${prefix}-${i + 1}`, options));
}

function expectRejected(fn: () => unknown, code: string, problemCodes?: readonly string[]) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(LessonLifecycleError);
    const error = err as LessonLifecycleError;
    expect(error.code).toBe(code);
    if (problemCodes) expect([...new Set(error.problems.map((p) => p.code))].sort()).toEqual([...problemCodes].sort());
    return error;
  }
  expect.unreachable(`expected LessonLifecycleError ${code}`);
}

// ---------------------------------------------------------------------------
// Shared vectors: the same file drives Aeos::LessonGates in core-api.
// ---------------------------------------------------------------------------

interface Vectors {
  constants: {
    min_held_out_cases: number;
    min_pass_rate: { numerator: number; denominator: number };
    monitor_max_consecutive_regressions: number;
    monitor_max_regression_rate: { numerator: number; denominator: number };
    monitor_min_observations: number;
    registry_types_by_level: Record<string, string[]>;
    retrievable_statuses: string[];
    review_default_days: number;
    review_max_days: number;
  };
  allowed_transitions: Record<string, string[]>;
  held_out_evaluation: { name: string; facts: HeldOutEvaluationFacts; expected: { problems: string[]; outcome_problems: string[]; passed: boolean } }[];
  verification: { name: string; facts: VerificationFacts; expected: { problems: string[] } }[];
  registry_promotion: { name: string; facts: RegistryPromotionFacts; expected: { problems: string[] } }[];
  contradictions: { name: string; facts: ContradictionFacts; expected: { conflicting_ids: string[] } }[];
  outcome_observation: { name: string; facts: OutcomeObservationFacts; expected: { problems: string[] } }[];
  monitor_decision: { name: string; regressed: boolean[]; expected: unknown }[];
  usage_summary: { name: string; entries: UsageEntry[]; expected: unknown }[];
  review: { name: string; facts: { status: string; registry_ref: boolean; review_by: string | null; now: string }; expected: unknown }[];
}

const vectors = JSON.parse(readFileSync(new URL('../../contracts/test-vectors/lesson-gates.json', import.meta.url), 'utf8')) as Vectors;
const codes = (problems: readonly LessonGateProblem[]) => [...new Set(problems.map((p) => p.code))].sort();

describe('lesson gates match the shared Ruby/TypeScript vectors (ADR-0020)', () => {
  it('uses the same constants and transition table as core-api', () => {
    expect(LESSON_GATE_CONSTANTS.minHeldOutCases).toBe(vectors.constants.min_held_out_cases);
    expect(LESSON_GATE_CONSTANTS.minPassRate).toEqual(vectors.constants.min_pass_rate);
    expect(LESSON_GATE_CONSTANTS.monitorMaxConsecutiveRegressions).toBe(vectors.constants.monitor_max_consecutive_regressions);
    expect(LESSON_GATE_CONSTANTS.monitorMaxRegressionRate).toEqual(vectors.constants.monitor_max_regression_rate);
    expect(LESSON_GATE_CONSTANTS.monitorMinObservations).toBe(vectors.constants.monitor_min_observations);
    expect(LESSON_GATE_CONSTANTS.registryTypesByLevel).toEqual(vectors.constants.registry_types_by_level);
    expect([...LESSON_GATE_CONSTANTS.retrievableStatuses]).toEqual(vectors.constants.retrievable_statuses);
    expect(LESSON_GATE_CONSTANTS.reviewDefaultDays).toBe(vectors.constants.review_default_days);
    expect(LESSON_GATE_CONSTANTS.reviewMaxDays).toBe(vectors.constants.review_max_days);
    expect(ALLOWED_LESSON_TRANSITIONS).toEqual(vectors.allowed_transitions);
  });

  it.each(vectors.held_out_evaluation.map((v) => [v.name, v] as const))('held-out evaluation: %s', (_name, vector) => {
    const result = checkHeldOutEvaluation(vector.facts);
    expect(codes(result.problems)).toEqual(vector.expected.problems);
    expect(codes(result.outcome_problems)).toEqual(vector.expected.outcome_problems);
    expect(result.passed).toBe(vector.expected.passed);
  });

  it.each(vectors.verification.map((v) => [v.name, v] as const))('verification: %s', (_name, vector) => {
    expect(codes(checkLessonVerification(vector.facts))).toEqual(vector.expected.problems);
  });

  it.each(vectors.registry_promotion.map((v) => [v.name, v] as const))('registry promotion: %s', (_name, vector) => {
    expect(codes(checkRegistryPromotion(vector.facts))).toEqual(vector.expected.problems);
  });

  it.each(vectors.contradictions.map((v) => [v.name, v] as const))('contradictions: %s', (_name, vector) => {
    expect(detectLessonContradictions(vector.facts)).toEqual(vector.expected.conflicting_ids);
  });

  it.each(vectors.outcome_observation.map((v) => [v.name, v] as const))('outcome observation: %s', (_name, vector) => {
    expect(codes(checkOutcomeObservation(vector.facts))).toEqual(vector.expected.problems);
  });

  it.each(vectors.monitor_decision.map((v) => [v.name, v] as const))('monitor decision: %s', (_name, vector) => {
    expect(monitorDecision(vector.regressed)).toEqual(vector.expected);
  });

  it.each(vectors.usage_summary.map((v) => [v.name, v] as const))('usage summary: %s', (_name, vector) => {
    expect(summarizeUsage(vector.entries)).toEqual(vector.expected);
  });

  it.each(vectors.review.map((v) => [v.name, v] as const))('review date: %s', (_name, vector) => {
    expect(lessonReviewDecision(vector.facts)).toEqual(vector.expected);
  });
});

// ---------------------------------------------------------------------------
// LessonLifecycleStore resolves every id through the evidence resolver.
// ---------------------------------------------------------------------------

describe('VED L0-L3 & LessonLifecycleStore (M9, ADR-0020)', () => {
  it('represents L0-L3 and appends a version for every content change (revision, registry promotions)', () => {
    expect(DISTILLATION_LEVELS).toEqual(['L0', 'L1', 'L2', 'L3']);
    const { evidence, store } = newWorld();

    const l0 = createCandidate(store, 'LES-DISTILL', L0_ARTIFACT);
    expect(l0.level).toBe('L0');
    expect(l0.version).toBe(1);
    expect(l0.digest).toMatch(/^sha256:[0-9a-f]{64}$/);

    // An L0 trace is never verified as such.
    const raw = heldOut(evidence, 'EP-RAW', 2);
    store.evaluateLesson('LES-DISTILL', { evaluator: EVALUATOR, heldOutEpisodeIds: raw, evaluatedAt: '2026-11-23T09:30:00Z' });
    expectRejected(() => store.verifyLesson('LES-DISTILL', { verifier: VERIFIER, verifiedAt: '2026-11-23T09:40:00Z' }), 'invalid_transition', [
      'verification.raw_level',
    ]);

    const l1 = store.reviseLesson('LES-DISTILL', { artifact: L1_ARTIFACT, actor: AUTHOR, recordedAt: '2026-11-23T10:00:00Z', reason: 'distilled_verified_insight' });
    expect(l1.level).toBe('L1');
    expect(l1.version).toBe(2);
    expect(l1.status).toBe('candidate');
    expect(l1.digest).not.toBe(l0.digest);

    // L2/L3 content never arrives by revision: only through a released registry version.
    expectRejected(
      () => store.reviseLesson('LES-DISTILL', { artifact: L2_ARTIFACT, actor: AUTHOR, recordedAt: '2026-11-23T10:30:00Z', reason: 'skip registry' }),
      'registry_promotion_required',
    );

    // The evaluation of version 1 does not verify version 2.
    expectRejected(() => store.verifyLesson('LES-DISTILL', { verifier: VERIFIER, verifiedAt: '2026-11-23T10:40:00Z' }), 'missing_independent_evaluation');

    store.evaluateLesson('LES-DISTILL', { evaluator: EVALUATOR, heldOutEpisodeIds: heldOut(evidence, 'EP-DIS', 2), evaluatedAt: '2026-11-23T10:45:00Z' });
    store.verifyLesson('LES-DISTILL', { verifier: VERIFIER, verifiedAt: '2026-11-23T10:50:00Z' });

    const ref = { itemType: 'skill', key: 'shared-scope-equivalence', version: '0.1.0', digest: SKILL_DIGEST };
    const l2 = store.promoteToRegistry('LES-DISTILL', { registryRef: ref, artifact: L2_ARTIFACT, promoter: PROMOTER, promotedAt: '2026-11-23T11:00:00Z' });
    expect(l2.level).toBe('L2');
    expect(l2.version).toBe(3);
    expect(l2.status).toBe('promoted');
    expect(l2.registryVersion?.id).toBe('RIV-skill-1');

    const l3 = store.promoteToRegistry('LES-DISTILL', {
      registryRef: { ...ref, version: '0.2.0', digest: SKILL_V2_DIGEST },
      targetLevel: 'L3',
      artifact: L3_ARTIFACT,
      promoter: PROMOTER,
      promotedAt: '2026-11-23T12:00:00Z',
    });
    expect(l3.level).toBe('L3');
    expect(l3.version).toBe(4);
    expect(store.getVersions('LES-DISTILL').map((v) => v.level)).toEqual(['L0', 'L1', 'L2', 'L3']);
    expect(store.getVersions('LES-DISTILL').map((v) => v.changeKind)).toEqual(['created', 'revised', 'promoted', 'promoted']);
  });

  it('rejects candidate -> verified without independent held-out evaluation, self-verification, held-out leakage, synthetic data or a low pass rate', () => {
    const { evidence, store } = newWorld();
    createCandidate(store, 'LES-STRICT');

    // 1. Direct candidate -> verified is strictly forbidden
    expect(store.canTransition('candidate', 'verified')).toBe(false);
    expectRejected(() => store.verifyLesson('LES-STRICT', { verifier: VERIFIER, verifiedAt: '2026-11-23T10:00:00Z' }), 'missing_independent_evaluation');

    // 2. Self-evaluation by the author is forbidden
    const clean = heldOut(evidence, 'EP-HO', 2);
    expectRejected(
      () => store.evaluateLesson('LES-STRICT', { evaluator: AUTHOR, heldOutEpisodeIds: clean, evaluatedAt: '2026-11-23T10:00:00Z' }),
      'self_verification_forbidden',
      ['evaluator.is_author', 'evaluator.source_agent'],
    );

    // 3. A held-out episode from the source Work Order (WO-100) is leakage
    const sameWorkOrder = recordEpisode(evidence, 'EP-SAME-WO', { workOrderId: 'WO-100' });
    expectRejected(
      () => store.evaluateLesson('LES-STRICT', { evaluator: EVALUATOR, heldOutEpisodeIds: [sameWorkOrder, clean[1] as string], evaluatedAt: '2026-11-23T10:00:00Z' }),
      'held_out_leakage',
      ['evaluation.same_work_order'],
    );
    expectRejected(
      () => store.evaluateLesson('LES-STRICT', { evaluator: EVALUATOR, heldOutEpisodeIds: ['EP-SRC'], evaluatedAt: '2026-11-23T10:00:00Z' }),
      'held_out_leakage',
      ['evaluation.source_episode_reused', 'evaluation.same_work_order'],
    );

    // 4. Synthetic fixture evidence is rejected
    const synthetic = recordEpisode(evidence, 'EP-SYNTH', { dataOrigin: 'synthetic_fixture' });
    expectRejected(
      () => store.evaluateLesson('LES-STRICT', { evaluator: EVALUATOR, heldOutEpisodeIds: [synthetic], evaluatedAt: '2026-11-23T10:00:00Z' }),
      'synthetic_fixture_rejected',
      ['evaluation.synthetic_fixture'],
    );
    expect(store.getLesson('LES-STRICT')?.status).toBe('candidate');
    expect(store.getLesson('LES-STRICT')?.evaluations).toHaveLength(0);

    // 5. Two of four held-out cases pass: recorded as a failed evaluation, verification refused
    const mixed = [...heldOut(evidence, 'EP-PASS', 2), ...heldOut(evidence, 'EP-FAIL', 2, { outcomeStatus: 'rejected' })];
    const evaluated = store.evaluateLesson('LES-STRICT', { evaluator: EVALUATOR, heldOutEpisodeIds: mixed, evaluatedAt: '2026-11-23T10:00:00Z' });
    expect(evaluated.status).toBe('evaluated');
    expect(evaluated.evaluation?.passed).toBe(false);
    expect(evaluated.evaluation?.passRate).toBe(0.5);
    expectRejected(() => store.verifyLesson('LES-STRICT', { verifier: VERIFIER, verifiedAt: '2026-11-23T10:05:00Z' }), 'pass_rate_below_threshold');
  });

  it('drafts a deterministic non-mutating registry proposal, promotes only with a released registry version, and auto-deprecates regressing lessons while preserving history', () => {
    const { evidence, store } = newWorld();
    createCandidate(store, 'LES-PROMO', L3_ARTIFACT);
    const cases = heldOut(evidence, 'EP-P', 5);
    const evaluated = store.evaluateLesson('LES-PROMO', { evaluator: EVALUATOR, heldOutEpisodeIds: cases, evaluatedAt: '2026-11-24T09:00:00Z' });
    expect(evaluated.evaluation?.passed).toBe(true);
    // Learning cost comes from the verification runs and episode-level learning usage only.
    expect(evaluated.evaluation?.learningCost).toEqual([
      { kind: 'cost', unit: 'USD', measurement: 'actual', amount: '0.25', entries: 5 },
      { kind: 'cost', unit: 'USD', measurement: 'estimated', amount: '0.05', entries: 5 },
      { kind: 'input_tokens', unit: 'tokens', measurement: 'actual', amount: '4500', entries: 5 },
    ]);

    const verified = store.verifyLesson('LES-PROMO', { verifier: VERIFIER, verifiedAt: '2026-11-24T09:30:00Z' });
    expect(verified.status).toBe('verified');

    const proposal = store.draftRegistryPromotion('LES-PROMO', {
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
    expect(proposal.provenance.authorId).toBe('P-author');
    expect(proposal.provenance.evaluatorId).toBe('P-eval');
    expect(proposal.provenance.verifierId).toBe('P-reviewer');
    expect(proposal.regressionTests.length).toBeGreaterThanOrEqual(1);
    expect(proposal.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    // Drafting does not promote.
    expect(store.getLesson('LES-PROMO')?.status).toBe('verified');

    // Determinism: an identical independent store produces the exact same proposal digest
    const world2 = newWorld();
    createCandidate(world2.store, 'LES-PROMO', L3_ARTIFACT);
    world2.store.evaluateLesson('LES-PROMO', { evaluator: EVALUATOR, heldOutEpisodeIds: heldOut(world2.evidence, 'EP-P', 5), evaluatedAt: '2026-11-24T09:00:00Z' });
    world2.store.verifyLesson('LES-PROMO', { verifier: VERIFIER, verifiedAt: '2026-11-24T09:30:00Z' });
    const proposal2 = world2.store.draftRegistryPromotion('LES-PROMO', {
      targetKind: 'skill',
      targetKey: 'shared-scope-equivalence',
      currentRegistryVersion: '0.3.0',
      bump: 'minor',
      proposedBy: 'agent.standards-maintainer',
      proposedAt: '2026-11-24T10:00:00Z',
    });
    expect(proposal2.digest).toBe(proposal.digest);

    // Promotion needs the released registry version (digest-checked).
    const promoted = store.promoteToRegistry('LES-PROMO', {
      registryRef: { itemType: 'skill', key: 'shared-scope-equivalence', version: '0.1.0', digest: SKILL_DIGEST },
      promoter: PROMOTER,
      promotedAt: '2026-11-24T11:00:00Z',
    });
    expect(promoted.status).toBe('promoted');
    expect(promoted.version).toBe(2);

    const oldPin: ExperienceRefPin = { kind: 'lesson', id: 'LES-PROMO', version: verified.version, digest: verified.digest, disclosure_level: 'insight' };
    const late = recordEpisode(evidence, 'EP-PROD-LATE', { pins: [oldPin], regressionCount: 1 });
    const historic = store.recordMonitorOutcome('LES-PROMO', { agentRunId: `${late}-eng`, episodeId: late, observedAt: '2026-11-25T07:00:00Z', recordedBy: 'P-worker' });
    expect(historic.lesson.status).toBe('promoted');
    expect(historic.lesson.monitorOutcomes).toMatchObject([{ pinnedVersion: 1, regressed: true, action: 'none' }]);

    // Longitudinal monitoring from recorded runs that pinned this version.
    const pin: ExperienceRefPin = { kind: 'lesson', id: 'LES-PROMO', version: promoted.version, digest: promoted.digest, disclosure_level: 'insight' };
    const prod1 = recordEpisode(evidence, 'EP-PROD-1', { pins: [pin] });
    const prod2 = recordEpisode(evidence, 'EP-PROD-2', { pins: [pin], regressionCount: 1 });
    const prod3 = recordEpisode(evidence, 'EP-PROD-3', { pins: [pin], regressionCount: 2 });

    const m1 = store.recordMonitorOutcome('LES-PROMO', { agentRunId: `${prod1}-eng`, episodeId: prod1, observedAt: '2026-11-25T08:00:00Z', recordedBy: 'P-worker' });
    expect(m1.lesson.status).toBe('monitored');
    expect(m1.autoDeprecated).toBe(false);
    expect(m1.totalApplications).toBe(1);

    const m2 = store.recordMonitorOutcome('LES-PROMO', { agentRunId: `${prod2}-eng`, episodeId: prod2, observedAt: '2026-11-25T09:00:00Z', recordedBy: 'P-worker' });
    expect(m2.autoDeprecated).toBe(false);
    expect(m2.consecutiveRegressions).toBe(1);

    const m3 = store.recordMonitorOutcome('LES-PROMO', { agentRunId: `${prod3}-eng`, episodeId: prod3, observedAt: '2026-11-25T10:00:00Z', recordedBy: 'P-worker' });
    expect(m3.flagged).toBe(true);
    expect(m3.autoDeprecated).toBe(true);
    expect(m3.lesson.status).toBe('deprecated');
    expect(m3.lesson.degradationFlagged).toBe(true);
    expect(m3.lesson.monitorOutcomes.map((o) => [o.pinnedVersion, o.regressed])).toEqual([[1, true], [2, false], [2, true], [2, true]]);

    // Retire cleanly, preserving full immutable history
    const retired = store.retireLesson('LES-PROMO', {
      actorId: 'agent.learning-architect',
      recordedAt: '2026-11-26T00:00:00Z',
      reason: 'Superseded by updated timezone-aware boundary check',
      supersededBy: 'LES-PROMO-V2',
    });
    expect(retired.status).toBe('retired');
    expect(retired.supersededBy).toBe('LES-PROMO-V2');

    const history = store.getVersionHistory('LES-PROMO');
    expect(history.map((h) => h.status)).toEqual(['candidate', 'evaluated', 'verified', 'promoted', 'monitored', 'deprecated', 'retired']);
    expect(store.getVersions('LES-PROMO')).toHaveLength(2);
    // Terminal retired state cannot transition further
    expect(store.canTransition('retired', 'verified')).toBe(false);
  });

  it('retains structured FailedApproachRecord negative experience with conditions and alternatives', () => {
    const { store } = newWorld();
    const failed = store.recordFailedApproach({
      id: 'FAIL-001',
      enterpriseId: ENTERPRISE_ID,
      companyId: COMPANY_ID,
      sourceEpisodeId: 'EP-SRC',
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
    expect(() => store.recordFailedApproach({ ...failed, id: 'FAIL-002', evidenceRefs: [] })).toThrow(LessonLifecycleError);
  });
});

describe('adversarial lesson evidence (ADR-0020)', () => {
  it('rejects fabricated and foreign-tenant evidence ids and records nothing', () => {
    const { evidence, store } = newWorld();
    createCandidate(store, 'LES-ADV');
    expectRejected(
      () => store.evaluateLesson('LES-ADV', { evaluator: EVALUATOR, heldOutEpisodeIds: ['EP-DOES-NOT-EXIST'], evaluatedAt: '2026-11-24T09:00:00Z' }),
      'invalid_evidence',
      ['evaluation.case_not_found'],
    );
    const foreign = recordEpisode(evidence, 'EP-FOREIGN', { enterpriseId: OTHER_ENTERPRISE_ID });
    expectRejected(
      () => store.evaluateLesson('LES-ADV', { evaluator: EVALUATOR, heldOutEpisodeIds: [foreign], evaluatedAt: '2026-11-24T09:00:00Z' }),
      'invalid_evidence',
      ['evaluation.tenant_mismatch'],
    );
    expectRejected(
      () => store.evaluateLesson('LES-ADV', { evaluator: EVALUATOR, heldOutEpisodeIds: [], evaluatedAt: '2026-11-24T09:00:00Z' }),
      'missing_independent_evaluation',
      ['evaluation.no_cases'],
    );
    expect(() =>
      store.createCandidate({
        id: 'LES-FAKE-SOURCE',
        enterpriseId: ENTERPRISE_ID,
        companyId: COMPANY_ID,
        author: AUTHOR,
        sourceEpisodeIds: ['EP-FABRICATED'],
        artifact: L1_ARTIFACT,
        createdAt: '2026-11-24T09:00:00Z',
      }),
    ).toThrow(/not a recorded episode/);
    expect(store.getLesson('LES-ADV')?.evaluations).toHaveLength(0);
  });

  it('refuses evaluation by the source agent or a service judging its own episodes, and verification by the author or a non-person', () => {
    const { evidence, store } = newWorld();
    createCandidate(store, 'LES-IND');
    const cases = heldOut(evidence, 'EP-IND', 2);
    expectRejected(
      () =>
        store.evaluateLesson('LES-IND', {
          evaluator: { principalId: 'P-qa-agent', kind: 'ai', agentHandle: 'software.qa.qa-engineer' },
          heldOutEpisodeIds: cases,
          evaluatedAt: '2026-11-24T09:00:00Z',
        }),
      'self_verification_forbidden',
      ['evaluator.source_agent'],
    );
    expectRejected(
      () => store.evaluateLesson('LES-IND', { evaluator: { principalId: 'P-worker', kind: 'service' }, heldOutEpisodeIds: cases, evaluatedAt: '2026-11-24T09:00:00Z' }),
      'self_verification_forbidden',
      ['evaluator.service_own_output'],
    );
    // An independent AI evaluator may record the evaluation...
    store.evaluateLesson('LES-IND', {
      evaluator: { principalId: 'P-architect', kind: 'ai', agentHandle: 'software.arch.solution-architect' },
      heldOutEpisodeIds: cases,
      evaluatedAt: '2026-11-24T09:00:00Z',
    });
    // ...but only an independent person verifies.
    expectRejected(
      () => store.verifyLesson('LES-IND', { verifier: { principalId: 'P-architect', kind: 'ai', agentHandle: 'software.arch.solution-architect' }, verifiedAt: '2026-11-24T09:10:00Z' }),
      'human_required',
      ['verifier.not_human'],
    );
    expectRejected(
      () => store.verifyLesson('LES-IND', { verifier: { principalId: 'P-author', kind: 'human' }, verifiedAt: '2026-11-24T09:10:00Z' }),
      'self_verification_forbidden',
      ['verifier.is_author'],
    );
    expect(store.verifyLesson('LES-IND', { verifier: VERIFIER, verifiedAt: '2026-11-24T09:10:00Z' }).status).toBe('verified');
  });

  it('refuses promotion to L2 with a fake registry key, a digest-format-only claim or a foreign registry version', () => {
    const { evidence, store } = newWorld();
    createCandidate(store, 'LES-REG');
    store.evaluateLesson('LES-REG', { evaluator: EVALUATOR, heldOutEpisodeIds: heldOut(evidence, 'EP-REG', 2), evaluatedAt: '2026-11-24T09:00:00Z' });
    store.verifyLesson('LES-REG', { verifier: VERIFIER, verifiedAt: '2026-11-24T09:10:00Z' });
    const promote = (registryRef: { itemType: string; key: string; version: string; digest: string } | null) => () =>
      store.promoteToRegistry('LES-REG', { registryRef, artifact: L2_ARTIFACT, promoter: PROMOTER, promotedAt: '2026-11-24T10:00:00Z' });

    expectRejected(promote({ itemType: 'standard', key: 'STD-FAKE-999', version: '1.0.0', digest: SKILL_DIGEST }), 'registry_ref_invalid', [
      'promotion.registry_version_not_found',
    ]);
    expectRejected(promote({ itemType: 'skill', key: 'shared-scope-equivalence', version: '0.1.0', digest: `sha256:${'00'.repeat(32)}` }), 'registry_ref_invalid', [
      'promotion.registry_digest_mismatch',
    ]);
    expectRejected(promote({ itemType: 'skill', key: 'foreign-skill', version: '1.0.0', digest: SKILL_DIGEST }), 'registry_ref_invalid', [
      'promotion.registry_version_not_found',
    ]);
    expectRejected(promote(null), 'registry_ref_invalid', ['promotion.registry_ref_missing']);
    expectRejected(
      () =>
        store.promoteToRegistry('LES-REG', {
          registryRef: { itemType: 'skill', key: 'shared-scope-equivalence', version: '0.1.0', digest: SKILL_DIGEST },
          artifact: L2_ARTIFACT,
          promoter: { principalId: 'P-agent', kind: 'ai', agentHandle: 'software.arch.solution-architect' },
          promotedAt: '2026-11-24T10:00:00Z',
        }),
      'human_required',
      ['promoter.not_human'],
    );
    expect(store.getLesson('LES-REG')?.status).toBe('verified');
    expect(store.getVersions('LES-REG')).toHaveLength(1);
  });

  it('flags a contradicting lesson and blocks verification and promotion until a person resolves it', () => {
    const { evidence, store } = newWorld();
    createCandidate(store, 'LES-ACTIVE');
    store.evaluateLesson('LES-ACTIVE', { evaluator: EVALUATOR, heldOutEpisodeIds: heldOut(evidence, 'EP-ACT', 2), evaluatedAt: '2026-11-24T09:00:00Z' });
    store.verifyLesson('LES-ACTIVE', { verifier: VERIFIER, verifiedAt: '2026-11-24T09:10:00Z' });

    const contrary = createCandidate(store, 'LES-CONTRARY', L1_ARTIFACT, { action: 'avoid', subject: 'Consumer-equivalence tests before editing   shared scopes' });
    expect(contrary.openContradictionCount).toBe(1);
    expect(store.listContradictions('LES-CONTRARY')[0]).toMatchObject({ conflictingLessonId: 'LES-ACTIVE', status: 'open' });

    store.evaluateLesson('LES-CONTRARY', { evaluator: EVALUATOR, heldOutEpisodeIds: heldOut(evidence, 'EP-CON', 2), evaluatedAt: '2026-11-24T10:00:00Z' });
    expectRejected(() => store.verifyLesson('LES-CONTRARY', { verifier: VERIFIER, verifiedAt: '2026-11-24T10:10:00Z' }), 'contradiction_open', [
      'verification.contradiction_open',
    ]);
    // The active lesson cannot climb to L2 while the conflict is open either.
    expectRejected(
      () =>
        store.promoteToRegistry('LES-ACTIVE', {
          registryRef: { itemType: 'skill', key: 'shared-scope-equivalence', version: '0.1.0', digest: SKILL_DIGEST },
          artifact: L2_ARTIFACT,
          promoter: PROMOTER,
          promotedAt: '2026-11-24T10:20:00Z',
        }),
      'contradiction_open',
      ['promotion.contradiction_open'],
    );

    expectRejected(
      () => store.resolveContradiction('LES-CONTRARY', 'LES-ACTIVE', { actor: { principalId: 'P-agent', kind: 'ai' }, note: 'trust me', resolvedAt: '2026-11-24T10:30:00Z' }),
      'human_required',
    );
    expectRejected(() => store.resolveContradiction('LES-CONTRARY', 'LES-ACTIVE', { actor: VERIFIER, note: '  ', resolvedAt: '2026-11-24T10:30:00Z' }), 'invalid_evidence');
    store.resolveContradiction('LES-CONTRARY', 'LES-ACTIVE', {
      actor: VERIFIER,
      note: 'LES-CONTRARY applies only to read replicas; reviewed with the data owner.',
      resolvedAt: '2026-11-24T10:30:00Z',
    });
    expect(store.verifyLesson('LES-CONTRARY', { verifier: VERIFIER, verifiedAt: '2026-11-24T10:40:00Z' }).status).toBe('verified');
    expect(store.listContradictions('LES-CONTRARY')[0]).toMatchObject({ status: 'resolved', resolution: 'not_conflicting', resolvedBy: 'P-reviewer' });
  });

  it('rolls back a promotion as a new version and keeps every earlier version and event', () => {
    const { evidence, store } = newWorld();
    createCandidate(store, 'LES-ROLL');
    store.evaluateLesson('LES-ROLL', { evaluator: EVALUATOR, heldOutEpisodeIds: heldOut(evidence, 'EP-ROLL', 2), evaluatedAt: '2026-11-24T09:00:00Z' });
    const v1 = store.verifyLesson('LES-ROLL', { verifier: VERIFIER, verifiedAt: '2026-11-24T09:10:00Z' });
    const v2 = store.promoteToRegistry('LES-ROLL', {
      registryRef: { itemType: 'skill', key: 'shared-scope-equivalence', version: '0.1.0', digest: SKILL_DIGEST },
      artifact: L2_ARTIFACT,
      promoter: PROMOTER,
      promotedAt: '2026-11-24T10:00:00Z',
    });

    expectRejected(
      () => store.rollbackLesson('LES-ROLL', { toVersion: 1, actor: { principalId: 'P-agent', kind: 'ai' }, recordedAt: '2026-11-25T10:00:00Z', reason: 'agent rollback' }),
      'human_required',
    );
    expectRejected(() => store.rollbackLesson('LES-ROLL', { toVersion: 2, actor: VERIFIER, recordedAt: '2026-11-25T10:00:00Z', reason: 'not earlier' }), 'invalid_transition');

    const v3 = store.rollbackLesson('LES-ROLL', { toVersion: 1, actor: VERIFIER, recordedAt: '2026-11-25T10:00:00Z', reason: 'Skill 0.1.0 reverted in the registry' });
    expect(v3.version).toBe(3);
    expect(v3.level).toBe('L1');
    expect(v3.status).toBe('verified');
    expect(v3.registryVersion).toBeNull();
    expect(v3.artifact).toEqual(v1.artifact);
    expect(v3.digest).not.toBe(v2.digest);
    const versions = store.getVersions('LES-ROLL');
    expect(versions.map((v) => [v.version, v.level, v.changeKind, v.rolledBackToVersion])).toEqual([
      [1, 'L1', 'created', null],
      [2, 'L2', 'promoted', null],
      [3, 'L1', 'rolled_back', 1],
    ]);
    expect(store.getVersionHistory('LES-ROLL').map((h) => h.eventType)).toEqual(['created', 'transitioned', 'transitioned', 'promoted', 'rolled_back']);

    const retired = store.retireLesson('LES-ROLL', { actorId: 'P-reviewer', recordedAt: '2026-11-26T00:00:00Z', reason: 'obsolete' });
    expect(retired.versions).toHaveLength(3);
    expect(store.getVersionHistory('LES-ROLL').at(-1)?.status).toBe('retired');
    expectRejected(() => store.rollbackLesson('LES-ROLL', { toVersion: 1, actor: VERIFIER, recordedAt: '2026-11-26T01:00:00Z', reason: 'undo retire' }), 'invalid_transition');
  });

  it('refuses rollback and contradiction resolution by the lesson author (ADR-0020 §3, parity with core-api)', () => {
    const { evidence, store } = newWorld();
    const humanAuthor: PrincipalRef = { principalId: 'P-human-author', kind: 'human' };
    const create = (id: string, recommendation: LessonRecommendation) =>
      store.createCandidate({
        id,
        enterpriseId: ENTERPRISE_ID,
        companyId: COMPANY_ID,
        author: humanAuthor,
        sourceEpisodeIds: ['EP-SRC'],
        artifact: L1_ARTIFACT,
        recommendation,
        createdAt: '2026-11-23T09:00:00Z',
      });
    create('LES-OWN', RECOMMENDATION);
    store.evaluateLesson('LES-OWN', { evaluator: EVALUATOR, heldOutEpisodeIds: heldOut(evidence, 'EP-OWN', 2), evaluatedAt: '2026-11-24T09:00:00Z' });
    store.verifyLesson('LES-OWN', { verifier: VERIFIER, verifiedAt: '2026-11-24T09:10:00Z' });
    store.promoteToRegistry('LES-OWN', {
      registryRef: { itemType: 'skill', key: 'shared-scope-equivalence', version: '0.1.0', digest: SKILL_DIGEST },
      artifact: L2_ARTIFACT,
      promoter: PROMOTER,
      promotedAt: '2026-11-24T10:00:00Z',
    });
    expectRejected(
      () => store.rollbackLesson('LES-OWN', { toVersion: 1, actor: humanAuthor, recordedAt: '2026-11-25T10:00:00Z', reason: 'I prefer the earlier version' }),
      'self_verification_forbidden',
      ['rollback.is_author'],
    );
    expect(store.rollbackLesson('LES-OWN', { toVersion: 1, actor: VERIFIER, recordedAt: '2026-11-25T10:00:00Z', reason: 'Skill reverted' }).version).toBe(3);

    const contrary = create('LES-OWN-CONTRARY', { action: 'avoid', subject: RECOMMENDATION.subject });
    expect(contrary.openContradictionCount).toBe(1);
    expectRejected(
      () => store.resolveContradiction('LES-OWN-CONTRARY', 'LES-OWN', { actor: humanAuthor, note: 'Not really a conflict.', resolvedAt: '2026-11-25T11:00:00Z' }),
      'self_verification_forbidden',
      ['contradiction.is_author'],
    );
    expect(store.listContradictions('LES-OWN-CONTRARY')[0]).toMatchObject({ status: 'open' });
  });

  it('reads monitoring regressions from recorded episodes and refuses runs that did not pin the lesson', () => {
    const { evidence, store } = newWorld();
    createCandidate(store, 'LES-MON');
    store.evaluateLesson('LES-MON', { evaluator: EVALUATOR, heldOutEpisodeIds: heldOut(evidence, 'EP-MON', 2), evaluatedAt: '2026-11-24T09:00:00Z' });
    const lesson = store.verifyLesson('LES-MON', { verifier: VERIFIER, verifiedAt: '2026-11-24T09:10:00Z' });

    const unpinned = recordEpisode(evidence, 'EP-UNPINNED', { regressionCount: 1 });
    expectRejected(
      () => store.recordMonitorOutcome('LES-MON', { agentRunId: `${unpinned}-eng`, episodeId: unpinned, observedAt: '2026-11-25T08:00:00Z', recordedBy: 'P-worker' }),
      'invalid_evidence',
      ['outcome.lesson_not_applied'],
    );
    const forged = recordEpisode(evidence, 'EP-FORGED-PIN', {
      pins: [{ kind: 'lesson', id: 'LES-MON', version: lesson.version, digest: `sha256:${'ff'.repeat(32)}`, disclosure_level: 'insight' }],
    });
    expectRejected(
      () => store.recordMonitorOutcome('LES-MON', { agentRunId: `${forged}-eng`, episodeId: forged, observedAt: '2026-11-25T08:00:00Z', recordedBy: 'P-worker' }),
      'invalid_evidence',
      ['outcome.pin_mismatch'],
    );
    const pinned = recordEpisode(evidence, 'EP-PINNED', {
      pins: [{ kind: 'lesson', id: 'LES-MON', version: lesson.version, digest: lesson.digest, disclosure_level: 'insight' }],
    });
    expectRejected(
      () => store.recordMonitorOutcome('LES-MON', { agentRunId: `${pinned}-eng`, episodeId: unpinned, observedAt: '2026-11-25T08:00:00Z', recordedBy: 'P-worker' }),
      'invalid_evidence',
      ['outcome.episode_run_mismatch'],
    );
    const ok = store.recordMonitorOutcome('LES-MON', { agentRunId: `${pinned}-eng`, episodeId: pinned, observedAt: '2026-11-25T08:00:00Z', recordedBy: 'P-worker' });
    expect(ok.lesson.monitorOutcomes).toEqual([
      { agentRunId: 'EP-PINNED-eng', episodeId: 'EP-PINNED', pinnedVersion: 1, regressed: false, regressionCount: 0, observedAt: '2026-11-25T08:00:00Z', action: 'none' },
    ]);
    expectRejected(
      () => store.recordMonitorOutcome('LES-MON', { agentRunId: `${pinned}-eng`, episodeId: pinned, observedAt: '2026-11-25T09:00:00Z', recordedBy: 'P-worker' }),
      'invalid_evidence',
      ['outcome.duplicate'],
    );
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
