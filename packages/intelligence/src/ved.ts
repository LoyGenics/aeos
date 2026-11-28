import { digestOf } from '@aeos/contracts';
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
// Lesson Lifecycle State Machine (ADR-0012 §8, Constitution v3.0 §12.3-12.8)
// ---------------------------------------------------------------------------

export const LESSON_STATUSES = [
  'candidate',
  'evaluated',
  'verified',
  'promoted',
  'monitored',
  'deprecated',
  'retired',
] as const;

export type LessonStatus = (typeof LESSON_STATUSES)[number];

export const ALLOWED_LESSON_TRANSITIONS: Readonly<Record<LessonStatus, readonly LessonStatus[]>> = {
  candidate: ['evaluated', 'retired'],
  evaluated: ['verified', 'deprecated', 'retired'],
  verified: ['promoted', 'monitored', 'deprecated', 'retired'],
  promoted: ['monitored', 'deprecated', 'retired'],
  monitored: ['deprecated', 'retired'],
  deprecated: ['retired'],
  retired: [],
};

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
  | 'invalid_semver';

export class LessonLifecycleError extends Error {
  readonly code: LessonLifecycleErrorCode;

  constructor(code: LessonLifecycleErrorCode, message: string) {
    super(message);
    this.name = 'LessonLifecycleError';
    this.code = code;
  }
}

export interface SourceEpisodeReference {
  readonly episodeId: string;
  readonly version: number;
  readonly digest: string;
  readonly workOrderId: string | null;
}

export interface LessonEvaluationInput {
  readonly evaluatorId: string;
  readonly heldOutTaskIds: readonly string[];
  readonly passedTaskIds: readonly string[];
  readonly failedTaskIds: readonly string[];
  readonly regressionTaskIds: readonly string[];
  readonly evaluatedAt: string;
  readonly evidenceRefs: readonly string[];
  readonly dataOrigin: DataOrigin;
  readonly notes?: string;
}

export interface LessonEvaluationRecord {
  readonly evaluatorId: string;
  readonly heldOutTaskIds: readonly string[];
  readonly passedTaskIds: readonly string[];
  readonly failedTaskIds: readonly string[];
  readonly regressionTaskIds: readonly string[];
  readonly passRate: number;
  readonly regressionRate: number;
  readonly evaluatedAt: string;
  readonly evidenceRefs: readonly string[];
  readonly dataOrigin: Exclude<DataOrigin, 'synthetic_fixture'>;
  readonly notes: string | null;
  readonly digest: string;
}

export interface MonitorOutcomeInput {
  readonly taskId: string;
  readonly regressed: boolean;
  readonly costDelta: number;
  readonly tokenDelta?: number;
  readonly observedAt?: string;
  readonly notes?: string;
}

export interface MonitorOutcomeRecord {
  readonly taskId: string;
  readonly regressed: boolean;
  readonly costDelta: number;
  readonly tokenDelta: number | null;
  readonly observedAt: string;
  readonly notes: string | null;
}

export interface LessonVersionSnapshot {
  readonly version: number;
  readonly status: LessonStatus;
  readonly level: DistillationLevel;
  readonly artifact: DistilledArtifact;
  readonly recordedAt: string;
  readonly reason: string;
  readonly actorId: string;
  readonly digest: string;
  readonly supersedesVersion: number | null;
}

export interface LessonRecord {
  readonly id: string;
  readonly enterpriseId: string;
  readonly companyId: string | null;
  readonly authorId: string;
  readonly sourceAuthorIds: readonly string[];
  readonly sourceEpisodes: readonly SourceEpisodeReference[];
  readonly sourceEpisodeWorkOrders: readonly string[];
  readonly dataOrigin: Exclude<DataOrigin, 'synthetic_fixture'>;
  readonly status: LessonStatus;
  readonly level: DistillationLevel;
  readonly version: number;
  readonly artifact: DistilledArtifact;
  readonly evaluation: LessonEvaluationRecord | null;
  readonly verifiedBy: string | null;
  readonly promotionProposal: RegistryPromotionProposal | null;
  readonly monitorOutcomes: readonly MonitorOutcomeRecord[];
  readonly degradationFlagged: boolean;
  readonly degradationReason: string | null;
  readonly supersededBy: string | null;
  readonly digest: string;
  readonly versionHistory: readonly LessonVersionSnapshot[];
}

