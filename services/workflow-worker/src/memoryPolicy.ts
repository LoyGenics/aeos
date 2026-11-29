import type { ExperienceCandidate, MemoryMode, RiskLevel } from '@aeos/context-intelligence';
import { digestOf } from '@aeos/contracts';
import type { LessonRecord } from './coreApi.ts';

/**
 * Risk- and task-aware memory policy (ADR-0012 §9, ADR-0013 §7, ADR-0019).
 *
 * Decides whether a run receives prior experience and which verified lessons
 * are candidates for its context packet. Memory is off (`none`) when the
 * request sets `skip_experience`, for a controlled research baseline arm, or
 * when no applicable verified lesson exists for the Work Order's company.
 * Otherwise verified (L1–L3, status `verified`) same-company lessons are
 * ranked by applicability (repository, capabilities, risk, tags) and evidence
 * strength, and handed to the context assembler, which applies the
 * risk-dependent relevance floor and the experience token budget.
 *
 * Candidate, evaluated, deprecated and retired lessons are never retrieved;
 * promoted and monitored lessons reach agents through the standards registry,
 * not as experience. Lessons marked `synthetic_fixture` anywhere are excluded.
 */

export type ExperienceArm = 'baseline' | 'with_experience';

export interface MemoryPolicyInput {
  skipExperience: boolean;
  experienceArm: ExperienceArm | null;
  dataOrigin: 'production' | 'research';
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
}

export interface LessonContent {
  id: string;
  version: number;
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

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'must', 'should', 'when', 'then', 'than', 'are', 'was', 'were',
  'not', 'its', 'their', 'has', 'have', 'all', 'any', 'each', 'per', 'via', 'use', 'used', 'work', 'order', 'returns', 'return',
]);
const FULL_TAG_MATCH = 3;
const WEIGHTS = { repository: 0.35, capabilities: 0.2, risk: 0.1, tags: 0.35 } as const;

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

/** The exact lesson content supplied to a model and pinned by digest in the context packet. */
export function lessonContent(lesson: LessonRecord): Record<string, unknown> {
  return {
    key: lesson.key,
    version: lesson.version,
    distillation_level: lesson.distillation_level,
    evidence_level: lesson.evidence_level,
    title: lesson.title,
    mechanism: lesson.mechanism,
    applicability: lesson.applicability,
    limitations: lesson.limitations,
  };
}

function isSynthetic(lesson: LessonRecord): boolean {
  const record = lesson as unknown as Record<string, unknown>;
  return [record['data_origin'], lesson.applicability?.['data_origin'], lesson.evaluation_evidence?.['data_origin']].includes('synthetic_fixture');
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
  const heldOut = Number(lesson.evaluation_evidence?.['held_out_cases']);
  const strength = 0.6 * (lesson.evidence_level === 'supported' ? 1 : 0.5) + 0.4 * (Number.isInteger(heldOut) && heldOut > 0 ? Math.min(1, heldOut / 5) : 0);
  // Only applicable lessons get a score: evidence strength ranks, it never makes an unrelated lesson relevant.
  const relevance = applicabilityScore === 0 ? 0 : Math.round((0.85 * applicabilityScore + 0.15 * strength) * 10_000) / 10_000;
  reasons.push(`evidence ${lesson.evidence_level}${Number.isInteger(heldOut) && heldOut > 0 ? `, ${heldOut} held-out case(s)` : ''}`);
  return { relevance, mechanismMatch: (repositoryMatch || capabilityScore > 0) && shared.length > 0, reasons };
}

export function decideMemory(input: MemoryPolicyInput): MemoryDecision {
  const off = (reason: string, excluded: MemoryDecision['excluded'] = []): MemoryDecision => ({ memoryMode: 'none', reason, candidates: [], contents: [], excluded });
  if (input.skipExperience) return off('Experience skipped: the request set skip_experience.');
  if (input.experienceArm === 'baseline') return off('Controlled baseline arm: memory disabled for comparison.');
  if (input.dataOrigin === 'research' && input.experienceArm !== 'with_experience') {
    return off('Research run without an explicit experience arm: memory disabled so the condition stays controlled.');
  }
  if (input.lessons === null) return off('Lessons were not retrieved.');

  const excluded: MemoryDecision['excluded'] = [];
  const eligible: LessonRecord[] = [];
  for (const lesson of input.lessons) {
    const reject = (reason: string) => excluded.push({ id: lesson.id, key: lesson.key, reason });
    if (lesson.status !== 'verified') reject(`status ${lesson.status}`);
    else if (!['L1', 'L2', 'L3'].includes(lesson.distillation_level)) reject(`distillation level ${lesson.distillation_level}`);
    else if (lesson.company_id !== input.companyId) reject('another company');
    else if (isSynthetic(lesson)) reject('synthetic_fixture');
    else eligible.push(lesson);
  }

  const taskTokens = new Set(
    significantTokens(input.task.title, input.task.description, ...input.task.requirements, ...input.task.acceptanceCriteria),
  );
  const candidates: ExperienceCandidate[] = [];
  const contents: LessonContent[] = [];
  for (const lesson of eligible) {
    const content = lessonContent(lesson);
    let digest: string;
    try {
      digest = digestOf(content);
    } catch {
      excluded.push({ id: lesson.id, key: lesson.key, reason: 'content cannot be pinned by canonical digest' });
      continue;
    }
    const score = scoreLesson(lesson, input.task, taskTokens);
    if (score.relevance === 0) {
      excluded.push({ id: lesson.id, key: lesson.key, reason: 'not applicable to this task' });
      continue;
    }
    candidates.push({
      kind: 'lesson',
      id: lesson.id,
      version: lesson.version,
      digest,
      dataOrigin: (lesson as unknown as Record<string, unknown>)['data_origin'] === 'research' ? 'research' : 'production',
      verified: true,
      enterpriseId: input.enterpriseId,
      companyId: lesson.company_id,
      companyKey: input.companyKey,
      disclosureLevel: 'insight',
      summary: JSON.stringify(content),
      relevanceScore: score.relevance,
      mechanismMatch: score.mechanismMatch,
      sourceRef: `core-api:experience/lessons/${lesson.id}`,
      selectionReason: `Verified lesson ${lesson.key} v${lesson.version} (relevance ${score.relevance.toFixed(2)}: ${score.reasons.join('; ')}); framed data_only.`,
    });
    contents.push({ id: lesson.id, version: lesson.version, content });
  }

  if (candidates.length === 0) {
    return off(`No applicable verified lesson for company ${input.companyKey} (${input.lessons.length} considered, ${excluded.length} excluded).`, excluded);
  }
  candidates.sort((a, b) => b.relevanceScore - a.relevanceScore || (a.id < b.id ? -1 : 1));
  return {
    memoryMode: 'consequence_aware',
    reason: `${candidates.length} applicable verified lesson(s) of ${input.lessons.length} considered.`,
    candidates,
    contents,
    excluded,
  };
}
