import type { ExperienceLesson, ExperienceLessonDetail, LessonStatus } from '../../api/types';
import type { BadgeTone } from '../../components/Badge';

/** Labels and lifecycle rules shared by the lesson list and the lesson detail page (ADR-0020). */

export type DistillationLevel = ExperienceLesson['distillation_level'];
export type EvidenceLevel = ExperienceLesson['evidence_level'];
export type RegistryItemType = 'standard' | 'skill' | 'golden_path';
export type PromotionLevel = 'L2' | 'L3';
export type LessonVersion = ExperienceLessonDetail['versions'][number];
export type LessonEvent = ExperienceLessonDetail['events'][number];

export const LESSON_STATUSES: readonly LessonStatus[] = [
  'candidate',
  'evaluated',
  'verified',
  'promoted',
  'monitored',
  'stale',
  'deprecated',
  'retired',
  'rejected',
];
export const DISTILLATION_LEVELS: readonly DistillationLevel[] = ['L0', 'L1', 'L2', 'L3'];

export const distillationMeta: Record<DistillationLevel, { shortLabel: string; label: string; meaning: string; tone: BadgeTone }> = {
  L0: {
    shortLabel: 'L0 · Raw Trace',
    label: 'L0 — Raw Episode Trace',
    meaning: 'Pointer to recorded episode evidence; distilled into an L1 insight before it can be verified.',
    tone: 'outline',
  },
  L1: {
    shortLabel: 'L1 · Verified Insight',
    label: 'L1 — Verified Insight',
    meaning: 'Diagnostic or causal finding, verified on held-out episodes from other Work Orders.',
    tone: 'neutral',
  },
  L2: {
    shortLabel: 'L2 · Procedural Intelligence',
    label: 'L2 — Procedural Intelligence',
    meaning: 'Repeatable procedure carried by a released Standards registry version (standard or skill).',
    tone: 'accent',
  },
  L3: {
    shortLabel: 'L3 · Executable Capability',
    label: 'L3 — Executable Capability',
    meaning: 'Executable skill or golden path carried by a released Standards registry version.',
    tone: 'success',
  },
};

export const lessonStatusMeta: Record<LessonStatus, { label: string; tone: BadgeTone; retrievable: boolean }> = {
  candidate: { label: 'Candidate', tone: 'outline', retrievable: false },
  evaluated: { label: 'Evaluated', tone: 'warning', retrievable: false },
  verified: { label: 'Verified', tone: 'success', retrievable: true },
  promoted: { label: 'Promoted', tone: 'accent', retrievable: true },
  monitored: { label: 'Monitored', tone: 'success', retrievable: true },
  stale: { label: 'Stale (review due)', tone: 'warning', retrievable: false },
  deprecated: { label: 'Deprecated', tone: 'warning', retrievable: false },
  retired: { label: 'Retired', tone: 'neutral', retrievable: false },
  rejected: { label: 'Rejected', tone: 'danger', retrievable: false },
};

export const evidenceLevelLabel: Record<EvidenceLevel, string> = {
  hypothesis: 'Hypothesis',
  supported: 'Supported',
};

/**
 * Which status changes the UI offers, mirroring core-api's transition table
 * (Aeos::LessonGates::ALLOWED_TRANSITIONS). The server still decides; a
 * refusal is shown verbatim.
 */
export const LESSON_TRANSITIONS: Record<LessonStatus, readonly LessonStatus[]> = {
  candidate: ['evaluated', 'rejected', 'deprecated', 'retired'],
  evaluated: ['evaluated', 'verified', 'rejected', 'deprecated', 'retired'],
  verified: ['promoted', 'monitored', 'stale', 'deprecated', 'retired'],
  promoted: ['promoted', 'monitored', 'deprecated', 'retired'],
  monitored: ['promoted', 'stale', 'deprecated', 'retired'],
  stale: ['evaluated', 'deprecated', 'retired'],
  deprecated: ['retired'],
  rejected: ['retired'],
  retired: [],
};

export function canTransition(from: LessonStatus, to: LessonStatus): boolean {
  return LESSON_TRANSITIONS[from].includes(to);
}

/** Registry item types that may carry each promotion level (L2: standard/skill, L3: skill/golden path). */
export const PROMOTION_TYPES: Record<PromotionLevel, readonly RegistryItemType[]> = {
  L2: ['standard', 'skill'],
  L3: ['skill', 'golden_path'],
};

export const registryItemTypeLabel: Record<RegistryItemType, string> = {
  standard: 'Standard',
  skill: 'Skill',
  golden_path: 'Golden path',
};

export const versionChangeLabel: Record<LessonVersion['change_kind'], string> = {
  created: 'Created',
  revised: 'Revised',
  promoted: 'Promoted via registry',
  rolled_back: 'Rolled back',
};

export const eventTypeLabel: Record<LessonEvent['event_type'], string> = {
  created: 'Created',
  transitioned: 'Status changed',
  evaluated: 'Held-out evaluation recorded',
  revised: 'Revised',
  promoted: 'Promoted',
  rolled_back: 'Rolled back',
  contradiction_flagged: 'Contradiction flagged',
  contradiction_resolved: 'Contradiction resolved',
  outcome_recorded: 'Outcome recorded',
};

export function shortDigest(digest: string, length = 12): string {
  const [algorithm, hex] = digest.includes(':') ? digest.split(':', 2) : [null, digest];
  const raw = hex ?? '';
  const shortened = raw.length > length ? `${raw.slice(0, length)}…` : raw;
  return algorithm ? `${algorithm}:${shortened}` : shortened;
}

export function shortId(id: string): string {
  return id.length > 8 ? `${id.slice(0, 8)}…` : id;
}

/**
 * Versions a person may restore: earlier versions that reached `verified` (with
 * a passed evaluation of that version) or were carried by a registry version.
 * The server applies the same rule; the list only guides the choice.
 */
export function restorableVersions(lesson: ExperienceLessonDetail): LessonVersion[] {
  return lesson.versions
    .filter((version) => version.version < lesson.version)
    .filter((version) => {
      const verified =
        lesson.evaluations.some((evaluation) => evaluation.lesson_version === version.version && evaluation.passed) &&
        lesson.events.some((event) => event.lesson_version === version.version && event.to_status === 'verified');
      return verified || version.registry_item_version_id !== null;
    })
    .sort((a, b) => b.version - a.version);
}
