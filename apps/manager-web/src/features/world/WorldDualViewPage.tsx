import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  List,
  Map as MapIcon,
  Minus,
  Network,
  Plus,
  Search,
} from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  useCompanies,
  useWorkOrders,
  useWorldProjection,
  useWorldScene,
} from '../../api/queries';
import { Button } from '../../components/Button';
import { ErrorState, LoadingState } from '../../components/States';
import { formatNumber } from '../../lib/format';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { AgentInspectorDrawer } from './AgentInspectorDrawer';
import { LivingWorldCanvas } from './LivingWorldCanvas';
import { OperationsNetworkView } from './OperationsNetworkView';
import styles from './WorldDualView.module.css';
import {
  findDefaultCompanyKey,
  parseGraphKind,
  parseViewMode,
  parseWorldLevel,
  resolveTruthfulAgentState,
  streamHealthDisplay,
  type NetworkGraphKind,
  type StreamHealth,
  type WorldViewMode,
} from './worldHelpers';

const MIN_ZOOM = 0.75;
const MAX_ZOOM = 1.5;
const ZOOM_STEP = 0.15;

const healthDotClass: Record<StreamHealth, string> = {
  connected: styles.healthDotConnected ?? '',
  degraded: styles.healthDotDegraded ?? '',
  stale: styles.healthDotStale ?? '',
  disconnected: styles.healthDotDisconnected ?? '',
};

