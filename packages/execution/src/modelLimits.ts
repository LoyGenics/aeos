/**
 * Context limits of the routed backend and model (ADR-0030), used to size the
 * context packet instead of assuming a 200,000-token window for every backend.
 *
 * Only limits AEOS has a source for are used. Unknown models are reported as
 * unknown and sized with a deliberately small window, never with a guessed large
 * one: a too-small packet budget fails closed (the assembler refuses when the
 * mandatory layers do not fit), a too-large one silently overruns the model.
 */

export type ContextLimitBasis = 'model_table' | 'backend_floor' | 'unknown_model';

export interface ModelContextLimits {
  backendKey: string;
  /** Model the call will use; null when the backend chooses (e.g. the CLI default). */
  model: string | null;
  /** Context window in tokens used for budgeting (already capped for the backend). */
  contextWindow: number;
  /** Maximum output tokens of the model, or null when not known. */
  maxOutputTokens: number | null;
  basis: ContextLimitBasis;
  /** Where the numbers come from. */
  source: string;
}

/**
 * Claude models (Claude Developer Platform model table as carried by the
 * claude-api reference, cached 2026-11-03): context window and maximum output.
 */
const CLAUDE_MODEL_TABLE_SOURCE = 'Anthropic model table (claude-api reference, cached 2026-11-03)';
// A Map, not an object literal: a model name such as `constructor`, `__proto__` or `toString` must never
// resolve to an inherited object property (QA2-R2).
const CLAUDE_MODELS: ReadonlyMap<string, { contextWindow: number; maxOutputTokens: number }> = new Map(Object.entries({
  'claude-fable-5-2': { contextWindow: 1_000_000, maxOutputTokens: 128_000 },
  'claude-mythos-5-2': { contextWindow: 1_000_000, maxOutputTokens: 128_000 },
  'claude-fable-5-1': { contextWindow: 1_000_000, maxOutputTokens: 128_000 },
  'claude-mythos-5-1': { contextWindow: 1_000_000, maxOutputTokens: 128_000 },
  'claude-fable-5': { contextWindow: 1_000_000, maxOutputTokens: 128_000 },
  'claude-mythos-5': { contextWindow: 1_000_000, maxOutputTokens: 128_000 },
  'claude-opus-5-5': { contextWindow: 1_000_000, maxOutputTokens: 128_000 },
  'claude-opus-5': { contextWindow: 1_000_000, maxOutputTokens: 128_000 },
  'claude-opus-4-8': { contextWindow: 1_000_000, maxOutputTokens: 128_000 },
  'claude-opus-4-7': { contextWindow: 1_000_000, maxOutputTokens: 128_000 },
  'claude-opus-4-6': { contextWindow: 1_000_000, maxOutputTokens: 128_000 },
  'claude-sonnet-5-5': { contextWindow: 1_000_000, maxOutputTokens: 128_000 },
  'claude-sonnet-5': { contextWindow: 1_000_000, maxOutputTokens: 128_000 },
  'claude-sonnet-4-6': { contextWindow: 1_000_000, maxOutputTokens: 128_000 },
  'claude-haiku-5-5': { contextWindow: 1_000_000, maxOutputTokens: 128_000 },
  'claude-haiku-4-5': { contextWindow: 200_000, maxOutputTokens: 64_000 },
  'claude-haiku-4-5-20251001': { contextWindow: 200_000, maxOutputTokens: 64_000 },
}));

/**
 * Claude Code may run a model with a smaller window than the API offers, and its
 * aliases (`sonnet`, `opus`, …) resolve to a model AEOS does not see before the
 * call. CLI sessions are budgeted at 200,000 tokens, the smallest window of any
 * Claude model in the table, rather than assume a 1M window.
 */
export const CLAUDE_CODE_CLI_CONTEXT_CAP = 200_000;

/** Window assumed for a model AEOS has no verified limit for (deliberately small). */
export const UNKNOWN_MODEL_CONTEXT_WINDOW = 32_000;

const CLAUDE_CODE_ALIASES = new Set(['sonnet', 'opus', 'haiku', 'fable', 'default', 'cli-default']);

function claudeModel(model: string): { contextWindow: number; maxOutputTokens: number } | undefined {
  // `[1m]`-style suffixes select a long-context variant; the base id decides the table row.
  return CLAUDE_MODELS.get(model.replace(/\[[^\]]*\]$/, ''));
}

function unknown(backendKey: string, model: string | null, why: string): ModelContextLimits {
  return {
    backendKey,
    model,
    contextWindow: UNKNOWN_MODEL_CONTEXT_WINDOW,
    maxOutputTokens: null,
    basis: 'unknown_model',
    source: `${why}; budgeted with the conservative ${UNKNOWN_MODEL_CONTEXT_WINDOW}-token fallback`,
  };
}

/** Context limits for a call on `backendKey` with `model` (null: the backend's default). */
export function modelContextLimits(backendKey: string, model: string | null | undefined): ModelContextLimits {
  const requested = model && model.trim().length > 0 ? model.trim() : null;
  if (backendKey === 'claude-code-cli') {
    if (requested === null || CLAUDE_CODE_ALIASES.has(requested.replace(/\[[^\]]*\]$/, ''))) {
      return {
        backendKey,
        model: requested,
        contextWindow: CLAUDE_CODE_CLI_CONTEXT_CAP,
        maxOutputTokens: null,
        basis: 'backend_floor',
        source: `Claude Code chooses the model; every Claude model in the ${CLAUDE_MODEL_TABLE_SOURCE} has at least ${CLAUDE_CODE_CLI_CONTEXT_CAP} tokens`,
      };
    }
    const row = claudeModel(requested);
    if (!row) return unknown(backendKey, requested, `"${requested}" is not in the ${CLAUDE_MODEL_TABLE_SOURCE}`);
    return {
      backendKey,
      model: requested,
      contextWindow: Math.min(row.contextWindow, CLAUDE_CODE_CLI_CONTEXT_CAP),
      maxOutputTokens: row.maxOutputTokens,
      basis: 'model_table',
      source: `${CLAUDE_MODEL_TABLE_SOURCE}, capped at ${CLAUDE_CODE_CLI_CONTEXT_CAP} for Claude Code`,
    };
  }
  if (backendKey === 'anthropic-messages-api') {
    const row = requested ? claudeModel(requested) : undefined;
    if (!requested || !row) return unknown(backendKey, requested, requested ? `"${requested}" is not in the ${CLAUDE_MODEL_TABLE_SOURCE}` : 'no model routed');
    return { backendKey, model: requested, contextWindow: row.contextWindow, maxOutputTokens: row.maxOutputTokens, basis: 'model_table', source: CLAUDE_MODEL_TABLE_SOURCE };
  }
  // Codex CLI, Gemini CLI and every other backend: no verified limits in this repository.
  return unknown(backendKey, requested, `no verified context limit for ${backendKey}${requested ? ` model "${requested}"` : ''}`);
}
