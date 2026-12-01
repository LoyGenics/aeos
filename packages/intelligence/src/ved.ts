import {
  consequenceClaimsConflict,
  digestOf,
  LESSON_REVIEW_DEFAULT_DAYS,
  LESSON_REVIEW_MAX_DAYS,
  lessonReviewDecision,
  type ConsequenceClaim,
} from '@aeos/contracts';
import type { DataOrigin } from './cee.ts';

// ---------------------------------------------------------------------------
// Distillation Levels L0-L3 (Constitution v3.0 §12.2)
// ---------------------------------------------------------------------------

export const DISTILLATION_LEVELS = ['L0', 'L1', 'L2', 'L3'] as const;
export type DistillationLevel = (typeof DISTILLATION_LEVELS)[number];

export interface RawEpisodeArtifact {
  readonly level: 'L0';
  readonly episodeId: string;
  readonly episodeVersion: number;
  readonly episodeDigest: string;
  readonly evidenceRefs: readonly string[];
  readonly traceSummary: string;
}

export interface VerifiedInsightArtifact {
  readonly level: 'L1';
  readonly statement: string;
  readonly mechanism: string;
  readonly supportingRelationIds: readonly string[];
  readonly applicability: LessonApplicability;
  readonly limitations: readonly string[];
}

export interface ProceduralIntelligenceArtifact {
  readonly level: 'L2';
  readonly title: string;
  readonly diagnosticChecklist: readonly string[];
  readonly decisionSteps: readonly string[];
  readonly preventionMethods: readonly string[];
  readonly regressionChecks: readonly string[];
  readonly applicability: LessonApplicability;
  readonly limitations: readonly string[];
}

export interface ExecutableCapabilityArtifact {
  readonly level: 'L3';
  readonly capabilityKey: string;
  readonly kind: 'test_template' | 'check_script' | 'deterministic_tool' | 'lint_rule';
  readonly language: string;
  readonly commandTemplate: string;
  readonly templateBody: string;
  readonly expectedExitCode: number;
  readonly deterministic: true;
  readonly applicability: LessonApplicability;
  readonly limitations: readonly string[];
}

export type DistilledArtifact =
  | RawEpisodeArtifact
  | VerifiedInsightArtifact
  | ProceduralIntelligenceArtifact
  | ExecutableCapabilityArtifact;

export interface LessonApplicability {
  readonly technologies: readonly { readonly name: string; readonly range?: string }[];
  readonly conditions: readonly string[];
  readonly notApplicableWhen: readonly string[];
}

// ---------------------------------------------------------------------------
// Lesson lifecycle (ADR-0012 §8, ADR-0020). Statuses describe the lesson's
// current version; content changes (revision, level promotion, rollback)
// append a new version instead of transitioning.
// ---------------------------------------------------------------------------

export const LESSON_STATUSES = [
  'candidate',
  'evaluated',
  'verified',
  'promoted',
  'monitored',
  'stale',
  'deprecated',
  'retired',
  'rejected',
] as const;

export type LessonStatus = (typeof LESSON_STATUSES)[number];

/** Identical to Aeos::LessonGates::ALLOWED_TRANSITIONS (shared test vector `allowed_transitions`). */
export const ALLOWED_LESSON_TRANSITIONS: Readonly<Record<LessonStatus, readonly LessonStatus[]>> = {
  candidate: ['evaluated', 'rejected', 'deprecated', 'retired'],
  evaluated: ['evaluated', 'verified', 'rejected', 'deprecated', 'retired'],
  verified: ['promoted', 'monitored', 'stale', 'deprecated', 'retired'],
  promoted: ['promoted', 'monitored', 'deprecated', 'retired'],
  monitored: ['promoted', 'stale', 'deprecated', 'retired'],
  // Past its review date (ADR-0031): re-verified through a fresh held-out evaluation, or retired.
  stale: ['evaluated', 'deprecated', 'retired'],
  deprecated: ['retired'],
  rejected: ['retired'],
  retired: [],
};

export const RETRIEVABLE_LESSON_STATUSES: readonly LessonStatus[] = ['verified', 'promoted', 'monitored'];
const PROMOTABLE_STATUSES: readonly string[] = ['verified', 'promoted', 'monitored'];
// A stale lesson still records outcomes of runs that pinned it before it went stale.
const MONITORABLE_STATUSES: readonly string[] = ['verified', 'promoted', 'monitored', 'stale', 'deprecated'];
const INACTIVE_STATUSES: readonly string[] = ['deprecated', 'retired', 'rejected'];

export const RECOMMENDATION_ACTIONS = ['prefer', 'require', 'avoid', 'forbid'] as const;
export type RecommendationAction = (typeof RECOMMENDATION_ACTIONS)[number];

export interface LessonRecommendation {
  readonly action: RecommendationAction;
  readonly subject: string;
}

/** Same values as Aeos::LessonGates (shared test vector `constants`). */
export const LESSON_GATE_CONSTANTS = {
  minHeldOutCases: 1,
  minPassRate: { numerator: 4, denominator: 5 },
  monitorMaxConsecutiveRegressions: 2,
  monitorMaxRegressionRate: { numerator: 1, denominator: 4 },
  monitorMinObservations: 3,
  registryTypesByLevel: { L2: ['standard', 'skill'], L3: ['skill', 'golden_path'] } as Readonly<Record<string, readonly string[]>>,
  retrievableStatuses: RETRIEVABLE_LESSON_STATUSES,
  reviewDefaultDays: LESSON_REVIEW_DEFAULT_DAYS,
  reviewMaxDays: LESSON_REVIEW_MAX_DAYS,
} as const;

/** Same rule as Aeos::LessonGates.review_decision (shared vector `review`, ADR-0031). */
export { lessonReviewDecision };

const DIGEST_FORMAT = /^sha256:[0-9a-f]{64}$/;
const CONFLICTING_ACTIONS = new Set(['avoid|prefer', 'forbid|prefer', 'avoid|require', 'forbid|require']);

// ---------------------------------------------------------------------------
// Gates. Inputs are "facts" built from persisted (or resolver-provided)
// records, in the snake_case wire format of
// packages/contracts/test-vectors/lesson-gates.json. Aeos::LessonGates in
// core-api implements the same rules; both are held to those vectors.
// ---------------------------------------------------------------------------

export interface LessonGateProblem {
  readonly code: string;
  readonly message: string;
}

const problem = (code: string, message: string): LessonGateProblem => ({ code, message });

export interface PrincipalFacts {
  readonly principal_id: string;
  readonly kind: 'human' | 'ai' | 'service' | string;
  readonly agent_handle?: string | null;
}

export interface HeldOutRunFacts {
  readonly id: string;
  readonly found: boolean;
  readonly status?: string | null;
  readonly agent_handle?: string | null;
  readonly work_order_id?: string | null;
}

export interface HeldOutCaseFacts {
  readonly ref: string;
  readonly found: boolean;
  readonly enterprise_id?: string | null;
  readonly company_id?: string | null;
  readonly data_origin?: string | null;
  readonly work_order_id?: string | null;
  readonly outcome_status?: string | null;
  readonly verified_by?: string | null;
  readonly verification_results?: readonly string[];
  readonly reviewer_handles?: readonly string[];
  readonly actor_handles?: readonly string[];
  readonly participant_handles?: readonly string[];
  readonly runs?: readonly HeldOutRunFacts[];
  readonly recorder_principal_id?: string | null;
  readonly regression_count?: number;
  readonly lesson_applied?: boolean;
}

export interface HeldOutEvaluationFacts {
  readonly lesson: {
    readonly enterprise_id: string;
    readonly company_id?: string | null;
    readonly data_origin: string;
    readonly author_principal_id?: string | null;
    readonly content_author_principal_ids?: readonly string[];
    readonly source_episode_ids?: readonly string[];
    readonly source_work_order_ids?: readonly string[];
    readonly source_agent_handles?: readonly string[];
    readonly source_recorder_principal_ids?: readonly string[];
  };
  readonly evaluator: PrincipalFacts;
  readonly cases?: readonly HeldOutCaseFacts[];
}

export interface HeldOutCaseResult {
  readonly ref: string;
  readonly work_order_id: string | null;
  readonly result: 'pass' | 'fail';
  readonly failure_codes: readonly string[];
  readonly regression_count: number;
  readonly lesson_applied: boolean;
}

export interface HeldOutEvaluationResult {
  /** Integrity problems: the evaluation is rejected and nothing is recorded. */
  readonly problems: readonly LessonGateProblem[];
  /** A real negative result: recorded as a failed evaluation. */
  readonly outcome_problems: readonly LessonGateProblem[];
  readonly cases: readonly HeldOutCaseResult[];
  readonly passed: boolean;
  readonly case_count: number;
  readonly passed_case_count: number;
  readonly regression_count: number;
  readonly applied_case_count: number;
}

export function lessonTransitionAllowed(from: string, to: string): boolean {
  return (ALLOWED_LESSON_TRANSITIONS[from as LessonStatus] ?? []).includes(to as LessonStatus);
}

export function checkHeldOutEvaluation(facts: HeldOutEvaluationFacts): HeldOutEvaluationResult {
  const { lesson, evaluator } = facts;
  const cases = facts.cases ?? [];
  const problems: LessonGateProblem[] = [];

  if (cases.length === 0) {
    problems.push(problem('evaluation.no_cases', 'a held-out evaluation must reference at least one recorded episode'));
  }
  if ((lesson.source_episode_ids ?? []).length === 0) {
    problems.push(problem('evaluation.no_source_episodes', 'a lesson not distilled from recorded episodes cannot show task separation'));
  }
  const counts = new Map<string, number>();
  for (const kase of cases) counts.set(kase.ref, (counts.get(kase.ref) ?? 0) + 1);
  for (const [ref, count] of counts) {
    if (count > 1) problems.push(problem('evaluation.duplicate_case', `held-out case ${ref} is listed more than once`));
  }

  const sourceEpisodes = new Set(lesson.source_episode_ids ?? []);
  const sourceWorkOrders = new Set(lesson.source_work_order_ids ?? []);
  const results: HeldOutCaseResult[] = [];

  for (const kase of cases) {
    const ref = kase.ref;
    if (!kase.found) {
      problems.push(problem('evaluation.case_not_found', `held-out case ${ref} is not a recorded episode of this enterprise`));
      continue;
    }
    if (kase.enterprise_id !== lesson.enterprise_id) {
      problems.push(problem('evaluation.tenant_mismatch', `held-out case ${ref} belongs to another enterprise`));
      continue;
    }
    if (lesson.company_id != null && kase.company_id !== lesson.company_id) {
      problems.push(problem('evaluation.company_mismatch', `held-out case ${ref} belongs to another company than the lesson`));
    }
    if (kase.data_origin === 'synthetic_fixture') {
      problems.push(problem('evaluation.synthetic_fixture', `held-out case ${ref} is a synthetic_fixture and can never be evaluation data`));
    } else if (kase.data_origin !== lesson.data_origin) {
      problems.push(
        problem('evaluation.data_origin_mixed', `held-out case ${ref} is ${String(kase.data_origin)} data but the lesson was distilled from ${lesson.data_origin} data`),
      );
    }
    if (sourceEpisodes.has(ref)) {
      problems.push(problem('evaluation.source_episode_reused', `held-out case ${ref} is one of the lesson's source episodes`));
    }
    if (kase.work_order_id == null) {
      problems.push(problem('evaluation.work_order_missing', `held-out case ${ref} has no Work Order, so task separation cannot be shown`));
    } else if (sourceWorkOrders.has(kase.work_order_id)) {
      problems.push(problem('evaluation.same_work_order', `held-out case ${ref} comes from the same Work Order as a source episode`));
    }
    const runs = kase.runs ?? [];
    if (runs.length === 0 || runs.some((run) => !run.found || (run.work_order_id ?? null) !== (kase.work_order_id ?? null))) {
      problems.push(problem('evaluation.run_missing', `held-out case ${ref} cites executions that are not recorded agent runs of its Work Order`));
    }
    results.push(evaluateCaseOutcome(kase, runs));
  }

  problems.push(...checkEvaluator(lesson, evaluator, cases.filter((kase) => kase.found)));

  const caseCount = cases.length;
  const passedCaseCount = results.filter((r) => r.result === 'pass').length;
  const regressionCount = results.reduce((sum, r) => sum + r.regression_count, 0);
  const outcomeProblems: LessonGateProblem[] = [];
  if (problems.length === 0) {
    const { numerator, denominator } = LESSON_GATE_CONSTANTS.minPassRate;
    if (caseCount < LESSON_GATE_CONSTANTS.minHeldOutCases || passedCaseCount * denominator < Math.max(caseCount, 1) * numerator) {
      outcomeProblems.push(
        problem(
          'evaluation.pass_rate_below_threshold',
          `${passedCaseCount} of ${caseCount} held-out cases passed independent verification (at least 4 of 5 required)`,
        ),
      );
    }
    if (regressionCount > 0) {
      outcomeProblems.push(problem('evaluation.regressions_observed', `${regressionCount} regression(s) were recorded in held-out cases`));
    }
  }

  return {
    problems,
    outcome_problems: outcomeProblems,
    cases: results,
    passed: problems.length === 0 && outcomeProblems.length === 0,
    case_count: caseCount,
    passed_case_count: passedCaseCount,
    regression_count: regressionCount,
    applied_case_count: results.filter((r) => r.lesson_applied).length,
  };
}