export interface CreateCandidateLessonInput {
  readonly id: string;
  readonly enterpriseId: string;
  readonly companyId: string | null;
  readonly authorId: string;
  readonly sourceAuthorIds?: readonly string[];
  readonly sourceEpisodes: readonly SourceEpisodeReference[];
  readonly sourceEpisodeWorkOrders: readonly string[];
  readonly dataOrigin: DataOrigin;
  readonly artifact: DistilledArtifact;
  readonly createdAt: string;
}

export interface VerifyLessonInput {
  readonly verifierId: string;
  readonly verifiedAt: string;
  readonly minPassRate?: number;
  readonly maxRegressionRate?: number;
  readonly minHeldOutTasks?: number;
}

export interface PromoteToRegistryOptions {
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
    readonly sourceEpisodes: readonly SourceEpisodeReference[];
    readonly sourceWorkOrders: readonly string[];
  };
  readonly regressionTests: readonly { readonly id: string; readonly description: string; readonly command: string }[];
  readonly reviewStatus: 'pending_pr_review';
  readonly mutatesRuntimeDirectly: false;
  readonly proposedBy: string;
  readonly proposedAt: string;
  readonly digest: string;
}

export interface MonitorUpdateResult {
  readonly lesson: LessonRecord;
  readonly totalApplications: number;
  readonly regressionCount: number;
  readonly regressionRate: number;
  readonly consecutiveRegressions: number;
  readonly cumulativeCostDelta: number;
  readonly autoDeprecated: boolean;
  readonly flagged: boolean;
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

export interface LessonLifecycleStoreOptions {
  readonly defaultMinPassRate?: number;
  readonly defaultMaxRegressionRate?: number;
  readonly defaultMinHeldOutTasks?: number;
  readonly monitorMaxRegressionRate?: number;
  readonly monitorMaxConsecutiveRegressions?: number;
  readonly monitorMinObservationsForRateDeprecation?: number;
  readonly autoDeprecateOnRegression?: boolean;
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

interface MutableLesson {
  id: string;
  enterpriseId: string;
  companyId: string | null;
  authorId: string;
  sourceAuthorIds: string[];
  sourceEpisodes: SourceEpisodeReference[];
  sourceEpisodeWorkOrders: string[];
  dataOrigin: Exclude<DataOrigin, 'synthetic_fixture'>;
  status: LessonStatus;
  level: DistillationLevel;
  version: number;
  artifact: DistilledArtifact;
  evaluation: LessonEvaluationRecord | null;
  verifiedBy: string | null;
  promotionProposal: RegistryPromotionProposal | null;
  monitorOutcomes: MonitorOutcomeRecord[];
  degradationFlagged: boolean;
  degradationReason: string | null;
  supersededBy: string | null;
  digest: string;
  versionHistory: LessonVersionSnapshot[];
}

export class LessonLifecycleStore {
  private readonly lessons = new Map<string, MutableLesson>();
  private readonly failedApproaches = new Map<string, FailedApproachRecord>();
  private readonly defaultMinPassRate: number;
  private readonly defaultMaxRegressionRate: number;
  private readonly defaultMinHeldOutTasks: number;
  private readonly monitorMaxRegressionRate: number;
  private readonly monitorMaxConsecutiveRegressions: number;
  private readonly monitorMinObservationsForRateDeprecation: number;
  private readonly autoDeprecateOnRegression: boolean;

