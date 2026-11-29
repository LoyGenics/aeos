import { describe, expect, it } from 'vitest';
import { summarizeExperienceUsefulness, type UsefulnessEpisode } from '../src/index.ts';

const lesson = { kind: 'lesson' as const, id: '0193f3a0-0000-7000-8000-000000000901', version: 1, digest: `sha256:${'a'.repeat(64)}` };
const episode = (status: 'accepted' | 'rejected', refs: Array<typeof lesson> | null, extra: Partial<UsefulnessEpisode> = {}): UsefulnessEpisode => ({
  data_origin: 'production',
  outcome: { status },
  regressions: [],
  ...(refs === null ? {} : { applied_experience: [{ skip_experience: refs.length === 0, refs }] }),
  ...extra,
});

describe('experience usefulness', () => {
  it('relates applied lessons to verified outcomes and keeps runs without experience as the comparison group', () => {
    const report = summarizeExperienceUsefulness([
      episode('accepted', [lesson]),
      episode('rejected', [lesson], { regressions: [{ status: 'open' }] }),
      episode('accepted', [lesson, { ...lesson, version: 2, digest: `sha256:${'b'.repeat(64)}` }]),
      episode('accepted', []),
      episode('rejected', null),
      episode('accepted', [lesson], { data_origin: 'synthetic_fixture' }),
    ]);
    expect(report.byRef.map((r) => [r.version, r.outcomes.runs, r.outcomes.accepted, r.outcomes.withOpenRegressions])).toEqual([
      [1, 3, 2, 1],
      [2, 1, 1, 0],
    ]);
    expect(report.byRef[0]?.outcomes.acceptanceRate).toBe(0.666667);
    expect(report.withExperience).toMatchObject({ runs: 3, accepted: 2, rejected: 1 });
    expect(report.withoutExperience).toMatchObject({ runs: 1, accepted: 1, acceptanceRate: 1 });
    expect(report.unrecorded).toBe(1);
    expect(report.excludedSynthetic).toBe(1);
  });
});