function evaluateCaseOutcome(kase: HeldOutCaseFacts, runs: readonly HeldOutRunFacts[]): HeldOutCaseResult {
  const failures: string[] = [];
  if (runs.some((run) => run.found && run.status !== 'completed')) failures.push('run_not_completed');
  if (!independentlyVerified(kase, runs)) failures.push('not_independently_verified');
  const regressions = kase.regression_count ?? 0;
  if (regressions > 0) failures.push('regressions_observed');
  return {
    ref: kase.ref,
    work_order_id: kase.work_order_id ?? null,
    result: failures.length === 0 ? 'pass' : 'fail',
    failure_codes: failures,
    regression_count: regressions,
    lesson_applied: kase.lesson_applied === true,
  };
}

function independentlyVerified(kase: HeldOutCaseFacts, runs: readonly HeldOutRunFacts[]): boolean {
  const verifier = kase.verified_by ?? null;
  const results = kase.verification_results ?? [];
  if (kase.outcome_status !== 'accepted') return false;
  if (verifier === null || results.length === 0 || results.some((r) => r !== 'pass')) return false;
  if (!(kase.reviewer_handles ?? []).includes(verifier)) return false;
  if ((kase.actor_handles ?? []).includes(verifier)) return false;
  return runs.some((run) => run.found && run.agent_handle === verifier && run.status === 'completed');
}

function lessonContentAuthor(
  lesson: { readonly author_principal_id?: string | null; readonly content_author_principal_ids?: readonly string[] },
  principalId: string | null | undefined,
): boolean {
  return typeof principalId === 'string' && (principalId === lesson.author_principal_id || lesson.content_author_principal_ids?.includes(principalId) === true);
}

function checkEvaluator(
  lesson: HeldOutEvaluationFacts['lesson'],
  evaluator: PrincipalFacts,
  foundCases: readonly HeldOutCaseFacts[],
): LessonGateProblem[] {
  const problems: LessonGateProblem[] = [];
  if (lesson.author_principal_id == null) {
    problems.push(problem('evaluator.author_unknown', 'the lesson has no recorded author, so independence cannot be shown'));
  } else if (lessonContentAuthor(lesson, evaluator.principal_id)) {
    problems.push(problem('evaluator.is_author', 'the lesson author cannot evaluate their own lesson'));
  }
  const handle = evaluator.agent_handle ?? null;
  if (handle !== null) {
    if ((lesson.source_agent_handles ?? []).includes(handle)) {
      problems.push(problem('evaluator.source_agent', `agent ${handle} produced a source episode of this lesson`));
    }
    if (foundCases.some((kase) => (kase.participant_handles ?? []).includes(handle))) {
      problems.push(problem('evaluator.held_out_participant', `agent ${handle} took part in a held-out case it would be judging`));
    }
  }
  if (evaluator.kind === 'service') {
    const recorded = [...(lesson.source_recorder_principal_ids ?? []), ...foundCases.map((kase) => kase.recorder_principal_id ?? null)];
    if (recorded.includes(evaluator.principal_id)) {
      problems.push(problem('evaluator.service_own_output', 'a service cannot evaluate a lesson using episodes it recorded itself'));
    }
  }
  return problems;
}

export interface VerificationFacts {
  readonly lesson: {
    readonly status: string;
    readonly distillation_level: string;
    readonly version: number;
    readonly author_principal_id?: string | null;
    readonly content_author_principal_ids?: readonly string[];
    readonly has_recommendation: boolean;
    readonly open_contradiction_count: number;
  };
  readonly verifier: PrincipalFacts;
  readonly evaluation?: { readonly lesson_version: number; readonly passed: boolean } | null;
}

export function checkLessonVerification(facts: VerificationFacts): LessonGateProblem[] {
  const { lesson, verifier } = facts;
  const evaluation = facts.evaluation ?? null;
  const problems: LessonGateProblem[] = [];
  if (lesson.status !== 'evaluated') {
    problems.push(problem('verification.invalid_status', `only an evaluated lesson can be verified (status is ${lesson.status})`));
  }
  if (lesson.distillation_level === 'L0') {
    problems.push(problem('verification.raw_level', 'an L0 raw lesson must be distilled into an L1 insight before it can be verified'));
  }
  if (evaluation === null || evaluation.lesson_version !== lesson.version) {
    problems.push(problem('verification.no_evaluation', 'no held-out evaluation is recorded for the current lesson version'));
  } else if (evaluation.passed !== true) {
    problems.push(problem('verification.evaluation_failed', 'the latest held-out evaluation of this version did not pass'));
  }
  if (!lesson.has_recommendation) {
    problems.push(problem('verification.recommendation_missing', 'a lesson needs a structured recommendation before it can be verified'));
  }
  if (lesson.open_contradiction_count > 0) {
    problems.push(problem('verification.contradiction_open', 'the lesson contradicts an active lesson; resolve the contradiction first'));
  }
  if (verifier.kind !== 'human') {
    problems.push(problem('verifier.not_human', 'only a person can verify a lesson (agents and services never approve)'));
  }
  if (lesson.author_principal_id == null) {
    problems.push(problem('verifier.author_unknown', 'the lesson has no recorded author, so independence cannot be shown'));
  } else if (lessonContentAuthor(lesson, verifier.principal_id)) {
    problems.push(problem('verifier.is_author', 'the lesson author cannot verify their own lesson'));
  }
  return problems;
}

export interface RegistryRefFacts {
  readonly item_type?: string | null;
  readonly key?: string | null;
  readonly version?: string | null;
  readonly digest?: string | null;
}

export interface RegistryPromotionFacts {
  readonly lesson: {
    readonly status: string;
    readonly distillation_level: string;
    readonly author_principal_id?: string | null;
    readonly content_author_principal_ids?: readonly string[];
    readonly open_contradiction_count: number;
    readonly registry_item_version_id?: string | null;
  };
  readonly promoter: PrincipalFacts;
  readonly target_level?: string | null;
  readonly registry_ref?: RegistryRefFacts | null;
  readonly resolved?: {
    readonly id: string;
    readonly item_type: string;
    readonly key: string;
    readonly version: string;
    readonly digest: string;
    readonly item_retired: boolean;
  } | null;
}

export function defaultTargetLevel(current: string): string {
  return current === 'L1' ? 'L2' : current;
}

function validTargetLevel(current: string, target: string): boolean {
  switch (current) {
    case 'L1':
      return target === 'L2';
    case 'L2':
      return target === 'L2' || target === 'L3';
    case 'L3':
      return target === 'L3';
    default:
      return false;
  }
}

export function checkRegistryPromotion(facts: RegistryPromotionFacts): LessonGateProblem[] {
  const { lesson, promoter } = facts;
  const current = lesson.distillation_level;
  const target = facts.target_level ?? defaultTargetLevel(current);
  const ref = facts.registry_ref ?? null;
  const resolved = facts.resolved ?? null;
  const problems: LessonGateProblem[] = [];

  if (!PROMOTABLE_STATUSES.includes(lesson.status)) {
    problems.push(problem('promotion.invalid_status', `only a verified, promoted or monitored lesson can be promoted (status is ${lesson.status})`));
  }
  if (!validTargetLevel(current, target)) {
    problems.push(problem('promotion.invalid_target_level', `a ${current} lesson cannot be promoted to ${JSON.stringify(target)} (L1→L2→L3, one level at a time)`));
  }
  const fields = ['item_type', 'key', 'version', 'digest'] as const;
  if (ref === null || fields.some((field) => !ref[field])) {
    problems.push(problem('promotion.registry_ref_missing', 'promotion to L2/L3 must reference a released registry version (item_type, key, version, digest)'));
  } else if (!DIGEST_FORMAT.test(String(ref.digest))) {
    problems.push(problem('promotion.registry_ref_invalid_digest', 'registry digest must be sha256:<64 hex>'));
  } else if (resolved === null) {
    problems.push(problem('promotion.registry_version_not_found', `${String(ref.item_type)} ${String(ref.key)}@${String(ref.version)} is not a released registry version of this enterprise`));
  } else if (resolved.digest !== ref.digest) {
    problems.push(problem('promotion.registry_digest_mismatch', `${String(ref.key)}@${String(ref.version)} has a different digest in the registry`));
  } else {
    if (resolved.item_retired) {
      problems.push(problem('promotion.registry_item_retired', `registry item ${String(ref.key)} is retired`));
    }
    const allowed = LESSON_GATE_CONSTANTS.registryTypesByLevel[target];
    if (allowed && !allowed.includes(resolved.item_type)) {
      problems.push(problem('promotion.registry_kind_mismatch', `${target} lessons are promoted into ${allowed.join(' or ')}, not ${resolved.item_type}`));
    }
    if (target === current && resolved.id === (lesson.registry_item_version_id ?? null)) {
      problems.push(problem('promotion.registry_version_unchanged', `the lesson is already linked to this registry version at ${current}`));
    }
  }
  if (lesson.open_contradiction_count > 0) {
    problems.push(problem('promotion.contradiction_open', 'the lesson contradicts an active lesson; resolve the contradiction first'));
  }
  if (promoter.kind !== 'human') {
    problems.push(problem('promoter.not_human', 'only a person can promote a lesson into the registry path'));
  }
  if (lessonContentAuthor(lesson, promoter.principal_id)) {
    problems.push(problem('promoter.is_author', 'the lesson author cannot promote their own lesson'));
  }
  return problems;
}

export interface ContradictionLessonFacts {
  readonly id: string;
  readonly status?: string;
  readonly enterprise_id: string;
  readonly company_id?: string | null;
  readonly data_origin: string;
  readonly technologies?: readonly (string | { readonly name: string; readonly range?: string })[];
  readonly recommendation?: { readonly action?: string; readonly subject?: string } | null;
  /** `applicability.consequence_chain` (ADR-0031). */
  readonly consequence_chain?: ConsequenceClaim | null;
}

export interface ContradictionFacts {
  readonly lesson: ContradictionLessonFacts;
  readonly others?: readonly ContradictionLessonFacts[];
}

