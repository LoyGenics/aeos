import { Activity, ClipboardList, List } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { useOrgUnitWorkOrders } from '../../api/queries';
import type {
  VisualStateProjection,
  WorkOrderSummary,
  WorldScene,
} from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { KeyText } from '../../components/Identity';
import { Panel } from '../../components/Panel';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatDateTime, pluralize } from '../../lib/format';
import { paths } from '../../lib/routes';
import styles from './WorldDualView.module.css';
import { CharacterStateLegend, CharacterToken, HandoffArcs } from './WorldStageParts';
import {
  STAGE_FALLBACK_PATHS,
  formatOperationalState,
  formatRoleKey,
  formatWorkOrderState,
  isCurrentWorkOrder,
  layoutDepartmentWorkspace,
  matchesSearch,
  placeActiveArcs,
  portraitUrlForRole,
  resolveAssetUrl,
  resolveTruthfulAgentState,
  workOrderTone,
  type ProjectedAgent,
  type WorldSceneCharacter,
} from './worldHelpers';

// ---------------------------------------------------------------------------
// Level 3: Concept A Department Workspace (ADR-0014 §3)
// Rendered only from the `department_workspace` scene, the shared visual-state
// projection and the department's recorded Work Orders — nothing is invented.
// ---------------------------------------------------------------------------

interface DepartmentWorkspaceStageProps {
  scene: WorldScene;
  projection: VisualStateProjection;
  projectionById: ReadonlyMap<string, ProjectedAgent>;
  companyName: string;
  /** Visible Work Orders, used to name the Work Order behind a current run. */
  workOrders: readonly WorkOrderSummary[];
  selectedAgentHandle: string | null;
  searchQuery: string;
  zoom: number;
  listMode: boolean;
  onSelectAgent: (agentHandle: string) => void;
  onToggleListMode: () => void;
}

