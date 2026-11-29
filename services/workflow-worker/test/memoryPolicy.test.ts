import { describe, expect, it } from 'vitest';
import type { LessonRecord } from '../src/coreApi.ts';
import { decideMemory, type MemoryPolicyInput } from '../src/memoryPolicy.ts';

const COMPANY = '0193f3a0-0000-7000-8000-0000000000c1';
const lesson = (overrides: Partial<LessonRecord>): LessonRecord => ({
  id: crypto.randomUUID(), company_id: COMPANY, source_episode_id: null, key: 'lesson', version: 1, distillation_level: 'L1', status: 'verified',
  evidence_level: 'hypothesis', title: 'Rounding discounts', mechanism: 'Truncation drops half cents.', applicability: {}, limitations: [],
  evaluation_evidence: {}, promoted_registry_item_key: null, created_at: '2026-11-29T00:00:00Z', updated_at: '2026-11-29T00:00:00Z', ...overrides,
});
const input = (overrides: Partial<MemoryPolicyInput> = {}): MemoryPolicyInput => ({
  skipExperience: false, experienceArm: null, dataOrigin: 'production', enterpriseId: '0193f3a0-0000-7000-8000-0000000000aa', companyId: COMPANY, companyKey: 'software',
  task: { title: 'Round invoice discounts', description: 'Discounts truncate half cents.', requirements: ['Discounts round half up.'], acceptanceCriteria: [], risk: 'medium', repositoryRef: 'github.com/a/invoices', capabilities: ['billing'] },
  lessons: [],
  ...overrides,
});

describe('memory policy', () => {
  it('turns memory off for skip_experience, baseline arms and research runs without an experience arm', () => {
    expect(decideMemory(input({ skipExperience: true }))).toMatchObject({ memoryMode: 'none', reason: expect.stringMatching(/skip_experience/) });
    expect(decideMemory(input({ experienceArm: 'baseline' }))).toMatchObject({ memoryMode: 'none', reason: expect.stringMatching(/baseline/) });
    expect(decideMemory(input({ dataOrigin: 'research' })).memoryMode).toBe('none');
    const applicable = lesson({ applicability: { repository_refs: ['github.com/a/invoices'], tags: ['discounts', 'round'] } });
    expect(decideMemory(input({ dataOrigin: 'research', experienceArm: 'with_experience', lessons: [applicable] })).memoryMode).toBe('consequence_aware');
  });

  it('retrieves only verified, same-company, non-synthetic, applicable lessons and ranks by applicability and evidence', () => {
    const strong = lesson({ key: 'strong', evidence_level: 'supported', evaluation_evidence: { held_out_cases: 5 }, applicability: { repository_refs: ['github.com/a/invoices'], capabilities: ['billing'], tags: ['discounts', 'round', 'invoice'] } });
    const weak = lesson({ key: 'weak', applicability: { repository_refs: ['github.com/a/invoices'], tags: ['discounts'] } });
    const decision = decideMemory(input({
      lessons: [
        weak,
        strong,
        lesson({ key: 'candidate', status: 'candidate', applicability: strong.applicability }),
        lesson({ key: 'deprecated', status: 'deprecated', applicability: strong.applicability }),
        lesson({ key: 'retired', status: 'retired', applicability: strong.applicability }),
        lesson({ key: 'promoted', status: 'promoted', applicability: strong.applicability }),
        lesson({ key: 'foreign', company_id: '0193f3a0-0000-7000-8000-0000000000c2', applicability: strong.applicability }),
        lesson({ key: 'synthetic', applicability: { ...strong.applicability, data_origin: 'synthetic_fixture' } }),
        lesson({ key: 'unrelated', title: 'Kubernetes ingress timeouts', applicability: { repository_refs: ['github.com/a/other'], tags: ['ingress'] } }),
      ],
    }));
    expect(decision.memoryMode).toBe('consequence_aware');
    expect(decision.candidates.map((c) => c.id)).toEqual([strong.id, weak.id]);
    expect(decision.candidates[0]).toMatchObject({ verified: true, mechanismMatch: true, disclosureLevel: 'insight', companyId: COMPANY });
    expect(decision.candidates[0]?.relevanceScore).toBeGreaterThan(decision.candidates[1]?.relevanceScore ?? 1);
    expect(Object.fromEntries(decision.excluded.map((e) => [e.key, e.reason]))).toEqual({
      candidate: 'status candidate', deprecated: 'status deprecated', retired: 'status retired', promoted: 'status promoted',
      foreign: 'another company', synthetic: 'synthetic_fixture', unrelated: 'not applicable to this task',
    });
  });

  it('turns memory off when no verified lesson applies', () => {
    const decision = decideMemory(input({ lessons: [lesson({ status: 'candidate' })] }));
    expect(decision).toMatchObject({ memoryMode: 'none', candidates: [], reason: expect.stringMatching(/No applicable verified lesson/) });
  });
});