function normalizedRecommendation(recommendation: ContradictionLessonFacts['recommendation']): { action: string; subject: string } | null {
  if (recommendation == null || typeof recommendation !== 'object') return null;
  const action = String(recommendation.action ?? '');
  const subject = String(recommendation.subject ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (subject === '' || !(RECOMMENDATION_ACTIONS as readonly string[]).includes(action)) return null;
  return { action, subject };
}

function normalizedTechnologies(list: ContradictionLessonFacts['technologies']): Set<string> {
  const out = new Set<string>();
  for (const entry of list ?? []) {
    const name = typeof entry === 'string' ? entry : entry.name;
    const normalized = String(name ?? '').trim().toLowerCase();
    if (normalized !== '') out.add(normalized);
  }
  return out;
}

/** An empty technology list means "applies everywhere", so it overlaps anything. */
function technologiesOverlap(left: ContradictionLessonFacts['technologies'], right: ContradictionLessonFacts['technologies']): boolean {
  const a = normalizedTechnologies(left);
  const b = normalizedTechnologies(right);
  if (a.size === 0 || b.size === 0) return true;
  for (const name of a) if (b.has(name)) return true;
  return false;
}

/**
 * Ids (sorted) of active lessons whose applicability overlaps and whose recommendation
 * conflicts, or whose consequence claim conflicts (same component and check, conflicting
 * observed effects; ADR-0031).
 */
export function detectLessonContradictions(facts: ContradictionFacts): string[] {
  const { lesson } = facts;
  const mine = normalizedRecommendation(lesson.recommendation);
  const myClaim = lesson.consequence_chain ?? null;
  if (mine === null && myClaim === null) return [];
  const ids: string[] = [];
  for (const other of facts.others ?? []) {
    if (other.id === lesson.id) continue;
    if (!(RETRIEVABLE_LESSON_STATUSES as readonly string[]).includes(other.status ?? '')) continue;
    if (other.enterprise_id !== lesson.enterprise_id || other.data_origin !== lesson.data_origin) continue;
    const lessonCompany = lesson.company_id ?? null;
    const otherCompany = other.company_id ?? null;
    if (lessonCompany !== null && otherCompany !== null && lessonCompany !== otherCompany) continue;
    if (!technologiesOverlap(lesson.technologies, other.technologies)) continue;
    const theirs = normalizedRecommendation(other.recommendation);
    const recommendationConflict =
      mine !== null && theirs !== null && theirs.subject === mine.subject && CONFLICTING_ACTIONS.has([mine.action, theirs.action].sort().join('|'));
    if (!recommendationConflict && !consequenceClaimsConflict(myClaim, other.consequence_chain ?? null)) continue;
    ids.push(other.id);
  }
  return ids.sort();
}

export interface ExperienceRefPin {
  readonly kind: 'episode' | 'lesson' | string;
  readonly id: string;
  readonly version: number;
  readonly digest: string;
  readonly disclosure_level?: string;
}

export interface OutcomeObservationFacts {
  readonly lesson: {
    readonly id: string;
    readonly status: string;
    readonly company_id?: string | null;
    readonly data_origin: string;
    readonly versions: readonly { readonly version: number; readonly digest: string }[];
  };
  readonly run?: {
    readonly id: string;
    readonly found: boolean;
    readonly status?: string | null;
    readonly company_id?: string | null;
    readonly experience_refs?: readonly ExperienceRefPin[];
  } | null;
  readonly episode?: {
    readonly found: boolean;
    readonly data_origin?: string | null;
    readonly execution_ids?: readonly string[];
    readonly regression_count?: number;
    /** Lesson refs the episode's `applied_experience` records per execution (ADR-0031). */
    readonly applied_refs?: Readonly<Record<string, readonly ExperienceRefPin[]>>;
  } | null;
  readonly already_recorded?: boolean;
}

export function checkOutcomeObservation(facts: OutcomeObservationFacts): LessonGateProblem[] {
  const { lesson } = facts;
  const run = facts.run ?? null;
  const episode = facts.episode ?? null;
  const problems: LessonGateProblem[] = [];
  if (!MONITORABLE_STATUSES.includes(lesson.status)) {
    problems.push(
      problem('outcome.lesson_not_monitorable', `outcomes are recorded only for verified, promoted, monitored or deprecated lessons (status is ${lesson.status})`),
    );
  }
  if (facts.already_recorded) problems.push(problem('outcome.duplicate', 'the outcome of this run is already recorded for the lesson'));

  if (run === null || !run.found) {
    problems.push(problem('outcome.run_not_found', 'the agent run is not recorded in this enterprise'));
  } else {
    if (run.status !== 'completed') problems.push(problem('outcome.run_not_completed', 'the agent run has not completed'));
    if (lesson.company_id != null && run.company_id !== lesson.company_id) {
      problems.push(problem('outcome.company_mismatch', 'the agent run belongs to another company than the lesson'));
    }
    const pins = (run.experience_refs ?? []).filter((ref) => ref.kind === 'lesson' && ref.id === lesson.id);
    if (pins.length === 0) {
      problems.push(problem('outcome.lesson_not_applied', "the run's execution metadata does not pin this lesson"));
    } else {
      const versions = new Map(lesson.versions.map((v) => [v.version, v.digest]));
      const validPins = pins.filter((pin) => versions.get(pin.version) === pin.digest);
      if (validPins.length === 0) {
        problems.push(problem('outcome.pin_mismatch', 'the run pinned a lesson version/digest that this lesson never had'));
      } else if (episode !== null && episode.found && (episode.execution_ids ?? []).includes(run.id)) {
        // The episode must say this exact version was supplied to the run (attribution, ADR-0031).
        const applied = (episode.applied_refs?.[run.id] ?? []).filter((ref) => ref.kind === 'lesson' && ref.id === lesson.id);
        if (!validPins.some((pin) => applied.some((ref) => ref.version === pin.version && ref.digest === pin.digest))) {
          problems.push(problem('outcome.applied_experience_mismatch', 'the episode does not record the pinned lesson version as applied to the run'));
        }
      }
    }
  }

  if (episode === null || !episode.found) {
    problems.push(problem('outcome.episode_not_found', 'the episode is not recorded in this enterprise'));
  } else {
    if (run !== null && run.found && !(episode.execution_ids ?? []).includes(run.id)) {
      problems.push(problem('outcome.episode_run_mismatch', 'the episode does not include the agent run'));
    }
    if (episode.data_origin === 'synthetic_fixture') {
      problems.push(problem('outcome.synthetic_fixture', 'synthetic_fixture episodes are never monitoring evidence'));
    } else if (episode.data_origin !== lesson.data_origin) {
      problems.push(problem('outcome.data_origin_mixed', `the episode is ${String(episode.data_origin)} data but the lesson is ${lesson.data_origin}`));
    }
  }
  return problems;
}

export interface MonitorDecision {
  readonly flagged: boolean;
  readonly reason: 'consecutive_regressions' | 'regression_rate' | null;
  readonly total: number;
  readonly regressions: number;
  readonly consecutive: number;
}

/** `regressed` is ordered oldest first; each entry is derived from a recorded episode. */
export function monitorDecision(regressed: readonly boolean[]): MonitorDecision {
  const total = regressed.length;
  const regressions = regressed.filter((r) => r === true).length;
  let consecutive = 0;
  for (let i = regressed.length - 1; i >= 0 && regressed[i] === true; i--) consecutive += 1;
  const { numerator, denominator } = LESSON_GATE_CONSTANTS.monitorMaxRegressionRate;
  let reason: MonitorDecision['reason'] = null;
  if (consecutive >= LESSON_GATE_CONSTANTS.monitorMaxConsecutiveRegressions) {
    reason = 'consecutive_regressions';
  } else if (total >= LESSON_GATE_CONSTANTS.monitorMinObservations && regressions * denominator > total * numerator) {
    reason = 'regression_rate';
  }
  return { flagged: reason !== null, reason, total, regressions, consecutive };
}

export interface UsageEntry {
  readonly kind: string;
  readonly unit: string;
  readonly measurement: string;
  readonly amount: string | null;
}

export interface UsageSummaryEntry extends UsageEntry {
  readonly entries: number;
}

function addDecimal(left: string, right: string): string {
  const [li = '0', lf = ''] = left.split('.');
  const [ri = '0', rf = ''] = right.split('.');
  const scale = Math.max(lf.length, rf.length);
  const sum = BigInt(li + lf.padEnd(scale, '0')) + BigInt(ri + rf.padEnd(scale, '0'));
  const digits = sum.toString().padStart(scale + 1, '0');
  const integer = digits.slice(0, digits.length - scale) || '0';
  const fraction = digits.slice(digits.length - scale).replace(/0+$/, '');
  return fraction ? `${integer}.${fraction}` : integer;
}

/** Sums usage per (kind, unit, measurement); unknown keeps a null amount, actual and estimated never mix. */
export function summarizeUsage(entries: readonly UsageEntry[]): UsageSummaryEntry[] {
  const groups = new Map<string, { kind: string; unit: string; measurement: string; amount: string | null; entries: number }>();
  for (const entry of entries) {
    const key = JSON.stringify([entry.kind, entry.unit, entry.measurement]);
    let group = groups.get(key);
    if (!group) {
      group = { kind: entry.kind, unit: entry.unit, measurement: entry.measurement, amount: null, entries: 0 };
      groups.set(key, group);
    }
    group.entries += 1;
    if (entry.measurement === 'unknown' || entry.amount === null) continue;
    group.amount = addDecimal(group.amount ?? '0', entry.amount);
  }
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...groups.values()].sort(
    (a, b) => compare(a.kind, b.kind) || compare(a.unit, b.unit) || compare(a.measurement, b.measurement),
  );
}

// ---------------------------------------------------------------------------
// Evidence resolution. The store never trusts claimed metadata: every id is
// resolved through a LessonEvidenceResolver (core-api resolves the same ids
// from PostgreSQL) and only the resolved records reach the gates.
// ---------------------------------------------------------------------------

export interface PrincipalRef {
  readonly principalId: string;
  readonly kind: 'human' | 'ai' | 'service';
  readonly agentHandle?: string | null;
}

export interface PhasedUsageEntry extends UsageEntry {
  readonly phase: string;
}

export interface EpisodeEvidenceRecord {
  readonly id: string;
  readonly version: number;
  readonly digest: string;
  readonly enterpriseId: string;
  readonly companyId: string | null;
  readonly workOrderId: string | null;
  readonly dataOrigin: DataOrigin;
  readonly outcomeStatus: 'accepted' | 'rejected' | 'abandoned' | 'partially_resolved';
  readonly verifiedBy: string | null;
  readonly verificationResults: readonly ('pass' | 'fail' | 'not_verified')[];
  readonly agents: readonly { readonly handle: string; readonly participation: 'author' | 'repairer' | 'reviewer' | 'advisor' }[];
  /** Handles of the actors of action/repair timeline steps. */
  readonly actorHandles: readonly string[];
  readonly executionIds: readonly string[];
  readonly regressionCount: number;
  /** Lesson refs of `applied_experience` per execution id (what the episode says each run received). */
  readonly appliedRefs?: Readonly<Record<string, readonly ExperienceRefPin[]>>;
  /** Principal that recorded the episode (core-api: the `experience.episode_recorded` audit actor). */
  readonly recordedByPrincipalId: string | null;
  /** Episode-level usage (validation, learning, storage). */
  readonly usage?: readonly PhasedUsageEntry[];
}

export interface AgentRunEvidenceRecord {
  readonly id: string;
  readonly enterpriseId: string;
  readonly companyId: string;
  readonly workOrderId: string;
  readonly agentHandle: string;
  readonly status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'timed_out' | 'blocked';
  /** `harness.experience_refs` of the run's finalized execution metadata. */
  readonly experienceRefs: readonly ExperienceRefPin[];
  readonly usage?: readonly PhasedUsageEntry[];
}

export interface RegistryVersionEvidenceRecord {
  readonly id: string;
  readonly enterpriseId: string;
  readonly itemType: 'standard' | 'skill' | 'golden_path';
  readonly key: string;
  readonly version: string;
  readonly digest: string;
  readonly itemRetired: boolean;
}

export interface LessonEvidenceResolver {
  findEpisode(id: string): EpisodeEvidenceRecord | undefined;
  findAgentRun(id: string): AgentRunEvidenceRecord | undefined;
  findRegistryVersion(itemType: string, key: string, version: string): RegistryVersionEvidenceRecord | undefined;
}

/** Map-backed resolver for the research harness and tests. */
export class InMemoryLessonEvidence implements LessonEvidenceResolver {
  private readonly episodes = new Map<string, EpisodeEvidenceRecord>();
  private readonly runs = new Map<string, AgentRunEvidenceRecord>();
  private readonly registry = new Map<string, RegistryVersionEvidenceRecord>();

  addEpisode(episode: EpisodeEvidenceRecord): this {
    this.episodes.set(episode.id, episode);
    return this;
  }

  addAgentRun(run: AgentRunEvidenceRecord): this {
    this.runs.set(run.id, run);
    return this;
  }

