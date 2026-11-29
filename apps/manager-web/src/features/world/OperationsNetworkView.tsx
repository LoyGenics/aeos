import {
  ArrowRight,
  BrainCircuit,
  ChevronDown,
  ChevronRight,
  GitBranch,
  History,
  Network,
  Share2,
  Workflow,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useExperienceGraph, useInteractionGraph, useWorkGraph } from '../../api/queries';
import type {
  CompanySummary,
  VisualStateProjection,
  WorkOrderSummary,
  WorldScene,
} from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { CompanySwatch } from '../../components/CompanySwatch';
import { KeyText } from '../../components/Identity';
import { SelectField } from '../../components/SelectField';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { formatDateTime, formatNumber } from '../../lib/format';
import { paths } from '../../lib/routes';
import { NetworkGraphCanvas } from './NetworkGraphCanvas';
import opStyles from './OperationsNetwork.module.css';
import { OrganizationHistoryPanel } from './OrganizationHistoryPanel';
import styles from './WorldDualView.module.css';
import { WorkOrderTracePanel } from './WorkOrderTracePanel';
import {
  WORK_ORDER_LANES,
  findWorkOrderById,
  formatRoleKey,
  formatWorkOrderState,
  inferCompanyKeyForAgent,
  matchesSearch,
  portraitUrlForRole,
  resolveAssetUrl,
  resolveTruthfulAgentState,
  workOrderTone,
  type NetworkGraphKind,
  type ProjectedAgent,
} from './worldHelpers';

interface OperationsNetworkViewProps {
  graph: NetworkGraphKind;
  scene: WorldScene;
  projection: VisualStateProjection;
  companies: readonly CompanySummary[];
  workOrders: readonly WorkOrderSummary[];
  activeCompanyKey: string;
  selectedAgentHandle: string | null;
  searchQuery: string;
  /** Work Order whose trace panel is open (URL `work_order`, ADR-0014 shared state). */
  tracedWorkOrderKey: string | null;
  onChangeGraph: (graph: NetworkGraphKind) => void;
  onSelectAgent: (agentHandle: string) => void;
  onTraceWorkOrder: (workOrderKey: string) => void;
  onCloseTrace: () => void;
}

interface UnifiedAgentNode {
  agentId: string;
  handle: string;
  displayName: string;
  roleLabel: string;
  portraitUrl: string;
  companyKey: string;
  departmentKey: string;
  departmentLabel: string;
  projected: ProjectedAgent | undefined;
}

const GRAPH_TABS: ReadonlyArray<{
  key: NetworkGraphKind;
  label: string;
  note: string;
  icon: typeof Network;
}> = [
  {
    key: 'organization',
    label: 'Organization Graph',
    note: 'Structural reporting hierarchy only — separated from active execution and handoffs.',
    icon: Network,
  },
  {
    key: 'work',
    label: 'Work Dependency Graph',
    note: 'Work Orders organized by lifecycle phase with parent-child dependency links.',
    icon: Workflow,
  },
  {
    key: 'interaction',
    label: 'Interaction Graph',
    note: 'Evidence-backed live and recent agent-to-agent handoffs, reviews, consultations, and escalations.',
    icon: Share2,
  },
  {
    key: 'experience',
    label: 'Experience Graph',
    note: 'Episodes, lessons, sealed predictions and the Work Orders they relate to — statuses and evidence levels as recorded.',
    icon: BrainCircuit,
  },
];

