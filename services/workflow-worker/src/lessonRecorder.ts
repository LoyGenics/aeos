import type { ExperienceEpisode } from '@aeos/execution';
import {
  CoreApiError,
  type CreateLessonBody,
  type LessonOutcomeAttribution,
  type LessonOutcomeBody,
  type LessonOutcomeResponse,
  type LessonRecord,
} from './coreApi.ts';
import { significantTokens } from './memoryPolicy.ts';

/**
 * Maps an episode's distilled candidate lessons to core-api lessons
 * (ADR-0019, ADR-0020) and reports the outcomes of runs that applied lessons.
 *
 * Lessons are created as `candidate` (L1, version 1) from their recorded
 * source episode, with the episode's data origin; evaluation, verification and
 * promotion stay with people through the lesson lifecycle — the worker never
 * transitions a lesson and never submits evaluation evidence. Keys are derived
 * from the episode id and the candidate id, so recording is idempotent across
 * activity retries.
 *
 * Outcomes: core-api decides from its own records whether an observation counts
 * (run completed, metadata pins the served version and digest, episode includes
 * the run). A refusal is evidence about the run, recorded in the workflow
 * result, never a workflow failure.
 */

const MAX_TAGS = 12;
/** aeos.experience-lesson-version/v1 limits core-api validates every version document against. */
const LIMITS = { title: 200, mechanism: 4000, item: 500, technology: 100 } as const;
const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);
const clipAll = (items: ReadonlyArray<string>) => items.filter((item) => item.length > 0).map((item) => clip(item, LIMITS.item));

export function lessonKeyFor(episodeId: string, candidateId: string): string {
  return `episode-${episodeId.toLowerCase()}-${candidateId.toLowerCase()}`;
}

export interface CandidateRecordContext {
  episode: ExperienceEpisode;
  /** core-api record id of the stored episode (`ExperienceEpisodeRecord.id`). */
  episodeRecordId: string;
  episodeDigest: string;
  companyKey: string;
  workOrderKey: string;
  engineerRunId: string;
  repositoryRef: string;
  /** Work Order required capabilities (applicability axis for retrieval). */
  capabilities: ReadonlyArray<string>;
}

/** LessonCreateRequest bodies for the episode's candidates (version 1, L1, the episode's data origin, no evaluation evidence). */
export function candidateLessonBodies(context: CandidateRecordContext): CreateLessonBody[] {
  const { episode } = context;
  if (episode.data_origin !== 'production' && episode.data_origin !== 'research') return []; // synthetic_fixture is never distilled
  const dataOrigin = episode.data_origin;
  const changedFiles = episode.timeline.filter((step) => step.kind === 'action').flatMap((step) => step.targets);
  const fileTokens = changedFiles.flatMap((file) => significantTokens(file.split('/').pop()?.replace(/\.[^.]+$/, '') ?? ''));
  const tags = [...new Set([...significantTokens(episode.problem.statement), ...fileTokens])].slice(0, MAX_TAGS);

  const chains = new Map((episode.consequence_chains ?? []).map((chain) => [chain.id, chain]));
  return episode.candidate_lessons.map((candidate) => {
    // ADR-0031: a candidate distilled from a consequence chain carries its claim (chain_ref names the
    // recorded source episode) and the components and exported identifiers it is about, for retrieval.
    const claim = candidate.consequence_chain;
    const chain = claim ? chains.get(claim.chain_ref) : undefined;
    const components = claim ? [...new Set([...claim.action_components, ...claim.via_components, ...claim.affected_components])] : [];
    const symbols = chain ? chain.action.symbols : [];
    const componentTokens = [...components.flatMap((file) => significantTokens(file.split('/').pop()?.replace(/\.[^.]+$/, '') ?? '')), ...symbols.map((name) => name.toLowerCase())];
    return {
      company_key: context.companyKey,
      source_episode_ids: [context.episodeRecordId],
      key: lessonKeyFor(episode.id, candidate.id),
      version: 1,
      distillation_level: 'L1',
      evidence_level: candidate.evidence_level,
      data_origin: dataOrigin,
      // A title is at most 200 characters; the full statement's situation and outcome stay in context and consequence.
      title: clip(candidate.statement, LIMITS.title),
      mechanism: clip(candidate.mechanism, LIMITS.mechanism),
      applicability: {
        technologies: candidate.applicability.technologies.map((t) => ({ ...t, name: clip(t.name, LIMITS.technology), ...(t.range ? { range: clip(t.range, LIMITS.technology) } : {}) })),
        conditions: clipAll(candidate.applicability.conditions),
        not_applicable_when: clipAll(candidate.applicability.not_applicable_when),
        repository_refs: [context.repositoryRef],
        capabilities: [...context.capabilities],
        risk_levels: [episode.governing_risk],
        files: changedFiles,
        tags: claim ? [...new Set([...componentTokens, ...tags])].slice(0, MAX_TAGS) : tags,
        ...(claim ? { components, symbols, consequence_chain: { ...claim, chain_ref: `${context.episodeRecordId}#${claim.chain_ref}` } } : {}),
        ...(candidate.context ? { context: candidate.context } : {}),
        ...(candidate.consequence ? { consequence: candidate.consequence } : {}),
        ...(candidate.uncertainty ? { uncertainty: candidate.uncertainty } : {}),
        evidence_refs: candidate.evidence_refs ?? [],
        source: {
          episode_id: episode.id,
          episode_version: episode.provenance.version,
          episode_digest: context.episodeDigest,
          candidate_id: candidate.id,
          work_order_key: context.workOrderKey,
          execution_id: context.engineerRunId,
          data_origin: episode.data_origin,
          outcome: episode.outcome.status,
        },
      },
      limitations: clipAll(candidate.limitations),
      // Only when the episode's evidence supports one; the candidate (and so the recommendation) is a hypothesis.
      ...(candidate.recommendation ? { recommendation: { action: candidate.recommendation.action, subject: candidate.recommendation.subject } } : {}),
    };
  });
}