export function DepartmentWorkspaceStage({
  scene,
  projection,
  projectionById,
  companyName,
  workOrders,
  selectedAgentHandle,
  searchQuery,
  zoom,
  listMode,
  onSelectAgent,
  onToggleListMode,
}: DepartmentWorkspaceStageProps) {
  const layout = useMemo(() => layoutDepartmentWorkspace(scene), [scene]);
  const departmentName = layout.unit?.label ?? scene.scope.org_unit_key ?? 'Department';
  const departmentWorkOrdersQuery = useOrgUnitWorkOrders(scene.scope.org_unit_key);

  const positionTitleByLocation = useMemo(
    () => new Map(layout.workstations.map((ws) => [ws.location.location_id, ws.location.label])),
    [layout.workstations],
  );

  const activeArcs = useMemo(() => placeActiveArcs(projection, layout.placed), [layout.placed, projection]);

  const workOrderById = useMemo(() => {
    const map = new Map<string, WorkOrderSummary>();
    for (const wo of workOrders) map.set(wo.id, wo);
    for (const wo of departmentWorkOrdersQuery.data?.data ?? []) map.set(wo.id, wo);
    return map;
  }, [departmentWorkOrdersQuery.data, workOrders]);

  const matchesCharacter = (character: WorldSceneCharacter) =>
    matchesSearch(
      searchQuery,
      character.display_name,
      character.agent_handle,
      character.role_key,
      positionTitleByLocation.get(character.home_location_id),
    );

  const portraitFor = (character: WorldSceneCharacter) =>
    resolveAssetUrl(scene, character.portrait_asset_key, portraitUrlForRole(character.role_key));

  const offStageCount = layout.workstations.filter((ws) => ws.center === null).length;
  const stageUrl = resolveAssetUrl(
    scene,
    layout.unit?.template_key ?? 'software-interior-stage',
    STAGE_FALLBACK_PATHS.softwareInterior,
  );

  return (
    <>
      {listMode ? (
        <Panel
          title={`${departmentName} — Workstations`}
          description={`Every position in this ${companyName} department with the active agent seated there and its verified projection state.`}
          flush
        >
          <WorkstationTable
            layout={layout}
            projection={projection}
            projectionById={projectionById}
            searchQuery={searchQuery}
            selectedAgentHandle={selectedAgentHandle}
            portraitFor={portraitFor}
            onSelectAgent={onSelectAgent}
          />
        </Panel>
      ) : (
        <section className={styles.stageCard} aria-label={`${departmentName} department workspace`}>
          <div className={styles.stageViewport}>
            <div className={styles.stageTransform} style={{ transform: `scale(${zoom})` }}>
              <img
                src={stageUrl}
                alt={`${departmentName} Concept A department workspace`}
                className={styles.stageImage}
                width={1376}
                height={768}
              />
              <div className={styles.stageOverlay}>
                {/* Positions with no active agent stay visible as empty workstations. */}
                {layout.workstations.map((ws) =>
                  ws.center && ws.occupants.length === 0 ? (
                    <div
                      key={ws.location.location_id}
                      className={styles.zoneCallout}
                      style={{ left: `${ws.center.x}%`, top: `${ws.center.y}%` }}
                      data-testid="unstaffed-workstation"
                    >
                      <span className={styles.zoneCalloutLabel}>{ws.location.label}</span>
                      <span className={styles.zoneCalloutNote}>No active agent</span>
                    </div>
                  ) : null,
                )}

                <HandoffArcs arcs={activeArcs} />

                {layout.placed.map(({ character, x, y }) => (
                  <CharacterToken
                    key={character.agent_id}
                    character={character}
                    truthful={resolveTruthfulAgentState(
                      projectionById.get(character.agent_id),
                      projection.stream_health,
                    )}
                    portraitUrl={portraitFor(character)}
                    roleLabel={formatRoleKey(character.role_key)}
                    x={x}
                    y={y}
                    isSelected={character.agent_handle === selectedAgentHandle}
                    dimmed={!matchesCharacter(character)}
                    onSelect={onSelectAgent}
                  />
                ))}
              </div>
            </div>
          </div>

          <footer className={styles.stageFooter}>
            <div className={styles.stageFooterLeft}>
              <span>
                {layout.workstations.length === 0
                  ? 'No positions recorded for this department'
                  : `${pluralize(scene.characters.length, 'active agent')} at ${pluralize(layout.workstations.length, 'workstation')}`}
              </span>
              {offStageCount > 0 || layout.unseated.length > 0 ? (
                <Button size="sm" variant="ghost" onClick={onToggleListMode}>
                  View all {layout.workstations.length} workstations in List view
                </Button>
              ) : null}
              {activeArcs.length === 0 ? <span>No active collaboration handoffs recorded</span> : null}
            </div>
            <CharacterStateLegend />
          </footer>
        </section>
      )}

      <DepartmentRunsPanel
        characters={scene.characters}
        projection={projection}
        projectionById={projectionById}
        workOrderById={workOrderById}
        selectedAgentHandle={selectedAgentHandle}
        onSelectAgent={onSelectAgent}
      />

      <Panel
        title="Current Work Orders"
        description={`Open Work Orders that name ${departmentName} as the responsible unit.`}
        flush
      >
        {departmentWorkOrdersQuery.isPending ? (
          <LoadingState label="Loading department Work Orders" rows={3} />
        ) : departmentWorkOrdersQuery.error ? (
          <ErrorState
            compact
            error={departmentWorkOrdersQuery.error}
            resource="Department Work Orders"
            onRetry={() => void departmentWorkOrdersQuery.refetch()}
          />
        ) : (
          <DepartmentWorkOrdersTable
            workOrders={departmentWorkOrdersQuery.data.data}
            total={departmentWorkOrdersQuery.data.meta.total}
            selectedAgentHandle={selectedAgentHandle}
            onSelectAgent={onSelectAgent}
          />
        )}
      </Panel>
    </>
  );
}

// ---------------------------------------------------------------------------
// Accessible workstation list (List view parity for the floorplan)
// ---------------------------------------------------------------------------

interface WorkstationTableProps {
  layout: ReturnType<typeof layoutDepartmentWorkspace>;
  projection: VisualStateProjection;
  projectionById: ReadonlyMap<string, ProjectedAgent>;
  searchQuery: string;
  selectedAgentHandle: string | null;
  portraitFor: (character: WorldSceneCharacter) => string;
  onSelectAgent: (agentHandle: string) => void;
}

interface WorkstationRow {
  key: string;
  workstation: string;
  character: WorldSceneCharacter | null;
}

