import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { useId, useState, type CSSProperties } from 'react';
import { Link } from 'react-router';
import type { OrgUnitNode } from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Occupant } from '../../components/Identity';
import { pluralize, unitKindLabel } from '../../lib/format';
import { paths } from '../../lib/routes';
import styles from './UnitTree.module.css';

const HEX_COLOR = /^#[0-9a-f]{3,8}$/i;

function collectKeys(units: OrgUnitNode[], into: string[] = []): string[] {
  for (const unit of units) {
    into.push(unit.key);
    collectKeys(unit.children, into);
  }
  return into;
}

export function unitLabelPrefix(unit: { number?: number | null; code?: string | null }): string | null {
  if (unit.code) return unit.code;
  if (typeof unit.number === 'number') return String(unit.number).padStart(2, '0');
  return null;
}

interface UnitTreeProps {
  units: OrgUnitNode[];
  /** Keys expanded on first render. */
  initiallyExpanded?: string[];
  label: string;
}

export function UnitTree({ units, initiallyExpanded = [], label }: UnitTreeProps) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(initiallyExpanded));

  const toggle = (key: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div>
      <div className={styles.toolbar} role="group" aria-label="Tree controls" style={{ marginBottom: 'var(--space-3)' }}>
        <Button size="sm" variant="ghost" onClick={() => setExpanded(new Set(collectKeys(units)))}>
          Expand all
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setExpanded(new Set())}>
          Collapse all
        </Button>
      </div>
      <ul role="list" className={styles.tree} aria-label={label}>
        {units.map((unit) => (
          <UnitTreeNode key={unit.key} unit={unit} expanded={expanded} onToggle={toggle} />
        ))}
      </ul>
    </div>
  );
}

interface NodeProps {
  unit: OrgUnitNode;
  expanded: ReadonlySet<string>;
  onToggle: (key: string) => void;
}

function UnitTreeNode({ unit, expanded, onToggle }: NodeProps) {
  const contentId = useId();
  const childrenId = `${contentId}-children`;
  const isOpen = expanded.has(unit.key);
  const showChildren = isOpen && unit.children.length > 0;
  const prefix = unitLabelPrefix(unit);
  const occupied = unit.positions.filter((position) => position.occupant).length;
  const summaryParts = [pluralize(unit.positions.length, 'position')];
  if (unit.positions.length > 0 && occupied < unit.positions.length) {
    summaryParts.push(`${unit.positions.length - occupied} vacant`);
  }
  if (unit.children.length > 0) {
    const childKind = unit.children[0] ? unitKindLabel[unit.children[0].kind].toLowerCase() : 'unit';
    summaryParts.push(pluralize(unit.children.length, childKind));
  }
  const roleSummary = unit.positions.map((position) => position.title).join(' · ');
  const colorStyle =
    unit.color && HEX_COLOR.test(unit.color) ? ({ '--unit-color': unit.color } as CSSProperties) : undefined;

  return (
    <li className={styles.node}>
      <div className={styles.card}>
        <div className={styles.header}>
          <button
            type="button"
            className={styles.disclosure}
            aria-expanded={isOpen}
            aria-controls={showChildren ? `${contentId} ${childrenId}` : contentId}
            onClick={() => onToggle(unit.key)}
          >
            <ChevronRight aria-hidden size={16} className={styles.chevron} />
            <span className={styles.titleBlock}>
              <span className={styles.titleLine}>
                {unit.color ? <span className={styles.dot} style={colorStyle} aria-hidden /> : null}
                {prefix ? <span className={styles.unitNumber}>{prefix}</span> : null}
                <span className={styles.unitName}>{unit.name}</span>
                <span className={styles.kind}>{unitKindLabel[unit.kind]}</span>
              </span>
              <span className={styles.summary}>
                {isOpen || !roleSummary ? summaryParts.join(' · ') : roleSummary}
              </span>
            </span>
          </button>
          <Link to={paths.unit(unit.key)} className={styles.open} aria-label={`Open ${unit.name}`}>
            <span>Open</span>
            <ArrowUpRight aria-hidden size={14} />
          </Link>
        </div>
        <div id={contentId} hidden={!isOpen} className={styles.body}>
          {isOpen ? (
            <>
              {unit.mandate ? <p className={styles.mandate}>{unit.mandate}</p> : null}
              {unit.positions.length > 0 ? (
                <ul role="list" className={styles.positions} aria-label={`Positions in ${unit.name}`}>
                  {unit.positions.map((position) => (
                    <li key={position.key} className={styles.position}>
                      <span className={styles.positionTitle}>
                        <span>
                          {position.title}
                          {position.role.title !== position.title ? (
                            <span className={styles.positionRole}>{position.role.title}</span>
                          ) : null}
                        </span>
                        {position.is_head ? (
                          <Badge tone="accent" size="sm">
                            Head
                          </Badge>
                        ) : null}
                      </span>
                      <Occupant agent={position.occupant} withAvatar />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={styles.empty}>No positions defined in this unit.</p>
              )}
            </>
          ) : null}
        </div>
      </div>
      {showChildren ? (
        <ul id={childrenId} role="list" className={styles.children} aria-label={`Units in ${unit.name}`}>
          {unit.children.map((child) => (
            <UnitTreeNode key={child.key} unit={child} expanded={expanded} onToggle={onToggle} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