  addRegistryVersion(version: RegistryVersionEvidenceRecord): this {
    this.registry.set(JSON.stringify([version.itemType, version.key, version.version]), version);
    return this;
  }

  findEpisode(id: string): EpisodeEvidenceRecord | undefined {
    return this.episodes.get(id);
  }

  findAgentRun(id: string): AgentRunEvidenceRecord | undefined {
    return this.runs.get(id);
  }

  findRegistryVersion(itemType: string, key: string, version: string): RegistryVersionEvidenceRecord | undefined {
    return this.registry.get(JSON.stringify([itemType, key, version]));
  }
}

// ---------------------------------------------------------------------------
// Lesson store types
// ---------------------------------------------------------------------------

export type LessonLifecycleErrorCode =
  | 'not_found'
  | 'duplicate_id'
  | 'synthetic_fixture_rejected'
  | 'invalid_transition'
  | 'missing_independent_evaluation'
  | 'self_verification_forbidden'
  | 'held_out_leakage'
  | 'pass_rate_below_threshold'
  | 'regressions_in_evaluation'
  | 'invalid_evidence'
  | 'invalid_semver'
  | 'mixed_data_origin'
  | 'human_required'
  | 'contradiction_open'
  | 'registry_ref_invalid'
  | 'registry_promotion_required';

export class LessonLifecycleError extends Error {
  readonly code: LessonLifecycleErrorCode;
  /** Gate problems with the same codes core-api returns. */
  readonly problems: readonly LessonGateProblem[];

  constructor(code: LessonLifecycleErrorCode, message: string, problems: readonly LessonGateProblem[] = []) {
    super(message);
    this.name = 'LessonLifecycleError';
    this.code = code;
    this.problems = problems;
  }
}

function errorCodeFor(code: string): LessonLifecycleErrorCode {
  if (code.endsWith('.synthetic_fixture')) return 'synthetic_fixture_rejected';
  if (code === 'evaluation.same_work_order' || code === 'evaluation.source_episode_reused') return 'held_out_leakage';
  if (code === 'evaluation.no_cases' || code === 'verification.no_evaluation' || code === 'verification.invalid_status') {
    return 'missing_independent_evaluation';
  }
  if (code === 'evaluation.pass_rate_below_threshold') return 'pass_rate_below_threshold';
  if (code === 'evaluation.regressions_observed') return 'regressions_in_evaluation';
  if (code.endsWith('.not_human')) return 'human_required';
  if (code.startsWith('evaluator.') || code.startsWith('verifier.') || code === 'promoter.is_author') return 'self_verification_forbidden';
  if (code.endsWith('.contradiction_open')) return 'contradiction_open';
  if (code.startsWith('promotion.registry_')) return 'registry_ref_invalid';
  if (code.endsWith('.data_origin_mixed')) return 'mixed_data_origin';
  if (
    code === 'promotion.invalid_status' ||
    code === 'promotion.invalid_target_level' ||
    code === 'outcome.lesson_not_monitorable' ||
    code === 'verification.raw_level'
  ) {
    return 'invalid_transition';
  }
  return 'invalid_evidence';
}

function rejectWith(problems: readonly LessonGateProblem[], context: string): never {
  const first = problems[0];
  const code = first ? errorCodeFor(first.code) : 'invalid_evidence';
  throw new LessonLifecycleError(code, `${context}: ${problems.map((p) => p.code).join(', ')}`, problems);
}

export interface CreateCandidateLessonInput {
  readonly id: string;
  readonly enterpriseId: string;
  readonly companyId: string | null;
  readonly author: PrincipalRef;
  /** Recorded episodes the lesson was distilled from (resolved, never trusted). */
  readonly sourceEpisodeIds: readonly string[];
  readonly artifact: DistilledArtifact;
  readonly recommendation?: LessonRecommendation | null;
  readonly createdAt: string;
}

export interface LessonEvaluationInput {
  readonly evaluator: PrincipalRef;
  /** Recorded episodes from other Work Orders that serve as held-out cases. */
  readonly heldOutEpisodeIds: readonly string[];
  readonly evaluatedAt: string;
  readonly notes?: string;
}

export interface LessonEvaluationRecord {
  readonly lessonVersion: number;
  readonly lessonDigest: string;
  readonly evaluatorId: string;
  readonly evaluatorKind: PrincipalRef['kind'];
  readonly heldOutEpisodeIds: readonly string[];
  readonly cases: readonly HeldOutCaseResult[];
  readonly passed: boolean;
  /** Reporting only; the gate decides with integer arithmetic. */
  readonly passRate: number;
  readonly regressionCount: number;
  readonly appliedCaseCount: number;
  readonly outcomeProblems: readonly LessonGateProblem[];
  /** Usage of independent verification runs plus episode-level validation/learning usage. */
  readonly learningCost: readonly UsageSummaryEntry[];
  readonly dataOrigin: 'production' | 'research';
  readonly evaluatedAt: string;
  readonly notes: string | null;
  readonly digest: string;
}

export interface VerifyLessonInput {
  readonly verifier: PrincipalRef;
  readonly verifiedAt: string;
}

export interface RegistryRef {
  readonly itemType: string;
  readonly key: string;
  readonly version: string;
  readonly digest: string;
}

export interface PromoteToRegistryInput {
  readonly registryRef: RegistryRef | null;
  readonly targetLevel?: DistillationLevel;
  /** Required when the level changes; its level must equal the target level. */
  readonly artifact?: DistilledArtifact;
  readonly promoter: PrincipalRef;
  readonly promotedAt: string;
  readonly reason?: string;
}

export interface DraftRegistryPromotionOptions {
  readonly targetKind: 'standard' | 'skill';
  readonly targetKey: string;
  readonly currentRegistryVersion: string;
  readonly bump: 'patch' | 'minor';
  readonly proposedBy: string;
  readonly proposedAt: string;
  readonly targetFilePath?: string;
  readonly additionalRegressionTests?: readonly { readonly id: string; readonly description: string; readonly command: string }[];
}

export interface RegistryPromotionProposal {
  readonly schema: 'aeos.registry-promotion-proposal/v1';
  readonly proposalId: string;
  readonly lessonId: string;
  readonly lessonVersion: number;
  readonly lessonLevel: DistillationLevel;
  readonly lessonDigest: string;
  readonly targetKind: 'standard' | 'skill';
  readonly targetKey: string;
  readonly currentRegistryVersion: string;
  readonly proposedRegistryVersion: string;
  readonly registryPatch: {
    readonly operation: 'add_or_update';
    readonly targetFilePath: string;
    readonly requiresPrReview: true;
    readonly requiresSnapshotRefresh: true;
    readonly snapshotCommand: 'pnpm --filter @aeos/standards snapshot';
    readonly payload: Readonly<Record<string, unknown>>;
  };
  readonly provenance: {
    readonly authorId: string;
    readonly evaluatorId: string;
    readonly verifierId: string;
    readonly evaluationDigest: string;
    readonly sourceEpisodeIds: readonly string[];
    readonly sourceWorkOrders: readonly string[];
  };
  readonly regressionTests: readonly { readonly id: string; readonly description: string; readonly command: string }[];
  readonly reviewStatus: 'pending_pr_review';
  readonly mutatesRuntimeDirectly: false;
  readonly proposedBy: string;
  readonly proposedAt: string;
  readonly digest: string;
}

export interface MonitorOutcomeInput {
  readonly agentRunId: string;
  readonly episodeId: string;
  readonly observedAt: string;
  readonly recordedBy: string;
}

export interface MonitorOutcomeRecord {
  readonly agentRunId: string;
  readonly episodeId: string;
  readonly pinnedVersion: number;
  readonly regressed: boolean;
  readonly regressionCount: number;
  readonly observedAt: string;
  readonly action: 'none' | 'deprecated';
}

export interface MonitorUpdateResult {
  readonly lesson: LessonRecord;
  readonly totalApplications: number;
  readonly regressionCount: number;
  readonly regressionRate: number;
  readonly consecutiveRegressions: number;
  readonly autoDeprecated: boolean;
  readonly flagged: boolean;
}

export interface LessonVersionSnapshot {
  readonly version: number;
  readonly level: DistillationLevel;
  readonly artifact: DistilledArtifact;
  readonly recommendation: LessonRecommendation | null;
  readonly registryVersionId: string | null;
  readonly digest: string;
  readonly changeKind: 'created' | 'revised' | 'promoted' | 'rolled_back';
  readonly rolledBackToVersion: number | null;
  readonly supersedesVersion: number | null;
  readonly recordedAt: string;
  readonly actorId: string;
  readonly reason: string;
}

/** Lifecycle event: every status change and every appended version (never removed). */
export interface LessonHistoryEvent {
  readonly eventType: 'created' | 'transitioned' | 'revised' | 'promoted' | 'rolled_back';
  readonly fromStatus: LessonStatus | null;
  readonly status: LessonStatus;
  readonly version: number;
  readonly level: DistillationLevel;
  readonly recordedAt: string;
  readonly reason: string;
  readonly actorId: string;
  readonly digest: string;
}

export interface LessonContradiction {
  readonly lessonId: string;
  readonly conflictingLessonId: string;
  readonly lessonVersion: number;
  readonly status: 'open' | 'resolved';
  readonly resolution: 'not_conflicting' | 'superseded_by_revision' | 'counterpart_inactive' | null;
  readonly note: string | null;
  readonly detectedAt: string;
  readonly resolvedAt: string | null;
  readonly resolvedBy: string | null;
}

export interface LessonRecord {
  readonly id: string;
  readonly enterpriseId: string;
  readonly companyId: string | null;
  readonly author: PrincipalRef;
  readonly sourceEpisodeIds: readonly string[];
  readonly sourceWorkOrderIds: readonly string[];
  readonly dataOrigin: 'production' | 'research';
  readonly status: LessonStatus;
  readonly level: DistillationLevel;
  readonly version: number;
  readonly digest: string;
  readonly artifact: DistilledArtifact;
  readonly recommendation: LessonRecommendation | null;
  readonly evaluation: LessonEvaluationRecord | null;
  readonly evaluations: readonly LessonEvaluationRecord[];
  readonly verifiedBy: string | null;
  readonly registryVersion: RegistryVersionEvidenceRecord | null;
  readonly promotionProposal: RegistryPromotionProposal | null;
  readonly monitorOutcomes: readonly MonitorOutcomeRecord[];
  readonly degradationFlagged: boolean;
  readonly degradationReason: string | null;
  readonly supersededBy: string | null;
  readonly openContradictionCount: number;
  readonly versions: readonly LessonVersionSnapshot[];
  readonly history: readonly LessonHistoryEvent[];
}

export interface FailedApproachInput {
  readonly id: string;
  readonly enterpriseId: string;
  readonly companyId: string | null;
  readonly sourceEpisodeId: string;
  readonly sourceWorkOrderId: string | null;
  readonly dataOrigin: DataOrigin;
  readonly attempted: string;
  readonly failureReason: string;
  readonly evidenceRefs: readonly string[];
  readonly observedConditions: readonly string[];
  readonly couldApplyWhen: readonly string[];
  readonly alternativesFound: readonly string[];
  readonly recordedAt: string;
}

export interface FailedApproachRecord {
  readonly id: string;
  readonly enterpriseId: string;
  readonly companyId: string | null;
  readonly sourceEpisodeId: string;
  readonly sourceWorkOrderId: string | null;
  readonly dataOrigin: Exclude<DataOrigin, 'synthetic_fixture'>;
  readonly attempted: string;
  readonly failureReason: string;
  readonly evidenceRefs: readonly string[];
  readonly observedConditions: readonly string[];
  readonly couldApplyWhen: readonly string[];
  readonly alternativesFound: readonly string[];
  readonly recordedAt: string;
  readonly digest: string;
}

// ---------------------------------------------------------------------------
// Helpers for canonical JSON sealing without floating-point values
// ---------------------------------------------------------------------------

function normalizeDecimalString(value: number, maxDecimals = 6): string {
  if (!Number.isFinite(value)) throw new RangeError(`Non-finite numeric value: ${value}`);
  if (Object.is(value, -0) || value === 0) return '0';
  const negative = value < 0;
  const fixed = Math.abs(value).toFixed(maxDecimals);
  const trimmed = fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
  return negative && trimmed !== '0' ? `-${trimmed}` : trimmed;
}

