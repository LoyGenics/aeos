import { describe, expect, it } from 'vitest';
import { CLAUDE_CODE_CLI_CONTEXT_CAP, modelContextLimits, UNKNOWN_MODEL_CONTEXT_WINDOW } from '../src/index.ts';

/**
 * QA2 (independent AI review of ADR-0030 §5): an unknown model must be `unknown_model` with the
 * conservative 32,000-token window, never a table row and never a non-finite window.
 */
describe('QA2 model context limits for model names that are not in the table', () => {
  // Names that are not Claude models but are properties every plain object inherits.
  const INHERITED = ['constructor', '__proto__', 'toString'];

  it.each(INHERITED)('QA2-R2 treats the inherited property name "%s" as an unknown model on the Messages API', (model) => {
    const limits = modelContextLimits('anthropic-messages-api', model);
    expect({ basis: limits.basis, contextWindow: limits.contextWindow }).toEqual({ basis: 'unknown_model', contextWindow: UNKNOWN_MODEL_CONTEXT_WINDOW });
  });

  it.each(INHERITED)('QA2-R2 treats the inherited property name "%s" as an unknown model on Claude Code', (model) => {
    const limits = modelContextLimits('claude-code-cli', model);
    expect(Number.isFinite(limits.contextWindow)).toBe(true);
    expect({ basis: limits.basis, contextWindow: limits.contextWindow }).toEqual({ basis: 'unknown_model', contextWindow: UNKNOWN_MODEL_CONTEXT_WINDOW });
  });

  it('keeps prefix, case and suffix variants of table models unknown or capped (correctly handled)', () => {
    expect(modelContextLimits('anthropic-messages-api', 'claude-opus-5-5-preview').basis).toBe('unknown_model');
    expect(modelContextLimits('anthropic-messages-api', 'CLAUDE-OPUS-5-5').basis).toBe('unknown_model');
    expect(modelContextLimits('anthropic-messages-api', 'claude-opus-5').contextWindow).toBe(1_000_000);
    expect(modelContextLimits('claude-code-cli', 'claude-opus-5-5[1m]').contextWindow).toBe(CLAUDE_CODE_CLI_CONTEXT_CAP);
    expect(modelContextLimits('codex-cli', 'claude-opus-5-5').basis).toBe('unknown_model');
    expect(modelContextLimits('gemini-cli', null).contextWindow).toBe(UNKNOWN_MODEL_CONTEXT_WINDOW);
  });

  it('treats every other Object.prototype member as an unknown model on every Claude backend', () => {
    for (const model of Object.getOwnPropertyNames(Object.prototype)) {
      for (const backend of ['anthropic-messages-api', 'claude-code-cli']) {
        const limits = modelContextLimits(backend, model);
        expect({ model, backend, basis: limits.basis, contextWindow: limits.contextWindow, maxOutputTokens: limits.maxOutputTokens }).toEqual({
          model, backend, basis: 'unknown_model', contextWindow: UNKNOWN_MODEL_CONTEXT_WINDOW, maxOutputTokens: null,
        });
      }
    }
  });
});
