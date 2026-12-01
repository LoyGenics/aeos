import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { digestOf } from '@aeos/contracts';
import type { LessonRecord, LessonVersionDocument } from '../src/coreApi.ts';
import { decideMemory, lessonAvailabilityProblem, screenLessons, versionDocumentProblem, type MemoryPolicyInput } from '../src/memoryPolicy.ts';

const COMPANY = '0193f3a0-0000-7000-8000-0000000000c1';
const ENTERPRISE = '0193f3a0-0000-7000-8000-0000000000aa';

/** The served version document (as GET /experience/lessons/{id} returns it) and the record carrying its digest. */
function served(overrides: Partial<LessonRecord> = {}): { lesson: LessonRecord; document: LessonVersionDocument } {
  const base: LessonRecord = {
    id: crypto.randomUUID(), company_id: COMPANY, source_episode_id: null, key: 'lesson', version: 1, digest: '', distillation_level: 'L1', status: 'verified',
    evidence_level: 'hypothesis', data_origin: 'production', title: 'Rounding discounts', mechanism: 'Truncation drops half cents.',
    applicability: { technologies: [], conditions: [], not_applicable_when: [] }, limitations: [], recommendation: null, evaluation_evidence: {}, evaluation: null,
    promoted_registry_item_key: null, registry_ref: null, author_principal_id: null, verified_by_principal_id: null, verified_at: null,
    review_by: '2099-01-01T00:00:00Z', stale: false, source_classification: 'internal', evidence_retain_until: null, evidence_expired: false,
    open_contradiction_count: 0, created_at: '2026-11-29T00:00:00Z', updated_at: '2026-11-29T00:00:00Z', ...overrides,
  };
  const document: LessonVersionDocument = {
    schema: 'aeos.experience-lesson-version/v1', lesson_id: base.id, enterprise_id: ENTERPRISE, company_id: base.company_id, key: base.key, version: base.version,
    distillation_level: base.distillation_level, evidence_level: base.evidence_level, data_origin: base.data_origin, title: base.title, mechanism: base.mechanism,
    applicability: base.applicability, limitations: base.limitations, recommendation: base.recommendation, source_episodes: [], registry_ref: null,
    change: { kind: 'created', supersedes_version: null, rolled_back_to_version: null },
  };
  return { lesson: { ...base, digest: overrides.digest ?? digestOf(document) }, document };
}

const input = (overrides: Partial<MemoryPolicyInput> = {}): MemoryPolicyInput => ({
  skipExperience: false, experienceArm: null, dataOrigin: 'production', dataClassification: 'internal', enterpriseId: ENTERPRISE, companyId: COMPANY, companyKey: 'software',
  task: { title: 'Round invoice discounts', description: 'Discounts truncate half cents.', requirements: ['Discounts round half up.'], acceptanceCriteria: [], risk: 'medium', repositoryRef: 'github.com/a/invoices', capabilities: ['billing'] },
  lessons: [],
  ...overrides,
});

const documentsOf = (...entries: Array<{ lesson: LessonRecord; document: LessonVersionDocument }>) => new Map(entries.map((e) => [e.lesson.id, e.document]));

const APPLICABLE = { technologies: [], conditions: [], not_applicable_when: [], repository_refs: ['github.com/a/invoices'], capabilities: ['billing'], tags: ['discounts', 'round', 'invoice'] };

