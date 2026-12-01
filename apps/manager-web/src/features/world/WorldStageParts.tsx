import styles from './WorldDualView.module.css';
import type {
  ActiveArc,
  StateRingKind,
  TruthfulAgentState,
  WorldSceneCharacter,
} from './worldHelpers';

/** Shared Living World stage pieces used by the company interior and department workspace levels. */

const ringClassByKind: Record<StateRingKind, string> = {
  emerald: styles.ringEmerald ?? '',
  cobalt: styles.ringCobalt ?? '',
  amber: styles.ringAmber ?? '',
  stale: styles.ringStale ?? '',
  stone: styles.ringStone ?? '',
};

const SVG_WIDTH = 1000;
const SVG_HEIGHT = 562.5;

interface CharacterTokenProps {
  character: WorldSceneCharacter;
  truthful: TruthfulAgentState;
  portraitUrl: string;
  roleLabel: string;
  x: number;
  y: number;
  isSelected: boolean;
  dimmed?: boolean;
  onSelect: (agentHandle: string) => void;
}

/** Persistent AI employee portrait token; its ring and tag come only from the truthful projection state. */
export function CharacterToken({
  character,
  truthful,
  portraitUrl,
  roleLabel,
  x,
  y,
  isSelected,
  dimmed = false,
  onSelect,
}: CharacterTokenProps) {
  const showStateTag = truthful.isActive || truthful.ringKind === 'amber' || truthful.isStale;

  return (
    <button
      type="button"
      className={[
        styles.characterToken,
        isSelected ? styles.characterTokenSelected : '',
        dimmed ? styles.characterTokenDimmed : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{ left: `${x}%`, top: `${y}%` }}
      aria-pressed={isSelected}
      aria-label={`${character.display_name} — ${roleLabel}, ${truthful.label}`}
      data-agent-handle={character.agent_handle}
      data-ring-kind={truthful.ringKind}
      onClick={() => onSelect(character.agent_handle)}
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
}

/** Evidence-gated SVG handoff arcs (zero fake arcs: callers pass only `placeActiveArcs` output). */
export function HandoffArcs({ arcs }: { arcs: readonly ActiveArc[] }) {
  return (
    <svg
      className={styles.arcsSvg}
      viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={
        arcs.length > 0
          ? `${arcs.length} active collaboration handoff arcs`
          : 'No active collaboration handoff arcs'
      }
      data-active-arc-count={arcs.length}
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
      {arcs.map(({ interaction, source, target }) => {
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
            <title>{`${pillLabel} from ${source.character.display_name} to ${target.character.display_name}`}</title>
            <path d={pathData} className={styles.handoffArcShadow} />
            <path d={pathData} className={styles.handoffArcPath} markerEnd="url(#aeos-handoff-arrow)" />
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
  );
}

export function CharacterStateLegend() {
  return (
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
  );
}
