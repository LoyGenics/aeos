/**
 * Experience usefulness over time (ADR-0012 §9, ADR-0019): relates the
 * experience supplied to each run (`applied_experience` of sealed episodes)
 * to the run's independently verified outcome.
 *
 * Counts only, no causal claim: a lesson applied in accepted runs is not shown
 * to have caused the acceptance. Causal estimates need the controlled
 * comparisons of the Research Lab (paired baseline arms, `computeLearningEconomics`).
 * `synthetic_fixture` episodes are excluded.
 */

export interface UsefulnessEpisode {
  readonly data_origin: 'production' | 'research' | 'synthetic_fixture';
  readonly outcome: { readonly status: 'accepted' | 'rejected' | 'abandoned' | 'partially_resolved' };
  readonly regressions: ReadonlyArray<{ readonly status: 'open' | 'resolved' | 'accepted_risk' }>;
  readonly applied_experience?: ReadonlyArray<{
    readonly skip_experience: boolean;
    readonly refs: ReadonlyArray<{ readonly kind: 'episode' | 'lesson'; readonly id: string; readonly version: number; readonly digest: string }>;
  }>;
}

export interface OutcomeCounts {
  runs: number;
  accepted: number;
  rejected: number;
  other: number;
  withOpenRegressions: number;
  /** accepted / runs, null without runs. */
  acceptanceRate: number | null;
}

export interface ExperienceUsefulnessReport {
  byRef: Array<{ kind: 'episode' | 'lesson'; id: string; version: number; digest: string; outcomes: OutcomeCounts }>;
  withExperience: OutcomeCounts;
  withoutExperience: OutcomeCounts;
  /** Episodes that do not say what experience their runs received (recorded before ADR-0019). */
  unrecorded: number;
  excludedSynthetic: number;
}

function emptyCounts(): OutcomeCounts {
  return { runs: 0, accepted: 0, rejected: 0, other: 0, withOpenRegressions: 0, acceptanceRate: null };
}

function add(counts: OutcomeCounts, episode: UsefulnessEpisode): void {
  counts.runs += 1;
  if (episode.outcome.status === 'accepted') counts.accepted += 1;
  else if (episode.outcome.status === 'rejected') counts.rejected += 1;
  else counts.other += 1;
  if (episode.regressions.some((r) => r.status === 'open')) counts.withOpenRegressions += 1;
  counts.acceptanceRate = Number((counts.accepted / counts.runs).toFixed(6));
}

export function summarizeExperienceUsefulness(episodes: ReadonlyArray<UsefulnessEpisode>): ExperienceUsefulnessReport {
  const byRef = new Map<string, ExperienceUsefulnessReport['byRef'][number]>();
  const withExperience = emptyCounts();
  const withoutExperience = emptyCounts();
  let unrecorded = 0;
  let excludedSynthetic = 0;

  for (const episode of episodes) {
    if (episode.data_origin === 'synthetic_fixture') {
      excludedSynthetic += 1;
      continue;
    }
    if (!episode.applied_experience || episode.applied_experience.length === 0) {
      unrecorded += 1;
      continue;
    }
    const refs = new Map<string, { kind: 'episode' | 'lesson'; id: string; version: number; digest: string }>();
    for (const applied of episode.applied_experience) {
      for (const ref of applied.refs) refs.set(`${ref.kind}:${ref.id}@${ref.version}#${ref.digest}`, ref);
    }
    add(refs.size > 0 ? withExperience : withoutExperience, episode);
    for (const [key, ref] of refs) {
      const entry = byRef.get(key) ?? { kind: ref.kind, id: ref.id, version: ref.version, digest: ref.digest, outcomes: emptyCounts() };
      add(entry.outcomes, episode);
      byRef.set(key, entry);
    }
  }

  return {
    byRef: [...byRef.values()].sort((a, b) => (a.id === b.id ? a.version - b.version : a.id < b.id ? -1 : 1)),
    withExperience,
    withoutExperience,
    unrecorded,
    excludedSynthetic,
  };
}