function toCanonicalValue(value: unknown): unknown {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) ? value : normalizeDecimalString(value);
  }
  if (Array.isArray(value)) return value.map((item) => toCanonicalValue(item));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = toCanonicalValue(v);
    }
    return out;
  }
  throw new TypeError(`Unsupported value type for canonical sealing: ${typeof value}`);
}

function canonicalSeal(value: unknown): string {
  return digestOf(toCanonicalValue(value));
}

function bumpSemver(version: string, bump: 'patch' | 'minor'): string {
  const match = version.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!match?.[1] || !match[2] || !match[3]) {
    throw new LessonLifecycleError('invalid_semver', `Invalid semver "${version}"`);
  }
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = Number.parseInt(match[3], 10);
  return bump === 'minor' ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}

const principalFacts = (principal: PrincipalRef): PrincipalFacts => ({
  principal_id: principal.principalId,
  kind: principal.kind,
  agent_handle: principal.agentHandle ?? null,
});

const technologiesOf = (artifact: DistilledArtifact): readonly { readonly name: string }[] =>
  artifact.level === 'L0' ? [] : artifact.applicability.technologies;

interface MutableLesson {
  id: string;
  enterpriseId: string;
  companyId: string | null;
  author: PrincipalRef;
  sourceEpisodeIds: string[];
  sourceWorkOrderIds: string[];
  sourceAgentHandles: string[];
  sourceRecorderPrincipalIds: string[];
  dataOrigin: 'production' | 'research';
  status: LessonStatus;
  level: DistillationLevel;
  version: number;
  digest: string;
  artifact: DistilledArtifact;
  recommendation: LessonRecommendation | null;
  evaluations: LessonEvaluationRecord[];
  verifiedBy: string | null;
  registryVersion: RegistryVersionEvidenceRecord | null;
  promotionProposal: RegistryPromotionProposal | null;
  monitorOutcomes: MonitorOutcomeRecord[];
  degradationFlagged: boolean;
  degradationReason: string | null;
  supersededBy: string | null;
  versions: LessonVersionSnapshot[];
  history: LessonHistoryEvent[];
}

export class LessonLifecycleStore {
  private readonly lessons = new Map<string, MutableLesson>();
  private readonly contradictions: LessonContradiction[] = [];
  private readonly failedApproaches = new Map<string, FailedApproachRecord>();
  private readonly registrySnapshots = new Map<string, RegistryVersionEvidenceRecord>();
  private readonly evidenceResolver: LessonEvidenceResolver;

  /** Every id the store is given is resolved through `evidenceResolver`; claimed metadata is never trusted. */
  constructor(evidenceResolver: LessonEvidenceResolver) {
    this.evidenceResolver = evidenceResolver;
  }

  // -------------------------------------------------------------- creation

  createCandidate(input: CreateCandidateLessonInput): LessonRecord {
    if (this.lessons.has(input.id)) {
      throw new LessonLifecycleError('duplicate_id', `Lesson ${input.id} already exists`);
    }
    const sourceIds = [...new Set(input.sourceEpisodeIds)];
    if (sourceIds.length === 0) {
      throw new LessonLifecycleError('invalid_evidence', `Lesson ${input.id} must reference at least one recorded source episode`);
    }
    const sources = sourceIds.map((id) => {
      const episode = this.evidenceResolver.findEpisode(id);
      if (!episode || episode.enterpriseId !== input.enterpriseId) {
        throw new LessonLifecycleError('invalid_evidence', `Source episode ${id} is not a recorded episode of enterprise ${input.enterpriseId}`);
      }
      if (episode.dataOrigin === 'synthetic_fixture') {
        throw new LessonLifecycleError('synthetic_fixture_rejected', `Lesson ${input.id} cannot be distilled from synthetic_fixture episode ${id}`);
      }
      if (input.companyId !== null && episode.companyId !== input.companyId) {
        throw new LessonLifecycleError('invalid_evidence', `Source episode ${id} belongs to another company than lesson ${input.id}`);
      }
      return episode;
    });
    const origins = new Set(sources.map((s) => s.dataOrigin));
    if (origins.size !== 1) {
      throw new LessonLifecycleError('mixed_data_origin', `Lesson ${input.id} mixes production and research source episodes`);
    }
    const dataOrigin = [...origins][0] as 'production' | 'research';

    const lesson: MutableLesson = {
      id: input.id,
      enterpriseId: input.enterpriseId,
      companyId: input.companyId,
      author: input.author,
      sourceEpisodeIds: sourceIds.sort(),
      sourceWorkOrderIds: [...new Set(sources.map((s) => s.workOrderId).filter((id): id is string => id !== null))].sort(),
      sourceAgentHandles: [...new Set(sources.flatMap((s) => s.agents.map((a) => a.handle)))].sort(),
      sourceRecorderPrincipalIds: [...new Set(sources.map((s) => s.recordedByPrincipalId).filter((id): id is string => id !== null))].sort(),
      dataOrigin,
      status: 'candidate',
      level: input.artifact.level,
      version: 0,
      digest: '',
      artifact: input.artifact,
      recommendation: input.recommendation ?? null,
      evaluations: [],
      verifiedBy: null,
      registryVersion: null,
      promotionProposal: null,
      monitorOutcomes: [],
      degradationFlagged: false,
      degradationReason: null,
      supersededBy: null,
      versions: [],
      history: [],
    };
    this.lessons.set(input.id, lesson);
    this.appendVersion(lesson, {
      changeKind: 'created',
      artifact: input.artifact,
      recommendation: lesson.recommendation,
      registryVersion: null,
      status: 'candidate',
      actorId: input.author.principalId,
      recordedAt: input.createdAt,
      reason: 'initial_candidate_distillation',
    });
    this.detectContradictions(lesson, input.createdAt);
    return this.freezeLesson(lesson);
  }

  /**
   * Appends a new content version at L0 or L1 (e.g. distilling an L0 trace into
   * an L1 insight). The new version starts over as `candidate`: an evaluation of
   * an earlier version never verifies new content. L2/L3 content only arrives
   * through promoteToRegistry.
   */
  reviseLesson(
    lessonId: string,
    input: {
      readonly artifact: DistilledArtifact;
      readonly recommendation?: LessonRecommendation | null;
      readonly actor: PrincipalRef;
      readonly recordedAt: string;
      readonly reason: string;
    },
  ): LessonRecord {
    const lesson = this.mustGet(lessonId);
    if (lesson.status === 'retired') {
      throw new LessonLifecycleError('invalid_transition', `Cannot revise retired lesson ${lessonId}`);
    }
    if (input.artifact.level === 'L2' || input.artifact.level === 'L3' || lesson.level === 'L2' || lesson.level === 'L3') {
      throw new LessonLifecycleError(
        'registry_promotion_required',
        `L2/L3 lesson content changes only through a released registry version (lesson ${lessonId})`,
      );
    }
    if (DISTILLATION_LEVELS.indexOf(input.artifact.level) < DISTILLATION_LEVELS.indexOf(lesson.level)) {
      throw new LessonLifecycleError('invalid_transition', `Cannot downgrade lesson ${lessonId} from ${lesson.level} to ${input.artifact.level}`);
    }
    this.resolveContradictionsOf(lesson, 'superseded_by_revision', input.recordedAt, input.actor.principalId, true);
    lesson.verifiedBy = null;
    this.appendVersion(lesson, {
      changeKind: 'revised',
      artifact: input.artifact,
      recommendation: input.recommendation === undefined ? lesson.recommendation : input.recommendation,
      registryVersion: null,
      status: 'candidate',
      actorId: input.actor.principalId,
      recordedAt: input.recordedAt,
      reason: input.reason,
    });
    this.detectContradictions(lesson, input.recordedAt);
    return this.freezeLesson(lesson);
  }

  // ------------------------------------------------------------ evaluation

  /**
   * Records an independent held-out evaluation of the current version. Integrity
   * problems (fabricated or foreign ids, synthetic or mixed-origin data, cases
   * from the lesson's own Work Orders, a non-independent evaluator) reject the
   * evaluation; real negative results are recorded as a failed evaluation.
   */
  evaluateLesson(lessonId: string, input: LessonEvaluationInput): LessonRecord {
    const lesson = this.mustGet(lessonId);
    this.assertTransition(lesson, 'evaluated');

    const caseFacts: HeldOutCaseFacts[] = input.heldOutEpisodeIds.map((ref) => this.heldOutCaseFacts(lesson, ref));
    const result = checkHeldOutEvaluation({
      lesson: {
        enterprise_id: lesson.enterpriseId,
        company_id: lesson.companyId,
        data_origin: lesson.dataOrigin,
        author_principal_id: lesson.author.principalId,
        content_author_principal_ids: this.contentAuthorIds(lesson),
        source_episode_ids: lesson.sourceEpisodeIds,
        source_work_order_ids: lesson.sourceWorkOrderIds,
        source_agent_handles: lesson.sourceAgentHandles,
        source_recorder_principal_ids: lesson.sourceRecorderPrincipalIds,
      },
      evaluator: principalFacts(input.evaluator),
      cases: caseFacts,
    });
    if (result.problems.length > 0) rejectWith(result.problems, `Held-out evaluation of lesson ${lessonId} rejected`);

    const learningCost = summarizeUsage(
      result.cases.flatMap((kase) => {
        const episode = this.evidenceResolver.findEpisode(kase.ref);
        if (!episode) return [];
        const episodeUsage = (episode.usage ?? []).filter((u) => u.phase === 'validation' || u.phase === 'learning');
        const verifierUsage = episode.executionIds
          .map((id) => this.evidenceResolver.findAgentRun(id))
          .filter((run): run is AgentRunEvidenceRecord => run !== undefined && run.agentHandle === episode.verifiedBy)
          .flatMap((run) => run.usage ?? []);
        return [...episodeUsage, ...verifierUsage];
      }),
    );

    const recordBody = {
      lessonVersion: lesson.version,
      lessonDigest: lesson.digest,
      evaluatorId: input.evaluator.principalId,
      evaluatorKind: input.evaluator.kind,
      heldOutEpisodeIds: [...input.heldOutEpisodeIds],
      cases: result.cases,
      passed: result.passed,
      passRate: result.case_count === 0 ? 0 : Number((result.passed_case_count / result.case_count).toFixed(6)),
      regressionCount: result.regression_count,
      appliedCaseCount: result.applied_case_count,
      outcomeProblems: result.outcome_problems,
      learningCost,
      dataOrigin: lesson.dataOrigin,
      evaluatedAt: input.evaluatedAt,
      notes: input.notes ?? null,
    };
    lesson.evaluations.push({ ...recordBody, digest: canonicalSeal({ lessonId, ...recordBody }) });
    this.commitTransition(
      lesson,
      'evaluated',
      input.evaluator.principalId,
      input.evaluatedAt,
      result.passed ? 'independent_held_out_evaluation_passed' : 'independent_held_out_evaluation_failed',
    );
    return this.freezeLesson(lesson);
  }

  private heldOutCaseFacts(lesson: MutableLesson, ref: string): HeldOutCaseFacts {
    const episode = this.evidenceResolver.findEpisode(ref);
    if (!episode) return { ref, found: false };
    const runs: HeldOutRunFacts[] = episode.executionIds.map((id) => {
      const run = this.evidenceResolver.findAgentRun(id);
      return run && run.enterpriseId === episode.enterpriseId
        ? { id, found: true, status: run.status, agent_handle: run.agentHandle, work_order_id: run.workOrderId }
        : { id, found: false, status: null, agent_handle: null, work_order_id: null };
    });
    const versions = new Map(lesson.versions.map((v) => [v.version, v.digest]));
    const applied = episode.executionIds.some((id) =>
      (this.evidenceResolver.findAgentRun(id)?.experienceRefs ?? []).some(
        (pin) => pin.kind === 'lesson' && pin.id === lesson.id && pin.version === lesson.version && versions.get(pin.version) === pin.digest,
      ),
    );
    return {
      ref,
      found: true,
      enterprise_id: episode.enterpriseId,
      company_id: episode.companyId,
      data_origin: episode.dataOrigin,
      work_order_id: episode.workOrderId,
      outcome_status: episode.outcomeStatus,
      verified_by: episode.verifiedBy,
      verification_results: episode.verificationResults,
      reviewer_handles: episode.agents.filter((a) => a.participation === 'reviewer').map((a) => a.handle),
      actor_handles: episode.actorHandles,
      participant_handles: episode.agents.map((a) => a.handle),
      runs,
      recorder_principal_id: episode.recordedByPrincipalId,
      regression_count: episode.regressionCount,
      lesson_applied: applied,
    };
  }

