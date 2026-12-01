/**
 * Consequence chains (ADR-0031): the shared vectors are replayed here and by core-api
 * (`Aeos::ConsequenceChains`, Minitest), so both languages accept and reject exactly the
 * same chains, claims and outcome associations.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  checkConsequenceChains,
  consequenceClaimsConflict,
  CORRELATION_EVIDENCE,
  EPISTEMIC_RANK,
  evaluateConsequenceApplicability,
  LESSON_REVIEW_DEFAULT_DAYS,
  LESSON_REVIEW_MAX_DAYS,
  lessonReviewDecision,
  outcomeAssociation,
  STATUSES_BY_LINK_KIND,
  type ConsequenceApplicability,
  type ConsequenceClaim,
} from '../src/index.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const vectors = JSON.parse(readFileSync(new URL('../test-vectors/consequence-chains.json', import.meta.url), 'utf8')) as Json;
const gates = JSON.parse(readFileSync(new URL('../test-vectors/lesson-gates.json', import.meta.url), 'utf8')) as Json;

describe('consequence chain vectors (shared with core-api)', () => {
  it('uses the same status order, kind rules and correlation evidence', () => {
    expect(EPISTEMIC_RANK).toEqual(vectors.constants.epistemic_rank);
    expect(STATUSES_BY_LINK_KIND).toEqual(vectors.constants.statuses_by_link_kind);
    expect([...CORRELATION_EVIDENCE].sort()).toEqual(vectors.constants.correlation_evidence);
  });

  it.each((vectors.validation as Json[]).map((v) => [v.name, v] as const))('validation: %s', (_name, vector) => {
    const problems = checkConsequenceChains({ chains: vector.chains, evidence: vector.evidence, steps: vector.steps, candidateLessons: vector.candidate_lessons });
    expect([...new Set(problems.map((p) => p.code))].sort(), problems.map((p) => p.message).join('\n')).toEqual(vector.expected);
  });

  it.each((vectors.conflicts as Json[]).map((v) => [v.name, v] as const))('conflict: %s', (_name, vector) => {
    expect(consequenceClaimsConflict(vector.a as ConsequenceClaim, vector.b as ConsequenceClaim | null)).toBe(vector.expected);
  });

  it.each((vectors.applicability as Json[]).map((v) => [v.name, v] as const))('applicability: %s', (_name, vector) => {
    expect(evaluateConsequenceApplicability(vector.claim as ConsequenceClaim | null, vector.episode)).toEqual(vector.expected);
  });

  it.each((vectors.association as Json[]).map((v) => [v.name, v] as const))('association: %s', (_name, vector) => {
    const facts = vector.facts as { regression_count: number; outcome_status: string; applicability: ConsequenceApplicability | null };
    expect(outcomeAssociation(facts)).toEqual(vector.expected);
  });
});

describe('lesson review dates (shared with core-api and the worker)', () => {
  it('uses the same bounds', () => {
    expect(LESSON_REVIEW_DEFAULT_DAYS).toBe(gates.constants.review_default_days);
    expect(LESSON_REVIEW_MAX_DAYS).toBe(gates.constants.review_max_days);
  });

  it.each((gates.review as Json[]).map((v) => [v.name, v] as const))('review: %s', (_name, vector) => {
    expect(lessonReviewDecision(vector.facts)).toEqual(vector.expected);
  });
});
