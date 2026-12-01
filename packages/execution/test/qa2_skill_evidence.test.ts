import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadSkillOutputEvaluator } from '../src/index.ts';

/**
 * QA2 (independent AI review of ADR-0030 §4): skill evaluation findings quote model output
 * (e.g. a blocking question) and are truncated to 300 characters. They are recorded in run
 * metadata posted to core-api, so they must remain well-formed Unicode text.
 */
const fixture = (): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL('../../../skills/requirements-analysis/evals/complete.json', import.meta.url), 'utf8')) as Record<string, unknown>;

describe('QA2 skill evaluation findings', () => {
  it('QA2-R3 never splits a surrogate pair when truncating a finding to 300 characters', () => {
    const prefix = 'blocking question unanswered: ';
    // Put an astral character (two UTF-16 code units) across the truncation point (index 298/299 of the finding).
    const filler = 'ab '.repeat(89) + 'c';
    expect(prefix.length + filler.length).toBe(298);
    const question = `${filler}\u{1F600} and which rounding applies to the remaining invoice lines of the month?`;
    const analysis = { ...fixture(), open_questions: [{ question, blocking: true, answer: null }] };

    const [record] = loadSkillOutputEvaluator()('requirements_analysis', analysis);
    expect(record?.verdict).toBe('fail');
    const finding = record?.findings[0] ?? '';
    // Truncated to exactly 300 characters, counted as Unicode code points like the schema's `maxLength`
    // (JSON Schema counts code points; UTF-16 `.length` counts the astral character twice: 301 here).
    expect(Array.from(finding).length).toBe(300);
    // The astral character before the cut is kept whole, then the ellipsis.
    expect(finding.endsWith('c\u{1F600}…')).toBe(true);
    // A lone surrogate is not valid Unicode: JSON.stringify emits "\ud83d", which PostgreSQL jsonb and
    // UTF-8 encoders reject or replace, so the run's metadata cannot round-trip through core-api.
    expect(finding.isWellFormed()).toBe(true);
  });

  it('keeps short findings with astral characters whole and repairs lone surrogates already in the model output', () => {
    const evaluate = loadSkillOutputEvaluator();
    const whole = evaluate('requirements_analysis', { ...fixture(), open_questions: [{ question: 'Which \u{1F4B6} rounding applies?', blocking: true, answer: null }] })[0]?.findings[0] ?? '';
    expect(whole).toContain('Which \u{1F4B6} rounding applies?');
    const broken = evaluate('requirements_analysis', { ...fixture(), open_questions: [{ question: `Which \uD83D rounding ${'x'.repeat(400)}`, blocking: true, answer: null }] })[0]?.findings[0] ?? '';
    expect({ wellFormed: broken.isWellFormed(), codePoints: Array.from(broken).length, endsWithEllipsis: broken.endsWith('…') }).toEqual({ wellFormed: true, codePoints: 300, endsWithEllipsis: true });
  });
});