export function OperationsNetworkView({
  graph,
  scene,
  projection,
  companies,
  workOrders,
  activeCompanyKey,
  selectedAgentHandle,
  searchQuery,
  tracedWorkOrderKey,
  onChangeGraph,
  onSelectAgent,
  onTraceWorkOrder,
  onCloseTrace,
}: OperationsNetworkViewProps) {
  const activeTabMeta = GRAPH_TABS.find((t) => t.key === graph) ?? GRAPH_TABS[0]!;

  const unifiedAgents = useMemo<UnifiedAgentNode[]>(() => {
    const companyKeys = companies.map((c) => c.key);
    const locationLabelById = new Map(scene.locations.map((loc) => [loc.location_id, loc.label]));
    const projectionById = new Map(projection.agents.map((a) => [a.agent_id, a]));
    const nodesById = new Map<string, UnifiedAgentNode>();

    for (const char of scene.characters) {
      const projected = projectionById.get(char.agent_id);
      const locationId = projected?.location_id ?? char.home_location_id;
      const companyKey = inferCompanyKeyForAgent(char.agent_handle, locationId, companyKeys);
      const deptKey = locationId || `loc-company-${companyKey}`;
      const deptLabel =
        locationLabelById.get(deptKey) ??
        deptKey.replace(/^loc-(unit|company|ws)-/, '').replace(/[._-]+/g, ' ');

      nodesById.set(char.agent_id, {
        agentId: char.agent_id,
        handle: char.agent_handle,
        displayName: char.display_name,
        roleLabel: formatRoleKey(char.role_key),
        portraitUrl: resolveAssetUrl(scene, char.portrait_asset_key, portraitUrlForRole(char.role_key)),
        companyKey,
        departmentKey: deptKey,
        departmentLabel: deptLabel,
        projected,
      });
    }

    for (const projected of projection.agents) {
      if (nodesById.has(projected.agent_id)) continue;
      const companyKey = inferCompanyKeyForAgent(projected.agent_handle, projected.location_id, companyKeys);
      const segments = projected.agent_handle.split('.');
      const roleSlug = segments[segments.length - 1] ?? projected.agent_handle;
      const deptSlug = segments.length > 2 ? segments.slice(1, -1).join('.') : 'executive';
      const deptKey = projected.location_id ?? `loc-unit-${companyKey}.${deptSlug}`;
      const deptLabel =
        locationLabelById.get(deptKey) ??
        formatRoleKey(deptSlug);

      nodesById.set(projected.agent_id, {
        agentId: projected.agent_id,
        handle: projected.agent_handle,
        displayName: formatRoleKey(roleSlug),
        roleLabel: formatRoleKey(roleSlug),
        portraitUrl: portraitUrlForRole(roleSlug),
        companyKey,
        departmentKey: deptKey,
        departmentLabel: deptLabel,
        projected,
      });
    }

    return [...nodesById.values()].sort((a, b) => a.handle.localeCompare(b.handle));
  }, [companies, projection.agents, scene]);

  return (
    <div className={styles.networkShell}>
      <div className={styles.graphTabsBar}>
        <div className={styles.graphTabs} role="tablist" aria-label="Operations network graphs">
          {GRAPH_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = tab.key === graph;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                className={[styles.graphTab, active ? styles.graphTabActive : ''].filter(Boolean).join(' ')}
                onClick={() => onChangeGraph(tab.key)}
              >
                <Icon size={15} aria-hidden />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
        <p className={styles.graphSemanticsNote}>{activeTabMeta.note}</p>
      </div>

      {graph === 'organization' ? (
        <>
          <OrganizationGraphPanel
            companies={companies}
            agents={unifiedAgents}
            streamHealth={projection.stream_health}
            activeCompanyKey={activeCompanyKey}
            selectedAgentHandle={selectedAgentHandle}
            searchQuery={searchQuery}
            onSelectAgent={onSelectAgent}
          />
          <OrganizationHistoryToggle companies={companies} />
        </>
      ) : null}

      {graph === 'work' ? (
        <WorkGraphTab
          workOrders={workOrders}
          companies={companies}
          searchQuery={searchQuery}
          onSelectAgent={onSelectAgent}
          onTraceWorkOrder={onTraceWorkOrder}
        />
      ) : null}

      {graph === 'interaction' ? (
        <>
          <InteractionGraphPanel
            projection={projection}
            agents={unifiedAgents}
            workOrders={workOrders}
            selectedAgentHandle={selectedAgentHandle}
            searchQuery={searchQuery}
            onSelectAgent={onSelectAgent}
          />
          <RecordedInteractionsPanel
            companies={companies}
            searchQuery={searchQuery}
            onSelectAgent={onSelectAgent}
            onTraceWorkOrder={onTraceWorkOrder}
          />
        </>
      ) : null}

      {graph === 'experience' ? (
        <ExperienceGraphPanel
          companies={companies}
          searchQuery={searchQuery}
          onSelectAgent={onSelectAgent}
          onTraceWorkOrder={onTraceWorkOrder}
        />
      ) : null}

      {tracedWorkOrderKey ? (
        <WorkOrderTracePanel
          key={tracedWorkOrderKey}
          workOrderKey={tracedWorkOrderKey}
          streamCursor={projection.stream_cursor}
          onClose={onCloseTrace}
          onSelectAgent={onSelectAgent}
        />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Server graph projections (ADR-0026)
// ---------------------------------------------------------------------------

function CompanyFilter({
  companies,
  value,
  onChange,
}: {
  companies: readonly CompanySummary[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <SelectField label="Company" value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">All visible companies</option>
      {companies.map((company) => (
        <option key={company.key} value={company.key}>
          {company.name}
        </option>
      ))}
    </SelectField>
  );
}

interface ServerGraphPanelProps {
  companies: readonly CompanySummary[];
  searchQuery: string;
  onSelectAgent: (handle: string) => void;
  onTraceWorkOrder: (key: string) => void;
}

function WorkGraphTab({
  workOrders,
  companies,
  searchQuery,
  onSelectAgent,
  onTraceWorkOrder,
}: ServerGraphPanelProps & { workOrders: readonly WorkOrderSummary[] }) {
  const [layout, setLayout] = useState<'lanes' | 'graph'>('lanes');
  const [company, setCompany] = useState('');
  const [root, setRoot] = useState<string | null>(null);
  const [depth, setDepth] = useState(2);

  return (
    <>
      <div className={opStyles.filterBar}>
        <div className={opStyles.segmented} role="group" aria-label="Work dependency layout">
          <button type="button" aria-pressed={layout === 'lanes'} onClick={() => setLayout('lanes')}>
            Lifecycle lanes
          </button>
          <button type="button" aria-pressed={layout === 'graph'} onClick={() => setLayout('graph')}>
            Dependency graph
          </button>
        </div>
        {layout === 'graph' ? (
          root ? (
            <>
              <SelectField label="Depth" value={String(depth)} onChange={(event) => setDepth(Number(event.target.value))}>
                {[1, 2, 3, 4, 5].map((d) => (
                  <option key={d} value={d}>
                    {d} {d === 1 ? 'hop' : 'hops'}
                  </option>
                ))}
              </SelectField>
              <Badge tone="accent" size="sm">
                Dependencies of {root}
              </Badge>
              <Button size="sm" variant="ghost" onClick={() => setRoot(null)}>
                Show all Work Orders
              </Button>
            </>
          ) : (
            <CompanyFilter companies={companies} value={company} onChange={setCompany} />
          )
        ) : null}
      </div>
      {layout === 'lanes' ? (
        <WorkDependencyGraphPanel
          workOrders={workOrders}
          searchQuery={searchQuery}
          onSelectAgent={onSelectAgent}
          onTraceWorkOrder={onTraceWorkOrder}
        />
      ) : (
        <WorkGraphCanvasPanel
          params={root ? { root, depth } : { company: company || undefined }}
          searchQuery={searchQuery}
          onSelectAgent={onSelectAgent}
          onTraceWorkOrder={onTraceWorkOrder}
          onTraverseWorkOrder={setRoot}
        />
      )}
    </>
  );
}

function WorkGraphCanvasPanel({
  params,
  searchQuery,
  onSelectAgent,
  onTraceWorkOrder,
  onTraverseWorkOrder,
}: {
  params: { root?: string; depth?: number; company?: string };
  searchQuery: string;
  onSelectAgent: (handle: string) => void;
  onTraceWorkOrder: (key: string) => void;
  onTraverseWorkOrder: (key: string) => void;
}) {
  const query = useWorkGraph(params);
  if (query.isPending) return <LoadingState label="Loading work dependency graph" rows={4} />;
  if (query.error) {
    return <ErrorState error={query.error} resource="Work dependency graph" onRetry={() => void query.refetch()} compact />;
  }
  return (
    <NetworkGraphCanvas
      title="Work dependency graph"
      graph={query.data}
      layout="layered"
      searchQuery={searchQuery}
      emptyTitle="No Work Orders recorded yet"
      emptyDescription="Work Orders and their parent, dependency and cross-company links appear once they exist."
      onSelectAgent={onSelectAgent}
      onTraceWorkOrder={onTraceWorkOrder}
      onTraverseWorkOrder={onTraverseWorkOrder}
    />
  );
}

function RecordedInteractionsPanel({ companies, searchQuery, onSelectAgent, onTraceWorkOrder }: ServerGraphPanelProps) {
  const [company, setCompany] = useState('');
  const query = useInteractionGraph({ company: company || undefined });
  return (
    <section className={opStyles.levelGroup} aria-label="Recorded interaction history">
      <div className={opStyles.panelHeader}>
        <h3 className={opStyles.subTitle}>Recorded interaction history</h3>
        <CompanyFilter companies={companies} value={company} onChange={setCompany} />
      </div>
      <p className={opStyles.honestyNote}>
        Built from recorded interactions, the order of agent runs on the same Work Order (an observed sequence, not a
        message), independent verifications named in experience episodes, and cross-company Work Orders.
      </p>
      {query.isPending ? (
        <LoadingState label="Loading interaction history" rows={3} />
      ) : query.error ? (
        <ErrorState error={query.error} resource="Interaction history" onRetry={() => void query.refetch()} compact />
      ) : (
        <NetworkGraphCanvas
          title="Agent interaction graph"
          graph={query.data}
          layout="layered"
          searchQuery={searchQuery}
          emptyTitle="No agent interactions recorded yet"
          emptyDescription="Edges appear only when runs, recorded interactions or episodes link two agents."
          onSelectAgent={onSelectAgent}
          onTraceWorkOrder={onTraceWorkOrder}
        />
      )}
    </section>
  );
}

function ExperienceGraphPanel({ companies, searchQuery, onSelectAgent, onTraceWorkOrder }: ServerGraphPanelProps) {
  const [company, setCompany] = useState('');
  const query = useExperienceGraph({ company: company || undefined });
  return (
    <section className={opStyles.levelGroup} aria-label="Experience graph panel">
      <div className={opStyles.filterBar}>
        <CompanyFilter companies={companies} value={company} onChange={setCompany} />
      </div>
      {query.isPending ? (
        <LoadingState label="Loading experience graph" rows={4} />
      ) : query.error ? (
        <ErrorState error={query.error} resource="Experience graph" onRetry={() => void query.refetch()} compact />
      ) : (
        <NetworkGraphCanvas
          title="Experience graph"
          graph={query.data}
          layout="typed"
          searchQuery={searchQuery}
          emptyTitle="No experience recorded yet"
          emptyDescription="Episodes, lessons and sealed predictions appear once real runs record them."
          onSelectAgent={onSelectAgent}
          onTraceWorkOrder={onTraceWorkOrder}
        />
      )}
    </section>
  );
}

function OrganizationHistoryToggle({ companies }: { companies: readonly CompanySummary[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={opStyles.levelGroup}>
      <div>
        <Button size="sm" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          <History size={14} aria-hidden />
          <span>{open ? 'Hide organization history' : 'Show organization history'}</span>
        </Button>
      </div>
      {open ? <OrganizationHistoryPanel companies={companies} /> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab 1: Organization Graph (Holding -> Subsidiaries -> Departments -> Agents)
// ---------------------------------------------------------------------------

interface OrganizationGraphPanelProps {
  companies: readonly CompanySummary[];
  agents: readonly UnifiedAgentNode[];
  streamHealth: VisualStateProjection['stream_health'];
  activeCompanyKey: string;
  selectedAgentHandle: string | null;
  searchQuery: string;
  onSelectAgent: (handle: string) => void;
}

function OrganizationGraphPanel({
  companies,
  agents,
  streamHealth,
  activeCompanyKey,
  selectedAgentHandle,
  searchQuery,
  onSelectAgent,
}: OrganizationGraphPanelProps) {
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(
    () => new Set(['holding', activeCompanyKey]),
  );

  const toggleCompany = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const orderedCompanies = useMemo(() => {
    const sorted = [...companies].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'holding' ? -1 : 1;
      return (a.number ?? a.key).localeCompare(b.number ?? b.key);
    });
    return sorted;
  }, [companies]);

  const agentsByCompany = useMemo(() => {
    const map = new Map<string, UnifiedAgentNode[]>();
    for (const node of agents) {
      const list = map.get(node.companyKey) ?? [];
      list.push(node);
      map.set(node.companyKey, list);
    }
    return map;
  }, [agents]);

  const filteredCompanies = useMemo(() => {
    if (!searchQuery.trim()) return orderedCompanies;
    return orderedCompanies.filter((company) => {
      if (matchesSearch(searchQuery, company.name, company.short_name, company.key)) return true;
      const companyAgents = agentsByCompany.get(company.key) ?? [];
      return companyAgents.some((agent) =>
        matchesSearch(searchQuery, agent.displayName, agent.handle, agent.roleLabel, agent.departmentLabel),
      );
    });
  }, [agentsByCompany, orderedCompanies, searchQuery]);

  if (filteredCompanies.length === 0) {
    return (
      <EmptyState
        icon={<Network size={20} />}
        title="No matching organizations or agents"
        description="Clear your search query to inspect the full Holding → Subsidiary → Department → Agent hierarchy."
      />
    );
  }

  return (
    <section className={styles.orgWaterfall} aria-label="Organization waterfall graph">
      {filteredCompanies.map((company) => {
        const companyAgents = agentsByCompany.get(company.key) ?? [];
        const visibleAgents = searchQuery.trim()
          ? companyAgents.filter(
              (agent) =>
                matchesSearch(searchQuery, company.name, company.short_name, company.key) ||
                matchesSearch(searchQuery, agent.displayName, agent.handle, agent.roleLabel, agent.departmentLabel),
            )
          : companyAgents;

        const activeCount = companyAgents.filter(
          (a) => resolveTruthfulAgentState(a.projected, streamHealth).isActive,
        ).length;

        const isExpanded = Boolean(searchQuery.trim()) || expandedKeys.has(company.key);

        const departments = new Map<string, { label: string; members: UnifiedAgentNode[] }>();
        for (const agent of visibleAgents) {
          const entry = departments.get(agent.departmentKey) ?? {
            label: agent.departmentLabel,
            members: [],
          };
          entry.members.push(agent);
          departments.set(agent.departmentKey, entry);
        }

        return (
          <article key={company.key} className={styles.orgCompanyCard}>
            <button
              type="button"
              className={styles.orgCompanyHeader}
              aria-expanded={isExpanded}
              onClick={() => toggleCompany(company.key)}
            >
              <span className={styles.orgCompanyLeft}>
                {isExpanded ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
                <CompanySwatch color={company.color} />
                <span className={styles.orgCompanyTitle}>{company.name}</span>
                <Badge tone={company.kind === 'holding' ? 'accent' : 'outline'} size="sm">
                  {company.kind === 'holding' ? 'Holding' : `Subsidiary ${company.number ?? ''}`.trim()}
                </Badge>
              </span>
              <span className={styles.orgCompanyMeta}>
                <Badge tone="neutral" size="sm">
                  {formatNumber(company.counts.departments || company.counts.units)} units
                </Badge>
                <Badge tone="neutral" size="sm">
                  {formatNumber(company.counts.agents)} agents
                </Badge>
                {activeCount > 0 ? (
                  <Badge tone="success" size="sm">
                    {activeCount} active
                  </Badge>
                ) : null}
              </span>
            </button>

            {isExpanded ? (
              <div className={styles.orgCompanyBody}>
                {departments.size === 0 ? (
                  <p className={styles.honestNote}>
                    No agents currently loaded for {company.short_name} in this projection scope.
                  </p>
                ) : (
                  [...departments.entries()].map(([deptKey, dept]) => (
                    <div key={deptKey} className={styles.orgDeptGroup}>
                      <div className={styles.orgDeptHeader}>
                        <span>{dept.label}</span>
                        <span>{dept.members.length} agents</span>
                      </div>
                      <div className={styles.agentNodeGrid}>
                        {dept.members.map((agent) => {
                          const truthful = resolveTruthfulAgentState(agent.projected, streamHealth);
                          const isSelected = agent.handle === selectedAgentHandle;
                          return (
                            <button
                              key={agent.agentId}
                              type="button"
                              className={[
                                styles.agentNodeBtn,
                                isSelected ? styles.agentNodeBtnSelected : '',
                              ]
                                .filter(Boolean)
                                .join(' ')}
                              aria-pressed={isSelected}
                              onClick={() => onSelectAgent(agent.handle)}
                            >
                              <img
                                src={agent.portraitUrl}
                                alt={agent.displayName}
                                className={styles.miniPortrait}
                                width={34}
                                height={34}
                              />
                              <span className={styles.agentNodeBody}>
                                <span className={styles.agentNodeName}>{agent.displayName}</span>
                                <span className={styles.agentNodeRole}>{agent.roleLabel}</span>
                              </span>
                              <Badge tone={truthful.badgeTone} size="sm">
                                {truthful.label}
                              </Badge>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : null}
          </article>
        );
      })}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Tab 2: Work Dependency Graph (Lifecycle Lanes + Parent-Child links)
// ---------------------------------------------------------------------------

interface WorkDependencyGraphPanelProps {
  workOrders: readonly WorkOrderSummary[];
  searchQuery: string;
  onSelectAgent: (handle: string) => void;
  onTraceWorkOrder: (key: string) => void;
}

function WorkDependencyGraphPanel({
  workOrders,
  searchQuery,
  onSelectAgent,
  onTraceWorkOrder,
}: WorkDependencyGraphPanelProps) {
  const filtered = useMemo(
    () =>
      workOrders.filter((wo) =>
        matchesSearch(
          searchQuery,
          wo.key,
          wo.title,
          wo.company.name,
          wo.company.short_name,
          wo.responsible_agent?.display_name,
          wo.responsible_agent?.handle,
          wo.state,
        ),
      ),
    [searchQuery, workOrders],
  );

  const childCountByParentId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const wo of workOrders) {
      if (wo.parent_work_order_id) {
        counts.set(wo.parent_work_order_id, (counts.get(wo.parent_work_order_id) ?? 0) + 1);
      }
    }
    return counts;
  }, [workOrders]);

  if (workOrders.length === 0) {
    return (
      <EmptyState
        icon={<Workflow size={20} />}
        title="No Work Orders recorded yet"
        description="Work Orders will appear here grouped by lifecycle phase and parent-child dependencies once created."
      />
    );
  }

  return (
    <section className={styles.workLanes} aria-label="Work dependency waterfall lanes">
      {WORK_ORDER_LANES.map((lane) => {
        const laneItems = filtered.filter((wo) => lane.states.includes(wo.state));
        return (
          <div key={lane.key} className={styles.workLane} aria-label={`${lane.title} lane`}>
            <header className={styles.workLaneHeader}>
              <h3 className={styles.workLaneTitle}>{lane.title}</h3>
              <Badge tone={laneItems.length > 0 ? lane.tone : 'neutral'} size="sm">
                {laneItems.length}
              </Badge>
            </header>
            <div className={styles.workLaneCards}>
              {laneItems.length === 0 ? (
                <p className={styles.workLaneEmpty}>No Work Orders in this phase.</p>
              ) : (
                laneItems.map((wo) => {
                  const parent = findWorkOrderById(workOrders, wo.parent_work_order_id);
                  const childCount = childCountByParentId.get(wo.id) ?? 0;

                  return (
                    <article key={wo.id} className={styles.workCard}>
                      <div className={styles.workCardTop}>
                        <Link to={paths.workOrder(wo.key)} className={styles.workCardKey}>
                          {wo.key}
                        </Link>
                        <Badge tone={workOrderTone(wo.state)} size="sm">
                          {formatWorkOrderState(wo.state)}
                        </Badge>
                      </div>
                      <p className={styles.workCardTitle}>{wo.title}</p>
                      <div className={styles.workCardMeta}>
                        <span>{wo.company.short_name}</span>
                        <span>·</span>
                        <span>Risk: {wo.risk_classification}</span>
                      </div>
                      {parent || childCount > 0 ? (
                        <div className={styles.workCardMeta}>
                          <GitBranch size={12} aria-hidden />
                          {parent ? (
                            <span>
                              Child of <Link to={paths.workOrder(parent.key)}>{parent.key}</Link>
                            </span>
                          ) : null}
                          {childCount > 0 ? (
                            <span>
                              {childCount} {childCount === 1 ? 'child' : 'children'}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                      {wo.responsible_agent ? (
                        <div>
                          <button
                            type="button"
                            className={styles.workCardAgentBtn}
                            onClick={() => onSelectAgent(wo.responsible_agent!.handle)}
                          >
                            {wo.responsible_agent.display_name}
                          </button>
                        </div>
                      ) : null}
                      <div>
                        <Button size="sm" variant="ghost" onClick={() => onTraceWorkOrder(wo.key)}>
                          Trace {wo.key}
                        </Button>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Tab 3: Interaction Graph (Live & Recent Evidence-Backed Agent Handoffs)
// ---------------------------------------------------------------------------

interface InteractionGraphPanelProps {
  projection: VisualStateProjection;
  agents: readonly UnifiedAgentNode[];
  workOrders: readonly WorkOrderSummary[];
  selectedAgentHandle: string | null;
  searchQuery: string;
  onSelectAgent: (handle: string) => void;
}

function InteractionGraphPanel({
  projection,
  agents,
  workOrders,
  selectedAgentHandle,
  searchQuery,
  onSelectAgent,
}: InteractionGraphPanelProps) {
  const agentById = useMemo(() => new Map(agents.map((a) => [a.agentId, a])), [agents]);

  const filteredInteractions = useMemo(
    () =>
      projection.interactions.filter((interaction) => {
        const source = agentById.get(interaction.source_agent_id);
        const target = agentById.get(interaction.target_agent_id);
        const wo = findWorkOrderById(workOrders, interaction.work_order_id);
        return matchesSearch(
          searchQuery,
          interaction.kind,
          source?.displayName,
          source?.handle,
          target?.displayName,
          target?.handle,
          wo?.key,
          wo?.title,
        );
      }),
    [agentById, projection.interactions, searchQuery, workOrders],
  );

  if (projection.interactions.length === 0) {
    return (
      <EmptyState
        icon={<Share2 size={20} />}
        title="No live agent interactions recorded yet"
        description="Verified handoffs, reviews, consultations, and escalations appear here only when backed by real execution events."
      />
    );
  }

  if (filteredInteractions.length === 0) {
    return (
      <EmptyState
        icon={<Share2 size={20} />}
        title="No matching agent interactions"
        description="Clear your search filter to view all recorded interactions."
      />
    );
  }

  const streamAllowsLive =
    projection.stream_health === 'connected' || projection.stream_health === 'degraded';

  return (
    <section className={styles.interactionList} aria-label="Agent interaction graph">
      {filteredInteractions.map((interaction) => {
        const source = agentById.get(interaction.source_agent_id);
        const target = agentById.get(interaction.target_agent_id);
        const wo = findWorkOrderById(workOrders, interaction.work_order_id);
        const isLive = interaction.active && streamAllowsLive;

        return (
          <article key={interaction.interaction_id} className={styles.interactionCard}>
            <InteractionAgentButton
              node={source}
              fallbackId={interaction.source_agent_id}
              selectedAgentHandle={selectedAgentHandle}
              onSelectAgent={onSelectAgent}
            />

            <div className={styles.interactionBridge}>
              <span className={styles.interactionArrow}>
                <Badge tone={isLive ? 'accent' : 'neutral'} size="sm">
                  {interaction.kind}
                </Badge>
                <ArrowRight size={14} aria-hidden />
              </span>
              <Badge tone={isLive ? 'success' : 'outline'} size="sm">
                {isLive ? 'Live interaction' : 'Inactive'}
              </Badge>
              <span className={styles.interactionMeta}>
                {wo ? <Link to={paths.workOrder(wo.key)}>{wo.key}</Link> : <KeyText>{interaction.work_order_id}</KeyText>}
                {' · '}
                {formatDateTime(interaction.started_at)}
              </span>
            </div>

            <InteractionAgentButton
              node={target}
              fallbackId={interaction.target_agent_id}
              selectedAgentHandle={selectedAgentHandle}
              onSelectAgent={onSelectAgent}
            />
          </article>
        );
      })}
    </section>
  );
}

function InteractionAgentButton({
  node,
  fallbackId,
  selectedAgentHandle,
  onSelectAgent,
}: {
  node: UnifiedAgentNode | undefined;
  fallbackId: string;
  selectedAgentHandle: string | null;
  onSelectAgent: (handle: string) => void;
}) {
  if (!node) {
    return (
      <div className={styles.agentNodeBtn}>
        <span className={styles.agentNodeBody}>
          <span className={styles.agentNodeName}>Agent</span>
          <span className={styles.agentNodeRole}>{fallbackId}</span>
        </span>
      </div>
    );
  }
  const isSelected = node.handle === selectedAgentHandle;
  return (
    <button
      type="button"
      className={[styles.agentNodeBtn, isSelected ? styles.agentNodeBtnSelected : '']
        .filter(Boolean)
        .join(' ')}
      aria-pressed={isSelected}
      onClick={() => onSelectAgent(node.handle)}
    >
      <img
        src={node.portraitUrl}
        alt={node.displayName}
        className={styles.miniPortrait}
        width={34}
        height={34}
      />
      <span className={styles.agentNodeBody}>
        <span className={styles.agentNodeName}>{node.displayName}</span>
        <span className={styles.agentNodeRole}>{node.roleLabel}</span>
      </span>
    </button>
  );
}
