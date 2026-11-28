import { ArrowUpRight, ExternalLink, X } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router';
import { useAgent } from '../../api/queries';
import type {
  CompanySummary,
  VisualStateProjection,
  WorkOrderSummary,
  WorldScene,
} from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button, ButtonLink } from '../../components/Button';
import { KeyText } from '../../components/Identity';
import { LoadingState } from '../../components/States';
import { formatDateTime } from '../../lib/format';
import { paths } from '../../lib/routes';
import styles from './WorldDualView.module.css';
import {
  findWorkOrderById,
  formatOperationalState,
  formatRoleKey,
  formatVisualState,
  getRenderableActiveInteractions,
  inferCompanyKeyForAgent,
  portraitKeyForRole,
  portraitUrlForRole,
  resolveAssetUrl,
  resolveTruthfulAgentState,
  type StateRingKind,
} from './worldHelpers';

const UNIT_CAPABILITY_NOTE = 'Capabilities owned by the agent’s unit — not verified individual skills.';

const ringClassByKind: Record<StateRingKind, string> = {
  emerald: styles.ringEmerald ?? '',
  cobalt: styles.ringCobalt ?? '',
  amber: styles.ringAmber ?? '',
  stale: styles.ringStale ?? '',
  stone: styles.ringStone ?? '',
};

interface AgentInspectorDrawerProps {
  agentHandle: string;
  scene: WorldScene | undefined;
  projection: VisualStateProjection | undefined;
  companies: readonly CompanySummary[];
  workOrders: readonly WorkOrderSummary[];
  onClose: () => void;
  onSelectAgent: (handle: string) => void;
}

