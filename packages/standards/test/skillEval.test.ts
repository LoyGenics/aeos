import { describe, expect, it } from 'vitest';
import { evaluateOutput, evaluateSkillCases } from '../src/skillEval.ts';
import { registry } from './helpers.ts';

describe('skill evaluators', () => {
  it.each(registry.skills.map((s) => [s.manifest.key, s]))('%s: every evaluation case is classified as expected', (_key, skill) => {
    const results = evaluateSkillCases(skill);
    expect(results.filter((r) => !r.correct)).toEqual([]);
    expect(results.some((r) => r.expected === 'pass')).toBe(true);
    expect(results.some((r) => r.expected === 'fail')).toBe(true);
  });

  it('rejects output that does not match the contract at all', () => {
    expect(evaluateOutput('requirements-analysis/v1', { hello: 'world' }).passed).toBe(false);
    expect(evaluateOutput('verification-report/v1', []).passed).toBe(false);
  });

  it('no skill claims verified status without evidence', () => {
    for (const skill of registry.skills) {
      if (skill.manifest.status === 'verified') expect(skill.manifest.evaluation.evidence.length).toBeGreaterThan(0);
    }
  });
});
