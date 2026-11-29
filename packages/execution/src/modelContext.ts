import { sha256Hex } from '@aeos/contracts';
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
