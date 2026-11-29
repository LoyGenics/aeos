/**
 * Pure helpers for the Operations Network graph, trace and investigation
 * panels (ADR-0026): deterministic layered layout, labels, and replay state
 * derived only from persisted trace entries. Nothing here invents activity.
 */
import type {
  OperationsGraph,
  OperationsGraphEdge,
  OperationsGraphNode,
  WorkOrderTrace,
  WorkOrderTraceEntry,
} from '../../api/types';
import type { BadgeTone } from '../../components/Badge';

export type GraphNodeType = OperationsGraphNode['type'];
export type GraphEdgeType = OperationsGraphEdge['type'];
export type EvidenceLevel = 'observation' | 'hypothesis' | 'supported' | 'refuted' | 'inconclusive';

export const NODE_TYPE_LABEL: Record<GraphNodeType, string> = {
  work_order: 'Work Order',
  agent: 'Agent',
  company: 'Company',
  episode: 'Experience episode',
  lesson: 'Lesson',
  impact_prediction: 'Impact prediction',
};

/** Relation names as shown to the manager; each says what the record proves and nothing more. */
export const EDGE_TYPE_LABEL: Record<GraphEdgeType, string> = {
  parent_of: 'parent of',
  blocks: 'blocks',
  informs: 'informs',
  requested: 'requested',
  handoff: 'handoff (recorded)',
  review: 'review (recorded)',
  consultation: 'consultation (recorded)',
  escalation: 'escalation (recorded)',
  ran_after: 'ran after (order observed)',
  verified: 'verified (episode)',
  cross_company_request: 'cross-company request',
  episode_of: 'episode of',
  distilled_into: 'distilled into',
  retrieved_for: 'selected into context of',
  predicted_for: 'predicted for',
  supersedes: 'supersedes',
  assessed_in: 'assessed in',
  supplied_to: 'supplied to (episode records it)',
};

export type EdgeStyle = 'structural' | 'dependency' | 'recorded' | 'observed' | 'experience';

export const EDGE_STYLE: Record<GraphEdgeType, EdgeStyle> = {
  parent_of: 'structural',
  requested: 'structural',
  cross_company_request: 'structural',
  blocks: 'dependency',
  informs: 'dependency',
  handoff: 'recorded',
  review: 'recorded',
  consultation: 'recorded',
  escalation: 'recorded',
  verified: 'recorded',
  ran_after: 'observed',
  episode_of: 'experience',
  distilled_into: 'experience',
  retrieved_for: 'experience',
  predicted_for: 'experience',
  supersedes: 'experience',
  assessed_in: 'experience',
  supplied_to: 'experience',
};

export const EVIDENCE_LEVEL_ORDER: readonly EvidenceLevel[] = ['supported', 'refuted', 'inconclusive', 'hypothesis', 'observation'];

export const EVIDENCE_LEVEL_TONE: Record<EvidenceLevel, BadgeTone> = {
  supported: 'success',
  refuted: 'danger',
  inconclusive: 'warning',
  hypothesis: 'accent',
  observation: 'neutral',
};

export function isEvidenceLevel(value: string | null | undefined): value is EvidenceLevel {
  return value === 'observation' || value === 'hypothesis' || value === 'supported' || value === 'refuted' || value === 'inconclusive';
}

export interface PositionedNode {
  node: OperationsGraphNode;
  x: number;
  y: number;
  layer: number;
}

export interface GraphLayout {
  nodes: PositionedNode[];
  byId: Map<string, PositionedNode>;
  width: number;
  height: number;
}

export const NODE_WIDTH = 196;
export const NODE_HEIGHT = 46;
const COLUMN_GAP = 84;
const ROW_GAP = 18;
const PADDING = 24;

/** Fixed columns for the experience graph so related kinds line up. */
const TYPE_COLUMNS: Record<GraphNodeType, number> = {
  impact_prediction: 0,
  company: 0,
  work_order: 1,
  agent: 1,
  episode: 2,
  lesson: 3,
};

/**
 * Deterministic layered layout. `layered` places each node one column after
 * its furthest predecessor reachable breadth-first from the graph's sources
 * (cycles are cut where first revisited); `typed` uses a fixed column per node
 * type. Rows inside a column follow node order, which the server sorts.
 */
export function layoutGraph(
  nodes: readonly OperationsGraphNode[],
  edges: readonly OperationsGraphEdge[],
  mode: 'layered' | 'typed',
): GraphLayout {
  const layer = new Map<string, number>();
  if (mode === 'typed') {
    for (const node of nodes) layer.set(node.id, TYPE_COLUMNS[node.type]);
  } else {
    const ids = new Set(nodes.map((n) => n.id));
    const outgoing = new Map<string, string[]>();
    const indegree = new Map<string, number>(nodes.map((n) => [n.id, 0]));
    for (const edge of edges) {
      if (!ids.has(edge.source) || !ids.has(edge.target) || edge.source === edge.target) continue;
      outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge.target]);
      indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
    }
    const visit = (starts: string[]) => {
      const queue = [...starts];
      for (const start of starts) if (!layer.has(start)) layer.set(start, 0);
      while (queue.length > 0) {
        const current = queue.shift()!;
        const depth = layer.get(current) ?? 0;
        for (const next of outgoing.get(current) ?? []) {
          if (layer.has(next)) continue;
          layer.set(next, depth + 1);
          queue.push(next);
        }
      }
    };
    visit(nodes.filter((n) => (indegree.get(n.id) ?? 0) === 0).map((n) => n.id));
    for (const node of nodes) {
      if (!layer.has(node.id)) visit([node.id]);
    }
  }

  const rowsByLayer = new Map<number, number>();
  const positioned = nodes.map((node) => {
    const column = layer.get(node.id) ?? 0;
    const row = rowsByLayer.get(column) ?? 0;
    rowsByLayer.set(column, row + 1);
    return {
      node,
      layer: column,
      x: PADDING + column * (NODE_WIDTH + COLUMN_GAP),
      y: PADDING + row * (NODE_HEIGHT + ROW_GAP),
    };
  });
  const columns = Math.max(1, ...[...rowsByLayer.keys()].map((c) => c + 1));
  const rows = Math.max(1, ...rowsByLayer.values());
  return {
    nodes: positioned,
    byId: new Map(positioned.map((p) => [p.node.id, p])),
    width: PADDING * 2 + columns * NODE_WIDTH + (columns - 1) * COLUMN_GAP,
    height: PADDING * 2 + rows * NODE_HEIGHT + (rows - 1) * ROW_GAP,
  };
}

