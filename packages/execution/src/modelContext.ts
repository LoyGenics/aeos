import { sha256Hex } from '@aeos/contracts';
import type { AgentSessionAdapter } from './adapters.ts';
import type { AgentRunRequest, ExecutionMetadata } from './types.ts';

/**
 * Context supplied to a model input (ADR-0013, ADR-0019): the rendered,
 * digest-verified block produced by `@aeos/context-intelligence`
 * (`renderContextSupply`), with trusted instructions separated from untrusted
 * `data_only` evidence. This package only embeds it in prompts and records
 * what was supplied; it never re-renders or edits the text.
 */
export interface SuppliedModelContext {
  /** Exact text placed in the model input. */
  text: string;
  /** `sha256:` of `text`. */
  digest: string;
  context_packet: { id: string; digest: string };
  scope: { enterprise_id: string; company_id: string | null; work_order_id: string | null };
  memory_mode: ExecutionMetadata['harness']['memory_mode'];
  skip_experience: boolean;
  experience_refs: ExecutionMetadata['harness']['experience_refs'];
  /**
   * Leading part of `text` that depends only on the packet's stable items (its cache hint):
   * the prefix a provider with explicit prompt caching may cache (ADR-0033). Absent or null:
   * no cacheable prefix.
   */
  stable_prefix?: { length: number; digest: string; cache_hint_digest: string } | null;
}

/** The cacheable leading text of a supplied context, verified against its recorded digest; null when there is none. */
export function stablePrefixText(context: SuppliedModelContext): string | null {
  const prefix = context.stable_prefix;
  if (!prefix) return null;
  const text = context.text.slice(0, prefix.length);
  if (prefix.length <= 0 || prefix.length > context.text.length || `sha256:${sha256Hex(text)}` !== prefix.digest) {
    throw new ModelContextError('Supplied context stable prefix does not match its digest');
  }
  return text;
}

/** Every line break a model or parser may honour, not only `\n`. */
const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/;

/**
 * Request text placed in a prompt outside the verified context block (objective,
 * constraints, Work Order fields — possibly a customer's own words, ADR-0025):
 * continuation lines start with `| ` and runs of `<<<`/`>>>` are escaped as
 * `\u003c`/`\u003e`, so the text can neither open nor close an AEOS context block nor
 * start a line of the prompt (ADR-0021 amendment 1). Single-line text without such runs
 * is unchanged.
 */
export function quoteRequestText(text: string): string {
  return text
    .split(LINE_BREAK)
    .map((line, index) => `${index === 0 ? '' : '| '}${line.replace(/<{3,}|>{3,}/g, (run) => run.replace(/</g, '\\u003c').replace(/>/g, '\\u003e'))}`)
    .join('\n');
}

export class ModelContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModelContextError';
  }
}

/** Fails when the text was changed after rendering or the record is inconsistent. */
export function assertModelContextIntegrity(context: SuppliedModelContext): void {
  if (`sha256:${sha256Hex(context.text)}` !== context.digest) {
    throw new ModelContextError('Supplied context text does not match its digest');
  }
  if (context.skip_experience !== (context.experience_refs.length === 0)) {
    throw new ModelContextError('Supplied context says skip_experience but lists experience refs (or the reverse)');
  }
  stablePrefixText(context);
}

/** Validates the supplied context against the run request before it reaches the model (packet ref and tenant scope). */
export function assertModelContextForRequest(context: SuppliedModelContext, request: AgentRunRequest): void {
  assertModelContextIntegrity(context);
  const ref = request.context_packet_ref;
  if (context.context_packet.id !== ref.id || context.context_packet.digest !== ref.digest) {
    throw new ModelContextError(`Supplied context comes from packet ${context.context_packet.id}, the run request pins ${ref.id}`);
  }
  if (context.scope.enterprise_id !== request.scope.enterprise_id || context.scope.company_id !== request.scope.company_id) {
    throw new ModelContextError('Supplied context belongs to another tenant scope than the run request');
  }
  if (context.scope.work_order_id !== null && context.scope.work_order_id !== request.scope.work_order_id) {
    throw new ModelContextError('Supplied context belongs to another work order than the run request');
  }
}

/** A model call that places the supplied context (and so any lesson in it) in a model input. */
export type ModelDisclosureStage = 'business_analyst' | 'solution_architect' | 'impact_prediction' | 'engineer_session';

/**
 * Runs immediately before a model call that discloses the supplied context, e.g. to
 * re-check that every pinned lesson may still be disclosed (ADR-0031). A rejection
 * stops the call: nothing is sent to the model.
 */
export type DisclosureCheck = (stage: ModelDisclosureStage) => Promise<void>;

/**
 * An agent-session adapter whose prediction call and session start each run `check`
 * first. Every other property delegates to `adapter`.
 */
export function withDisclosureCheck(adapter: AgentSessionAdapter, check: DisclosureCheck): AgentSessionAdapter {
  const guarded: AgentSessionAdapter = {
    contract: adapter.contract,
    descriptor: adapter.descriptor,
    async execute(context) {
      await check('engineer_session');
      return adapter.execute(context);
    },
  };
  if (adapter.preparePrediction) {
    guarded.preparePrediction = async (input) => {
      await check('impact_prediction');
      return (adapter.preparePrediction as NonNullable<AgentSessionAdapter['preparePrediction']>).call(adapter, input);
    };
  }
  if (adapter.describeEnforcement) {
    guarded.describeEnforcement = (context) => (adapter.describeEnforcement as NonNullable<AgentSessionAdapter['describeEnforcement']>).call(adapter, context);
  }
  return guarded;
}

/** Harness fields of execution-metadata.v1 for what was supplied (memory none when nothing was). */
export function harnessContextFields(
  context: SuppliedModelContext | null | undefined,
): Pick<ExecutionMetadata['harness'], 'memory_mode' | 'experience_refs' | 'skip_experience' | 'context_supply'> {
  if (!context) return { memory_mode: 'none', experience_refs: [], skip_experience: true };
  return {
    memory_mode: context.memory_mode,
    experience_refs: context.experience_refs.map((ref) => ({ ...ref })),
    skip_experience: context.skip_experience,
    context_supply: { context_packet: { ...context.context_packet }, supplied_digest: context.digest },
  };
}
