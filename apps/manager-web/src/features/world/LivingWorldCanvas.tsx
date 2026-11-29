import { ArrowRight, Building2, List } from 'lucide-react';
import { useMemo } from 'react';
import type { CompanySummary, VisualStateProjection, WorldScene } from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { CompanySwatch } from '../../components/CompanySwatch';
import { KeyText } from '../../components/Identity';
import { Panel } from '../../components/Panel';
import { EmptyState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatDateTime, formatNumber } from '../../lib/format';
import styles from './WorldDualView.module.css';
import {
  CAMPUS_PAVILION_PINS,
  INTERIOR_ZONES,
  STAGE_FALLBACK_PATHS,
  formatOperationalState,
  formatRoleKey,
  getRenderableActiveInteractions,
  inferCompanyKeyForAgent,
  matchesSearch,
  placeInteriorCharacters,
  portraitUrlForRole,
  resolveAssetUrl,
  resolveTruthfulAgentState,
  type ProjectedAgent,
  type StateRingKind,
  type WorldLevel,
} from './worldHelpers';

const ringClassByKind: Record<StateRingKind, string> = {
  emerald: styles.ringEmerald ?? '',
  cobalt: styles.ringCobalt ?? '',
  amber: styles.ringAmber ?? '',
  stale: styles.ringStale ?? '',
  stone: styles.ringStone ?? '',
};

const SVG_WIDTH = 1000;
const SVG_HEIGHT = 562.5;

interface LivingWorldCanvasProps {
  level: WorldLevel;
  scene: WorldScene;
  projection: VisualStateProjection;
  companies: readonly CompanySummary[];
  activeCompany: CompanySummary | undefined;
  selectedAgentHandle: string | null;
  searchQuery: string;
  zoom: number;
  listMode: boolean;
  onEnterCompany: (companyKey: string) => void;
  onSelectAgent: (agentHandle: string) => void;
  onToggleListMode: () => void;
}

interface CompanyRollup {
  key: string;
  name: string;
  shortName: string;
  kind: 'holding' | 'subsidiary';
  color: string | null;
  number: string | null;
  unitCount: number;
  totalAgents: number;
  activeAgents: number;
}

export function LivingWorldCanvas({
  level,
  scene,
  projection,
  companies,
  activeCompany,
  selectedAgentHandle,
  searchQuery,
  zoom,
  listMode,
  onEnterCompany,
  onSelectAgent,
  onToggleListMode,
}: LivingWorldCanvasProps) {
  const projectionById = useMemo(() => {
    const map = new Map<string, ProjectedAgent>();
    for (const entry of projection.agents) {
      map.set(entry.agent_id, entry);
    }
    return map;
  }, [projection.agents]);

  const companyRollups = useMemo<CompanyRollup[]>(() => {
    const baseList: CompanyRollup[] =
      companies.length > 0
        ? companies.map((company) => ({
            key: company.key,
            name: company.name,
            shortName: company.short_name,
            kind: company.kind,
            color: company.color,
            number: company.number,
            unitCount: company.counts.units,
            totalAgents: company.counts.agents,
            activeAgents: 0,
          }))
        : scene.locations
            .filter((loc) => loc.entity_type === 'holding' || loc.entity_type === 'company')
            .map((loc) => ({
              key: loc.entity_key,
              name: loc.label,
              shortName: loc.label,
              kind: loc.entity_type === 'holding' ? 'holding' : 'subsidiary',
              color: null,
              number: null,
              unitCount: 0,
              totalAgents: 0,
              activeAgents: 0,
            }));

    const knownKeys = baseList.map((item) => item.key);
    const byKey = new Map(baseList.map((item) => [item.key, item]));
    const projectedCounts = new Map<string, { total: number; active: number }>();

    for (const agent of projection.agents) {
      const companyKey = inferCompanyKeyForAgent(agent.agent_handle, agent.location_id, knownKeys);
      const bucket = projectedCounts.get(companyKey) ?? { total: 0, active: 0 };
      bucket.total += 1;
      if (resolveTruthfulAgentState(agent, projection.stream_health).isActive) {
        bucket.active += 1;
      }
      projectedCounts.set(companyKey, bucket);
    }

    for (const [key, counts] of projectedCounts) {
      const rollup = byKey.get(key);
      if (!rollup) continue;
      rollup.activeAgents = counts.active;
      if (rollup.totalAgents === 0) {
        rollup.totalAgents = counts.total;
      }
    }

    return baseList;
  }, [companies, projection.agents, projection.stream_health, scene.locations]);

  if (level === 'enterprise_world') {
    return (
      <EnterpriseWorldStage
        scene={scene}
        rollups={companyRollups}
        searchQuery={searchQuery}
        zoom={zoom}
        listMode={listMode}
        onEnterCompany={onEnterCompany}
      />
    );
  }

  return (
    <CompanyInteriorStage
      scene={scene}
      projection={projection}
      projectionById={projectionById}
      activeCompany={activeCompany}
      selectedAgentHandle={selectedAgentHandle}
      searchQuery={searchQuery}
      zoom={zoom}
      listMode={listMode}
      onSelectAgent={onSelectAgent}
      onToggleListMode={onToggleListMode}
    />
  );
}