  /** `evaluated -> verified`: a person independent of the lesson confirms a passed evaluation of this version. */
  verifyLesson(lessonId: string, input: VerifyLessonInput): LessonRecord {
    const lesson = this.mustGet(lessonId);
    this.detectContradictions(lesson, input.verifiedAt);
    const evaluation = this.latestEvaluation(lesson);
    const problems = checkLessonVerification({
      lesson: {
        status: lesson.status,
        distillation_level: lesson.level,
        version: lesson.version,
        author_principal_id: lesson.author.principalId,
        content_author_principal_ids: this.contentAuthorIds(lesson),
        has_recommendation: normalizedRecommendation(lesson.recommendation) !== null,
        open_contradiction_count: this.openContradictionCount(lesson),
      },
      verifier: principalFacts(input.verifier),
      evaluation: evaluation ? { lesson_version: evaluation.lessonVersion, passed: evaluation.passed } : null,
    });
    if (problems.length > 0) {
      const failed = problems.find((p) => p.code === 'verification.evaluation_failed');
      const outcome = failed ? evaluation?.outcomeProblems[0] : undefined;
      if (outcome && problems[0]?.code === 'verification.evaluation_failed') {
        throw new LessonLifecycleError(errorCodeFor(outcome.code), `Lesson ${lessonId} evaluation did not pass: ${outcome.message}`, problems);
      }
      rejectWith(problems, `Verification of lesson ${lessonId} rejected`);
    }
    lesson.verifiedBy = input.verifier.principalId;
    this.commitTransition(lesson, 'verified', input.verifier.principalId, input.verifiedAt, 'independent_verification_passed');
    return this.freezeLesson(lesson);
  }

  rejectLesson(lessonId: string, input: { readonly actor: PrincipalRef; readonly recordedAt: string; readonly reason: string }): LessonRecord {
    const lesson = this.mustGet(lessonId);
    this.assertTransition(lesson, 'rejected');
    this.commitTransition(lesson, 'rejected', input.actor.principalId, input.recordedAt, input.reason);
    this.resolveContradictionsOf(lesson, 'counterpart_inactive', input.recordedAt, input.actor.principalId, false);
    return this.freezeLesson(lesson);
  }

  // ------------------------------------------------------------- promotion

  /**
   * Drafts the registry change (for PR review) that would carry a verified
   * lesson into a standard or skill. It does not transition the lesson: the
   * lesson is promoted only once the reviewed change is a released registry
   * version (promoteToRegistry).
   */
  draftRegistryPromotion(lessonId: string, options: DraftRegistryPromotionOptions): RegistryPromotionProposal {
    const lesson = this.mustGet(lessonId);
    const evaluation = this.latestPassedEvaluation(lesson);
    if (!PROMOTABLE_STATUSES.includes(lesson.status) || !evaluation || !lesson.verifiedBy) {
      throw new LessonLifecycleError(
        'missing_independent_evaluation',
        `Lesson ${lessonId} must have independent evaluation and verification before a registry change is drafted`,
      );
    }
    const proposedVersion = bumpSemver(options.currentRegistryVersion, options.bump);
    const defaultPath =
      options.targetKind === 'standard' ? `governance/standards/${options.targetKey.toLowerCase()}.yaml` : `skills/${options.targetKey}/skill.yaml`;
    const targetFilePath = options.targetFilePath ?? defaultPath;

    const derivedRegressionTests: { readonly id: string; readonly description: string; readonly command: string }[] = [];
    if (lesson.artifact.level === 'L3') {
      derivedRegressionTests.push({
        id: `REG-${lesson.id}-L3`,
        description: `Execute deterministic ${lesson.artifact.kind} (${lesson.artifact.capabilityKey})`,
        command: lesson.artifact.commandTemplate,
      });
    } else if (lesson.artifact.level === 'L2') {
      lesson.artifact.regressionChecks.forEach((check, idx) => {
        derivedRegressionTests.push({ id: `REG-${lesson.id}-${idx + 1}`, description: check, command: `aeos-verify --lesson ${lesson.id} --check ${idx + 1}` });
      });
    } else {
      derivedRegressionTests.push({
        id: `REG-${lesson.id}-HELDOUT`,
        description: `Verify lesson ${lesson.id} against held-out episodes [${evaluation.heldOutEpisodeIds.join(', ')}]`,
        command: `aeos-eval --lesson ${lesson.id} --episodes ${evaluation.heldOutEpisodeIds.join(',')}`,
      });
    }
    if (options.additionalRegressionTests) derivedRegressionTests.push(...options.additionalRegressionTests);

    const proposalBody = {
      schema: 'aeos.registry-promotion-proposal/v1' as const,
      proposalId: `PROP-${lesson.id}-v${lesson.version}-${proposedVersion}`,
      lessonId: lesson.id,
      lessonVersion: lesson.version,
      lessonLevel: lesson.level,
      lessonDigest: lesson.digest,
      targetKind: options.targetKind,
      targetKey: options.targetKey,
      currentRegistryVersion: options.currentRegistryVersion,
      proposedRegistryVersion: proposedVersion,
      registryPatch: {
        operation: 'add_or_update' as const,
        targetFilePath,
        requiresPrReview: true as const,
        requiresSnapshotRefresh: true as const,
        snapshotCommand: 'pnpm --filter @aeos/standards snapshot' as const,
        payload: {
          key: options.targetKey,
          version: proposedVersion,
          distillationLevel: lesson.level,
          artifact: lesson.artifact,
          sourceLessonId: lesson.id,
          sourceLessonVersion: lesson.version,
          sourceLessonDigest: lesson.digest,
        },
      },
      provenance: {
        authorId: lesson.author.principalId,
        evaluatorId: evaluation.evaluatorId,
        verifierId: lesson.verifiedBy,
        evaluationDigest: evaluation.digest,
        sourceEpisodeIds: lesson.sourceEpisodeIds,
        sourceWorkOrders: lesson.sourceWorkOrderIds,
      },
      regressionTests: derivedRegressionTests,
      reviewStatus: 'pending_pr_review' as const,
      mutatesRuntimeDirectly: false as const,
      proposedBy: options.proposedBy,
      proposedAt: options.proposedAt,
    };
    const proposal: RegistryPromotionProposal = { ...proposalBody, digest: canonicalSeal(proposalBody) };
    lesson.promotionProposal = proposal;
    return proposal;
  }

  /**
   * Promotes a verified lesson to L2/L3 by linking a released registry version
   * (item type, key, version and digest must resolve). Appends a new version.
   */
  promoteToRegistry(lessonId: string, input: PromoteToRegistryInput): LessonRecord {
    const lesson = this.mustGet(lessonId);
    this.detectContradictions(lesson, input.promotedAt);
    const ref = input.registryRef;
    const found = ref ? this.evidenceResolver.findRegistryVersion(ref.itemType, ref.key, ref.version) : undefined;
    const resolved = found && found.enterpriseId === lesson.enterpriseId ? found : null;
    const target = input.targetLevel ?? (defaultTargetLevel(lesson.level) as DistillationLevel);
    const problems = checkRegistryPromotion({
      lesson: {
        status: lesson.status,
        distillation_level: lesson.level,
        author_principal_id: lesson.author.principalId,
        content_author_principal_ids: this.contentAuthorIds(lesson),
        open_contradiction_count: this.openContradictionCount(lesson),
        registry_item_version_id: lesson.registryVersion?.id ?? null,
      },
      promoter: principalFacts(input.promoter),
      target_level: target,
      registry_ref: ref ? { item_type: ref.itemType, key: ref.key, version: ref.version, digest: ref.digest } : null,
      resolved: resolved
        ? { id: resolved.id, item_type: resolved.itemType, key: resolved.key, version: resolved.version, digest: resolved.digest, item_retired: resolved.itemRetired }
        : null,
    });
    if (problems.length > 0) rejectWith(problems, `Promotion of lesson ${lessonId} rejected`);
    const artifact = input.artifact ?? lesson.artifact;
    if (artifact.level !== target) {
      throw new LessonLifecycleError('invalid_evidence', `Promotion of lesson ${lessonId} to ${target} needs a ${target} artifact`);
    }
    this.appendVersion(lesson, {
      changeKind: 'promoted',
      artifact,
      recommendation: lesson.recommendation,
      registryVersion: resolved,
      status: 'promoted',
      actorId: input.promoter.principalId,
      recordedAt: input.promotedAt,
      reason: input.reason ?? `registry:${resolved?.itemType}:${resolved?.key}@${resolved?.version}`,
    });
    return this.freezeLesson(lesson);
  }

  /**
   * Restores the content of an earlier, verified or promoted version as a new
   * version (history is never rewritten). Only a person may roll back.
   */
  rollbackLesson(
    lessonId: string,
    input: { readonly toVersion: number; readonly actor: PrincipalRef; readonly recordedAt: string; readonly reason: string },
  ): LessonRecord {
    const lesson = this.mustGet(lessonId);
    if (input.actor.kind !== 'human') {
      throw new LessonLifecycleError('human_required', `Only a person can roll back lesson ${lessonId}`);
    }
    if ([...this.contentAuthorIds(lesson), ...this.contentAuthorIds(lesson, input.toVersion)].includes(input.actor.principalId)) {
      throw new LessonLifecycleError(
        'self_verification_forbidden',
        `The author of lesson ${lessonId} cannot roll it back; an independent person must`,
        [problem('rollback.is_author', 'the lesson author cannot roll back their own lesson')],
      );
    }
    if (lesson.status === 'retired') {
      throw new LessonLifecycleError('invalid_transition', `Cannot roll back retired lesson ${lessonId}`);
    }
    const target = lesson.versions.find((v) => v.version === input.toVersion);
    if (!target || input.toVersion >= lesson.version) {
      throw new LessonLifecycleError('invalid_transition', `Lesson ${lessonId} has no earlier version ${input.toVersion}`);
    }
    const wasVerified =
      lesson.evaluations.some((e) => e.lessonVersion === target.version && e.passed) &&
      lesson.history.some((h) => h.version === target.version && h.status === 'verified');
    if (!wasVerified && target.registryVersionId === null) {
      throw new LessonLifecycleError('missing_independent_evaluation', `Version ${input.toVersion} of lesson ${lessonId} was never verified`);
    }
    const registryVersion = target.registryVersionId === null ? null : (this.registrySnapshots.get(target.registryVersionId) ?? null);
    this.appendVersion(lesson, {
      changeKind: 'rolled_back',
      artifact: target.artifact,
      recommendation: target.recommendation,
      registryVersion,
      status: target.registryVersionId === null ? 'verified' : 'promoted',
      actorId: input.actor.principalId,
      recordedAt: input.recordedAt,
      reason: input.reason,
      rolledBackToVersion: target.version,
    });
    this.detectContradictions(lesson, input.recordedAt);
    return this.freezeLesson(lesson);
  }

  startMonitoring(lessonId: string, actorId: string, recordedAt: string): LessonRecord {
    const lesson = this.mustGet(lessonId);
    this.assertTransition(lesson, 'monitored');
    this.commitTransition(lesson, 'monitored', actorId, recordedAt, 'monitoring_started');
    return this.freezeLesson(lesson);
  }

