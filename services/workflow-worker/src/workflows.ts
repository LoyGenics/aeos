import { CancellationScope, isCancellation, proxyActivities } from '@temporalio/workflow';
import type { WorkerActivities } from './activities.ts';
import type { SoftwareWorkOrderInput, SoftwareWorkOrderResult } from './types.ts';

/**
 * Durable Software Work Order execution (ADR-0009, ADR-0016).
 *
 * core-api owns Work Order and run state; this workflow only drives execution
 * and reports outcomes back. Workflow history is execution evidence, not the
 * business record.
 */

const controlPlane = proxyActivities<WorkerActivities>({
  startToCloseTimeout: '2 minutes',
  retry: { initialInterval: '2 seconds', backoffCoefficient: 2, maximumAttempts: 6 },
});

const agents = proxyActivities<WorkerActivities>({
  startToCloseTimeout: '4 hours',
  heartbeatTimeout: '2 minutes',
  // Agent sessions change a workspace and spend budget: never retried automatically.
  retry: { maximumAttempts: 1 },
});

export async function softwareWorkOrderWorkflow(input: SoftwareWorkOrderInput): Promise<SoftwareWorkOrderResult> {
  const prepared = await controlPlane.prepareSoftwareWorkOrder(input);

  let outcome;
  try {
    outcome = await agents.executeVerticalSlice(input, prepared);
  } catch (error) {
    const reason = isCancellation(error)
      ? 'Workflow cancelled by an operator before the vertical slice finished.'
      : `Vertical slice failed before an engineer outcome existed: ${error instanceof Error ? error.message : String(error)}`;
    await CancellationScope.nonCancellable(() => controlPlane.abandonRuns(prepared, reason));
    throw error;
  }

  return await controlPlane.recordSliceOutcome(prepared, outcome);
}
