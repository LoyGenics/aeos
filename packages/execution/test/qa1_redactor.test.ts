import { describe, expect, it } from 'vitest';
import { redactSecrets } from '../src/index.ts';

/**
 * QA1 (ADR-0022): the worker now holds GEMINI_API_KEY (config.ts) for the Gemini CLI
 * adapter, but neither the execution redactor nor @aeos/contracts SECRET_PATTERNS
 * recognise Google API keys (`AIza` + 35 chars). Outside a `?key=` URL parameter or an
 * UPPER_CASE `..._KEY=` assignment, a Gemini key in captured output, tool summaries or
 * episode text survives redaction.
 */
describe('qa1: redactor coverage for credentials the worker holds', () => {
  it('qa1_redacts_google_gemini_api_keys', () => {
    const key = `AIza${'Sy0123456789abcdefghijklmnopqrstu'.padEnd(35, 'X')}`;
    expect(key).toMatch(/^AIza[0-9A-Za-z_-]{35}$/);
    const samples = [
      `gemini: request failed with key ${key}`,
      JSON.stringify({ apiKey: key }),
      `export gemini_api_key=${key}`,
    ];
    const survivors = samples.map((sample) => redactSecrets(sample)).filter((out) => out.includes(key));
    expect(survivors).toEqual([]);
  });
});
