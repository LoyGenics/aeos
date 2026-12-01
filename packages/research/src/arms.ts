import type { ExperienceCandidate, MemoryMode } from '@aeos/context-intelligence';
import { digestOf, LESSON_REVIEW_DEFAULT_DAYS } from '@aeos/contracts';
import { decideMemory, significantTokens, type LessonContent } from '@aeos/workflow-worker/memory-policy';
import type { CandidateLesson, ExperienceEpisode } from '@aeos/execution';
import type { Dataset, DatasetTask } from './dataset.ts';
import { stableUuid, type Arm, type ResearchTenant } from './manifest.ts';

/**
 * Experience supplied to a run, per arm. Lessons go through the worker's memory
 * policy (ADR-0019) exactly as in production; episodes use ordinary
 * token-overlap episodic retrieval; static instructions are trusted work-order
 * constraints and never experience. Every item carries the task ids it was
 * derived from, so leakage checks can prove where experience came from.
 */

/** LessonRecord shape the memory policy reads (core-api lessons index). */
type LessonRecord = Parameters<typeof decideMemory>[0]['lessons'] extends ReadonlyArray<infer T> | null ? T : never;

/** Served version document shape the memory policy pins against (aeos.experience-lesson-version/v1). */
type LessonVersionDocument = NonNullable<Parameters<typeof decideMemory>[0]['documents']> extends ReadonlyMap<string, infer D> ? D : never;

export interface ResearchLesson {
  record: LessonRecord;
  /** The version document whose canonical digest is `record.digest`, as core-api would serve it. */
  document: LessonVersionDocument;
  sourceTaskIds: string[];
}

export interface ResearchEpisode {
  id: string;
  version: number;
  content: Record<string, unknown>;
  sourceTaskIds: string[];
}

export interface ExperiencePools {
  lessons: ResearchLesson[];
  episodes: ResearchEpisode[];
}

export interface ArmContext {
  memoryMode: MemoryMode;
  skipReason: string | null;
  candidates: ExperienceCandidate[];
  contents: LessonContent[];
  /** Trusted constraints added to the work order (static-instructions arm only). */
  extraConstraints: string[];
  /** Candidate id → task ids its content was derived from. */
  sources: Map<string, string[]>;
}

const EPISODE_FULL_MATCH = 5;

type LessonFields = Pick<LessonRecord, 'key' | 'version' | 'distillation_level' | 'evidence_level' | 'title' | 'mechanism' | 'applicability' | 'limitations' | 'evaluation_evidence'>;

/**
 * A research lesson as core-api would serve it (ADR-0020): the record carries the
 * canonical digest of its version document, and the memory policy only supplies
 * a lesson whose served document hashes to that digest (ADR-0019 amendment).
 */
