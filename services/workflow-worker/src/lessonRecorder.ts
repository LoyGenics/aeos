import type { ExperienceEpisode } from '@aeos/execution';
import type { CreateLessonBody, LessonRecord } from './coreApi.ts';
import { significantTokens } from './memoryPolicy.ts';

/**
 * Maps an episode's distilled candidate lessons to core-api lesson records
 * (ADR-0019). Lessons are created as `candidate` linked to their source
 * episode; evaluation, verification and promotion stay with people through the
 * lesson lifecycle — the worker never transitions a lesson.
 *
 * Keys are derived from the episode id and the candidate id, so recording is
 * idempotent across activity retries.
 */

const MAX_TAGS = 12;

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

export function candidateLessonBodies(context: CandidateRecordContext): CreateLessonBody[] {
  const { episode } = context;
  const changedFiles = episode.timeline.filter((step) => step.kind === 'action').flatMap((step) => step.targets);
  const fileTokens = changedFiles.flatMap((file) => significantTokens(file.split('/').pop()?.replace(/\.[^.]+$/, '') ?? ''));
  const tags = [...new Set([...significantTokens(episode.problem.statement), ...fileTokens])].slice(0, MAX_TAGS);

  return episode.candidate_lessons.map((candidate) => ({
    company_key: context.companyKey,
    source_episode_id: context.episodeRecordId,
    key: lessonKeyFor(episode.id, candidate.id),
    version: 1,
    distillation_level: 'L1',
    evidence_level: candidate.evidence_level,
    title: candidate.statement,
    mechanism: candidate.mechanism,
    applicability: {
      technologies: candidate.applicability.technologies,
      conditions: candidate.applicability.conditions,
      not_applicable_when: candidate.applicability.not_applicable_when,
      repository_refs: [context.repositoryRef],
      capabilities: [...context.capabilities],
      risk_levels: [episode.governing_risk],
      files: changedFiles,
      tags,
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
    limitations: candidate.limitations,
  }));
}

/** Creates the lessons that do not exist yet (by key); returns every lesson of this episode. */
export async function recordCandidateLessons(
  api: { listLessons(): Promise<LessonRecord[]>; createLesson(body: CreateLessonBody): Promise<LessonRecord> },
  bodies: ReadonlyArray<CreateLessonBody>,
): Promise<LessonRecord[]> {
  if (bodies.length === 0) return [];
  const existing = new Map((await api.listLessons()).map((lesson) => [`${lesson.key}@${lesson.version}`, lesson]));
  const recorded: LessonRecord[] = [];
  for (const body of bodies) {
    const found = existing.get(`${body.key}@${body.version}`);
    recorded.push(found ?? (await api.createLesson(body)));
  }
  return recorded;
}