  constructor(options: LessonLifecycleStoreOptions = {}) {
    this.defaultMinPassRate = options.defaultMinPassRate ?? 0.8;
    this.defaultMaxRegressionRate = options.defaultMaxRegressionRate ?? 0;
    this.defaultMinHeldOutTasks = options.defaultMinHeldOutTasks ?? 1;
    this.monitorMaxRegressionRate = options.monitorMaxRegressionRate ?? 0.25;
    this.monitorMaxConsecutiveRegressions = options.monitorMaxConsecutiveRegressions ?? 2;
    this.monitorMinObservationsForRateDeprecation = options.monitorMinObservationsForRateDeprecation ?? 3;
    this.autoDeprecateOnRegression = options.autoDeprecateOnRegression ?? true;
  }

  createCandidate(input: CreateCandidateLessonInput): LessonRecord {
    if (input.dataOrigin === 'synthetic_fixture') {
      throw new LessonLifecycleError(
        'synthetic_fixture_rejected',
        `Candidate lesson ${input.id} cannot be distilled from synthetic_fixture data`,
      );
    }
    if (this.lessons.has(input.id)) {
      throw new LessonLifecycleError('duplicate_id', `Lesson ${input.id} already exists`);
    }
    if (input.sourceEpisodes.length === 0) {
      throw new LessonLifecycleError('invalid_evidence', `Lesson ${input.id} must reference at least one source episode`);
    }

    const combinedWorkOrders = [
      ...new Set([
        ...input.sourceEpisodeWorkOrders,
        ...input.sourceEpisodes.map((e) => e.workOrderId).filter((id): id is string => id !== null),
      ]),
    ].sort();

    const sourceAuthorIds = [...new Set([input.authorId, ...(input.sourceAuthorIds ?? [])])].sort();

    const snapshotBody = {
      id: input.id,
      version: 1,
      status: 'candidate' as const,
      level: input.artifact.level,
      artifact: input.artifact,
      sourceEpisodes: input.sourceEpisodes,
      sourceEpisodeWorkOrders: combinedWorkOrders,
    };
    const digest = canonicalSeal(snapshotBody);

    const initialSnapshot: LessonVersionSnapshot = {
      version: 1,
      status: 'candidate',
      level: input.artifact.level,
      artifact: input.artifact,
      recordedAt: input.createdAt,
      reason: 'initial_candidate_distillation',
      actorId: input.authorId,
      digest,
      supersedesVersion: null,
    };

    const record: MutableLesson = {
      id: input.id,
      enterpriseId: input.enterpriseId,
      companyId: input.companyId,
      authorId: input.authorId,
      sourceAuthorIds,
      sourceEpisodes: [...input.sourceEpisodes],
      sourceEpisodeWorkOrders: combinedWorkOrders,
      dataOrigin: input.dataOrigin,
      status: 'candidate',
      level: input.artifact.level,
      version: 1,
      artifact: input.artifact,
      evaluation: null,
      verifiedBy: null,
      promotionProposal: null,
      monitorOutcomes: [],
      degradationFlagged: false,
      degradationReason: null,
      supersededBy: null,
      digest,
      versionHistory: [initialSnapshot],
    };

    this.lessons.set(input.id, record);
    return this.freezeLesson(record);
  }