  /**
   * Records the outcome of a completed run that pinned this lesson. Whether it
   * regressed is read from the recorded episode, never from the caller. Flags
   * and deprecates on 2 consecutive regressions or a rate above 1/4 (≥ 3 outcomes).
   */
  recordMonitorOutcome(lessonId: string, input: MonitorOutcomeInput): MonitorUpdateResult {
    const lesson = this.mustGet(lessonId);
    const runRecord = this.evidenceResolver.findAgentRun(input.agentRunId);
    const run = runRecord && runRecord.enterpriseId === lesson.enterpriseId ? runRecord : undefined;
    const episodeRecord = this.evidenceResolver.findEpisode(input.episodeId);
    const episode = episodeRecord && episodeRecord.enterpriseId === lesson.enterpriseId ? episodeRecord : undefined;
    const problems = checkOutcomeObservation({
      lesson: {
        id: lesson.id,
        status: lesson.status,
        company_id: lesson.companyId,
        data_origin: lesson.dataOrigin,
        versions: lesson.versions.map((v) => ({ version: v.version, digest: v.digest })),
      },
      run: run
        ? { id: run.id, found: true, status: run.status, company_id: run.companyId, experience_refs: run.experienceRefs }
        : { id: input.agentRunId, found: false },
      episode: episode
        ? { found: true, data_origin: episode.dataOrigin, execution_ids: episode.executionIds, regression_count: episode.regressionCount, applied_refs: episode.appliedRefs ?? {} }
        : { found: false },
      already_recorded: lesson.monitorOutcomes.some((o) => o.agentRunId === input.agentRunId),
    });
    if (problems.length > 0 || !run || !episode) rejectWith(problems, `Outcome for lesson ${lessonId} rejected`);

    const pin = run.experienceRefs.find((ref) => ref.kind === 'lesson' && ref.id === lesson.id && lesson.versions.some((v) => v.version === ref.version && v.digest === ref.digest));
    if (!pin) throw new Error('Outcome passed its observation gate without a matching lesson pin');
    // Historical outcomes are retained without changing the current version's state.
    const pinnedVersion = pin.version;
    const current = pinnedVersion === lesson.version;
    if (current && (lesson.status === 'verified' || lesson.status === 'promoted')) {
      this.commitTransition(lesson, 'monitored', input.recordedBy, input.observedAt, 'auto_enter_monitoring');
    }
    const regressed = episode.regressionCount > 0;
    const priorOutcomes = lesson.monitorOutcomes.filter((o) => o.pinnedVersion === pinnedVersion);
    const decision = monitorDecision([...priorOutcomes.map((o) => o.regressed), regressed]);
    const deprecate = current && decision.flagged && ([...RETRIEVABLE_LESSON_STATUSES, 'stale'] as readonly string[]).includes(lesson.status);
    lesson.monitorOutcomes.push({
      agentRunId: run.id,
      episodeId: episode.id,
      pinnedVersion,
      regressed,
      regressionCount: episode.regressionCount,
      observedAt: input.observedAt,
      action: deprecate ? 'deprecated' : 'none',
    });
    if (current && decision.flagged) {
      lesson.degradationFlagged = true;
      lesson.degradationReason = decision.reason;
    }
    if (deprecate) {
      this.commitTransition(lesson, 'deprecated', input.recordedBy, input.observedAt, decision.reason ?? 'regression_monitoring');
      this.resolveContradictionsOf(lesson, 'counterpart_inactive', input.observedAt, input.recordedBy, false);
    }
    return {
      lesson: this.freezeLesson(lesson),
      totalApplications: decision.total,
      regressionCount: decision.regressions,
      regressionRate: decision.total === 0 ? 0 : Number((decision.regressions / decision.total).toFixed(6)),
      consecutiveRegressions: decision.consecutive,
      autoDeprecated: deprecate,
      flagged: decision.flagged,
    };
  }

  deprecateLesson(lessonId: string, input: { readonly actorId: string; readonly recordedAt: string; readonly reason: string }): LessonRecord {
    const lesson = this.mustGet(lessonId);
    this.assertTransition(lesson, 'deprecated');
    lesson.degradationFlagged = true;
    lesson.degradationReason = input.reason;
    this.commitTransition(lesson, 'deprecated', input.actorId, input.recordedAt, input.reason);
    this.resolveContradictionsOf(lesson, 'counterpart_inactive', input.recordedAt, input.actorId, false);
    return this.freezeLesson(lesson);
  }

  retireLesson(
    lessonId: string,
    input: { readonly actorId: string; readonly recordedAt: string; readonly reason: string; readonly supersededBy?: string | null },
  ): LessonRecord {
    const lesson = this.mustGet(lessonId);
    this.assertTransition(lesson, 'retired');
    lesson.supersededBy = input.supersededBy ?? null;
    this.commitTransition(lesson, 'retired', input.actorId, input.recordedAt, input.reason);
    this.resolveContradictionsOf(lesson, 'counterpart_inactive', input.recordedAt, input.actorId, false);
    return this.freezeLesson(lesson);
  }

  // -------------------------------------------------------- contradictions

  /** A person records that two flagged lessons do not actually conflict (note required). */
  resolveContradiction(
    lessonId: string,
    conflictingLessonId: string,
    input: { readonly actor: PrincipalRef; readonly note: string; readonly resolvedAt: string },
  ): LessonContradiction {
    if (input.actor.kind !== 'human') {
      throw new LessonLifecycleError('human_required', 'Only a person can resolve a lesson contradiction');
    }
    if (!input.note.trim()) {
      throw new LessonLifecycleError('invalid_evidence', 'Resolving a contradiction requires a note explaining why the lessons do not conflict');
    }
    const idx = this.contradictions.findIndex(
      (c) => c.status === 'open' && ((c.lessonId === lessonId && c.conflictingLessonId === conflictingLessonId) || (c.lessonId === conflictingLessonId && c.conflictingLessonId === lessonId)),
    );
    const open = this.contradictions[idx];
    if (!open) throw new LessonLifecycleError('not_found', `No open contradiction between ${lessonId} and ${conflictingLessonId}`);
    const authors = [open.lessonId, open.conflictingLessonId].flatMap((id) => this.contentAuthorIds(this.mustGet(id)));
    if (authors.includes(input.actor.principalId)) {
      throw new LessonLifecycleError(
        'self_verification_forbidden',
        'The author of a lesson cannot resolve its contradiction; an independent person must',
        [problem('contradiction.is_author', 'the author of either lesson cannot resolve their contradiction')],
      );
    }
    const resolved: LessonContradiction = {
      ...open,
      status: 'resolved',
      resolution: 'not_conflicting',
      note: input.note,
      resolvedAt: input.resolvedAt,
      resolvedBy: input.actor.principalId,
    };
    this.contradictions[idx] = resolved;
    return resolved;
  }

  listContradictions(lessonId: string): readonly LessonContradiction[] {
    return this.contradictions.filter((c) => c.lessonId === lessonId || c.conflictingLessonId === lessonId);
  }

  private detectContradictions(lesson: MutableLesson, detectedAt: string): void {
    const others = [...this.lessons.values()].map((other) => this.contradictionFacts(other));
    const ids = detectLessonContradictions({ lesson: this.contradictionFacts(lesson), others });
    for (const otherId of ids) {
      const known = this.contradictions.some(
        (c) => c.lessonId === lesson.id && c.conflictingLessonId === otherId && c.lessonVersion === lesson.version,
      );
      if (known) continue;
      this.contradictions.push({
        lessonId: lesson.id,
        conflictingLessonId: otherId,
        lessonVersion: lesson.version,
        status: 'open',
        resolution: null,
        note: null,
        detectedAt,
        resolvedAt: null,
        resolvedBy: null,
      });
    }
  }

  private contradictionFacts(lesson: MutableLesson): ContradictionLessonFacts {
    return {
      id: lesson.id,
      status: lesson.status,
      enterprise_id: lesson.enterpriseId,
      company_id: lesson.companyId,
      data_origin: lesson.dataOrigin,
      technologies: technologiesOf(lesson.artifact),
      recommendation: lesson.recommendation,
    };
  }

  private openContradictionCount(lesson: MutableLesson): number {
    return this.contradictions.filter((c) => {
      if (c.status !== 'open') return false;
      const counterpart = c.lessonId === lesson.id ? c.conflictingLessonId : c.conflictingLessonId === lesson.id ? c.lessonId : null;
      if (counterpart === null) return false;
      const other = this.lessons.get(counterpart);
      return other !== undefined && !INACTIVE_STATUSES.includes(other.status);
    }).length;
  }

  private resolveContradictionsOf(
    lesson: MutableLesson,
    resolution: 'superseded_by_revision' | 'counterpart_inactive',
    resolvedAt: string,
    actorId: string,
    ownOnly: boolean,
  ): void {
    this.contradictions.forEach((c, idx) => {
      if (c.status !== 'open') return;
      const involved = ownOnly ? c.lessonId === lesson.id : c.lessonId === lesson.id || c.conflictingLessonId === lesson.id;
      if (!involved) return;
      this.contradictions[idx] = { ...c, status: 'resolved', resolution, resolvedAt, resolvedBy: actorId };
    });
  }

  // ---------------------------------------------------------------- queries

  canTransition(from: LessonStatus, to: LessonStatus): boolean {
    return lessonTransitionAllowed(from, to);
  }

  getLesson(lessonId: string): LessonRecord | undefined {
    const lesson = this.lessons.get(lessonId);
    return lesson ? this.freezeLesson(lesson) : undefined;
  }

  /** Lifecycle events (status changes and appended versions), oldest first. */
  getVersionHistory(lessonId: string): readonly LessonHistoryEvent[] {
    return [...this.mustGet(lessonId).history];
  }

  /** Content versions, oldest first. */
  getVersions(lessonId: string): readonly LessonVersionSnapshot[] {
    return [...this.mustGet(lessonId).versions];
  }

  listLessons(filter?: { readonly status?: LessonStatus; readonly enterpriseId?: string; readonly level?: DistillationLevel }): readonly LessonRecord[] {
    return [...this.lessons.values()]
      .filter((l) => {
        if (filter?.status && l.status !== filter.status) return false;
        if (filter?.enterpriseId && l.enterpriseId !== filter.enterpriseId) return false;
        if (filter?.level && l.level !== filter.level) return false;
        return true;
      })
      .map((l) => this.freezeLesson(l));
  }

  // -------------------------------------------- negative experience retention

  recordFailedApproach(input: FailedApproachInput): FailedApproachRecord {
    if (input.dataOrigin === 'synthetic_fixture') {
      throw new LessonLifecycleError('synthetic_fixture_rejected', `FailedApproachRecord ${input.id} cannot originate from synthetic_fixture`);
    }
    if (this.failedApproaches.has(input.id)) {
      throw new LessonLifecycleError('duplicate_id', `FailedApproachRecord ${input.id} already exists`);
    }
    if (input.evidenceRefs.length === 0) {
      throw new LessonLifecycleError('invalid_evidence', `FailedApproachRecord ${input.id} must cite supporting evidence`);
    }
    if (!input.attempted.trim() || !input.failureReason.trim()) {
      throw new LessonLifecycleError('invalid_evidence', `FailedApproachRecord ${input.id} requires non-empty attempted approach and failureReason`);
    }
    const body = {
      id: input.id,
      enterpriseId: input.enterpriseId,
      companyId: input.companyId,
      sourceEpisodeId: input.sourceEpisodeId,
      sourceWorkOrderId: input.sourceWorkOrderId,
      dataOrigin: input.dataOrigin,
      attempted: input.attempted,
      failureReason: input.failureReason,
      evidenceRefs: [...input.evidenceRefs],
      observedConditions: [...input.observedConditions],
      couldApplyWhen: [...input.couldApplyWhen],
      alternativesFound: [...input.alternativesFound],
      recordedAt: input.recordedAt,
    };
    const record: FailedApproachRecord = { ...body, digest: canonicalSeal(body) };
    this.failedApproaches.set(input.id, record);
    return record;
  }

  getFailedApproach(id: string): FailedApproachRecord | undefined {
    return this.failedApproaches.get(id);
  }

  listFailedApproaches(filter?: { readonly enterpriseId?: string; readonly companyId?: string | null }): readonly FailedApproachRecord[] {
    return [...this.failedApproaches.values()].filter((r) => {
      if (filter?.enterpriseId && r.enterpriseId !== filter.enterpriseId) return false;
      if (filter?.companyId !== undefined && r.companyId !== filter.companyId) return false;
      return true;
    });
  }

  // ---------------------------------------------------------------- internals

  private latestEvaluation(lesson: MutableLesson): LessonEvaluationRecord | null {
    return lesson.evaluations.at(-1) ?? null;
  }