function WorkstationTable({
  layout,
  projection,
  projectionById,
  searchQuery,
  selectedAgentHandle,
  portraitFor,
  onSelectAgent,
}: WorkstationTableProps) {
  const rows: WorkstationRow[] = [
    ...layout.workstations.flatMap((ws): WorkstationRow[] =>
      ws.occupants.length === 0
        ? [{ key: ws.location.location_id, workstation: ws.location.label, character: null }]
        : ws.occupants.map((character) => ({
            key: `${ws.location.location_id}:${character.agent_id}`,
            workstation: ws.location.label,
            character,
          })),
    ),
    ...layout.unseated.map((character) => ({
      key: `unseated:${character.agent_id}`,
      workstation: 'No workstation in this scene',
      character,
    })),
  ].filter((row) =>
    matchesSearch(
      searchQuery,
      row.workstation,
      row.character?.display_name,
      row.character?.agent_handle,
      row.character?.role_key,
    ),
  );

  if (rows.length === 0) {
    return (
      <EmptyState
        compact
        icon={<List size={20} />}
        title={layout.workstations.length === 0 ? 'No positions recorded' : 'No workstations match this filter'}
        description={
          layout.workstations.length === 0
            ? 'This department has no open positions, so there are no workstations to show.'
            : 'Adjust or clear your search query to list every workstation in this department.'
        }
      />
    );
  }

  return (
    <div className={tableStyles.wrap}>
      <table className={[tableStyles.table, tableStyles.stack].join(' ')}>
        <thead>
          <tr>
            <th scope="col">Workstation</th>
            <th scope="col">AI Employee</th>
            <th scope="col">Operational state</th>
            <th scope="col">Last evidence</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, workstation, character }) => {
            if (!character) {
              return (
                <tr key={key}>
                  <td data-label="Workstation">{workstation}</td>
                  <td data-label="AI Employee" colSpan={4}>
                    <span className={tableStyles.secondary}>No active agent</span>
                  </td>
                </tr>
              );
            }
            const projected = projectionById.get(character.agent_id);
            const truthful = resolveTruthfulAgentState(projected, projection.stream_health);
            const isSelected = character.agent_handle === selectedAgentHandle;
            return (
              <tr key={key} className={isSelected ? tableStyles.highlight : undefined}>
                <td data-label="Workstation">{workstation}</td>
                <td data-label="AI Employee">
                  <div className={styles.listAvatarRow}>
                    <img
                      src={portraitFor(character)}
                      alt={character.display_name}
                      className={styles.miniPortrait}
                      width={34}
                      height={34}
                    />
                    <div>
                      <span className={tableStyles.primary}>{character.display_name}</span>
                      <span className={tableStyles.secondary}>{formatRoleKey(character.role_key)}</span>
                    </div>
                  </div>
                </td>
                <td data-label="Operational state">
                  <Badge tone={truthful.badgeTone} size="sm">
                    {truthful.label}
                  </Badge>
                  <span className={tableStyles.secondary}>{formatOperationalState(truthful.operationalState)}</span>
                </td>
                <td data-label="Last evidence" className={tableStyles.nowrap}>
                  {projected?.last_evidence_at ? formatDateTime(projected.last_evidence_at) : 'None recorded'}
                </td>
                <td data-label="Action">
                  <Button
                    size="sm"
                    variant={isSelected ? 'primary' : 'secondary'}
                    onClick={() => onSelectAgent(character.agent_handle)}
                  >
                    {isSelected ? 'Inspecting' : 'Inspect'}
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Current runs: only runs the projection reports for this department's agents
// ---------------------------------------------------------------------------

interface DepartmentRunsPanelProps {
  characters: readonly WorldSceneCharacter[];
  projection: VisualStateProjection;
  projectionById: ReadonlyMap<string, ProjectedAgent>;
  workOrderById: ReadonlyMap<string, WorkOrderSummary>;
  selectedAgentHandle: string | null;
  onSelectAgent: (agentHandle: string) => void;
}

function DepartmentRunsPanel({
  characters,
  projection,
  projectionById,
  workOrderById,
  selectedAgentHandle,
  onSelectAgent,
}: DepartmentRunsPanelProps) {
  const runs = characters
    .map((character) => ({ character, projected: projectionById.get(character.agent_id) }))
    .filter(
      (entry): entry is { character: WorldSceneCharacter; projected: ProjectedAgent } =>
        Boolean(entry.projected?.active_execution_id),
    )
    .sort((a, b) => a.character.agent_handle.localeCompare(b.character.agent_handle));

  const noRunEverRecorded = characters.every((character) => {
    const projected = projectionById.get(character.agent_id);
    return !projected || projected.operational_state === 'no_activity_recorded';
  });

  return (
    <Panel
      title="Current runs"
      description="Runs the live projection reports for this department's agents. Without a recorded run nothing is shown."
      flush
    >
      {runs.length === 0 ? (
        characters.length === 0 ? (
          <EmptyState
            compact
            icon={<Activity size={20} />}
            title="No active agents in this department"
            description="No active agent holds a primary position here, so there is no activity to show."
          />
        ) : noRunEverRecorded ? (
          <EmptyState
            compact
            icon={<Activity size={20} />}
            title="No activity recorded"
            description="No run has been recorded for any agent in this department (no_activity_recorded)."
          />
        ) : (
          <EmptyState
            compact
            icon={<Activity size={20} />}
            title="No current runs"
            description="This department's agents have recorded runs, but none is running, in review, blocked or stale."
          />
        )
      ) : (
        <div className={tableStyles.wrap}>
          <table className={[tableStyles.table, tableStyles.stack].join(' ')}>
            <thead>
              <tr>
                <th scope="col">AI Employee</th>
                <th scope="col">State</th>
                <th scope="col">Work Order</th>
                <th scope="col">Run</th>
                <th scope="col">Last evidence</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {runs.map(({ character, projected }) => {
                const truthful = resolveTruthfulAgentState(projected, projection.stream_health);
                const workOrder = projected.active_work_order_id
                  ? workOrderById.get(projected.active_work_order_id)
                  : undefined;
                const isSelected = character.agent_handle === selectedAgentHandle;
                return (
                  <tr key={character.agent_id} className={isSelected ? tableStyles.highlight : undefined}>
                    <td data-label="AI Employee">
                      <span className={tableStyles.primary}>{character.display_name}</span>
                      <span className={tableStyles.secondary}>
                        <KeyText>{character.agent_handle}</KeyText>
                      </span>
                    </td>
                    <td data-label="State">
                      <Badge tone={truthful.badgeTone} size="sm">
                        {truthful.label}
                      </Badge>
                      <span className={tableStyles.secondary}>{formatOperationalState(truthful.operationalState)}</span>
                    </td>
                    <td data-label="Work Order">
                      {workOrder ? (
                        <>
                          <Link to={paths.workOrder(workOrder.key)}>{workOrder.key}</Link>
                          <span className={tableStyles.secondary}>{workOrder.title}</span>
                        </>
                      ) : projected.active_work_order_id ? (
                        <KeyText>{projected.active_work_order_id}</KeyText>
                      ) : (
                        <span className={tableStyles.secondary}>None recorded</span>
                      )}
                    </td>
                    <td data-label="Run">
                      <KeyText>{projected.active_execution_id ?? ''}</KeyText>
                    </td>
                    <td data-label="Last evidence" className={tableStyles.nowrap}>
                      {projected.last_evidence_at ? formatDateTime(projected.last_evidence_at) : 'None recorded'}
                    </td>
                    <td data-label="Action">
                      <Button
                        size="sm"
                        variant={isSelected ? 'primary' : 'secondary'}
                        onClick={() => onSelectAgent(character.agent_handle)}
                      >
                        {isSelected ? 'Inspecting' : 'Inspect'}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Current Work Orders: recorded Work Orders this department is responsible for
// ---------------------------------------------------------------------------

interface DepartmentWorkOrdersTableProps {
  workOrders: readonly WorkOrderSummary[];
  total: number;
  selectedAgentHandle: string | null;
  onSelectAgent: (agentHandle: string) => void;
}

function DepartmentWorkOrdersTable({
  workOrders,
  total,
  selectedAgentHandle,
  onSelectAgent,
}: DepartmentWorkOrdersTableProps) {
  const current = workOrders.filter((wo) => isCurrentWorkOrder(wo.state));
  const closedCount = workOrders.length - current.length;
  const truncated = total > workOrders.length;

  const notes = [
    closedCount > 0 ? `${pluralize(closedCount, 'closed Work Order')} not shown.` : null,
    truncated ? `Showing the newest ${workOrders.length} of ${total} Work Orders for this department.` : null,
  ].filter((note): note is string => note !== null);

  return (
    <>
      {current.length === 0 ? (
        <EmptyState
          compact
          icon={<ClipboardList size={20} />}
          title="No current Work Orders"
          description="No open Work Order names this department as the responsible unit."
        />
      ) : (
        <div className={tableStyles.wrap}>
          <table className={[tableStyles.table, tableStyles.stack].join(' ')}>
            <thead>
              <tr>
                <th scope="col">Work Order</th>
                <th scope="col">State</th>
                <th scope="col">Responsible agent</th>
                <th scope="col">Updated</th>
              </tr>
            </thead>
            <tbody>
              {current.map((wo) => {
                const agent = wo.responsible_agent;
                return (
                  <tr key={wo.id}>
                    <td data-label="Work Order">
                      <Link to={paths.workOrder(wo.key)} className={tableStyles.primary}>
                        {wo.key}
                      </Link>
                      <span className={tableStyles.secondary}>{wo.title}</span>
                    </td>
                    <td data-label="State">
                      <Badge tone={workOrderTone(wo.state)} size="sm">
                        {formatWorkOrderState(wo.state)}
                      </Badge>
                    </td>
                    <td data-label="Responsible agent">
                      {agent ? (
                        <button
                          type="button"
                          className={styles.workCardAgentBtn}
                          aria-pressed={agent.handle === selectedAgentHandle}
                          onClick={() => onSelectAgent(agent.handle)}
                        >
                          {agent.display_name}
                        </button>
                      ) : (
                        <span className={tableStyles.secondary}>Unassigned</span>
                      )}
                    </td>
                    <td data-label="Updated" className={tableStyles.nowrap}>
                      {formatDateTime(wo.updated_at)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {notes.length > 0 ? (
        <footer className={styles.stageFooter}>
          <div className={styles.stageFooterLeft}>
            {notes.map((note) => (
              <span key={note}>{note}</span>
            ))}
          </div>
        </footer>
      ) : null}
    </>
  );
}