  /**
   * Upgrades the distillation level of a lesson (e.g. L1 -> L2 diagnostic checklist or L2 -> L3 executable capability)
   * while preserving immutable version history.
   */
  upgradeDistillationLevel(
    lessonId: string,
    input: { readonly artifact: DistilledArtifact; readonly actorId: string; readonly recordedAt: string; readonly reason: string },
  ): LessonRecord {
    const lesson = this.mustGet(lessonId);
    if (lesson.status === 'retired') {
      throw new LessonLifecycleError('invalid_transition', `Cannot upgrade retired lesson ${lessonId}`);
    }
    const currentIdx = DISTILLATION_LEVELS.indexOf(lesson.level);
    const nextIdx = DISTILLATION_LEVELS.indexOf(input.artifact.level);
    if (nextIdx < currentIdx) {
      throw new LessonLifecycleError(
        'invalid_transition',
        `Cannot downgrade lesson ${lessonId} distillation level from ${lesson.level} to ${input.artifact.level}`,
      );
    }

    const prevVersion = lesson.version;
    lesson.version += 1;
    lesson.level = input.artifact.level;
    lesson.artifact = input.artifact;
    lesson.digest = canonicalSeal({
      id: lesson.id,
      version: lesson.version,
      status: lesson.status,
      level: lesson.level,
      artifact: lesson.artifact,
    });
    lesson.versionHistory.push({
      version: lesson.version,
      status: lesson.status,
      level: lesson.level,
      artifact: lesson.artifact,
      recordedAt: input.recordedAt,
      reason: input.reason,
      actorId: input.actorId,
      digest: lesson.digest,
      supersedesVersion: prevVersion,
    });
    return this.freezeLesson(lesson);
  }

  /**
   * Transitions `candidate -> evaluated` after verifying independent evaluator identity,
   * zero overlap between `heldOutTaskIds` and `sourceEpisodeWorkOrders`, and non-synthetic origin.
   */
  evaluateLesson(lessonId: string, evaluation: LessonEvaluationInput): LessonRecord {
    const lesson = this.mustGet(lessonId);
    this.assertTransition(lesson, 'evaluated');

    if (evaluation.dataOrigin === 'synthetic_fixture') {
      throw new LessonLifecycleError(
        'synthetic_fixture_rejected',
        `Lesson ${lessonId} cannot be evaluated on synthetic_fixture data`,
      );
    }
    if (!evaluation.evaluatorId || lesson.sourceAuthorIds.includes(evaluation.evaluatorId) || evaluation.evaluatorId === lesson.authorId) {
      throw new LessonLifecycleError(
        'self_verification_forbidden',
        `Evaluator "${evaluation.evaluatorId}" cannot evaluate lesson ${lessonId} authored by "${lesson.authorId}"`,
      );
    }
    if (evaluation.heldOutTaskIds.length === 0) {
      throw new LessonLifecycleError(
        'missing_independent_evaluation',
        `Lesson ${lessonId} evaluation requires at least one held-out task`,
      );
    }
    if (evaluation.evidenceRefs.length === 0) {
      throw new LessonLifecycleError(
        'invalid_evidence',
        `Lesson ${lessonId} evaluation must cite verifiable evidence references`,
      );
    }

    const heldOutSet = new Set(evaluation.heldOutTaskIds);
    const sourceSet = new Set([
      ...lesson.sourceEpisodeWorkOrders,
      ...lesson.sourceEpisodes.map((e) => e.episodeId),
    ]);
    const overlap = [...heldOutSet].filter((taskId) => sourceSet.has(taskId)).sort();
    if (overlap.length > 0) {
      throw new LessonLifecycleError(
        'held_out_leakage',
        `Held-out tasks [${overlap.join(', ')}] overlap source episode work orders for lesson ${lessonId}`,
      );
    }

    const passedUnique = new Set(evaluation.passedTaskIds);
    const failedUnique = new Set(evaluation.failedTaskIds);
    const regressionUnique = new Set(evaluation.regressionTaskIds);
    for (const tid of [...passedUnique, ...failedUnique, ...regressionUnique]) {
      if (!heldOutSet.has(tid)) {
        throw new LessonLifecycleError(
          'invalid_evidence',
          `Task ${tid} in evaluation results is not listed in heldOutTaskIds`,
        );
      }
    }
    for (const tid of passedUnique) {
      if (failedUnique.has(tid)) {
        throw new LessonLifecycleError('invalid_evidence', `Task ${tid} cannot be both passed and failed`);
      }
    }
    if (passedUnique.size + failedUnique.size !== heldOutSet.size) {
      throw new LessonLifecycleError(
        'invalid_evidence',
        `Passed (${passedUnique.size}) + failed (${failedUnique.size}) must equal total unique held-out tasks (${heldOutSet.size})`,
      );
    }

    const passRate = Number((passedUnique.size / heldOutSet.size).toFixed(6));
    const regressionRate = Number((regressionUnique.size / heldOutSet.size).toFixed(6));

    const evalBody = {
      lessonId,
      evaluatorId: evaluation.evaluatorId,
      heldOutTaskIds: [...heldOutSet].sort(),
      passedTaskIds: [...passedUnique].sort(),
      failedTaskIds: [...failedUnique].sort(),
      regressionTaskIds: [...regressionUnique].sort(),
      passRate,
      regressionRate,
      evaluatedAt: evaluation.evaluatedAt,
      evidenceRefs: [...evaluation.evidenceRefs],
      dataOrigin: evaluation.dataOrigin,
      notes: evaluation.notes ?? null,
    };

    const evalRecord: LessonEvaluationRecord = {
      evaluatorId: evaluation.evaluatorId,
      heldOutTaskIds: evalBody.heldOutTaskIds,
      passedTaskIds: evalBody.passedTaskIds,
      failedTaskIds: evalBody.failedTaskIds,
      regressionTaskIds: evalBody.regressionTaskIds,
      passRate,
      regressionRate,
      evaluatedAt: evaluation.evaluatedAt,
      evidenceRefs: [...evaluation.evidenceRefs],
      dataOrigin: evaluation.dataOrigin,
      notes: evaluation.notes ?? null,
      digest: canonicalSeal(evalBody),
    };

    lesson.evaluation = evalRecord;
    this.commitTransition(lesson, 'evaluated', evaluation.evaluatorId, evaluation.evaluatedAt, 'independent_held_out_evaluation');
    return this.freezeLesson(lesson);
  }