  private latestPassedEvaluation(lesson: MutableLesson): LessonEvaluationRecord | null {
    return [...lesson.evaluations].reverse().find((e) => e.passed) ?? null;
  }

  private mustGet(lessonId: string): MutableLesson {
    const lesson = this.lessons.get(lessonId);
    if (!lesson) throw new LessonLifecycleError('not_found', `Lesson ${lessonId} does not exist`);
    return lesson;
  }

  private assertTransition(lesson: MutableLesson, next: LessonStatus): void {
    if (!lessonTransitionAllowed(lesson.status, next)) {
      throw new LessonLifecycleError('invalid_transition', `Invalid lesson transition for ${lesson.id}: "${lesson.status}" -> "${next}"`);
    }
  }

  private contentAuthorIds(lesson: MutableLesson, version = lesson.version): string[] {
    const authors = new Set([lesson.author.principalId]);
    let entry = lesson.versions[version - 1];
    while (entry) {
      if (entry.changeKind === 'revised') authors.add(entry.actorId);
      const parent = entry.rolledBackToVersion ?? entry.supersedesVersion;
      entry = parent === null ? undefined : lesson.versions[parent - 1];
    }
    return [...authors];
  }

  private appendVersion(
    lesson: MutableLesson,
    change: {
      readonly changeKind: LessonVersionSnapshot['changeKind'];
      readonly artifact: DistilledArtifact;
      readonly recommendation: LessonRecommendation | null;
      readonly registryVersion: RegistryVersionEvidenceRecord | null;
      readonly status: LessonStatus;
      readonly actorId: string;
      readonly recordedAt: string;
      readonly reason: string;
      readonly rolledBackToVersion?: number;
    },
  ): void {
    const previous = lesson.version === 0 ? null : lesson.version;
    const fromStatus = previous === null ? null : lesson.status;
    lesson.version += 1;
    lesson.level = change.artifact.level;
    lesson.artifact = change.artifact;
    lesson.recommendation = change.recommendation;
    lesson.registryVersion = change.registryVersion;
    if (change.registryVersion) this.registrySnapshots.set(change.registryVersion.id, change.registryVersion);
    lesson.status = change.status;
    lesson.digest = canonicalSeal({
      id: lesson.id,
      version: lesson.version,
      level: lesson.level,
      artifact: lesson.artifact,
      recommendation: lesson.recommendation,
      sourceEpisodeIds: lesson.sourceEpisodeIds,
      registryVersionId: lesson.registryVersion?.id ?? null,
      registryVersionDigest: lesson.registryVersion?.digest ?? null,
    });
    lesson.versions.push({
      version: lesson.version,
      level: lesson.level,
      artifact: lesson.artifact,
      recommendation: lesson.recommendation,
      registryVersionId: lesson.registryVersion?.id ?? null,
      digest: lesson.digest,
      changeKind: change.changeKind,
      rolledBackToVersion: change.rolledBackToVersion ?? null,
      supersedesVersion: previous,
      recordedAt: change.recordedAt,
      actorId: change.actorId,
      reason: change.reason,
    });
    const eventType: LessonHistoryEvent['eventType'] = change.changeKind === 'created' ? 'created' : change.changeKind;
    lesson.history.push({
      eventType,
      fromStatus,
      status: lesson.status,
      version: lesson.version,
      level: lesson.level,
      recordedAt: change.recordedAt,
      reason: change.reason,
      actorId: change.actorId,
      digest: lesson.digest,
    });
  }

  private commitTransition(lesson: MutableLesson, nextStatus: LessonStatus, actorId: string, recordedAt: string, reason: string): void {
    const fromStatus = lesson.status;
    lesson.status = nextStatus;
    lesson.history.push({
      eventType: 'transitioned',
      fromStatus,
      status: nextStatus,
      version: lesson.version,
      level: lesson.level,
      recordedAt,
      reason,
      actorId,
      digest: lesson.digest,
    });
  }

  private freezeLesson(lesson: MutableLesson): LessonRecord {
    return {
      id: lesson.id,
      enterpriseId: lesson.enterpriseId,
      companyId: lesson.companyId,
      author: lesson.author,
      sourceEpisodeIds: [...lesson.sourceEpisodeIds],
      sourceWorkOrderIds: [...lesson.sourceWorkOrderIds],
      dataOrigin: lesson.dataOrigin,
      status: lesson.status,
      level: lesson.level,
      version: lesson.version,
      digest: lesson.digest,
      artifact: lesson.artifact,
      recommendation: lesson.recommendation,
      evaluation: this.latestEvaluation(lesson),
      evaluations: [...lesson.evaluations],
      verifiedBy: lesson.verifiedBy,
      registryVersion: lesson.registryVersion,
      promotionProposal: lesson.promotionProposal,
      monitorOutcomes: [...lesson.monitorOutcomes],
      degradationFlagged: lesson.degradationFlagged,
      degradationReason: lesson.degradationReason,
      supersededBy: lesson.supersededBy,
      openContradictionCount: this.openContradictionCount(lesson),
      versions: [...lesson.versions],
      history: [...lesson.history],
    };
  }
}

// ---------------------------------------------------------------------------
// Learning Economics (Constitution v3.0 §13.3 & §20.3)
// ---------------------------------------------------------------------------

export interface LearningEconomicsCosts {
  readonly inference?: number;
  readonly retrieval?: number;
  readonly tool?: number;
  readonly rework?: number;
  readonly regression_remediation?: number;
  readonly learning?: number;
  readonly evaluation?: number;
  readonly storage?: number;
  /** Internal company chargebacks — strictly excluded from external economic totals to prevent double-counting. */
  readonly internal_chargeback?: number;
}

export interface LearningEconomicsRecord {
  readonly taskId: string;
  readonly accepted: boolean;
  readonly isHeldOut: boolean;
  readonly dataOrigin?: DataOrigin;
  readonly costs: LearningEconomicsCosts;
  /** Paired baseline (without-experience) total external cost on the same held-out task. */
  readonly baselineTotalCost?: number;
  /** Whether the baseline (without-experience) attempt was accepted on the same held-out task. */
  readonly baselineAccepted?: boolean;
  /** Optional explicit value per accepted deliverable when monetizing quality uplift on held-out tasks. */
  readonly acceptedDeliverableValue?: number;
}

export interface LearningEconomicsBreakdown {
  readonly inference: number;
  readonly retrieval: number;
  readonly tool: number;
  readonly rework: number;
  readonly regression_remediation: number;
  readonly learning: number;
  readonly evaluation: number;
  readonly storage: number;
}

export interface LearningEconomicsReport {
  readonly costBreakdown: LearningEconomicsBreakdown;
  readonly totalExternalCost: number;
  readonly excludedInternalChargebackTotal: number;
  readonly totalDeliverableCount: number;
  readonly acceptedDeliverableCount: number;
  readonly totalCostPerAcceptedDeliverable: number | null;
  readonly totalLearningInvestment: number;
  readonly heldOutTaskCount: number;
  readonly heldOutAcceptedCount: number;
  readonly heldOutPairedTaskCount: number;
  readonly heldOutCostSavings: number;
  readonly heldOutQualityValueGain: number;
  readonly heldOutGrossBenefit: number;
  readonly netLearningBenefit: number;
  readonly learningRoi: number | null;
  readonly excludedSyntheticCount: number;
}

function validateNonNegative(label: string, value: number | undefined): number {
  if (value === undefined) return 0;
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`Cost field "${label}" must be a non-negative finite number, got ${value}`);
  }
  return value;
}

function round6(value: number): number {
  return Number(value.toFixed(6));
}

export function computeLearningEconomics(
  records: readonly LearningEconomicsRecord[],
  options: { readonly allowSyntheticFixtures?: boolean } = {},
): LearningEconomicsReport {
  const allowSynthetic = options.allowSyntheticFixtures ?? false;

  let inference = 0;
  let retrieval = 0;
  let tool = 0;
  let rework = 0;
  let regressionRemediation = 0;
  let learning = 0;
  let evaluation = 0;
  let storage = 0;
  let excludedInternalChargebackTotal = 0;

  let totalDeliverableCount = 0;
  let acceptedDeliverableCount = 0;
  let heldOutTaskCount = 0;
  let heldOutAcceptedCount = 0;
  let heldOutPairedTaskCount = 0;
  let heldOutCostSavings = 0;
  let heldOutQualityValueGain = 0;
  let excludedSyntheticCount = 0;

  for (const record of records) {
    if (record.dataOrigin === 'synthetic_fixture' && !allowSynthetic) {
      excludedSyntheticCount += 1;
      continue;
    }

    const cInf = validateNonNegative('inference', record.costs.inference);
    const cRet = validateNonNegative('retrieval', record.costs.retrieval);
    const cTool = validateNonNegative('tool', record.costs.tool);
    const cRew = validateNonNegative('rework', record.costs.rework);
    const cReg = validateNonNegative('regression_remediation', record.costs.regression_remediation);
    const cLearn = validateNonNegative('learning', record.costs.learning);
    const cEval = validateNonNegative('evaluation', record.costs.evaluation);
    const cStor = validateNonNegative('storage', record.costs.storage);
    const cChargeback = validateNonNegative('internal_chargeback', record.costs.internal_chargeback);

    inference += cInf;
    retrieval += cRet;
    tool += cTool;
    rework += cRew;
    regressionRemediation += cReg;
    learning += cLearn;
    evaluation += cEval;
    storage += cStor;
    excludedInternalChargebackTotal += cChargeback;

    totalDeliverableCount += 1;
    if (record.accepted) acceptedDeliverableCount += 1;

    if (record.isHeldOut) {
      heldOutTaskCount += 1;
      if (record.accepted) heldOutAcceptedCount += 1;

      if (record.baselineTotalCost !== undefined) {
        const baselineCost = validateNonNegative('baselineTotalCost', record.baselineTotalCost);
        const operationalWithExp = cInf + cRet + cTool + cRew + cReg;
        heldOutPairedTaskCount += 1;
        heldOutCostSavings += baselineCost - operationalWithExp;

        if (record.acceptedDeliverableValue !== undefined && record.baselineAccepted !== undefined) {
          const val = validateNonNegative('acceptedDeliverableValue', record.acceptedDeliverableValue);
          const withVal = record.accepted ? val : 0;
          const baseVal = record.baselineAccepted ? val : 0;
          heldOutQualityValueGain += withVal - baseVal;
        }
      }
    }
  }

  const totalExternalCost =
    inference + retrieval + tool + rework + regressionRemediation + learning + evaluation + storage;
  const totalLearningInvestment = learning + evaluation + storage;
  const heldOutGrossBenefit = heldOutCostSavings + heldOutQualityValueGain;
  const netLearningBenefit = heldOutGrossBenefit - totalLearningInvestment;

  const totalCostPerAcceptedDeliverable =
    acceptedDeliverableCount > 0 ? round6(totalExternalCost / acceptedDeliverableCount) : null;

  const learningRoi =
    totalLearningInvestment > 0 && heldOutPairedTaskCount > 0
      ? round6(netLearningBenefit / totalLearningInvestment)
      : null;

  return {
    costBreakdown: {
      inference: round6(inference),
      retrieval: round6(retrieval),
      tool: round6(tool),
      rework: round6(rework),
      regression_remediation: round6(regressionRemediation),
      learning: round6(learning),
      evaluation: round6(evaluation),
      storage: round6(storage),
    },
    totalExternalCost: round6(totalExternalCost),
    excludedInternalChargebackTotal: round6(excludedInternalChargebackTotal),
    totalDeliverableCount,
    acceptedDeliverableCount,
    totalCostPerAcceptedDeliverable,
    totalLearningInvestment: round6(totalLearningInvestment),
    heldOutTaskCount,
    heldOutAcceptedCount,
    heldOutPairedTaskCount,
    heldOutCostSavings: round6(heldOutCostSavings),
    heldOutQualityValueGain: round6(heldOutQualityValueGain),
    heldOutGrossBenefit: round6(heldOutGrossBenefit),
    netLearningBenefit: round6(netLearningBenefit),
    learningRoi,
    excludedSyntheticCount,
  };
}
