import type { ExperienceCandidate, MemoryMode, RiskLevel } from '@aeos/context-intelligence';
import { digestOf, lessonReviewDecision } from '@aeos/contracts';
import { exceedsDataClassification, type DataSensitivity } from '@aeos/execution';
import type { LessonRecord, LessonVersionDocument } from './coreApi.ts';

/**
 * Risk- and task-aware memory policy (ADR-0012 §9, ADR-0013 §7, ADR-0019).
 *
 * Decides whether a run receives prior experience and which lessons are
 * candidates for its context packet. Memory is off (`none`) when the request
 * sets `skip_experience`, for a controlled research baseline arm, or when no
 * applicable lesson exists for the Work Order's company. Otherwise L1 lessons
 * that an independent person verified (status `verified`, or `monitored` after
 * their first recorded outcome, ADR-0020) and that are not carried by the
 * standards registry are ranked by applicability (repository, capabilities,
 * risk, tags) and evidence strength (a passed held-out evaluation), and handed
 * to the context assembler, which applies the risk-dependent relevance floor
 * and the experience token budget.
 *
 * Candidate, evaluated, rejected, deprecated and retired lessons are never
 * retrieved; lessons promoted into the registry (`registry_ref`) reach agents as
 * standards or skills, not as experience. Lessons of another data origin
 * (production vs research) or marked `synthetic_fixture` are excluded.
 *
 * Review dates (ADR-0031): a lesson past its review date (or without one) is stale and
 * is never retrieved or disclosed, whether core-api says so (`stale`, status `stale`) or
 * the worker's own clock does (evaluation at read, `lessonReviewDecision`).
 *
 * Data rights (ADR-0040): a lesson whose source episodes are classified above the Work
 * Order's data classification, or whose evidence relies only on episodes past their
 * retention date (core-api's `evidence_expired`, or the worker's UTC date past
 * `evidence_retain_until`), is never retrieved or disclosed. Missing facts fail closed.
 *
 * Components (ADR-0031): a lesson distilled from a consequence chain names the files it
 * is about (`applicability.components`) and their exported identifiers
 * (`applicability.symbols`); a Work Order that mentions one of them matches on that axis.
 *
 * Pins (integration amendment to ADR-0019): a lesson is pinned by the `version`
 * and `digest` core-api serves, never by a digest computed here. The content
 * supplied to models is the verbatim `aeos.experience-lesson-version/v1`
 * document of that version (GET /experience/lessons/{id}); a lesson is excluded
 * when its served digest is missing or malformed, or when the document does not
 * hash to the served digest.
 */

export type ExperienceArm = 'baseline' | 'with_experience';

export interface MemoryPolicyInput {
  skipExperience: boolean;
  experienceArm: ExperienceArm | null;
  dataOrigin: 'production' | 'research';
  /** The requesting Work Order's data classification (ADR-0040). */
  dataClassification: DataSensitivity;
  enterpriseId: string;
  companyId: string;
  companyKey: string;
  task: {
    title: string;
    description: string | null;
    requirements: ReadonlyArray<string>;
    acceptanceCriteria: ReadonlyArray<string>;
    risk: RiskLevel;
    repositoryRef: string;
    capabilities: ReadonlyArray<string>;
  };
  /** Lessons visible to the worker; `null` when retrieval was not attempted. */
  lessons: ReadonlyArray<LessonRecord> | null;
  /** Served version documents of the screened lessons, by lesson id (`screenLessons` says which to fetch). */
  documents?: ReadonlyMap<string, LessonVersionDocument> | null;
  /** When review dates are evaluated (ISO 8601); the worker clock by default. Research passes its own reference time (ADR-0031). */
  now?: string;
}

export interface LessonContent {
  id: string;
  version: number;
  /** The verbatim version document whose canonical digest is the served digest. */
  content: Record<string, unknown>;
}

export interface MemoryDecision {
  memoryMode: MemoryMode;
  /** Why memory is off, or how many lessons were considered. */
  reason: string;
  candidates: ExperienceCandidate[];
  contents: LessonContent[];
  excluded: Array<{ id: string; key: string; reason: string }>;
}