describe('memory policy', () => {
  it('turns memory off for skip_experience, baseline arms and research runs without an experience arm', () => {
    expect(decideMemory(input({ skipExperience: true }))).toMatchObject({ memoryMode: 'none', reason: expect.stringMatching(/skip_experience/) });
    expect(decideMemory(input({ experienceArm: 'baseline' }))).toMatchObject({ memoryMode: 'none', reason: expect.stringMatching(/baseline/) });
    expect(decideMemory(input({ dataOrigin: 'research' })).memoryMode).toBe('none');
    const research = served({ data_origin: 'research', applicability: { ...APPLICABLE, tags: ['discounts', 'round'] } });
    const decision = decideMemory(input({ dataOrigin: 'research', experienceArm: 'with_experience', lessons: [research.lesson], documents: documentsOf(research) }));
    expect(decision.memoryMode).toBe('consequence_aware');
  });

  it('retrieves verified and monitored L1 lessons of the company and data origin, pinned by the served version and digest', () => {
    const strong = served({
      key: 'strong', evidence_level: 'supported', applicability: APPLICABLE,
      evaluation: {
        id: crypto.randomUUID(), lesson_version: 1, lesson_digest: 'sha256:0', evaluator_principal_id: crypto.randomUUID(), passed: true, case_count: 5, passed_case_count: 5,
        regression_count: 0, applied_case_count: 0, outcome_problems: [], learning_cost: [], digest: 'sha256:0', evaluated_at: '2026-11-29T00:00:00Z',
      },
    });
    const monitored = served({ key: 'monitored', status: 'monitored', applicability: { ...APPLICABLE, tags: ['discounts'] } });
    const others = {
      candidate: served({ key: 'candidate', status: 'candidate', applicability: APPLICABLE }),
      rejected: served({ key: 'rejected', status: 'rejected', applicability: APPLICABLE }),
      deprecated: served({ key: 'deprecated', status: 'deprecated', applicability: APPLICABLE }),
      retired: served({ key: 'retired', status: 'retired', applicability: APPLICABLE }),
      contradicted: served({ key: 'contradicted', open_contradiction_count: 1, applicability: APPLICABLE }),
      promoted: served({ key: 'promoted', status: 'promoted', distillation_level: 'L2', applicability: APPLICABLE }),
      registry: served({
        key: 'registry', status: 'monitored', distillation_level: 'L2', applicability: APPLICABLE,
        registry_ref: { registry_item_version_id: crypto.randomUUID(), item_type: 'skill', key: 'impact-analysis', version: '0.1.0', digest: `sha256:${'b'.repeat(64)}` },
      }),
      foreign: served({ key: 'foreign', company_id: '0193f3a0-0000-7000-8000-0000000000c2', applicability: APPLICABLE }),
      research: served({ key: 'research', data_origin: 'research', applicability: APPLICABLE }),
      synthetic: served({ key: 'synthetic', applicability: { ...APPLICABLE, data_origin: 'synthetic_fixture' } }),
      undigested: served({ key: 'undigested', digest: 'not-a-digest', applicability: APPLICABLE }),
      unrelated: served({ key: 'unrelated', title: 'Kubernetes ingress timeouts', applicability: { repository_refs: ['github.com/a/other'], tags: ['ingress'] } }),
    };
    const lessons = [monitored.lesson, strong.lesson, ...Object.values(others).map((o) => o.lesson)];
    const decision = decideMemory(input({ lessons, documents: documentsOf(strong, monitored, ...Object.values(others)) }));

    expect(decision.memoryMode).toBe('consequence_aware');
    expect(decision.candidates.map((c) => c.id)).toEqual([strong.lesson.id, monitored.lesson.id]);
    // Pinned exactly as served; the supplied content is the served version document.
    expect(decision.candidates[0]).toMatchObject({ version: 1, digest: strong.lesson.digest, verified: true, mechanismMatch: true, disclosureLevel: 'insight', companyId: COMPANY });
    expect(decision.contents[0]).toEqual({ id: strong.lesson.id, version: 1, content: strong.document });
    expect(decision.candidates[0]?.relevanceScore).toBeGreaterThan(decision.candidates[1]?.relevanceScore ?? 1);
    expect(Object.fromEntries(decision.excluded.map((e) => [e.key, e.reason]))).toEqual({
      candidate: 'status candidate', rejected: 'status rejected', deprecated: 'status deprecated', retired: 'status retired', promoted: 'status promoted',
      registry: 'carried by the standards registry (reaches agents as a standard or skill)', foreign: 'another company',
      research: 'research lesson for a production run', synthetic: 'synthetic_fixture', undigested: 'served digest or version missing or malformed',
      unrelated: 'not applicable to this task', contradicted: 'unresolved or unknown contradictions',
    });
  });

  it('excludes a lesson whose served version document is missing or does not hash to the served digest (no client-side pin)', () => {
    const missing = served({ key: 'missing', applicability: APPLICABLE });
    const tampered = served({ key: 'tampered', applicability: APPLICABLE });
    const otherVersion = served({ key: 'other-version', applicability: APPLICABLE });
    const documents = new Map<string, LessonVersionDocument>([
      [tampered.lesson.id, { ...tampered.document, mechanism: 'Edited after sealing.' }],
      [otherVersion.lesson.id, { ...otherVersion.document, version: 2 }],
    ]);
    const decision = decideMemory(input({ lessons: [missing.lesson, tampered.lesson, otherVersion.lesson], documents }));
    expect(decision.memoryMode).toBe('none');
    expect(Object.fromEntries(decision.excluded.map((e) => [e.key, e.reason]))).toEqual({
      missing: 'served version document unavailable',
      tampered: 'served version document does not match the served digest',
      'other-version': 'served version document is not this lesson version',
    });
    expect(versionDocumentProblem(missing.lesson, missing.document)).toBeNull();
    // Screening names exactly the lessons whose documents the worker fetches.
    expect(screenLessons(input({ lessons: [missing.lesson, tampered.lesson] })).eligible.map((e) => e.lesson.key).sort()).toEqual(['missing', 'tampered']);
  });

  it('never retrieves a stale lesson: status, the served flag, a passed or missing review date (evaluation at read, ADR-0031)', () => {
    const fresh = served({ key: 'fresh', applicability: APPLICABLE });
    const flagged = served({ key: 'flagged', stale: true, applicability: APPLICABLE });
    const status = served({ key: 'status', status: 'stale', applicability: APPLICABLE });
    const due = served({ key: 'due', review_by: '2026-01-01T00:00:00Z', applicability: APPLICABLE });
    const missing = served({ key: 'missing', review_by: null, applicability: APPLICABLE });
    const all = [fresh, flagged, status, due, missing];
    const decision = decideMemory(input({ lessons: all.map((e) => e.lesson), documents: documentsOf(...all) }));
    expect(decision.candidates.map((c) => c.id)).toEqual([fresh.lesson.id]);
    expect(Object.fromEntries(decision.excluded.map((e) => [e.key, e.reason]))).toEqual({
      flagged: 'stale: past its review date, needs re-verification by a person',
      status: 'status stale',
      due: 'stale (review_due): needs re-verification by a person',
      missing: 'stale (review_date_missing): needs re-verification by a person',
    });
    // The worker's clock decides even when core-api has not swept yet.
    expect(lessonAvailabilityProblem(fresh.lesson, { companyId: COMPANY, dataOrigin: 'production', dataClassification: 'internal', now: '2099-01-01T00:00:00Z' })).toMatch(/review_due/);
  });

  it('applies the shared review-date vectors exactly like core-api and @aeos/contracts', () => {
    const vectors = JSON.parse(readFileSync(new URL('../../../packages/contracts/test-vectors/lesson-gates.json', import.meta.url), 'utf8')) as {
      review: Array<{ name: string; facts: { status: LessonRecord['status']; registry_ref: boolean; review_by: string | null; now: string }; expected: { stale: boolean } }>;
    };
    for (const vector of vectors.review) {
      const { lesson } = served({
        status: vector.facts.status, review_by: vector.facts.review_by,
        ...(vector.facts.registry_ref ? { registry_ref: { registry_item_version_id: crypto.randomUUID(), item_type: 'skill', key: 'k', version: '1', digest: `sha256:${'c'.repeat(64)}` } } : {}),
      });
      const problem = lessonAvailabilityProblem(lesson, { companyId: COMPANY, dataOrigin: 'production', dataClassification: 'internal', now: vector.facts.now });
      // Retrievable statuses and registry rules are checked first; staleness must never let a lesson through.
      if (vector.expected.stale) expect(problem, vector.name).not.toBeNull();
      if (!vector.expected.stale && ['verified', 'monitored'].includes(vector.facts.status) && !vector.facts.registry_ref) expect(problem, vector.name).toBeNull();
    }
  });

  it('matches a lesson about components the Work Order names, by file stem or exported identifier (ADR-0031)', () => {
    const consequence = served({
      key: 'consequence', title: 'Downstream report check after money formatting changes',
      applicability: {
        technologies: [], conditions: [], not_applicable_when: [], repository_refs: ['github.com/a/ledger'], risk_levels: ['medium'],
        components: ['src/money.mjs', 'src/invoice.mjs', 'src/report.mjs'], symbols: ['formatAmount'], tags: ['money', 'invoice', 'report', 'formatamount'],
      },
    });
    const task = (title: string) => ({ ...input().task, title, description: null, requirements: [], acceptanceCriteria: [], repositoryRef: 'github.com/a/ledger', capabilities: [] });
    const named = decideMemory(input({ task: task('Show negative amounts in formatAmount'), lessons: [consequence.lesson], documents: documentsOf(consequence) }));
    expect(named.candidates[0]).toMatchObject({ id: consequence.lesson.id, mechanismMatch: true, selectionReason: expect.stringContaining('component formatAmount') });
    // The same repository and risk without naming a component: lower relevance and no mechanism match.
    const [unnamed] = screenLessons(input({ task: task('Rename the cart helper'), lessons: [consequence.lesson] })).eligible;
    const [match] = screenLessons(input({ task: task('Show negative amounts in formatAmount'), lessons: [consequence.lesson] })).eligible;
    expect(unnamed?.score.mechanismMatch).toBe(false);
    expect(unnamed?.score.reasons.join(' ')).not.toContain('component');
    expect(match?.score.relevance).toBeGreaterThan(unnamed?.score.relevance ?? 1);
  });

  it('turns memory off when no verified lesson applies', () => {
    const decision = decideMemory(input({ lessons: [served({ status: 'candidate' }).lesson] }));
    expect(decision).toMatchObject({ memoryMode: 'none', candidates: [], reason: expect.stringMatching(/No applicable verified lesson/) });
  });

  it('never supplies a lesson classified above the Work Order or relying only on expired evidence (ADR-0040)', () => {
    const internal = served({ key: 'internal', applicability: APPLICABLE });
    const confidential = served({ key: 'confidential', applicability: APPLICABLE, source_classification: 'confidential' });
    const unknown = served({ key: 'unknown', applicability: APPLICABLE, source_classification: 'secret' });
    const expired = served({ key: 'expired', applicability: APPLICABLE, evidence_expired: true, evidence_retain_until: '2026-01-01' });
    const pastByWorkerClock = served({ key: 'past', applicability: APPLICABLE, evidence_retain_until: '2026-11-30' });
    const missingFacts = served({ key: 'missing', applicability: APPLICABLE });
    delete (missingFacts.lesson as Partial<LessonRecord>).evidence_expired;
    const all = [internal, confidential, unknown, expired, pastByWorkerClock, missingFacts];

    const forInternal = decideMemory(input({ lessons: all.map((e) => e.lesson), documents: documentsOf(...all), now: '2026-12-01T10:00:00Z' }));
    expect(forInternal.candidates.map((c) => c.id)).toEqual([internal.lesson.id]);
    expect(Object.fromEntries(forInternal.excluded.map((e) => [e.key, e.reason]))).toEqual({
      confidential: "source episodes classified confidential, above this Work Order's internal",
      unknown: "source episodes classified secret, above this Work Order's internal",
      expired: 'source evidence past its retention date (or retention unknown): never reused',
      past: 'source evidence retained until 2026-11-30: never reused',
      missing: 'source evidence past its retention date (or retention unknown): never reused',
    });

    // A confidential Work Order may receive internal and confidential lessons, never restricted ones.
    const restricted = served({ key: 'restricted', applicability: APPLICABLE, source_classification: 'restricted' });
    const forConfidential = decideMemory(input({
      dataClassification: 'confidential', lessons: [internal.lesson, confidential.lesson, restricted.lesson],
      documents: documentsOf(internal, confidential, restricted), now: '2026-12-01T10:00:00Z',
    }));
    expect(forConfidential.candidates.map((c) => c.id).sort()).toEqual([internal.lesson.id, confidential.lesson.id].sort());
    expect(forConfidential.excluded.map((e) => e.key)).toEqual(['restricted']);
  });
});