export function WorldDualViewPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchQuery, setSearchQuery] = useState('');
  const [zoom, setZoom] = useState(1);
  const [listMode, setListMode] = useState(false);

  const view = parseViewMode(searchParams.get('view'));
  const departmentKey = searchParams.get('department')?.trim() || null;
  const requestedLevel = parseWorldLevel(searchParams.get('level'));
  // A department workspace needs a department; without one the company interior is shown.
  const level = requestedLevel === 'department_workspace' && !departmentKey ? 'company_interior' : requestedLevel;
  const graph = parseGraphKind(searchParams.get('graph'));
  const selectedAgentHandle = searchParams.get('agent')?.trim() || null;
  const tracedWorkOrderKey = searchParams.get('work_order')?.trim() || null;

  const companiesQuery = useCompanies();
  const companies = useMemo(() => companiesQuery.data ?? [], [companiesQuery.data]);
  const defaultCompanyKey = useMemo(() => findDefaultCompanyKey(companies), [companies]);
  const activeCompanyKey = searchParams.get('company')?.trim() || defaultCompanyKey;

  const sceneQuery = useWorldScene({
    level,
    company_key: level === 'enterprise_world' ? undefined : activeCompanyKey,
    org_unit_key: level === 'department_workspace' ? (departmentKey ?? undefined) : undefined,
  });
  const projectionQuery = useWorldProjection();
  const workOrdersQuery = useWorkOrders();

  const activeCompany = useMemo(
    () => companies.find((c) => c.key === activeCompanyKey),
    [activeCompanyKey, companies],
  );
  const companyLabel = activeCompany?.name ?? activeCompanyKey;
  const departmentName = useMemo(() => {
    const scene = sceneQuery.data;
    if (level !== 'department_workspace' || scene?.level !== 'department_workspace') return departmentKey;
    return (
      scene.locations.find((loc) => loc.entity_type === 'org_unit' && loc.entity_key === departmentKey)?.label ??
      departmentKey
    );
  }, [departmentKey, level, sceneQuery.data]);

  useDocumentTitle(
    view === 'network'
      ? 'Operations Network'
      : level === 'department_workspace'
        ? `${departmentName} · ${activeCompany?.short_name ?? activeCompanyKey} · Living World`
        : level === 'company_interior'
          ? `${activeCompany?.short_name ?? activeCompanyKey} · Living World`
          : 'Living World',
  );

  const updateParams = useCallback(
    (mutator: (next: URLSearchParams) => void) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        mutator(next);
        return next;
      });
    },
    [setSearchParams],
  );

  const handleSwitchView = useCallback(
    (targetView: WorldViewMode) => {
      updateParams((next) => {
        next.set('view', targetView);
      });
    },
    [updateParams],
  );

  const handleEnterCompany = useCallback(
    (companyKey: string) => {
      setZoom(1);
      updateParams((next) => {
        next.set('view', 'world');
        next.set('level', 'company_interior');
        next.set('company', companyKey);
        next.delete('department');
      });
    },
    [updateParams],
  );

  const handleEnterDepartment = useCallback(
    (orgUnitKey: string) => {
      setZoom(1);
      updateParams((next) => {
        next.set('view', 'world');
        next.set('level', 'department_workspace');
        next.set('company', activeCompanyKey);
        next.set('department', orgUnitKey);
      });
    },
    [activeCompanyKey, updateParams],
  );

  const handleBackToCompany = useCallback(() => {
    setZoom(1);
    updateParams((next) => {
      next.set('level', 'company_interior');
      next.delete('department');
    });
  }, [updateParams]);

  const handleBackToCampus = useCallback(() => {
    setZoom(1);
    updateParams((next) => {
      next.set('level', 'enterprise_world');
      next.delete('company');
      next.delete('department');
    });
  }, [updateParams]);

  const handleSelectAgent = useCallback(
    (handle: string) => {
      updateParams((next) => {
        next.set('agent', handle);
      });
    },
    [updateParams],
  );

  const handleCloseInspector = useCallback(() => {
    updateParams((next) => {
      next.delete('agent');
    });
  }, [updateParams]);

  const handleChangeGraph = useCallback(
    (nextGraph: NetworkGraphKind) => {
      updateParams((next) => {
        next.set('graph', nextGraph);
      });
    },
    [updateParams],
  );

  const handleTraceWorkOrder = useCallback(
    (workOrderKey: string) => {
      updateParams((next) => {
        next.set('work_order', workOrderKey);
      });
    },
    [updateParams],
  );

  const handleCloseTrace = useCallback(() => {
    updateParams((next) => {
      next.delete('work_order');
    });
  }, [updateParams]);

  const handleZoomOut = () => setZoom((z) => Math.max(MIN_ZOOM, Number((z - ZOOM_STEP).toFixed(2))));
  const handleZoomReset = () => setZoom(1);
  const handleZoomIn = () => setZoom((z) => Math.min(MAX_ZOOM, Number((z + ZOOM_STEP).toFixed(2))));

  const projection = projectionQuery.data;
  const scene = sceneQuery.data;
  const workOrders = Array.isArray(workOrdersQuery.data) ? workOrdersQuery.data : [];

  const telemetry = useMemo(() => {
    if (!projection) {
      return {
        streamHealth: null as StreamHealth | null,
        activeCount: 0,
        totalCount: 0,
      };
    }
    let activeCount = 0;
    for (const agent of projection.agents) {
      if (resolveTruthfulAgentState(agent, projection.stream_health).isActive) {
        activeCount += 1;
      }
    }
    return {
      streamHealth: projection.stream_health,
      activeCount,
      totalCount: projection.agents.length,
    };
  }, [projection]);

  const showDemoBanner = Boolean(
    projection?.demo_banner_required ||
      projection?.data_origin === 'demo_simulation' ||
      scene?.data_origin === 'demo_simulation',
  );

  const isLoading = sceneQuery.isPending || projectionQuery.isPending;
  const firstError = sceneQuery.error ?? projectionQuery.error;

  return (
    <div className={styles.page}>
      {showDemoBanner ? (
        <div className={styles.demoBanner} role="alert">
          <AlertTriangle size={18} aria-hidden />
          <div>
            <span className={styles.demoBannerTitle}>
              Simulated demonstration data — not operational activity
            </span>
            <span className={styles.demoBannerSub}>
              Isolated from production runs and learning telemetry (ADR-0014).
            </span>
          </div>
        </div>
      ) : null}

      <header className={styles.toolbar} aria-label="Living World and Operations Network toolbar">
        <div className={styles.toolbarRow}>
          <div className={styles.brandGroup}>
            <span className={styles.brandEyebrow}>
              AEOS · {view === 'world' ? 'Living World' : 'Operations Network'}
            </span>
            <span className={styles.breadcrumbSep} aria-hidden>
              /
            </span>
            {view === 'world' && level === 'company_interior' ? (
              <>
                <button
                  type="button"
                  className={styles.backBtn}
                  onClick={handleBackToCampus}
                  aria-label="Back to Enterprise World"
                >
                  <ArrowLeft size={13} aria-hidden />
                  <span>Enterprise World</span>
                </button>
                <span className={styles.breadcrumbSep} aria-hidden>
                  /
                </span>
                <h1 className={styles.pageTitle}>{companyLabel}</h1>
              </>
            ) : view === 'world' && level === 'department_workspace' ? (
              <>
                <button
                  type="button"
                  className={styles.backBtn}
                  onClick={handleBackToCampus}
                  aria-label="Back to Enterprise World"
                >
                  <ArrowLeft size={13} aria-hidden />
                  <span>Enterprise World</span>
                </button>
                <span className={styles.breadcrumbSep} aria-hidden>
                  /
                </span>
                <button
                  type="button"
                  className={styles.backBtn}
                  onClick={handleBackToCompany}
                  aria-label={`Back to ${companyLabel} interior`}
                >
                  <ArrowLeft size={13} aria-hidden />
                  <span>{activeCompany?.short_name ?? activeCompanyKey}</span>
                </button>
                <span className={styles.breadcrumbSep} aria-hidden>
                  /
                </span>
                <h1 className={styles.pageTitle}>{departmentName}</h1>
              </>
            ) : (
              <h1 className={styles.pageTitle}>
                {view === 'world' ? 'Enterprise World' : 'Operations Network'}
              </h1>
            )}
          </div>

          <div className={styles.segmented} role="group" aria-label="Dual view mode">
            <button
              type="button"
              className={[styles.segmentBtn, view === 'world' ? styles.segmentBtnActive : '']
                .filter(Boolean)
                .join(' ')}
              aria-pressed={view === 'world'}
              onClick={() => handleSwitchView('world')}
            >
              <Building2 size={15} aria-hidden />
              <span>Living World</span>
            </button>
            <button
              type="button"
              className={[styles.segmentBtn, view === 'network' ? styles.segmentBtnActive : '']
                .filter(Boolean)
                .join(' ')}
              aria-pressed={view === 'network'}
              onClick={() => handleSwitchView('network')}
            >
              <Network size={15} aria-hidden />
              <span>Operations Network</span>
            </button>
          </div>

          <div className={styles.telemetryGroup}>
            {telemetry.streamHealth ? (
              <div
                className={styles.healthPill}
                role="status"
                aria-live="polite"
                data-stream-health={telemetry.streamHealth}
              >
                <span
                  className={[styles.healthDot, healthDotClass[telemetry.streamHealth]].join(' ')}
                  aria-hidden
                />
                <span>Stream: {streamHealthDisplay[telemetry.streamHealth].label}</span>
                <span className={styles.healthDivider} aria-hidden />
                {telemetry.activeCount > 0 ? (
                  <span className={styles.honestCount}>
                    {formatNumber(telemetry.activeCount)} active · {formatNumber(telemetry.totalCount)} total agents
                  </span>
                ) : (
                  <span>
                    <span className={styles.honestMuted}>No active runs recorded</span>
                    {' · '}
                    <span className={styles.honestCount}>
                      {formatNumber(telemetry.totalCount)} total agents
                    </span>
                  </span>
                )}
              </div>
            ) : null}
          </div>
        </div>

        <div className={styles.toolbarRow}>
          <div className={styles.controlsGroup}>
            <label className={styles.searchWrap}>
              <Search size={14} className={styles.searchIcon} aria-hidden />
              <input
                type="search"
                className={styles.searchInput}
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search companies, agents, roles, work orders…"
                aria-label="Filter world view"
              />
            </label>

            <div className={styles.controlActions}>
              {view === 'world' && !listMode ? (
                <div className={styles.zoomGroup} role="group" aria-label="Viewport zoom">
                  <button
                    type="button"
                    className={styles.zoomBtn}
                    aria-label="Zoom out"
                    disabled={zoom <= MIN_ZOOM}
                    onClick={handleZoomOut}
                  >
                    <Minus size={13} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className={[styles.zoomBtn, styles.zoomLabel].join(' ')}
                    aria-label="Reset zoom to 100%"
                    onClick={handleZoomReset}
                  >
                    {Math.round(zoom * 100)}%
                  </button>
                  <button
                    type="button"
                    className={styles.zoomBtn}
                    aria-label="Zoom in"
                    disabled={zoom >= MAX_ZOOM}
                    onClick={handleZoomIn}
                  >
                    <Plus size={13} aria-hidden />
                  </button>
                </div>
              ) : null}

              {view === 'world' ? (
                <Button
                  size="sm"
                  variant={listMode ? 'primary' : 'secondary'}
                  aria-pressed={listMode}
                  onClick={() => setListMode((prev) => !prev)}
                >
                  {listMode ? <MapIcon size={14} aria-hidden /> : <List size={14} aria-hidden />}
                  <span>{listMode ? 'Canvas view' : 'List view'}</span>
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      {isLoading ? (
        <LoadingState label="Loading AEOS Living World" rows={6} />
      ) : firstError ? (
        <ErrorState
          error={firstError}
          resource={level === 'department_workspace' ? 'Department workspace' : 'Living World'}
          onRetry={() => {
            void sceneQuery.refetch();
            void projectionQuery.refetch();
          }}
        />
      ) : scene && projection ? (
        <div
          className={[styles.workspace, selectedAgentHandle ? styles.workspaceWithDrawer : '']
            .filter(Boolean)
            .join(' ')}
        >
          <div className={styles.mainViewport}>
            {view === 'world' ? (
              <LivingWorldCanvas
                level={level}
                scene={scene}
                projection={projection}
                companies={companies}
                activeCompany={activeCompany}
                workOrders={workOrders}
                selectedAgentHandle={selectedAgentHandle}
                searchQuery={searchQuery}
                zoom={zoom}
                listMode={listMode}
                onEnterCompany={handleEnterCompany}
                onEnterDepartment={handleEnterDepartment}
                onSelectAgent={handleSelectAgent}
                onToggleListMode={() => setListMode((prev) => !prev)}
              />
            ) : (
              <OperationsNetworkView
                graph={graph}
                scene={scene}
                projection={projection}
                companies={companies}
                workOrders={workOrders}
                activeCompanyKey={activeCompanyKey}
                selectedAgentHandle={selectedAgentHandle}
                searchQuery={searchQuery}
                tracedWorkOrderKey={tracedWorkOrderKey}
                onChangeGraph={handleChangeGraph}
                onSelectAgent={handleSelectAgent}
                onTraceWorkOrder={handleTraceWorkOrder}
                onCloseTrace={handleCloseTrace}
              />
            )}
          </div>

          {selectedAgentHandle ? (
            <AgentInspectorDrawer
              agentHandle={selectedAgentHandle}
              scene={scene}
              projection={projection}
              companies={companies}
              workOrders={workOrders}
              onClose={handleCloseInspector}
              onSelectAgent={handleSelectAgent}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