  /**
   * Transitions `evaluated -> verified`. Strictly rejects `candidate -> verified`
   * and enforces independent evaluator, disjoint held-out tasks, and threshold checks.
   */
  verifyLesson(lessonId: string, input: VerifyLessonInput): LessonRecord {
    const lesson = this.mustGet(lessonId);
    if (lesson.status === 'candidate') {
      throw new LessonLifecycleError(
        'missing_independent_evaluation',
        `Lesson ${lessonId} cannot transition directly from candidate to verified without independent held-out evaluation`,
      );
    }
    this.assertTransition(lesson, 'verified');

    const evaluation = lesson.evaluation;
    if (!evaluation) {
      throw new LessonLifecycleError(
        'missing_independent_evaluation',
        `Lesson ${lessonId} has no recorded held-out evaluation evidence`,
      );
    }
    if (input.verifierId === lesson.authorId || lesson.sourceAuthorIds.includes(input.verifierId)) {
      throw new LessonLifecycleError(
        'self_verification_forbidden',
        `Verifier "${input.verifierId}" cannot verify lesson ${lessonId} authored by "${lesson.authorId}"`,
      );
    }
    if (evaluation.evaluatorId === lesson.authorId || lesson.sourceAuthorIds.includes(evaluation.evaluatorId)) {
      throw new LessonLifecycleError(
        'self_verification_forbidden',
        `Evaluation for lesson ${lessonId} was not independent of author "${lesson.authorId}"`,
      );
    }

    const minHeldOut = input.minHeldOutTasks ?? this.defaultMinHeldOutTasks;
    if (evaluation.heldOutTaskIds.length < minHeldOut) {
      throw new LessonLifecycleError(
        'missing_independent_evaluation',
        `Lesson ${lessonId} requires at least ${minHeldOut} held-out tasks, got ${evaluation.heldOutTaskIds.length}`,
      );
    }

    const minPassRate = input.minPassRate ?? this.defaultMinPassRate;
    if (evaluation.passRate < minPassRate) {
      throw new LessonLifecycleError(
        'pass_rate_below_threshold',
        `Lesson ${lessonId} pass rate ${evaluation.passRate} is below required threshold ${minPassRate}`,
      );
    }

    const maxRegRate = input.maxRegressionRate ?? this.defaultMaxRegressionRate;
    if (evaluation.regressionRate > maxRegRate) {
      throw new LessonLifecycleError(
        'regressions_in_evaluation',
        `Lesson ${lessonId} regression rate ${evaluation.regressionRate} exceeds max allowed ${maxRegRate}`,
      );
    }

    lesson.verifiedBy = input.verifierId;
    this.commitTransition(lesson, 'verified', input.verifierId, input.verifiedAt, 'independent_verification_passed');
    return this.freezeLesson(lesson);
  }