export interface CandidateRecordResult {
  recorded: LessonRecord[];
  /** Candidates core-api refused (4xx), kept as evidence; the workflow continues. */
  refused: Array<{ key: string; status: number; detail: string | null; problems: string[] }>;
}

/** Creates the lessons that do not exist yet (by key; a person may have revised one since); returns every lesson of this episode. */
export async function recordCandidateLessons(
  api: { listLessons(): Promise<LessonRecord[]>; createLesson(body: CreateLessonBody): Promise<LessonRecord> },
  bodies: ReadonlyArray<CreateLessonBody>,
): Promise<CandidateRecordResult> {
  const result: CandidateRecordResult = { recorded: [], refused: [] };
  if (bodies.length === 0) return result;
  const existing = new Map((await api.listLessons()).map((lesson) => [lesson.key, lesson]));
  for (const body of bodies) {
    const found = existing.get(body.key);
    if (found) {
      result.recorded.push(found);
      continue;
    }
    try {
      result.recorded.push(await api.createLesson(body));
    } catch (error) {
      if (!(error instanceof CoreApiError && error.permanent)) throw error; // transient: the activity retries (idempotent by key)
      result.refused.push({ key: body.key, status: error.status, detail: error.detail, problems: error.problems });
    }
  }
  return result;
}

/** A lesson pinned in the run's finalized execution metadata (`harness.experience_refs`). */
export interface LessonPin {
  id: string;
  version: number;
  digest: string;
}

export interface LessonOutcomeReport {
  lessonId: string;
  pinnedVersion: number;
  pinnedDigest: string;
  agentRunId: string;
  /** core-api record id of the episode that includes the run, or null when no episode was recorded. */
  episodeId: string | null;
  status: 'recorded' | 'already_recorded' | 'refused' | 'not_reported' | 'error';
  /** Problem codes core-api returned (e.g. `outcome.pin_mismatch`, `outcome.run_not_completed`). */
  problems: string[];
  detail: string | null;
  outcomeId: string | null;
  regressed: boolean | null;
  action: 'none' | 'deprecated' | null;
  /**
   * core-api's attribution of the recorded outcome (ADR-0031): the exact version and digest the
   * run received, the supplied context, whether the run touched the lesson's component and what
   * its checks showed, and an association label (helped, harmed, no observable effect) — never causal.
   */
  attribution: LessonOutcomeAttribution | null;
}

export function lessonOutcomeBody(agentRunId: string, episodeRecordId: string): LessonOutcomeBody {
  return { agent_run_id: agentRunId, episode_id: episodeRecordId };
}

/**
 * Reports one outcome per lesson pinned in the engineer run. Idempotent across
 * activity retries (`outcome.duplicate` means it was already recorded); every
 * refusal or error is returned as evidence and never thrown.
 */
export async function reportLessonOutcomes(
  api: { recordLessonOutcome(id: string, body: LessonOutcomeBody): Promise<LessonOutcomeResponse> },
  pins: ReadonlyArray<LessonPin>,
  agentRunId: string,
  episodeRecordId: string | null,
): Promise<LessonOutcomeReport[]> {
  const reports: LessonOutcomeReport[] = [];
  const seen = new Set<string>();
  for (const pin of pins) {
    if (seen.has(pin.id)) continue;
    seen.add(pin.id);
    const base = { lessonId: pin.id, pinnedVersion: pin.version, pinnedDigest: pin.digest, agentRunId, episodeId: episodeRecordId };
    const empty = { problems: [], detail: null, outcomeId: null, regressed: null, action: null, attribution: null };
    if (episodeRecordId === null) {
      reports.push({ ...base, ...empty, status: 'not_reported', detail: 'No experience episode was recorded for this run, so there is no outcome to report.' });
      continue;
    }
    try {
      const response = await api.recordLessonOutcome(pin.id, lessonOutcomeBody(agentRunId, episodeRecordId));
      reports.push({
        ...base,
        status: 'recorded',
        problems: [],
        detail: null,
        outcomeId: response.outcome.id,
        regressed: response.outcome.regressed,
        action: response.outcome.action,
        attribution: response.outcome.attribution ?? null,
      });
    } catch (error) {
      if (error instanceof CoreApiError && error.permanent) {
        const duplicate = error.problems.includes('outcome.duplicate');
        reports.push({ ...base, ...empty, status: duplicate ? 'already_recorded' : 'refused', problems: error.problems, detail: error.detail });
      } else {
        reports.push({ ...base, ...empty, status: 'error', detail: error instanceof Error ? error.message : String(error) });
      }
    }
  }
  return reports;
}