/** Statuses whose lessons reach agents as experience (verified content, not carried by the registry). */
export const EXPERIENCE_STATUSES: ReadonlyArray<LessonRecord['status']> = ['verified', 'monitored'];
const SERVED_DIGEST = /^sha256:[0-9a-f]{64}$/;

/** Eligibility that can change between packet preparation and disclosure; `now` defaults to the worker clock. */
export function lessonAvailabilityProblem(
  lesson: LessonRecord,
  scope: Pick<MemoryPolicyInput, 'companyId' | 'dataOrigin' | 'dataClassification'> & { now?: string },
): string | null {
  if (!EXPERIENCE_STATUSES.includes(lesson.status)) return `status ${lesson.status}`;
  if (lesson.stale === true) return 'stale: past its review date, needs re-verification by a person';
  const now = scope.now ?? new Date().toISOString();
  const review = lessonReviewDecision({
    status: lesson.status,
    registry_ref: Boolean(lesson.registry_ref),
    review_by: typeof lesson.review_by === 'string' ? lesson.review_by : null,
    now,
  });
  if (review.stale) return `stale (${String(review.reason)}): needs re-verification by a person`;
  // ADR-0040: retention (core-api's evaluation or the worker's own UTC date) and classification; missing facts fail closed.
  if (lesson.evidence_expired !== false) return 'source evidence past its retention date (or retention unknown): never reused';
  if (typeof lesson.evidence_retain_until === 'string' && now.slice(0, 10) > lesson.evidence_retain_until) {
    return `source evidence retained until ${lesson.evidence_retain_until}: never reused`;
  }
  if (exceedsDataClassification(lesson.source_classification, scope.dataClassification)) {
    return `source episodes classified ${String(lesson.source_classification ?? 'unknown')}, above this Work Order's ${scope.dataClassification}`;
  }
  if (lesson.registry_ref) return 'carried by the standards registry (reaches agents as a standard or skill)';
  if (lesson.distillation_level !== 'L1') return `distillation level ${lesson.distillation_level}`;
  if (lesson.company_id !== scope.companyId) return 'another company';
  if (isSynthetic(lesson)) return 'synthetic_fixture';
  if (lesson.data_origin !== scope.dataOrigin) return `${String(lesson.data_origin)} lesson for a ${scope.dataOrigin} run`;
  if (lesson.open_contradiction_count !== 0) return 'unresolved or unknown contradictions';
  if (typeof lesson.digest !== 'string' || !SERVED_DIGEST.test(lesson.digest) || !Number.isSafeInteger(lesson.version) || lesson.version < 1) {
    return 'served digest or version missing or malformed';
  }
  return null;
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'must', 'should', 'when', 'then', 'than', 'are', 'was', 'were',
  'not', 'its', 'their', 'has', 'have', 'all', 'any', 'each', 'per', 'via', 'use', 'used', 'work', 'order', 'returns', 'return',
]);
const FULL_TAG_MATCH = 3;
const WEIGHTS = { repository: 0.35, capabilities: 0.2, risk: 0.1, tags: 0.35, components: 0.35 } as const;