// ---------------------------------------------------------------------------
// Level 1: Concept A Enterprise World Campus
// ---------------------------------------------------------------------------

interface EnterpriseWorldStageProps {
  scene: WorldScene;
  rollups: readonly CompanyRollup[];
  searchQuery: string;
  zoom: number;
  listMode: boolean;
  onEnterCompany: (companyKey: string) => void;
}

function EnterpriseWorldStage({
  scene,
  rollups,
  searchQuery,
  zoom,
  listMode,
  onEnterCompany,
}: EnterpriseWorldStageProps) {
  const campusStageUrl = resolveAssetUrl(
    scene,
    'enterprise-world-stage',
    STAGE_FALLBACK_PATHS.enterpriseWorld,
  );

  const rollupByKey = useMemo(() => new Map(rollups.map((item) => [item.key, item])), [rollups]);

  const pinnedKeys = useMemo(() => new Set(CAMPUS_PAVILION_PINS.map((pin) => pin.companyKey)), []);
  const pinnedCompanies = useMemo(
    () =>
      CAMPUS_PAVILION_PINS.map((pin) => ({
        pin,
        company: rollupByKey.get(pin.companyKey),
      })).filter((entry): entry is { pin: (typeof CAMPUS_PAVILION_PINS)[number]; company: CompanyRollup } =>
        Boolean(entry.company),
      ),
    [rollupByKey],
  );

  const additionalCompanies = useMemo(
    () => rollups.filter((company) => !pinnedKeys.has(company.key)),
    [pinnedKeys, rollups],
  );

  const filteredRollups = useMemo(
    () =>
      rollups.filter((company) =>
        matchesSearch(searchQuery, company.name, company.shortName, company.key),
      ),
    [rollups, searchQuery],
  );

  if (listMode) {
    return (
      <Panel
        title="Enterprise World directory"
        description="Accessible keyboard-navigable list of Holding HQ and all subsidiary pavilions."
        flush
      >
        {filteredRollups.length === 0 ? (
          <EmptyState
            compact
            icon={<Building2 size={20} />}
            title="No matching companies"
            description="Clear or broaden your search filter to view all enterprise pavilions."
          />
        ) : (
          <div className={tableStyles.wrap}>
            <table className={[tableStyles.table, tableStyles.stack].join(' ')}>
              <thead>
                <tr>
                  <th scope="col">Company</th>
                  <th scope="col">Type</th>
                  <th scope="col" className={tableStyles.numeric}>
                    Agents
                  </th>
                  <th scope="col">Live status</th>
                  <th scope="col">Workspace</th>
                </tr>
              </thead>
              <tbody>
                {filteredRollups.map((company) => (
                  <tr key={company.key}>
                    <td data-label="Company">
                      <span className={tableStyles.primary}>
                        <CompanySwatch color={company.color} /> {company.name}
                      </span>
                      <span className={tableStyles.secondary}>
                        <KeyText>{company.key}</KeyText>
                      </span>
                    </td>
                    <td data-label="Type">
                      <Badge tone={company.kind === 'holding' ? 'accent' : 'neutral'} size="sm">
                        {company.kind === 'holding' ? 'Holding HQ' : 'Subsidiary'}
                      </Badge>
                    </td>
                    <td data-label="Agents" className={tableStyles.numeric}>
                      {formatNumber(company.totalAgents)}
                    </td>
                    <td data-label="Live status">
                      {company.activeAgents > 0 ? (
                        <Badge tone="success" size="sm">
                          {company.activeAgents} active
                        </Badge>
                      ) : (
                        <Badge tone="neutral" size="sm">
                          No active runs
                        </Badge>
                      )}
                    </td>
                    <td data-label="Workspace">
                      <Button size="sm" variant="secondary" onClick={() => onEnterCompany(company.key)}>
                        Enter interior
                        <ArrowRight size={13} aria-hidden />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    );
  }

  return (
    <section className={styles.stageCard} aria-label="Enterprise World isometric campus">
      <div className={styles.stageViewport}>
        <div className={styles.stageTransform} style={{ transform: `scale(${zoom})` }}>
          <img
            src={campusStageUrl}
            alt="AEOS Concept A Enterprise World isometric architectural campus"
            className={styles.stageImage}
            width={1376}
            height={768}
          />
          <div className={styles.stageOverlay}>
            {pinnedCompanies.map(({ pin, company }) => {
              const matched = matchesSearch(searchQuery, company.name, company.shortName, company.key);
              const isActive = company.activeAgents > 0;
              const statusSummary = isActive
                ? `${company.activeAgents} active of ${company.totalAgents} agents`
                : `${company.totalAgents} agents, no active runs recorded`;

              return (
                <button
                  key={company.key}
                  type="button"
                  className={[
                    styles.campusPin,
                    company.kind === 'holding' ? styles.campusPinHolding : '',
                    !matched ? styles.campusPinDimmed : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  style={{ left: `${pin.x}%`, top: `${pin.y}%` }}
                  aria-label={`${company.name} — ${statusSummary}. Enter company interior.`}
                  onClick={() => onEnterCompany(company.key)}
                >
                  <CompanySwatch color={company.color} />
                  <span className={styles.campusPinName}>
                    {company.kind === 'holding' ? 'Holding HQ' : company.shortName}
                  </span>
                  <span
                    className={[
                      styles.campusPinCount,
                      isActive ? styles.campusPinCountActive : styles.campusPinCountIdle,
                    ].join(' ')}
                  >
                    {isActive ? (
                      <>
                        <span className={styles.activePulseDot} aria-hidden />
                        {company.activeAgents} active
                      </>
                    ) : (
                      <span>{company.totalAgents}</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {additionalCompanies.length > 0 ? (
        <div className={styles.subsidiaryStrip} aria-label="Additional subsidiary districts">
          <div className={styles.stripHeader}>
            <h2 className={styles.stripTitle}>Additional subsidiary districts</h2>
            <span className={styles.stripMeta}>
              All {rollups.length} enterprise companies navigable
            </span>
          </div>
          <div className={styles.subsidiaryGrid}>
            {additionalCompanies.map((company) => {
              const matched = matchesSearch(searchQuery, company.name, company.shortName, company.key);
              const isActive = company.activeAgents > 0;
              return (
                <button
                  key={company.key}
                  type="button"
                  className={[styles.subsidiaryChip, !matched ? styles.campusPinDimmed : '']
                    .filter(Boolean)
                    .join(' ')}
                  aria-label={`${company.name} — ${isActive ? `${company.activeAgents} active` : 'no active runs recorded'}. Enter company interior.`}
                  onClick={() => onEnterCompany(company.key)}
                >
                  <span className={styles.subsidiaryChipLeft}>
                    <CompanySwatch color={company.color} />
                    <span className={styles.subsidiaryChipName}>{company.shortName}</span>
                  </span>
                  <span className={styles.subsidiaryChipMeta}>
                    {isActive ? `${company.activeAgents} active · ` : ''}
                    {company.totalAgents}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <footer className={styles.stageFooter}>
        <div className={styles.stageFooterLeft}>
          <span>Concept A · Isometric 2.5D Campus</span>
          <span>Select any pavilion to inspect its architectural interior</span>
        </div>
        <div className={styles.legendRow} aria-label="Activity state legend">
          <span className={styles.legendItem}>
            <span className={[styles.legendSwatch, styles.legendSwatchEmerald].join(' ')} aria-hidden />
            Evidence-backed active runs
          </span>
          <span className={styles.legendItem}>
            <span className={[styles.legendSwatch, styles.legendSwatchStone].join(' ')} aria-hidden />
            Calm neutral (no active runs)
          </span>
        </div>
      </footer>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Level 2–3: Concept A Company Interior Cutaway + Real Handoff Arcs
// ---------------------------------------------------------------------------

interface CompanyInteriorStageProps {
  scene: WorldScene;
  projection: VisualStateProjection;
  projectionById: ReadonlyMap<string, ProjectedAgent>;
  activeCompany: CompanySummary | undefined;
  selectedAgentHandle: string | null;
  searchQuery: string;
  zoom: number;
  listMode: boolean;
  onSelectAgent: (agentHandle: string) => void;
  onToggleListMode: () => void;
}

function CompanyInteriorStage({
  scene,
  projection,
  projectionById,
  activeCompany,
  selectedAgentHandle,
  searchQuery,
  zoom,
  listMode,
  onSelectAgent,
  onToggleListMode,
}: CompanyInteriorStageProps) {
  const interiorStageUrl = resolveAssetUrl(
    scene,
    'software-interior-stage',
    STAGE_FALLBACK_PATHS.softwareInterior,
  );

  const locationLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const loc of scene.locations) {
      map.set(loc.location_id, loc.label);
    }
    return map;
  }, [scene.locations]);

  const filteredCharacters = useMemo(
    () =>
      scene.characters.filter((char) =>
        matchesSearch(
          searchQuery,
          char.display_name,
          char.agent_handle,
          char.role_key,
          locationLabelById.get(char.home_location_id),
        ),
      ),
    [locationLabelById, scene.characters, searchQuery],
  );

  const placedCharacters = useMemo(
    () =>
      placeInteriorCharacters(
        filteredCharacters.length > 0 || searchQuery.trim().length > 0
          ? filteredCharacters
          : scene.characters,
        projectionById,
        projection.stream_health,
        selectedAgentHandle,
      ),
    [filteredCharacters, projection.stream_health, projectionById, scene.characters, searchQuery, selectedAgentHandle],
  );

  const placedByAgentId = useMemo(
    () => new Map(placedCharacters.map((entry) => [entry.character.agent_id, entry])),
    [placedCharacters],
  );

  const activeArcs = useMemo(() => {
    const renderable = getRenderableActiveInteractions(projection);
    return renderable
      .map((interaction) => {
        const source = placedByAgentId.get(interaction.source_agent_id);
        const target = placedByAgentId.get(interaction.target_agent_id);
        if (!source || !target) return null;
        return { interaction, source, target };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  }, [placedByAgentId, projection]);

  const companyName = activeCompany?.name ?? scene.scope.company_key ?? 'Company Interior';

  if (listMode) {
    return (
      <Panel
        title={`${companyName} — Accessible character list`}
        description="Complete keyboard-accessible table of every AI employee in this scene with verified projection state."
        flush
      >
        {filteredCharacters.length === 0 ? (
          <EmptyState
            compact
            icon={<List size={20} />}
            title="No characters match this filter"
            description="Adjust or clear your search query to list all AI employees in this company."
          />
        ) : (
          <div className={tableStyles.wrap}>
            <table className={[tableStyles.table, tableStyles.stack].join(' ')}>
              <thead>
                <tr>
                  <th scope="col">AI Employee</th>
                  <th scope="col">Role</th>
                  <th scope="col">Location</th>
                  <th scope="col">Operational state</th>
                  <th scope="col">Last evidence</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredCharacters.map((character) => {
                  const projected = projectionById.get(character.agent_id);
                  const truthful = resolveTruthfulAgentState(projected, projection.stream_health);
                  const portraitUrl = resolveAssetUrl(
                    scene,
                    character.portrait_asset_key,
                    portraitUrlForRole(character.role_key),
                  );
                  const isSelected = character.agent_handle === selectedAgentHandle;
                  const locationLabel =
                    locationLabelById.get(character.home_location_id) ??
                    character.home_location_id.replace(/^loc-(unit|company|ws)-/, '');

                  return (
                    <tr
                      key={character.agent_id}
                      className={isSelected ? tableStyles.highlight : undefined}
                    >
                      <td data-label="AI Employee">
                        <div className={styles.listAvatarRow}>
                          <img
                            src={portraitUrl}
                            alt={character.display_name}
                            className={styles.miniPortrait}
                            width={34}
                            height={34}
                          />
                          <div>
                            <span className={tableStyles.primary}>{character.display_name}</span>
                            <span className={tableStyles.secondary}>
                              <KeyText>{character.agent_handle}</KeyText>
                            </span>
                          </div>
                        </div>
                      </td>
                      <td data-label="Role">{formatRoleKey(character.role_key)}</td>
                      <td data-label="Location">{locationLabel}</td>
                      <td data-label="Operational state">
                        <Badge tone={truthful.badgeTone} size="sm">
                          {truthful.label}
                        </Badge>
                        <span className={tableStyles.secondary}>
                          {formatOperationalState(truthful.operationalState)}
                        </span>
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
        )}
      </Panel>
    );
  }

  return (
    <section className={styles.stageCard} aria-label={`${companyName} isometric interior workspace`}>
      <div className={styles.stageViewport}>
        <div className={styles.stageTransform} style={{ transform: `scale(${zoom})` }}>
          <img
            src={interiorStageUrl}
            alt={`${companyName} Concept A architectural interior cutaway`}
            className={styles.stageImage}
            width={1376}
            height={768}
          />

          {/* Architectural zone callouts */}
          <div className={styles.stageOverlay}>
            {INTERIOR_ZONES.map((zone) => (
              <div
                key={zone.key}
                className={styles.zoneCallout}
                style={{ left: `${zone.labelX}%`, top: `${zone.labelY}%` }}
                aria-hidden
              >
                <span className={styles.zoneCalloutLabel}>{zone.label}</span>
              </div>
            ))}

            {/* Evidence-gated SVG handoff arcs (ZERO fake arcs!) */}
            <svg
              className={styles.arcsSvg}
              viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
              preserveAspectRatio="none"
              role="img"
              aria-label={
                activeArcs.length > 0
                  ? `${activeArcs.length} active collaboration handoff arcs`
                  : 'No active collaboration handoff arcs'
              }
              data-active-arc-count={activeArcs.length}
            >
              <defs>
                <marker
                  id="aeos-handoff-arrow"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--color-accent)" />
                </marker>
              </defs>
              {activeArcs.map(({ interaction, source, target }) => {
                const x1 = (source.x / 100) * SVG_WIDTH;
                const y1 = (source.y / 100) * SVG_HEIGHT;
                const x2 = (target.x / 100) * SVG_WIDTH;
                const y2 = (target.y / 100) * SVG_HEIGHT;
                const midX = (x1 + x2) / 2;
                const midY = (y1 + y2) / 2 - 58;
                const pathData = `M ${x1} ${y1} Q ${midX} ${midY} ${x2} ${y2}`;
                const labelX = 0.25 * x1 + 0.5 * midX + 0.25 * x2;
                const labelY = 0.25 * y1 + 0.5 * midY + 0.25 * y2;
                const pillLabel = interaction.kind.charAt(0).toUpperCase() + interaction.kind.slice(1);

                return (
                  <g
                    key={interaction.interaction_id}
                    data-testid="active-handoff-arc"
                    data-interaction-kind={interaction.kind}
                  >
                    <title>
                      {`${pillLabel} from ${source.character.display_name} to ${target.character.display_name}`}
                    </title>
                    <path d={pathData} className={styles.handoffArcShadow} />
                    <path
                      d={pathData}
                      className={styles.handoffArcPath}
                      markerEnd="url(#aeos-handoff-arrow)"
                    />
                    <rect
                      x={labelX - 42}
                      y={labelY - 11}
                      width={84}
                      height={22}
                      rx={11}
                      className={styles.handoffPillBg}
                    />
                    <text x={labelX} y={labelY} className={styles.handoffPillText}>
                      {pillLabel}
                    </text>
                  </g>
                );
              })}
            </svg>

            {/* Persistent AI Employee tokens */}
            {placedCharacters.map(({ character, x, y }) => {
              const projected = projectionById.get(character.agent_id);
              const truthful = resolveTruthfulAgentState(projected, projection.stream_health);
              const portraitUrl = resolveAssetUrl(
                scene,
                character.portrait_asset_key,
                portraitUrlForRole(character.role_key),
              );
              const roleLabel = formatRoleKey(character.role_key);
              const isSelected = character.agent_handle === selectedAgentHandle;
              const showStateTag = truthful.isActive || truthful.ringKind === 'amber' || truthful.isStale;

              return (
                <button
                  key={character.agent_id}
                  type="button"
                  className={[
                    styles.characterToken,
                    isSelected ? styles.characterTokenSelected : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  style={{ left: `${x}%`, top: `${y}%` }}
                  aria-pressed={isSelected}
                  aria-label={`${character.display_name} — ${roleLabel}, ${truthful.label}`}
                  data-agent-handle={character.agent_handle}
                  data-ring-kind={truthful.ringKind}
                  onClick={() => onSelectAgent(character.agent_handle)}
                >
                  <span
                    className={[
                      styles.portraitFrame,
                      ringClassByKind[truthful.ringKind],
                      isSelected ? styles.portraitFrameSelected : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <img
                      src={portraitUrl}
                      alt={character.display_name}
                      className={styles.portraitImg}
                      width={48}
                      height={48}
                    />
                    {truthful.ringKind === 'emerald' ? (
                      <span className={[styles.stateDotCorner, styles.stateDotEmerald].join(' ')} aria-hidden />
                    ) : null}
                    {truthful.ringKind === 'cobalt' ? (
                      <span className={[styles.stateDotCorner, styles.stateDotCobalt].join(' ')} aria-hidden />
                    ) : null}
                    {truthful.ringKind === 'amber' || truthful.ringKind === 'stale' ? (
                      <span className={[styles.stateDotCorner, styles.stateDotAmber].join(' ')} aria-hidden />
                    ) : null}
                  </span>

                  <span className={styles.characterPlate}>
                    <span className={styles.characterName}>{character.display_name}</span>
                    <span className={styles.characterRole}>{roleLabel}</span>
                    {showStateTag ? (
                      <span
                        className={[
                          styles.characterStateTag,
                          truthful.ringKind === 'emerald'
                            ? styles.characterStateEmerald
                            : truthful.ringKind === 'cobalt'
                              ? styles.characterStateCobalt
                              : styles.characterStateAmber,
                        ].join(' ')}
                      >
                        {truthful.label}
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <footer className={styles.stageFooter}>
        <div className={styles.stageFooterLeft}>
          <span>
            {placedCharacters.length} of {scene.characters.length} characters shown on floorplan
          </span>
          {scene.characters.length > placedCharacters.length ? (
            <Button size="sm" variant="ghost" onClick={onToggleListMode}>
              View all {scene.characters.length} in List view
            </Button>
          ) : null}
          {activeArcs.length === 0 ? <span>No active collaboration handoffs recorded</span> : null}
        </div>
        <div className={styles.legendRow} aria-label="Character status ring legend">
          <span className={styles.legendItem}>
            <span className={[styles.legendSwatch, styles.legendSwatchEmerald].join(' ')} aria-hidden />
            Working
          </span>
          <span className={styles.legendItem}>
            <span className={[styles.legendSwatch, styles.legendSwatchCobalt].join(' ')} aria-hidden />
            Collaborating / Review
          </span>
          <span className={styles.legendItem}>
            <span className={[styles.legendSwatch, styles.legendSwatchAmber].join(' ')} aria-hidden />
            Blocked / Stale
          </span>
          <span className={styles.legendItem}>
            <span className={[styles.legendSwatch, styles.legendSwatchStone].join(' ')} aria-hidden />
            Idle / No activity
          </span>
        </div>
      </footer>
    </section>
  );
}