function researchLesson(
  tenant: ResearchTenant,
  lesson: LessonFields,
  recordedAt: string,
  sourceEpisodes: Array<{ id: string; digest: string }>,
): { record: LessonRecord; document: LessonVersionDocument } {
  const id = stableUuid(`aeos-ceb-lesson:${tenant.enterprise_id}`, `${lesson.key}@${lesson.version}`);
  const document = {
    schema: 'aeos.experience-lesson-version/v1',
    lesson_id: id,
    enterprise_id: tenant.enterprise_id,
    company_id: tenant.company_id,
    key: lesson.key,
    version: lesson.version,
    distillation_level: lesson.distillation_level,
    evidence_level: lesson.evidence_level,
    data_origin: 'research',
    title: lesson.title,
    mechanism: lesson.mechanism,
    applicability: lesson.applicability,
    limitations: lesson.limitations,
    recommendation: null,
    source_episodes: sourceEpisodes,
    registry_ref: null,
    change: { kind: 'created', supersedes_version: null, rolled_back_to_version: null },
  } as LessonVersionDocument;
  const record: LessonRecord = {
    ...lesson,
    id,
    company_id: tenant.company_id,
    source_episode_id: null,
    digest: digestOf(document),
    // Corpus lessons are verified by the dataset's executed consequence probes; stream lessons by the manifest's admission rule.
    status: 'verified',
    data_origin: 'research',
    recommendation: null,
    evaluation: null,
    promoted_registry_item_key: null,
    registry_ref: null,
    author_principal_id: null,
    verified_by_principal_id: null,
    verified_at: null,
    // Review dates (ADR-0031) count from when the experiment recorded the lesson; prepareArmContext
    // evaluates them at that reference time, so a locked manifest replays the same regardless of the wall clock.
    review_by: new Date(Date.parse(recordedAt) + LESSON_REVIEW_DEFAULT_DAYS * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    stale: false,
    // In-memory research lessons (ADR-0040): internal dataset content, retention not modelled within an experiment.
    source_classification: 'internal',
    evidence_retain_until: null,
    evidence_expired: false,
    open_contradiction_count: 0,
    created_at: recordedAt,
    updated_at: recordedAt,
  };
  return { record, document };
}

/** Experience the dataset's fixed corpus provides (Controlled Experience Evaluation), restricted to the manifest's memory sources. */
export function corpusPools(dataset: Dataset, tenant: ResearchTenant, memorySourceTaskIds: ReadonlyArray<string>): ExperiencePools {
  const allowed = (sources: ReadonlyArray<string>) => sources.length > 0 && sources.every((id) => memorySourceTaskIds.includes(id));
  return {
    lessons: dataset.experience.lessons
      .filter((lesson) => allowed(lesson.source_task_ids))
      .map((lesson) => ({
        sourceTaskIds: [...lesson.source_task_ids],
        ...researchLesson(
          tenant,
          {
            key: lesson.key,
            version: lesson.version,
            distillation_level: lesson.distillation_level,
            evidence_level: lesson.evidence_level,
            title: lesson.title,
            mechanism: lesson.mechanism,
            applicability: lesson.applicability,
            limitations: lesson.limitations,
            evaluation_evidence: { ...lesson.evaluation_evidence, data_origin: 'research', dataset_digest: dataset.digest },
          },
          '2026-01-01T00:00:00Z',
          [],
        ),
      })),
    episodes: dataset.experience.episodes
      .filter((episode) => allowed(episode.source_task_ids))
      .map((episode) => ({
        id: stableUuid(`aeos-ceb-episode:${tenant.enterprise_id}`, `${episode.key}@${episode.version}`),
        version: episode.version,
        content: episode.content,
        sourceTaskIds: [...episode.source_task_ids],
      })),
  };
}

/** Episodic record of one executed run (End-to-End Evolution): pipeline evidence only, never the hidden oracle. */
export function episodeFromRun(params: { tenant: ResearchTenant; runId: string; task: DatasetTask; episode: ExperienceEpisode; changedFiles: ReadonlyArray<string> }): ResearchEpisode {
  return {
    id: stableUuid(`aeos-ceb-stream-episode:${params.tenant.enterprise_id}`, params.runId),
    version: 1,
    sourceTaskIds: [params.task.id],
    content: {
      work_order: params.task.visible.title,
      changed_files: [...params.changedFiles].sort(),
      verification: params.episode.outcome.verification.map((v) => `${v.criterion_ref}: ${v.result}`).join(', '),
      outcome: `${params.episode.outcome.status} by independent QA`,
    },
  };
}

/**
 * End-to-End admission rule `distilled_candidates`: every candidate the
 * deterministic distiller produced from this condition's earlier episodes that
 * cites tool evidence of its episode enters the condition's research lesson
 * pool (research tenant, in memory, never core-api). Its evidence level stays
 * as distilled (`hypothesis`) and the admission is recorded on each lesson.
 * Hidden oracle results never reach the distiller.
 */
export function lessonsFromRun(params: { tenant: ResearchTenant; runId: string; task: DatasetTask; repositoryRef: string; episode: ExperienceEpisode; recordedAt: string }): ResearchLesson[] {
  return params.episode.candidate_lessons
    .filter((candidate: CandidateLesson) => (candidate.evidence_refs ?? []).length > 0)
    .map((candidate, index) => ({
      sourceTaskIds: [params.task.id],
      ...researchLesson(
        params.tenant,
        {
          key: `ceb-stream-${params.runId}-${index + 1}`,
          version: 1,
          distillation_level: 'L1',
          evidence_level: candidate.evidence_level,
          title: candidate.statement.slice(0, 300),
          mechanism: candidate.mechanism,
          applicability: {
            repository_refs: [params.repositoryRef],
            tags: significantTokens(params.task.visible.title, params.task.visible.description).slice(0, 12),
            source: { episode_id: params.episode.id, episode_digest: params.episode.seal.digest, candidate_id: candidate.id },
          },
          limitations: [...candidate.limitations, ...(candidate.uncertainty ? [candidate.uncertainty] : [])],
          evaluation_evidence: { method: 'ceb_e2e_admission_rule', rule: 'distilled_candidates', held_out_cases: 0, data_origin: 'research' },
        },
        params.recordedAt,
        [{ id: params.episode.id, digest: params.episode.seal.digest }],
      ),
    }));
}

function episodeCandidates(pools: ExperiencePools, task: DatasetTask, tenant: ResearchTenant): { candidates: ExperienceCandidate[]; contents: LessonContent[] } {
  const taskTokens = new Set(significantTokens(task.visible.title, task.visible.description, ...task.visible.requirements.map((r) => r.statement), ...task.visible.acceptance_criteria.map((a) => a.statement)));
  const candidates: ExperienceCandidate[] = [];
  const contents: LessonContent[] = [];
  for (const episode of pools.episodes) {
    const shared = significantTokens(JSON.stringify(episode.content)).filter((token) => taskTokens.has(token));
    const relevance = Math.round(Math.min(1, shared.length / EPISODE_FULL_MATCH) * 10_000) / 10_000;
    if (relevance === 0) continue;
    candidates.push({
      kind: 'episode',
      id: episode.id,
      version: episode.version,
      digest: digestOf(episode.content),
      dataOrigin: 'research',
      // A recorded episode is a verified record of what happened, not a verified lesson.
      verified: true,
      enterpriseId: tenant.enterprise_id,
      companyId: tenant.company_id,
      companyKey: tenant.company_key,
      disclosureLevel: 'insight',
      summary: JSON.stringify(episode.content),
      relevanceScore: relevance,
      mechanismMatch: false,
      sourceRef: `aeos-research:episodes/${episode.id}`,
      selectionReason: `Episodic retrieval: ${shared.length} shared term(s) (${shared.slice(0, 5).join(', ')}); framed data_only.`,
    });
    contents.push({ id: episode.id, version: episode.version, content: episode.content });
  }
  candidates.sort((a, b) => b.relevanceScore - a.relevanceScore || (a.id < b.id ? -1 : 1));
  return { candidates, contents };
}

/** Decides what a run of `arm` receives. */
export function prepareArmContext(params: {
  arm: Arm;
  dataset: Dataset;
  task: DatasetTask;
  tenant: ResearchTenant;
  repositoryRef: string;
  pools: ExperiencePools;
}): ArmContext {
  const { arm, task, tenant } = params;
  const sources = new Map<string, string[]>();
  const memoryTask = {
    title: task.visible.title,
    description: task.visible.description,
    requirements: task.visible.requirements.map((r) => r.statement),
    acceptanceCriteria: task.visible.acceptance_criteria.map((a) => a.statement),
    risk: task.visible.risk,
    repositoryRef: params.repositoryRef,
    capabilities: [],
  };
  // Review dates are evaluated at the earliest recording time of the experiment's lessons, never the wall clock:
  // every lesson an experiment records is within its review period, and replays do not depend on when they run.
  const recorded = params.pools.lessons.map((lesson) => lesson.record.created_at).sort();
  const reviewReference = recorded[0] ?? '2026-01-01T00:00:00Z';
  const policy = (experienceArm: 'baseline' | 'with_experience', skip: boolean, lessons: ResearchLesson[] | null) =>
    decideMemory({
      now: reviewReference,
      skipExperience: skip,
      experienceArm,
      dataOrigin: 'research',
      // AEOS-owned benchmark data (ADR-0027): research Work Orders are internal (ADR-0040).
      dataClassification: 'internal',
      enterpriseId: tenant.enterprise_id,
      companyId: tenant.company_id,
      companyKey: tenant.company_key,
      task: memoryTask,
      lessons: lessons ? lessons.map((lesson) => lesson.record) : null,
      documents: lessons ? new Map(lessons.map((lesson) => [lesson.record.id, lesson.document])) : null,
    });

  if (arm === 'no_memory') {
    const decision = policy('baseline', true, null);
    return { memoryMode: 'none', skipReason: decision.reason, candidates: [], contents: [], extraConstraints: [], sources };
  }
  if (arm === 'static_instructions') {
    const decision = policy('baseline', true, null);
    return {
      memoryMode: 'none',
      skipReason: `${decision.reason} Static-instructions arm: fixed generic instructions are added to the work order constraints.`,
      candidates: [],
      contents: [],
      extraConstraints: [...params.dataset.experience.staticInstructions.constraints],
      sources,
    };
  }
  if (arm === 'episodic') {
    const { candidates, contents } = episodeCandidates(params.pools, task, tenant);
    for (const episode of params.pools.episodes) sources.set(episode.id, episode.sourceTaskIds);
    return {
      memoryMode: candidates.length > 0 ? 'episodic' : 'none',
      skipReason: candidates.length > 0 ? null : 'Episodic arm: no recorded episode shares terms with this task.',
      candidates,
      contents,
      extraConstraints: [],
      sources,
    };
  }
  const decision = policy('with_experience', false, params.pools.lessons);
  for (const lesson of params.pools.lessons) sources.set(lesson.record.id, lesson.sourceTaskIds);
  return {
    memoryMode: decision.memoryMode,
    skipReason: decision.memoryMode === 'none' ? decision.reason : null,
    candidates: decision.candidates,
    contents: decision.contents,
    extraConstraints: [],
    sources,
  };
}
