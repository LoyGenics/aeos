import { Crosshair, Minus, Plus } from 'lucide-react';
import { useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Link } from 'react-router';
import type { OperationsGraph, OperationsGraphEdge, OperationsGraphNode } from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { SelectField } from '../../components/SelectField';
import { EmptyState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatDateTime, formatNumber } from '../../lib/format';
import { paths } from '../../lib/routes';
import styles from './OperationsNetwork.module.css';
import {
  EDGE_STYLE,
  EDGE_TYPE_LABEL,
  NODE_HEIGHT,
  NODE_TYPE_LABEL,
  NODE_WIDTH,
  attributeText,
  edgePath,
  filterGraph,
  humanize,
  layoutGraph,
  nodeMatches,
  type GraphEdgeType,
  type GraphNodeType,
} from './operationsGraph';

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 1.6;
const ZOOM_STEP = 0.15;

export interface NetworkGraphCanvasProps {
  title: string;
  graph: OperationsGraph;
  layout: 'layered' | 'typed';
  searchQuery: string;
  emptyTitle: string;
  emptyDescription: string;
  onSelectAgent: (handle: string) => void;
  onTraceWorkOrder: (key: string) => void;
  onTraverseWorkOrder?: (key: string) => void;
}

/**
 * Deterministic SVG rendering of a server graph projection with pan (scroll or
 * drag), zoom, focus mode, type filters and search highlighting. The SVG is a
 * pointer-friendly overview; the node list, inspector and relations table
 * below carry the same information for keyboard and screen-reader users.
 */
