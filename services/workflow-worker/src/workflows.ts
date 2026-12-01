import {
  ActivityCancellationType,
  ApplicationFailure,
  CancellationScope,
  CancelledFailure,
  isCancellation,
  proxyActivities,
  TimeoutFailure,
  workflowInfo,
} from '@temporalio/workflow';
import type { WorkerActivities } from './activities.ts';
import type { SlicePartial, SoftwareWorkOrderInput, SoftwareWorkOrderResult } from './types.ts';

/**
 * Durable Software Work Order execution (ADR-0009, ADR-0016).
 *
 * core-api owns Work Order and run state; this workflow only drives execution
 * and reports outcomes back. Workflow history is execution evidence, not the
 * business record.
 *
 * Bounds (ADR-0030): control-plane activities retry I/O at most 6 times and
 * spend no model budget; the vertical slice runs once; the whole workflow ends
 * by the Work Order's wall clock; the workflow budget ledger travels in the
 * activity results, heartbeats and failure details recorded in this history.
 */

/** Wall clock when the prepared Work Order states none (the previous agent-activity bound). */
const DEFAULT_WALL_CLOCK_MINUTES = 240;
/** Time the slice gets beyond the deadline to finish recording its own timeout before Temporal stops it. */
const SLICE_GRACE_MS = 5 * 60_000;

const controlPlane = proxyActivities<WorkerActivities>({
  startToCloseTimeout: '2 minutes',
  retry: { initialInterval: '2 seconds', backoffCoefficient: 2, maximumAttempts: 6 },
});

function isSlicePartial(value: unknown): value is SlicePartial {
  return Boolean(value) && typeof value === 'object' && (value as { kind?: unknown }).kind === 'aeos.slice-partial/v1';
}

/** What the slice had spent before it stopped: failure or cancellation details, or the last heartbeat. */
function slicePartialOf(error: unknown): SlicePartial | null {
  let current: unknown = error;
  for (let depth = 0; current && depth < 6; depth += 1) {
    if (current instanceof ApplicationFailure || current instanceof CancelledFailure) {
      const detail = current.details?.[0];
      if (isSlicePartial(detail)) return detail;
    }
    if (current instanceof TimeoutFailure) {
      const detail = (current.lastHeartbeatDetails as { partial?: unknown } | undefined)?.partial;
      if (isSlicePartial(detail)) return detail;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

function failureType(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; current && depth < 6; depth += 1) {
    if (current instanceof ApplicationFailure && current.type) return current.type;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

export async function softwareWorkOrderWorkflow(input: SoftwareWorkOrderInput): Promise<SoftwareWorkOrderResult> {
  const prepared = await controlPlane.prepareSoftwareWorkOrder(input);

  // Whole-workflow wall clock, measured from the workflow start (deterministic workflow time).
  const deadlineAt = workflowInfo().startTime.getTime() + (prepared.wallClockMinutes ?? DEFAULT_WALL_CLOCK_MINUTES) * 60_000;
  const remainingMs = deadlineAt - Date.now();
  if (remainingMs <= 0) {
    const reason = `The workflow's wall clock (${prepared.wallClockMinutes ?? DEFAULT_WALL_CLOCK_MINUTES} minutes) ended before the vertical slice started.`;
    await CancellationScope.nonCancellable(() => controlPlane.abandonRuns(prepared, reason, null));
    throw ApplicationFailure.nonRetryable(reason, 'WorkflowWallClockExceeded');
  }
  const agents = proxyActivities<WorkerActivities>({
    startToCloseTimeout: remainingMs + SLICE_GRACE_MS,
    heartbeatTimeout: '2 minutes',
    // Agent sessions change a workspace and spend budget: never retried automatically.
    retry: { maximumAttempts: 1 },
    // A cancelled slice stops its model calls and reports what it spent before the workflow records the runs.
    cancellationType: ActivityCancellationType.WAIT_CANCELLATION_COMPLETED,
  });

  let outcome;
  try {
    outcome = await agents.executeVerticalSlice(input, prepared, { deadlineAt });
  } catch (error) {
    const partial = slicePartialOf(error);
    const type = failureType(error);
    const detail = error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message) : String(error);
    const reason = isCancellation(error)
      ? 'Workflow cancelled by an operator before the vertical slice finished.'
      : type === 'BudgetExhausted'
        ? `Stopped before the next model call: ${detail}`
        : `Vertical slice failed before an engineer outcome existed: ${detail}`;
    await CancellationScope.nonCancellable(() => controlPlane.abandonRuns(prepared, reason, partial));
    throw error;
  }

  // Recorded even when a cancellation arrived meanwhile, so core-api holds the real outcome.
  const result = await CancellationScope.nonCancellable(() => controlPlane.recordSliceOutcome(prepared, outcome));
  if (CancellationScope.current().consideredCancelled) {
    throw new CancelledFailure('Workflow cancelled; the vertical slice outcome was recorded before it ended.');
  }
  return result;
}