/** SVG path from the right edge of `from` to the left edge of `to`. */
export function edgePath(from: PositionedNode, to: PositionedNode): string {
  const sx = from.x + NODE_WIDTH;
  const sy = from.y + NODE_HEIGHT / 2;
  const tx = to.x;
  const ty = to.y + NODE_HEIGHT / 2;
  if (tx > sx) {
    const mid = (sx + tx) / 2;
    return `M ${sx} ${sy} C ${mid} ${sy}, ${mid} ${ty}, ${tx} ${ty}`;
  }
  // Backward or same-column edge: loop around below the nodes.
  const drop = Math.max(sy, ty) + NODE_HEIGHT;
  return `M ${sx} ${sy} C ${sx + 60} ${drop}, ${tx - 60} ${drop}, ${tx} ${ty}`;
}

export function nodeMatches(node: OperationsGraphNode, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [node.label, node.key, node.company_key, node.state, NODE_TYPE_LABEL[node.type]].some((field) =>
    field ? field.toLowerCase().includes(q) : false,
  );
}

export interface FilteredGraph {
  nodes: OperationsGraphNode[];
  edges: OperationsGraphEdge[];
}

/**
 * Applies the node-type and edge-type filters, then focus mode (the selected
 * node and its direct neighbours only). Edges whose ends were filtered out are
 * dropped; nothing is added.
 */
export function filterGraph(
  graph: OperationsGraph,
  options: { nodeType: GraphNodeType | 'all'; edgeType: GraphEdgeType | 'all'; focusNodeId: string | null },
): FilteredGraph {
  let nodes = graph.nodes.filter((n) => options.nodeType === 'all' || n.type === options.nodeType);
  const ids = new Set(nodes.map((n) => n.id));
  let edges = graph.edges.filter(
    (e) => (options.edgeType === 'all' || e.type === options.edgeType) && ids.has(e.source) && ids.has(e.target),
  );
  if (options.focusNodeId && ids.has(options.focusNodeId)) {
    const focus = options.focusNodeId;
    edges = edges.filter((e) => e.source === focus || e.target === focus);
    const neighbourhood = new Set([focus, ...edges.flatMap((e) => [e.source, e.target])]);
    nodes = nodes.filter((n) => neighbourhood.has(n.id));
  }
  return { nodes, edges };
}

export function attributeText(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return String(value);
}

export function humanize(value: string): string {
  return value.replace(/_/g, ' ');
}

// ---------------------------------------------------------------------------
// Trace liveness & replay
// ---------------------------------------------------------------------------

export const LIVENESS_DISPLAY: Record<WorkOrderTrace['liveness']['state'], { label: string; tone: BadgeTone }> = {
  live: { label: 'Live — fresh run evidence', tone: 'success' },
  stale: { label: 'Stale — run evidence expired', tone: 'warning' },
  idle: { label: 'No active run', tone: 'neutral' },
  terminal: { label: 'Finished (terminal state)', tone: 'outline' },
  no_activity_recorded: { label: 'No activity recorded', tone: 'neutral' },
};

export const TRACE_KIND_LABEL: Record<WorkOrderTraceEntry['kind'], string> = {
  transition: 'State change',
  work_order_created: 'Created',
  work_order_assigned: 'Assigned',
  work_order_blocked: 'Blocked',
  approval_requested: 'Approval requested',
  approval_resolved: 'Approval resolved',
  run_started: 'Run started',
  impact_prediction_received: 'Prediction receipt',
  run_completed: 'Run ended',
  run_failed: 'Run failed',
  run_cancelled: 'Run cancelled',
  episode_recorded: 'Episode recorded',
  event: 'Event',
};

export interface ReplayRunState {
  runId: string;
  agentName: string;
  status: string;
}

/**
 * Run statuses as of `step` (1-based), replayed only from the trace entries up
 * to that step: started → running, then the recorded end status.
 */
export function runStatesAtStep(entries: readonly WorkOrderTraceEntry[], step: number): ReplayRunState[] {
  const states = new Map<string, ReplayRunState>();
  for (const entry of entries.slice(0, step)) {
    if (!entry.agent_run_id) continue;
    const agentName = entry.agent?.display_name ?? 'Agent';
    const current = states.get(entry.agent_run_id);
    let status = current?.status;
    if (entry.kind === 'run_started') status = 'running';
    else if (entry.kind === 'run_completed') status = String(entry.attributes.status ?? 'completed');
    else if (entry.kind === 'run_failed') status = 'failed';
    else if (entry.kind === 'run_cancelled') status = 'cancelled';
    if (status) states.set(entry.agent_run_id, { runId: entry.agent_run_id, agentName, status });
  }
  return [...states.values()];
}