  /**
   * Produces a deterministic, reviewable Registry Promotion Proposal without mutating
   * any runtime rules directly, transitioning `verified -> promoted`.
   */
  promoteToRegistry(lessonId: string, options: PromoteToRegistryOptions): RegistryPromotionProposal {
    const lesson = this.mustGet(lessonId);
    this.assertTransition(lesson, 'promoted');

    if (!lesson.evaluation || !lesson.verifiedBy) {
      throw new LessonLifecycleError(
        'missing_independent_evaluation',
        `Lesson ${lessonId} must have independent evaluation and verification before promotion`,
      );
    }

    const proposedVersion = bumpSemver(options.currentRegistryVersion, options.bump);
    const defaultPath =
      options.targetKind === 'standard'
        ? `governance/standards/${options.targetKey.toLowerCase()}.yaml`
        : `skills/${options.targetKey}/skill.yaml`;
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
        derivedRegressionTests.push({
          id: `REG-${lesson.id}-${idx + 1}`,
          description: check,
          command: `aeos-verify --lesson ${lesson.id} --check ${idx + 1}`,
        });
      });
    } else {
      derivedRegressionTests.push({
        id: `REG-${lesson.id}-HELDOUT`,
        description: `Verify lesson ${lesson.id} against held-out tasks [${lesson.evaluation.heldOutTaskIds.join(', ')}]`,
        command: `aeos-eval --lesson ${lesson.id} --tasks ${lesson.evaluation.heldOutTaskIds.join(',')}`,
      });
    }
    if (options.additionalRegressionTests) {
      derivedRegressionTests.push(...options.additionalRegressionTests);
    }