/** Lower-case significant tokens (letters/digits, ≥ 3 chars, no stopwords). */
export function significantTokens(...texts: ReadonlyArray<string | null | undefined>): string[] {
  const tokens = new Set<string>();
  for (const text of texts) {
    for (const raw of (text ?? '').toLowerCase().split(/[^a-z0-9]+/)) {
      if (raw.length >= 3 && !STOPWORDS.has(raw) && !/^\d+$/.test(raw)) tokens.add(raw);
    }
  }
  return [...tokens];
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

function isSynthetic(lesson: LessonRecord): boolean {
  const origin = (lesson as { data_origin: string }).data_origin;
  return [origin, lesson.applicability?.['data_origin'], lesson.evaluation_evidence?.['data_origin']].includes('synthetic_fixture');
}

/** Held-out cases of a passed evaluation recorded in core-api (never a claimed count). */
function passedHeldOutCases(lesson: LessonRecord): number {
  return lesson.evaluation?.passed ? lesson.evaluation.passed_case_count : 0;
}

interface Score {
  relevance: number;
  mechanismMatch: boolean;
  reasons: string[];
}

function scoreLesson(lesson: LessonRecord, task: MemoryPolicyInput['task'], taskTokens: ReadonlySet<string>): Score {
  const applicability = lesson.applicability ?? {};
  const axes: Array<{ weight: number; score: number }> = [];
  const reasons: string[] = [];

  const repositories = strings(applicability['repository_refs']);
  let repositoryMatch = false;
  if (repositories.length > 0) {
    repositoryMatch = repositories.includes(task.repositoryRef);
    axes.push({ weight: WEIGHTS.repository, score: repositoryMatch ? 1 : 0 });
    if (repositoryMatch) reasons.push('same repository');
  }
  const capabilities = strings(applicability['capabilities']);
  let capabilityScore = 0;
  if (capabilities.length > 0) {
    capabilityScore = capabilities.filter((c) => task.capabilities.includes(c)).length / capabilities.length;
    axes.push({ weight: WEIGHTS.capabilities, score: capabilityScore });
    if (capabilityScore > 0) reasons.push(`capabilities ${capabilityScore.toFixed(2)}`);
  }
  const risks = strings(applicability['risk_levels']);
  if (risks.length > 0) {
    const riskMatch = risks.includes(task.risk);
    axes.push({ weight: WEIGHTS.risk, score: riskMatch ? 1 : 0 });
    if (riskMatch) reasons.push(`risk ${task.risk}`);
  }
  // Components (ADR-0031): the Work Order names a file the lesson is about, or one of its exported identifiers.
  const components = strings(applicability['components']);
  const symbols = strings(applicability['symbols']);
  let componentMatch = false;
  if (components.length > 0 || symbols.length > 0) {
    const stem = (path: string) => (path.split('/').pop() ?? path).replace(/\.[^.]+$/, '').toLowerCase();
    const named = [...components.filter((c) => taskTokens.has(stem(c))), ...symbols.filter((sym) => taskTokens.has(sym.toLowerCase()))];
    componentMatch = named.length > 0;
    axes.push({ weight: WEIGHTS.components, score: componentMatch ? 1 : 0 });
    if (componentMatch) reasons.push(`component ${[...new Set(named)].slice(0, 3).join(', ')}`);
  }
  const tags = strings(applicability['tags']).map((t) => t.toLowerCase());
  const lessonTags = tags.length > 0 ? tags : significantTokens(lesson.title);
  const shared = lessonTags.filter((tag) => taskTokens.has(tag));
  const tagScore = Math.min(1, shared.length / FULL_TAG_MATCH);
  if (lessonTags.length > 0) {
    axes.push({ weight: WEIGHTS.tags, score: tagScore });
    if (shared.length > 0) reasons.push(`shared tags ${shared.slice(0, 5).join(', ')}`);
  }

  const totalWeight = axes.reduce((sum, axis) => sum + axis.weight, 0);
  const applicabilityScore = totalWeight === 0 ? 0 : axes.reduce((sum, axis) => sum + axis.weight * axis.score, 0) / totalWeight;
  const heldOut = passedHeldOutCases(lesson);
  const strength = 0.6 * (lesson.evidence_level === 'supported' ? 1 : 0.5) + 0.4 * (heldOut > 0 ? Math.min(1, heldOut / 5) : 0);
  // Only applicable lessons get a score: evidence strength ranks, it never makes an unrelated lesson relevant.
  const relevance = applicabilityScore === 0 ? 0 : Math.round((0.85 * applicabilityScore + 0.15 * strength) * 10_000) / 10_000;
  reasons.push(`evidence ${lesson.evidence_level}${heldOut > 0 ? `, ${heldOut} passed held-out case(s)` : ''}`);
  return { relevance, mechanismMatch: (repositoryMatch || capabilityScore > 0 || componentMatch) && shared.length > 0, reasons };
}

export interface ScreenedLesson {
  lesson: LessonRecord;
  score: Score;
}

/**
 * Lessons that may be supplied to this run, ranked, before their version
 * documents are checked: the worker fetches the documents of exactly these.
 */
export function screenLessons(input: MemoryPolicyInput): { eligible: ScreenedLesson[]; excluded: MemoryDecision['excluded'] } {
  const excluded: MemoryDecision['excluded'] = [];
  const eligible: ScreenedLesson[] = [];
  const taskTokens = new Set(
    significantTokens(input.task.title, input.task.description, ...input.task.requirements, ...input.task.acceptanceCriteria),
  );
  for (const lesson of input.lessons ?? []) {
    const reject = (reason: string) => excluded.push({ id: lesson.id, key: lesson.key, reason });
    const problem = lessonAvailabilityProblem(lesson, input);
    if (problem) reject(problem);
    else {
      const score = scoreLesson(lesson, input.task, taskTokens);
      if (score.relevance === 0) reject('not applicable to this task');
      else eligible.push({ lesson, score });
    }
  }
  eligible.sort((a, b) => b.score.relevance - a.score.relevance || (a.lesson.id < b.lesson.id ? -1 : 1));
  return { eligible, excluded };
}

/** Why a served version document cannot be supplied for the lesson's served pin; null when it can. */
export function versionDocumentProblem(lesson: Pick<LessonRecord, 'id' | 'version' | 'digest'>, document: LessonVersionDocument | undefined | null): string | null {
  if (!document) return 'served version document unavailable';
  if (document.schema !== 'aeos.experience-lesson-version/v1' || document.lesson_id !== lesson.id || document.version !== lesson.version) {
    return 'served version document is not this lesson version';
  }
  let digest: string;
  try {
    digest = digestOf(document);
  } catch {
    return 'served version document is not canonical JSON';
  }
  return digest === lesson.digest ? null : 'served version document does not match the served digest';
}

export function decideMemory(input: MemoryPolicyInput): MemoryDecision {
  const off = (reason: string, excluded: MemoryDecision['excluded'] = []): MemoryDecision => ({ memoryMode: 'none', reason, candidates: [], contents: [], excluded });
  if (input.skipExperience) return off('Experience skipped: the request set skip_experience.');
  if (input.experienceArm === 'baseline') return off('Controlled baseline arm: memory disabled for comparison.');
  if (input.dataOrigin === 'research' && input.experienceArm !== 'with_experience') {
    return off('Research run without an explicit experience arm: memory disabled so the condition stays controlled.');
  }
  if (input.lessons === null) return off('Lessons were not retrieved.');

  const { eligible, excluded } = screenLessons(input);
  const candidates: ExperienceCandidate[] = [];
  const contents: LessonContent[] = [];
  for (const { lesson, score } of eligible) {
    const document = input.documents?.get(lesson.id);
    const problem = versionDocumentProblem(lesson, document);
    if (problem || !document) {
      excluded.push({ id: lesson.id, key: lesson.key, reason: problem ?? 'served version document unavailable' });
      continue;
    }
    candidates.push({
      kind: 'lesson',
      id: lesson.id,
      version: lesson.version,
      // The digest core-api serves for this version; outcomes are checked against it (ADR-0020 §6).
      digest: lesson.digest,
      dataOrigin: lesson.data_origin,
      verified: true,
      enterpriseId: input.enterpriseId,
      companyId: lesson.company_id,
      companyKey: input.companyKey,
      disclosureLevel: 'insight',
      summary: JSON.stringify(document),
      relevanceScore: score.relevance,
      mechanismMatch: score.mechanismMatch,
      sourceRef: `core-api:experience/lessons/${lesson.id}`,
      selectionReason: `Verified lesson ${lesson.key} v${lesson.version} (${lesson.status}; relevance ${score.relevance.toFixed(2)}: ${score.reasons.join('; ')}); framed data_only.`,
    });
    contents.push({ id: lesson.id, version: lesson.version, content: document });
  }

  if (candidates.length === 0) {
    return off(`No applicable verified lesson for company ${input.companyKey} (${input.lessons.length} considered, ${excluded.length} excluded).`, excluded);
  }
  return {
    memoryMode: 'consequence_aware',
    reason: `${candidates.length} applicable verified lesson(s) of ${input.lessons.length} considered.`,
    candidates,
    contents,
    excluded,
  };
}
