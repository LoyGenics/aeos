import { describe, expect, it } from 'vitest';
import { resolveStandards } from '../src/resolve.ts';
import { railsContext, registry } from './helpers.ts';

const ids = (r: ReturnType<typeof resolveStandards>) => r.standards.map((s) => s.standard.id);
const reason = (r: ReturnType<typeof resolveStandards>, id: string) => r.excluded.find((e) => e.id === id)?.reason;

describe('Standards Resolver', () => {
  it('selects policies and Rails rules for a Rails service, policies first, and explains exclusions', () => {
    const r = resolveStandards(registry, railsContext());
    expect(r.errors).toEqual([]);
    expect(ids(r)).toEqual(expect.arrayContaining(['STD-GEN-001', 'STD-GEN-002', 'STD-GEN-004', 'STD-RAILS-001', 'STD-RAILS-002', 'STD-SEC-001', 'STD-API-001']));
    expect(r.standards.findIndex((s) => s.standard.kind === 'rule')).toBeGreaterThan(r.standards.findLastIndex((s) => s.standard.kind === 'policy'));
    expect(reason(r, 'STD-TS-001')).toBe('requires typescript >=5.0');
    expect(reason(r, 'STD-PY-001')).toBe('requires python >=3.11');
    expect(r.standards.find((s) => s.standard.id === 'STD-RAILS-001')?.reasons).toEqual(['technology: rails 8.1.4 satisfies >=7.2']);
  });

  it('applies version ranges', () => {
    const r = resolveStandards(registry, railsContext({ technologies: [{ name: 'rails', version: '7.0.8', source: 'test' }] }));
    expect(reason(r, 'STD-RAILS-001')).toBe('rails 7.0.8 does not satisfy >=7.2');
    expect(ids(r)).toContain('STD-RAILS-002'); // no range
  });

  it('treats unknown versions conservatively and says so', () => {
    const r = resolveStandards(registry, railsContext({ technologies: [{ name: 'rails', version: null, source: 'Gemfile' }] }));
    expect(r.standards.find((s) => s.standard.id === 'STD-RAILS-001')?.reasons[0]).toMatch(/version unknown/);
  });

  it('narrows task-specific rules when the task type is known', () => {
    const general = resolveStandards(registry, railsContext());
    const bugfix = resolveStandards(registry, railsContext({ taskTypes: ['bugfix'] }));
    expect(ids(general)).toContain('STD-RAILS-003');
    expect(ids(bugfix)).not.toContain('STD-RAILS-003');
    expect(reason(bugfix, 'STD-RAILS-003')).toBe('applies to task types schema_change only');
  });

  it('always applies the observation-is-not-causation policy', () => {
    expect(ids(resolveStandards(registry, railsContext()))).toContain('STD-GEN-006');
    expect(resolveStandards(registry, railsContext()).standards.find((s) => s.standard.id === 'STD-GEN-006')?.standard.kind).toBe('policy');
  });

  it('requires pre-action impact prediction only for medium-or-higher-risk code changes', () => {
    expect(ids(resolveStandards(registry, railsContext({ taskTypes: ['feature'] })))).not.toContain('STD-GEN-007');
    expect(ids(resolveStandards(registry, railsContext({ taskTypes: ['feature'], riskLevel: 'medium' })))).toContain('STD-GEN-007');
    expect(reason(resolveStandards(registry, railsContext({ taskTypes: ['documentation'], riskLevel: 'high' })), 'STD-GEN-007')).toMatch(/task types/);
  });

  it('adds independent review for high-risk work', () => {
    expect(ids(resolveStandards(registry, railsContext()))).not.toContain('STD-GEN-003');
    expect(ids(resolveStandards(registry, railsContext({ riskLevel: 'high' })))).toContain('STD-GEN-003');
  });

  it('lets constraints exclude rules but never policies', () => {
    const r = resolveStandards(registry, railsContext({ exclude: ['STD-RAILS-005', 'STD-GEN-001'] }));
    expect(reason(r, 'STD-RAILS-005')).toBe('excluded by task constraints');
    expect(ids(r)).toContain('STD-GEN-001');
    expect(r.errors).toEqual(['policy STD-GEN-001 cannot be excluded']);
  });

  it('keeps proposed standards out unless explicitly included', () => {
    const python = { technologies: [{ name: 'python', version: '3.13.0', source: 'test' }], projectTypes: ['library'] };
    expect(reason(resolveStandards(registry, railsContext(python)), 'STD-PY-001')).toMatch(/proposed/);
    expect(ids(resolveStandards(registry, railsContext({ ...python, include: ['STD-PY-001'] })))).toContain('STD-PY-001');
  });

  it('reports unknown constraint ids', () => {
    expect(resolveStandards(registry, railsContext({ include: ['STD-NOPE-001'] })).errors).toEqual(['unknown standard STD-NOPE-001 in constraints']);
  });

  it('matches skills by role and task type', () => {
    const qa = resolveStandards(registry, railsContext({ role: 'qa-engineer', taskTypes: ['review'] }));
    expect(qa.skills.map((s) => s.skill.manifest.key)).toEqual(['independent-verification']);
    expect(qa.skippedSkills).toEqual([
      { key: 'impact-analysis', reason: expect.stringMatching(/task types/) },
      { key: 'requirements-analysis', reason: expect.stringMatching(/roles/) },
    ]);
    const repoWide = resolveStandards(registry, railsContext());
    expect(repoWide.skills.map((s) => s.skill.manifest.key)).toEqual(['independent-verification', 'requirements-analysis']);
    expect(repoWide.skippedSkills).toEqual([{ key: 'impact-analysis', reason: 'for risk medium/high/critical only (context: low)' }]);
  });

  it('ships the impact-analysis skill together with the rule that says when to use it', () => {
    const risky = resolveStandards(registry, railsContext({ riskLevel: 'high', taskTypes: ['schema_change'] }));
    expect(risky.standards.map((s) => s.standard.id)).toContain('STD-GEN-007');
    expect(risky.skills.map((s) => s.skill.manifest.key)).toContain('impact-analysis');
    const trivial = resolveStandards(registry, railsContext({ riskLevel: 'low', taskTypes: ['schema_change'] }));
    expect(trivial.standards.map((s) => s.standard.id)).not.toContain('STD-GEN-007');
    expect(trivial.skills.map((s) => s.skill.manifest.key)).not.toContain('impact-analysis');
  });
});