export function NetworkGraphCanvas({
  title,
  graph,
  layout: layoutMode,
  searchQuery,
  emptyTitle,
  emptyDescription,
  onSelectAgent,
  onTraceWorkOrder,
  onTraverseWorkOrder,
}: NetworkGraphCanvasProps) {
  // useId may contain characters that are not valid inside url(#…) references.
  const markerId = `arrow-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [nodeType, setNodeType] = useState<GraphNodeType | 'all'>('all');
  const [edgeType, setEdgeType] = useState<GraphEdgeType | 'all'>('all');
  const viewportRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  const nodeById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);
  const selected = selectedId ? (nodeById.get(selectedId) ?? null) : null;
  const filtered = useMemo(
    () => filterGraph(graph, { nodeType, edgeType, focusNodeId: focusMode ? selectedId : null }),
    [edgeType, focusMode, graph, nodeType, selectedId],
  );
  const positioned = useMemo(() => layoutGraph(filtered.nodes, filtered.edges, layoutMode), [filtered, layoutMode]);
  const nodeTypes = useMemo(() => [...new Set(graph.nodes.map((n) => n.type))], [graph.nodes]);
  const edgeTypes = useMemo(() => [...new Set(graph.edges.map((e) => e.type))], [graph.edges]);
  const listedNodes = filtered.nodes.filter((n) => nodeMatches(n, searchQuery));
  const searching = searchQuery.trim().length > 0;

  if (graph.nodes.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }

  const select = (id: string) => setSelectedId((current) => (current === id ? null : id));

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const viewport = viewportRef.current;
    if (!viewport || event.button !== 0) return;
    dragRef.current = { x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const viewport = viewportRef.current;
    const drag = dragRef.current;
    if (!viewport || !drag) return;
    viewport.scrollLeft = drag.left - (event.clientX - drag.x);
    viewport.scrollTop = drag.top - (event.clientY - drag.y);
  };
  const endDrag = () => {
    dragRef.current = null;
  };

  return (
    <section className={styles.graphCard} aria-label={title}>
      <div className={styles.graphToolbar}>
        <SelectField
          label="Node type"
          value={nodeType}
          onChange={(event) => setNodeType(event.target.value as GraphNodeType | 'all')}
        >
          <option value="all">All node types</option>
          {nodeTypes.map((type) => (
            <option key={type} value={type}>
              {NODE_TYPE_LABEL[type]}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Relation"
          value={edgeType}
          onChange={(event) => setEdgeType(event.target.value as GraphEdgeType | 'all')}
        >
          <option value="all">All relations</option>
          {edgeTypes.map((type) => (
            <option key={type} value={type}>
              {EDGE_TYPE_LABEL[type]}
            </option>
          ))}
        </SelectField>
        <Button
          size="sm"
          variant={focusMode ? 'primary' : 'secondary'}
          aria-pressed={focusMode}
          disabled={!selected}
          onClick={() => setFocusMode((value) => !value)}
        >
          <Crosshair size={14} aria-hidden />
          <span>Focus on selection</span>
        </Button>
        <div className={styles.zoomGroup} role="group" aria-label="Graph zoom">
          <button
            type="button"
            className={styles.iconBtn}
            aria-label="Zoom graph out"
            disabled={zoom <= MIN_ZOOM}
            onClick={() => setZoom((z) => Math.max(MIN_ZOOM, Number((z - ZOOM_STEP).toFixed(2))))}
          >
            <Minus size={13} aria-hidden />
          </button>
          <button type="button" className={styles.iconBtn} aria-label="Reset graph zoom" onClick={() => setZoom(1)}>
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            aria-label="Zoom graph in"
            disabled={zoom >= MAX_ZOOM}
            onClick={() => setZoom((z) => Math.min(MAX_ZOOM, Number((z + ZOOM_STEP).toFixed(2))))}
          >
            <Plus size={13} aria-hidden />
          </button>
        </div>
        <span className={styles.graphCounts}>
          {formatNumber(filtered.nodes.length)} nodes · {formatNumber(filtered.edges.length)} relations
        </span>
        {graph.truncated ? (
          <Badge tone="warning" size="sm" title="The server's size limit left records out; narrow the filters.">
            Limited — not every record is shown
          </Badge>
        ) : null}
      </div>

      <div
        ref={viewportRef}
        className={styles.canvasViewport}
        tabIndex={0}
        role="group"
        aria-label={`${title} canvas — scroll or drag to pan`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
      >
        <svg
          width={positioned.width * zoom}
          height={positioned.height * zoom}
          viewBox={`0 0 ${positioned.width} ${positioned.height}`}
          role="img"
          aria-label={`${title}: ${filtered.nodes.length} nodes and ${filtered.edges.length} relations. Use the node list to inspect with the keyboard.`}
        >
          <defs>
            <marker id={markerId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" className={styles.arrowHead} />
            </marker>
          </defs>
          {filtered.edges.map((edge) => {
            const from = positioned.byId.get(edge.source);
            const to = positioned.byId.get(edge.target);
            if (!from || !to) return null;
            const highlighted = selectedId !== null && (edge.source === selectedId || edge.target === selectedId);
            return (
              <path
                key={edge.id}
                d={edgePath(from, to)}
                className={[styles.edgePath, styles[`edge_${EDGE_STYLE[edge.type]}`], highlighted ? styles.edgeHighlighted : '']
                  .filter(Boolean)
                  .join(' ')}
                markerEnd={`url(#${markerId})`}
                data-edge-type={edge.type}
              >
                <title>{`${nodeById.get(edge.source)?.label ?? edge.source} ${EDGE_TYPE_LABEL[edge.type]} ${nodeById.get(edge.target)?.label ?? edge.target}`}</title>
              </path>
            );
          })}
          {positioned.nodes.map(({ node, x, y }) => {
            const dimmed = searching && !nodeMatches(node, searchQuery);
            return (
              <g
                key={node.id}
                transform={`translate(${x} ${y})`}
                className={[styles.svgNode, node.id === selectedId ? styles.svgNodeSelected : '', dimmed ? styles.svgNodeDimmed : '']
                  .filter(Boolean)
                  .join(' ')}
                data-node-type={node.type}
                onClick={() => select(node.id)}
              >
                <rect width={NODE_WIDTH} height={NODE_HEIGHT} rx={8} className={styles[`nodeRect_${node.type}`]} />
                <text x={10} y={19} className={styles.nodeLabel}>
                  {truncate(node.key && node.type === 'work_order' ? `${node.key} · ${node.label}` : node.label, 28)}
                </text>
                <text x={10} y={35} className={styles.nodeMeta}>
                  {truncate(`${NODE_TYPE_LABEL[node.type]}${node.state ? ` · ${humanize(node.state)}` : ''}`, 32)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div className={styles.graphDetails}>
        <div className={styles.nodeListWrap}>
          <h3 className={styles.subTitle}>Nodes</h3>
          {listedNodes.length === 0 ? (
            <p className={styles.mutedNote}>No node matches the search or filters.</p>
          ) : (
            <ul className={styles.nodeList} aria-label={`${title} nodes`}>
              {listedNodes.map((node) => (
                <li key={node.id}>
                  <button
                    type="button"
                    className={styles.nodeListBtn}
                    aria-pressed={node.id === selectedId}
                    onClick={() => select(node.id)}
                  >
                    <span className={styles.nodeListLabel}>
                      {node.type === 'work_order' ? `${node.key} · ${node.label}` : node.label}
                    </span>
                    <span className={styles.nodeListMeta}>
                      {NODE_TYPE_LABEL[node.type]}
                      {node.state ? ` · ${humanize(node.state)}` : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {selected ? (
          <NodeInspector
            node={selected}
            graph={graph}
            nodeById={nodeById}
            onSelectAgent={onSelectAgent}
            onTraceWorkOrder={onTraceWorkOrder}
            onTraverseWorkOrder={onTraverseWorkOrder}
            onSelectNode={setSelectedId}
          />
        ) : (
          <p className={styles.mutedNote}>Select a node to inspect its recorded facts and relations.</p>
        )}
      </div>

      <RelationsTable title={title} edges={filtered.edges} nodeById={nodeById} />
    </section>
  );
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function evidenceText(edge: OperationsGraphEdge): string {
  const refs = edge.evidence.map((ref) => `${humanize(ref.record_type)} ${ref.record_id.slice(-8)}`);
  return `${refs.join(', ')}${edge.evidence_truncated ? ', …' : ''}`;
}

interface NodeInspectorProps {
  node: OperationsGraphNode;
  graph: OperationsGraph;
  nodeById: Map<string, OperationsGraphNode>;
  onSelectAgent: (handle: string) => void;
  onTraceWorkOrder: (key: string) => void;
  onTraverseWorkOrder?: (key: string) => void;
  onSelectNode: (id: string) => void;
}

function NodeInspector({ node, graph, nodeById, onSelectAgent, onTraceWorkOrder, onTraverseWorkOrder, onSelectNode }: NodeInspectorProps) {
  const related = graph.edges.filter((e) => e.source === node.id || e.target === node.id);
  return (
    <section className={styles.inspector} aria-label={`Selected node: ${node.label}`}>
      <header className={styles.inspectorHeader}>
        <h3 className={styles.subTitle}>{node.type === 'work_order' ? `${node.key} · ${node.label}` : node.label}</h3>
        <Badge tone="outline" size="sm">
          {NODE_TYPE_LABEL[node.type]}
        </Badge>
      </header>
      <dl className={styles.factList}>
        <dt>Key</dt>
        <dd className={styles.mono}>{node.key}</dd>
        <dt>Recorded state</dt>
        <dd>{node.state ? humanize(node.state) : '—'}</dd>
        <dt>Company</dt>
        <dd>{node.company_key ?? '—'}</dd>
        {Object.entries(node.attributes).map(([name, value]) => (
          <FactRow key={name} name={name} value={value} />
        ))}
      </dl>
      <div className={styles.inspectorActions}>
        {node.type === 'work_order' ? (
          <>
            <Link className={styles.textLink} to={paths.workOrder(node.key)}>
              Open Work Order {node.key}
            </Link>
            <Button size="sm" onClick={() => onTraceWorkOrder(node.key)}>
              Trace {node.key}
            </Button>
            {onTraverseWorkOrder ? (
              <Button size="sm" variant="ghost" onClick={() => onTraverseWorkOrder(node.key)}>
                Show dependencies of {node.key}
              </Button>
            ) : null}
          </>
        ) : null}
        {node.type === 'agent' ? (
          <>
            <Button size="sm" onClick={() => onSelectAgent(node.key)}>
              Inspect {node.label}
            </Button>
            <Link className={styles.textLink} to={paths.agent(node.key)}>
              Open agent profile
            </Link>
          </>
        ) : null}
      </div>
      <h4 className={styles.miniTitle}>Recorded relations ({related.length})</h4>
      {related.length === 0 ? (
        <p className={styles.mutedNote}>No relation recorded for this node in the current graph.</p>
      ) : (
        <ul className={styles.relationList}>
          {related.map((edge) => {
            const other = nodeById.get(edge.source === node.id ? edge.target : edge.source);
            const workOrderKey = edge.attributes.last_work_order_key;
            return (
              <li key={edge.id}>
                <span>
                  {nodeById.get(edge.source)?.label ?? edge.source} <strong>{EDGE_TYPE_LABEL[edge.type]}</strong>{' '}
                  {nodeById.get(edge.target)?.label ?? edge.target}
                </span>
                <span className={styles.relationMeta}>
                  {edge.count > 1 ? `${edge.count} observations · ` : ''}
                  {formatDateTime(edge.occurred_at)}
                  {edge.evidence_level ? ` · evidence level: ${edge.evidence_level}` : ''}
                  {edge.active === true ? ' · no end recorded' : ''}
                </span>
                <span className={styles.relationMeta}>{edge.label}</span>
                <span className={styles.relationActions}>
                  {other ? (
                    <Button size="sm" variant="ghost" onClick={() => onSelectNode(other.id)}>
                      Select {other.label}
                    </Button>
                  ) : null}
                  {typeof workOrderKey === 'string' ? (
                    <Button size="sm" variant="ghost" onClick={() => onTraceWorkOrder(workOrderKey)}>
                      Trace {workOrderKey}
                    </Button>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function FactRow({ name, value }: { name: string; value: string | number | boolean | null }) {
  return (
    <>
      <dt>{humanize(name)}</dt>
      <dd>{attributeText(value)}</dd>
    </>
  );
}

function RelationsTable({
  title,
  edges,
  nodeById,
}: {
  title: string;
  edges: readonly OperationsGraphEdge[];
  nodeById: Map<string, OperationsGraphNode>;
}) {
  if (edges.length === 0) {
    return <p className={styles.mutedNote}>No relations recorded between the shown nodes.</p>;
  }
  return (
    <div className={tableStyles.wrap}>
      <table className={tableStyles.table}>
        <caption className={styles.tableCaption}>{title} relations (each backed by the listed records)</caption>
        <thead>
          <tr>
            <th scope="col">From</th>
            <th scope="col">Relation</th>
            <th scope="col">To</th>
            <th scope="col">Observations</th>
            <th scope="col">Latest</th>
            <th scope="col">Evidence records</th>
          </tr>
        </thead>
        <tbody>
          {edges.map((edge) => (
            <tr key={edge.id}>
              <td>{nodeById.get(edge.source)?.label ?? edge.source}</td>
              <td>
                {EDGE_TYPE_LABEL[edge.type]}
                {edge.evidence_level ? ` (${edge.evidence_level})` : ''}
              </td>
              <td>{nodeById.get(edge.target)?.label ?? edge.target}</td>
              <td>{edge.count}</td>
              <td>{formatDateTime(edge.occurred_at)}</td>
              <td className={styles.mono}>{evidenceText(edge)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