export function AgentInspectorDrawer({
  agentHandle,
  scene,
  projection,
  companies,
  workOrders,
  onClose,
  onSelectAgent,
}: AgentInspectorDrawerProps) {
  const agentQuery = useAgent(agentHandle);
  const detail = agentQuery.data;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const character = scene?.characters.find((c) => c.agent_handle === agentHandle);
  const projected = projection?.agents.find((a) => a.agent_handle === agentHandle);
  const truthful = resolveTruthfulAgentState(projected, projection?.stream_health);

  const displayName = detail?.display_name ?? character?.display_name ?? agentHandle;
  const roleKey = detail?.role?.key ?? character?.role_key ?? agentHandle;
  const roleLabel = detail?.role?.title ?? (character ? formatRoleKey(character.role_key) : 'AI Employee');

  const inferredCompanyKey = inferCompanyKeyForAgent(
    agentHandle,
    projected?.location_id ?? character?.home_location_id,
    companies.map((c) => c.key),
  );
  const companyLabel =
    detail?.company?.name ??
    companies.find((c) => c.key === inferredCompanyKey)?.name ??
    inferredCompanyKey;
  const unitLabel = detail?.org_unit?.name ?? character?.home_location_id.replace(/^loc-(unit|company|ws)-/, '') ?? '—';

  const portraitAssetKey = character?.portrait_asset_key ?? portraitKeyForRole(roleKey);
  const portraitUrl = resolveAssetUrl(scene, portraitAssetKey, portraitUrlForRole(roleKey));

  const activeWorkOrder = findWorkOrderById(workOrders, projected?.active_work_order_id);
  const agentId = detail?.id ?? character?.agent_id ?? projected?.agent_id;

  const activeInteractions = getRenderableActiveInteractions(projection).filter(
    (interaction) => agentId && (interaction.source_agent_id === agentId || interaction.target_agent_id === agentId),
  );

  const agentById = new Map<string, { handle: string; name: string }>();
  for (const c of scene?.characters ?? []) {
    agentById.set(c.agent_id, { handle: c.agent_handle, name: c.display_name });
  }
  for (const a of projection?.agents ?? []) {
    if (!agentById.has(a.agent_id)) {
      agentById.set(a.agent_id, { handle: a.agent_handle, name: a.agent_handle });
    }
  }

  const reportingChain = detail ? [...detail.reporting_chain].reverse() : [];

  return (
    <aside className={styles.drawer} aria-label={`Agent inspector: ${displayName}`}>
      <header className={styles.drawerHeader}>
        <div className={styles.drawerHero}>
          <div className={[styles.drawerPortraitWrap, ringClassByKind[truthful.ringKind]].join(' ')}>
            <img src={portraitUrl} alt={displayName} className={styles.drawerPortraitImg} width={64} height={64} />
          </div>
          <div className={styles.drawerTitleGroup}>
            <h2 className={styles.drawerName}>{displayName}</h2>
            <p className={styles.drawerRole}>{roleLabel}</p>
            <div>
              <Badge tone={truthful.badgeTone} size="sm">
                {truthful.label}
              </Badge>
            </div>
          </div>
        </div>
        <Button variant="ghost" size="sm" iconOnly aria-label="Close agent inspector" onClick={onClose}>
          <X size={16} aria-hidden />
        </Button>
      </header>

      <div className={styles.drawerBody}>
        <section className={styles.drawerSection} aria-label="Identity">
          <h3 className={styles.drawerSectionTitle}>Identity</h3>
          <dl className={styles.drawerFacts}>
            <div className={styles.drawerFact}>
              <dt>Handle</dt>
              <dd>
                <KeyText>{agentHandle}</KeyText>
              </dd>
            </div>
            <div className={styles.drawerFact}>
              <dt>Role</dt>
              <dd>{roleLabel}</dd>
            </div>
            <div className={styles.drawerFact}>
              <dt>Company</dt>
              <dd>{companyLabel}</dd>
            </div>
            <div className={styles.drawerFact}>
              <dt>Department</dt>
              <dd>{unitLabel}</dd>
            </div>
          </dl>
        </section>

        <section className={styles.drawerSection} aria-label="Live projection status">
          <h3 className={styles.drawerSectionTitle}>Live projection</h3>
          <dl className={styles.drawerFacts}>
            <div className={styles.drawerFact}>
              <dt>Operational state</dt>
              <dd>{formatOperationalState(truthful.operationalState)}</dd>
            </div>
            <div className={styles.drawerFact}>
              <dt>Visual state</dt>
              <dd>{formatVisualState(truthful.visualState)}</dd>
            </div>
            <div className={styles.drawerFact}>
              <dt>Evidence freshness</dt>
              <dd>
                {projected?.evidence_stale
                  ? 'Stale'
                  : truthful.hasFreshEvidence
                    ? 'Verified & fresh'
                    : 'None recorded'}
              </dd>
            </div>
            <div className={styles.drawerFact}>
              <dt>Last evidence</dt>
              <dd>{projected?.last_evidence_at ? formatDateTime(projected.last_evidence_at) : 'None recorded'}</dd>
            </div>
          </dl>
          {truthful.operationalState === 'no_activity_recorded' ? (
            <p className={styles.honestNote}>
              No verified execution runs are recorded for this AI employee yet. Status remains idle without fabricated
              activity.
            </p>
          ) : null}
        </section>

        <section className={styles.drawerSection} aria-label="Active work order">
          <h3 className={styles.drawerSectionTitle}>Active work order</h3>
          {activeWorkOrder ? (
            <div className={styles.drawerChainItem}>
              <span>
                <Link to={paths.workOrder(activeWorkOrder.key)}>{activeWorkOrder.key}</Link> · {activeWorkOrder.title}
              </span>
              <Badge tone="accent" size="sm">
                {activeWorkOrder.state}
              </Badge>
            </div>
          ) : projected?.active_work_order_id ? (
            <p className={styles.honestNote}>
              Linked Work Order ID: <KeyText>{projected.active_work_order_id}</KeyText>
            </p>
          ) : (
            <p className={styles.honestNote}>No active Work Order assigned.</p>
          )}
        </section>

        {activeInteractions.length > 0 ? (
          <section className={styles.drawerSection} aria-label="Active interactions">
            <h3 className={styles.drawerSectionTitle}>Active interactions</h3>
            <ul role="list" className={styles.drawerChain}>
              {activeInteractions.map((interaction) => {
                const isSource = interaction.source_agent_id === agentId;
                const peerId = isSource ? interaction.target_agent_id : interaction.source_agent_id;
                const peer = agentById.get(peerId);
                return (
                  <li key={interaction.interaction_id} className={styles.drawerChainItem}>
                    <span>
                      <Badge tone="accent" size="sm">
                        {interaction.kind}
                      </Badge>{' '}
                      {isSource ? 'to' : 'from'}
                    </span>
                    {peer ? (
                      <button
                        type="button"
                        className={styles.drawerChainBtn}
                        onClick={() => onSelectAgent(peer.handle)}
                      >
                        {peer.name}
                      </button>
                    ) : (
                      <span>{peerId}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        <section className={styles.drawerSection} aria-label="Reporting chain">
          <h3 className={styles.drawerSectionTitle}>Reporting chain</h3>
          {agentQuery.isPending ? (
            <LoadingState label="Loading agent details" rows={2} />
          ) : reportingChain.length > 0 ? (
            <ol role="list" className={styles.drawerChain}>
              {reportingChain.map((entry) => (
                <li key={entry.position_key} className={styles.drawerChainItem}>
                  <span>{entry.title}</span>
                  {entry.occupant ? (
                    <button
                      type="button"
                      className={styles.drawerChainBtn}
                      onClick={() => onSelectAgent(entry.occupant!.handle)}
                    >
                      {entry.occupant.display_name}
                    </button>
                  ) : (
                    <span className={styles.honestNote}>Vacant</span>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p className={styles.honestNote}>
              {detail ? 'Top of organizational reporting hierarchy.' : 'Reporting chain unavailable.'}
            </p>
          )}
        </section>

        <section className={styles.drawerSection} aria-label="Unit capabilities">
          <h3 className={styles.drawerSectionTitle}>Unit capabilities</h3>
          <p className={styles.honestNote}>{UNIT_CAPABILITY_NOTE}</p>
          {detail && detail.capabilities.length > 0 ? (
            <ul role="list" className={styles.capChipList}>
              {detail.capabilities.map((cap) => (
                <li key={cap.key} className={styles.capChip}>
                  {cap.name}
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.honestNote}>
              {agentQuery.isPending ? 'Loading unit capabilities…' : 'No registered unit capabilities.'}
            </p>
          )}
        </section>
      </div>

      <footer className={styles.drawerFooter}>
        <ButtonLink to={paths.agent(agentHandle)} variant="primary" size="sm" block>
          <span>Open full profile</span>
          <ExternalLink size={14} aria-hidden />
        </ButtonLink>
        {activeWorkOrder ? (
          <ButtonLink to={paths.workOrder(activeWorkOrder.key)} variant="secondary" size="sm" aria-label="Open active work order">
            <ArrowUpRight size={14} aria-hidden />
          </ButtonLink>
        ) : null}
      </footer>
    </aside>
  );
}
