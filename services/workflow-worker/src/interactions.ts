/**
 * Reports the inter-agent interactions the software vertical slice actually
 * performed (ADR-0026 amendment): the BA's requirements analysis went to the
 * Architect and the Engineer, the Architect's plan went to the Engineer, and
 * the Engineer's revision was reviewed by independent QA. Each report names the
 * source run's recorded execution-metadata digest, which core-api checks, so an
 * interaction is never claimed for a run that did not complete or a consumer
 * that never ran (core-api refuses cancelled and queued consumers).
 */
import { CoreApiError, type AgentRunSummary, type CoreApiClient } from './coreApi.ts';

export interface SliceRunIds {
  businessAnalystRunId: string;
  architectRunId: string;
  engineerRunId: string;
  qaRunId: string;
}

export interface InteractionReport {
  source: string;
  target: string;
  kind: 'handoff' | 'review';
  status: 'recorded' | 'skipped' | 'refused';
  reason?: string;
}

const EDGES: ReadonlyArray<{ source: keyof SliceRunIds; target: keyof SliceRunIds; kind: 'handoff' | 'review' }> = [
  { source: 'businessAnalystRunId', target: 'architectRunId', kind: 'handoff' },
  { source: 'businessAnalystRunId', target: 'engineerRunId', kind: 'handoff' },
  { source: 'architectRunId', target: 'engineerRunId', kind: 'handoff' },
  { source: 'engineerRunId', target: 'qaRunId', kind: 'review' },
];

const NOT_CONSUMED = new Set<AgentRunSummary['status']>(['queued', 'cancelled']);

/**
 * Posts one report per edge whose source completed with recorded metadata and
 * whose consumer ran. Replays are idempotent in core-api. Permanent refusals are
 * returned (never thrown) so they cannot mask the Work Order outcome; transient
 * errors propagate and the activity retries.
 */
export async function reportSliceInteractions(coreApi: CoreApiClient, runIds: SliceRunIds): Promise<InteractionReport[]> {
  const runs = new Map<string, AgentRunSummary | null>();
  for (const id of new Set(Object.values(runIds))) runs.set(id, await coreApi.findAgentRun(id));

  const reports: InteractionReport[] = [];
  for (const edge of EDGES) {
    const source = runs.get(runIds[edge.source]) ?? null;
    const target = runs.get(runIds[edge.target]) ?? null;
    const base = { source: runIds[edge.source], target: runIds[edge.target], kind: edge.kind } as const;
    if (!source || source.status !== 'completed' || !source.execution_metadata_digest) {
      reports.push({ ...base, status: 'skipped', reason: 'source run did not complete with recorded metadata' });
      continue;
    }
    if (!target || NOT_CONSUMED.has(target.status)) {
      reports.push({ ...base, status: 'skipped', reason: 'consumer run never ran' });
      continue;
    }
    try {
      await coreApi.recordAgentInteraction(target.id, {
        source_agent_run_id: source.id,
        kind: edge.kind,
        artifact_digests: [source.execution_metadata_digest],
      });
      reports.push({ ...base, status: 'recorded' });
    } catch (error) {
      if (error instanceof CoreApiError && error.permanent) {
        reports.push({ ...base, status: 'refused', reason: error.message });
        continue;
      }
      throw error;
    }
  }
  return reports;
}
