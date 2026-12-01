import { digestOf } from '@aeos/contracts';
import { redactSecrets, unansweredQuestions, type RequirementsAnalysis } from '@aeos/execution';
import { CoreApiError, type CoreApiClient, type WorkOrderClarificationRecord } from './coreApi.ts';
import type { AnalystOutput, PreparedWorkOrder } from './types.ts';

/**
 * Business Analyst clarification loop on the worker side (ADR-0032). The worker
 * never answers or withdraws a question: it records the analyst's unanswered
 * questions in core-api (bound to the BA run by the analysis digest) and passes
 * the requester's answers to the next analyst as quoted requester data.
 */

/** Answered questions (current revision), oldest first, as requester data for the next analyst. */
export function answeredClarifications(records: ReadonlyArray<WorkOrderClarificationRecord>): Array<{ id: string; question: string; answer: string }> {
  return records
    .filter((record) => record.status === 'answered' && typeof record.answer === 'string' && record.answer.length > 0)
    .sort((a, b) => a.sequence - b.sequence)
    .map((record) => ({ id: record.label, question: record.question, answer: record.answer as string }));
}

/** The analyst's last output (redacted, as the slice used it) when it asked the requester anything. */
export function analystOutputWithQuestions(output: RequirementsAnalysis | undefined): AnalystOutput | undefined {
  if (!output) return undefined;
  const requirementsAnalysis = redactSecrets(output);
  if (unansweredQuestions(requirementsAnalysis).length === 0) return undefined;
  return { requirementsAnalysis, digest: digestOf(requirementsAnalysis) };
}

/**
 * Posts the analysis the BA run recorded; core-api records its unanswered questions.
 * A permanent refusal is returned (never retried); transient errors are thrown so the
 * activity retries, and core-api replays recorded questions instead of duplicating them.
 */
export async function postAnalystQuestions(
  coreApi: CoreApiClient,
  prepared: Pick<PreparedWorkOrder, 'workOrder' | 'businessAnalystRunId'>,
  analyst: AnalystOutput,
): Promise<{ recorded: WorkOrderClarificationRecord[]; refusal: string | null }> {
  try {
    const recorded = await coreApi.recordClarifications(prepared.workOrder.key, {
      agent_run_id: prepared.businessAnalystRunId,
      requirements_analysis: analyst.requirementsAnalysis,
    });
    return { recorded, refusal: null };
  } catch (error) {
    if (error instanceof CoreApiError && error.permanent) {
      const code = error.slug ? `${error.slug.replace(/^urn:aeos:problem:/, '')}: ` : '';
      return { recorded: [], refusal: redactSecrets(`${code}${error.message}`).slice(0, 500) };
    }
    throw error;
  }
}
