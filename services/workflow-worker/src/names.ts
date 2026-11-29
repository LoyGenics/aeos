/** Workflow names and ids shared by the starter and the worker (no Temporal imports). */
export const SOFTWARE_WORK_ORDER_WORKFLOW = 'softwareWorkOrderWorkflow';

export function workflowIdFor(engineerRunId: string): string {
  return `software-work-order-${engineerRunId}`;
}