    const patchPayload: Record<string, unknown> = {
      key: options.targetKey,
      version: proposedVersion,
      distillationLevel: lesson.level,
      artifact: lesson.artifact,
      sourceLessonId: lesson.id,
      sourceLessonVersion: lesson.version,
      sourceLessonDigest: lesson.digest,
    };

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
        payload: patchPayload,
      },
      provenance: {
        authorId: lesson.authorId,
        evaluatorId: lesson.evaluation.evaluatorId,
        verifierId: lesson.verifiedBy,
        evaluationDigest: lesson.evaluation.digest,
        sourceEpisodes: lesson.sourceEpisodes,
        sourceWorkOrders: lesson.sourceEpisodeWorkOrders,
      },
      regressionTests: derivedRegressionTests,
      reviewStatus: 'pending_pr_review' as const,
      mutatesRuntimeDirectly: false as const,
      proposedBy: options.proposedBy,
      proposedAt: options.proposedAt,
    };

    const proposal: RegistryPromotionProposal = {
      ...proposalBody,
      digest: canonicalSeal(proposalBody),
    };

    lesson.promotionProposal = proposal;
    this.commitTransition(lesson, 'promoted', options.proposedBy, options.proposedAt, `promotion_proposal:${proposal.proposalId}`);
    return proposal;
  }

  /**
   * Explicitly transitions a promoted (or verified) lesson into `monitored` status.
   */
  startMonitoring(lessonId: string, actorId: string, recordedAt: string): LessonRecord {
    const lesson = this.mustGet(lessonId);
    this.assertTransition(lesson, 'monitored');
    this.commitTransition(lesson, 'monitored', actorId, recordedAt, 'monitoring_started');
    return this.freezeLesson(lesson);
  }

  /**
   * Records longitudinal monitoring performance and automatically flags or transitions
   * regressing lessons to `deprecated` while preserving full immutable version history.
   */
  recordMonitorOutcome(lessonId: string, outcome: MonitorOutcomeInput): MonitorUpdateResult {
    const lesson = this.mustGet(lessonId);
    const observedAt = outcome.observedAt ?? '2026-11-26T00:00:00Z';

    if (lesson.status === 'promoted' || lesson.status === 'verified') {
      this.commitTransition(lesson, 'monitored', 'ved-monitor', observedAt, 'auto_enter_monitoring');
    } else if (lesson.status !== 'monitored') {
      throw new LessonLifecycleError(
        'invalid_transition',
        `Cannot record monitor outcome for lesson ${lessonId} in status "${lesson.status}"`,
      );
    }

    lesson.monitorOutcomes.push({
      taskId: outcome.taskId,
      regressed: outcome.regressed,
      costDelta: outcome.costDelta,
      tokenDelta: outcome.tokenDelta ?? null,
      observedAt,
      notes: outcome.notes ?? null,
    });

    const totalApplications = lesson.monitorOutcomes.length;
    const regressionCount = lesson.monitorOutcomes.filter((o) => o.regressed).length;
    const regressionRate = Number((regressionCount / totalApplications).toFixed(6));
    const cumulativeCostDelta = Number(
      lesson.monitorOutcomes.reduce((sum, o) => sum + o.costDelta, 0).toFixed(6),
    );

    let consecutiveRegressions = 0;
    for (let i = lesson.monitorOutcomes.length - 1; i >= 0; i--) {
      if (lesson.monitorOutcomes[i]?.regressed) {
        consecutiveRegressions += 1;
      } else {
        break;
      }
    }

    let flagged = lesson.degradationFlagged;
    let reason = lesson.degradationReason;
    if (consecutiveRegressions >= this.monitorMaxConsecutiveRegressions) {
      flagged = true;
      reason = `Consecutive regressions (${consecutiveRegressions}) reached threshold (${this.monitorMaxConsecutiveRegressions})`;
    } else if (
      totalApplications >= this.monitorMinObservationsForRateDeprecation &&
      regressionRate > this.monitorMaxRegressionRate
    ) {
      flagged = true;
      reason = `Longitudinal regression rate (${regressionRate}) exceeded threshold (${this.monitorMaxRegressionRate}) over ${totalApplications} applications`;
    }

    let autoDeprecated = false;
    if (flagged) {
      lesson.degradationFlagged = true;
      lesson.degradationReason = reason;
      if (this.autoDeprecateOnRegression) {
        this.commitTransition(lesson, 'deprecated', 'ved-monitor', observedAt, reason ?? 'longitudinal_regression_detected');
        autoDeprecated = true;
      }
    }

    return {
      lesson: this.freezeLesson(lesson),
      totalApplications,
      regressionCount,
      regressionRate,
      consecutiveRegressions,
      cumulativeCostDelta,
      autoDeprecated,
      flagged,
    };
  }

  deprecateLesson(lessonId: string, input: { readonly actorId: string; readonly recordedAt: string; readonly reason: string }): LessonRecord {
    const lesson = this.mustGet(lessonId);
    this.assertTransition(lesson, 'deprecated');
    lesson.degradationFlagged = true;
    lesson.degradationReason = input.reason;
    this.commitTransition(lesson, 'deprecated', input.actorId, input.recordedAt, input.reason);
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
    return this.freezeLesson(lesson);
  }

  /**
   * Explicitly validates an arbitrary status transition (rejects illegal jumps like candidate -> verified).
   */
  canTransition(from: LessonStatus, to: LessonStatus): boolean {
    return ALLOWED_LESSON_TRANSITIONS[from].includes(to);
  }

  getLesson(lessonId: string): LessonRecord | undefined {
    const lesson = this.lessons.get(lessonId);
    return lesson ? this.freezeLesson(lesson) : undefined;
  }

  getVersionHistory(lessonId: string): readonly LessonVersionSnapshot[] {
    return [...this.mustGet(lessonId).versionHistory];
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

  // -------------------------------------------------------------------------
  // Negative experience retention (Constitution v3.0 §12.4)
  // -------------------------------------------------------------------------

  recordFailedApproach(input: FailedApproachInput): FailedApproachRecord {
    if (input.dataOrigin === 'synthetic_fixture') {
      throw new LessonLifecycleError(
        'synthetic_fixture_rejected',
        `FailedApproachRecord ${input.id} cannot originate from synthetic_fixture`,
      );
    }
    if (this.failedApproaches.has(input.id)) {
      throw new LessonLifecycleError('duplicate_id', `FailedApproachRecord ${input.id} already exists`);
    }
    if (input.evidenceRefs.length === 0) {
      throw new LessonLifecycleError(
        'invalid_evidence',
        `FailedApproachRecord ${input.id} must cite supporting evidence`,
      );
    }
    if (!input.attempted.trim() || !input.failureReason.trim()) {
      throw new LessonLifecycleError(
        'invalid_evidence',
        `FailedApproachRecord ${input.id} requires non-empty attempted approach and failureReason`,
      );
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

    const record: FailedApproachRecord = {
      ...body,
      digest: canonicalSeal(body),
    };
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

  private mustGet(lessonId: string): MutableLesson {
    const lesson = this.lessons.get(lessonId);
    if (!lesson) {
      throw new LessonLifecycleError('not_found', `Lesson ${lessonId} does not exist`);
    }
    return lesson;
  }

  private assertTransition(lesson: MutableLesson, next: LessonStatus): void {
    if (!this.canTransition(lesson.status, next)) {
      throw new LessonLifecycleError(
        'invalid_transition',
        `Invalid lesson transition for ${lesson.id}: "${lesson.status}" -> "${next}"`,
      );
    }
  }

  private commitTransition(
    lesson: MutableLesson,
    nextStatus: LessonStatus,
    actorId: string,
    recordedAt: string,
    reason: string,
  ): void {
    const prevVersion = lesson.version;
    lesson.version += 1;
    lesson.status = nextStatus;
    lesson.digest = canonicalSeal({
      id: lesson.id,
      version: lesson.version,
      status: lesson.status,
      level: lesson.level,
      artifact: lesson.artifact,
      evaluationDigest: lesson.evaluation?.digest ?? null,
      verifiedBy: lesson.verifiedBy,
      promotionProposalDigest: lesson.promotionProposal?.digest ?? null,
    });
    lesson.versionHistory.push({
      version: lesson.version,
      status: lesson.status,
      level: lesson.level,
      artifact: lesson.artifact,
      recordedAt,
      reason,
      actorId,
      digest: lesson.digest,
      supersedesVersion: prevVersion,
    });
  }

  private freezeLesson(lesson: MutableLesson): LessonRecord {
    return {
      id: lesson.id,
      enterpriseId: lesson.enterpriseId,
      companyId: lesson.companyId,
      authorId: lesson.authorId,
      sourceAuthorIds: [...lesson.sourceAuthorIds],
      sourceEpisodes: [...lesson.sourceEpisodes],
      sourceEpisodeWorkOrders: [...lesson.sourceEpisodeWorkOrders],
      dataOrigin: lesson.dataOrigin,
      status: lesson.status,
      level: lesson.level,
      version: lesson.version,
      artifact: lesson.artifact,
      evaluation: lesson.evaluation,
      verifiedBy: lesson.verifiedBy,
      promotionProposal: lesson.promotionProposal,
      monitorOutcomes: [...lesson.monitorOutcomes],
      degradationFlagged: lesson.degradationFlagged,
      degradationReason: lesson.degradationReason,
      supersededBy: lesson.supersededBy,
      digest: lesson.digest,
      versionHistory: [...lesson.versionHistory],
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
