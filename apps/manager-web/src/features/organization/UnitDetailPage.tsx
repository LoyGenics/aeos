import { ChevronRight } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { useOrgUnit } from '../../api/queries';
import type { OrgUnitDetail } from '../../api/types';
import { Badge } from '../../components/Badge';
import { Breadcrumbs, type Crumb } from '../../components/Breadcrumbs';
import { CompanySwatch } from '../../components/CompanySwatch';
import { KeyText, Occupant } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { lifecycleLabel, unitKindLabel } from '../../lib/format';
import { paths, unitHref } from '../../lib/routes';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import styles from './UnitDetailPage.module.css';
import { unitLabelPrefix } from './UnitTree';

export function UnitDetailPage() {
  const { unitKey } = useParams();
  const unit = useOrgUnit(unitKey);
  useDocumentTitle(unit.data?.name ?? 'Organization unit');

  if (unit.isPending) return <LoadingState label="Loading organization unit" rows={8} />;
  if (unit.isError)
    return <ErrorState error={unit.error} resource="Organization unit" onRetry={() => void unit.refetch()} />;

  return <UnitDetail unit={unit.data} />;
}

function breadcrumbsFor(unit: OrgUnitDetail): Crumb[] {
  const crumbs: Crumb[] = [
    { label: 'Organization', to: paths.organization() },
    { label: unit.company.name, to: paths.company(unit.company.key) },
  ];
  for (const ancestor of unit.ancestors) {
    if (ancestor.kind === 'company_root') continue; // represented by the company crumb
    crumbs.push({ label: ancestor.name, to: unitHref(ancestor, unit.company.key) });
  }
  crumbs.push({ label: unit.name });
  return crumbs;
}

function UnitDetail({ unit }: { unit: OrgUnitDetail }) {
  const prefix = unitLabelPrefix(unit);
  const eyebrow = (
    <span className={styles.eyebrowSwatch}>
      <CompanySwatch color={unit.color ?? unit.company.color} />
      {[unitKindLabel[unit.kind], prefix, unit.company.short_name].filter(Boolean).join(' · ')}
    </span>
  );

  return (
    <>
      <PageHeader
        breadcrumbs={<Breadcrumbs items={breadcrumbsFor(unit)} />}
        eyebrow={eyebrow}
        title={unit.name}
        description={unit.mandate ?? 'No mandate is recorded for this unit.'}
        actions={
          unit.lifecycle_state !== 'active' ? <Badge tone="warning">{lifecycleLabel[unit.lifecycle_state]}</Badge> : null
        }
      />
      <div className={styles.layout}>
        <div className={styles.summary} role="group" aria-label="Unit summary">
          <Panel title="Head of unit" headingLevel={2}>
            {unit.head ? (
              <div>
                <p className={styles.headTitle}>{unit.head.title}</p>
                <Occupant agent={unit.head.occupant} withAvatar />
                <p className={styles.headMeta}>
                  {unit.head.reports_to ? `Reports to ${unit.head.reports_to.title}` : 'Top of the hierarchy'}
                </p>
              </div>
            ) : (
              <p className={styles.muted}>No head position is defined for this unit.</p>
            )}
          </Panel>

          <Panel title="Capabilities owned" description="Registered capabilities this unit is accountable for.">
            {unit.capabilities.length > 0 ? (
              <ul role="list" className={styles.chips}>
                {unit.capabilities.map((capability) => (
                  <li key={capability.key}>
                    <Link
                      to={paths.capabilitiesSearch(capability.name)}
                      className={styles.chip}
                      title={capability.key}
                    >
                      {capability.name}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.muted}>No capabilities are registered for this unit.</p>
            )}
          </Panel>

          <Panel title="Details">
            <dl className={styles.details}>
              <div>
                <dt>Unit key</dt>
                <dd>
                  <KeyText>{unit.key}</KeyText>
                </dd>
              </div>
              <div>
                <dt>Kind</dt>
                <dd>{unitKindLabel[unit.kind]}</dd>
              </div>
              <div>
                <dt>Lifecycle</dt>
                <dd>{lifecycleLabel[unit.lifecycle_state]}</dd>
              </div>
              <div>
                <dt>Company</dt>
                <dd>
                  <Link to={paths.company(unit.company.key)}>{unit.company.name}</Link>
                </dd>
              </div>
            </dl>
          </Panel>
        </div>
        <Panel
          title="Positions"
          description="Seats in this unit, their occupants and solid-line managers."
          flush
        >
          {unit.positions.length === 0 ? (
            <EmptyState compact title="No positions" description="This unit has no positions defined." />
          ) : (
            <div className={tableStyles.wrap}>
              <table className={[tableStyles.table, tableStyles.stack].join(' ')}>
                <thead>
                  <tr>
                    <th scope="col">Position</th>
                    <th scope="col">Role</th>
                    <th scope="col">Occupant</th>
                    <th scope="col">Reports to</th>
                  </tr>
                </thead>
                <tbody>
                  {unit.positions.map((position) => (
                    <tr key={position.key}>
                      <td data-label="Position">
                        <span className={tableStyles.primary}>{position.title}</span>{' '}
                        {position.is_head ? (
                          <Badge tone="accent" size="sm">
                            Head
                          </Badge>
                        ) : null}
                      </td>
                      <td data-label="Role">
                        <Link to={paths.role(position.role.key)}>{position.role.title}</Link>
                      </td>
                      <td data-label="Occupant">
                        <Occupant agent={position.occupant} withAvatar />
                      </td>
                      <td data-label="Reports to">
                        {position.reports_to ? (
                          position.reports_to.title
                        ) : (
                          <span className={tableStyles.muted}>Top of hierarchy</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {unit.children.length > 0 ? (
          <Panel title="Child units" description={`Units that sit inside ${unit.name}.`} flush>
            <ul role="list" className={styles.childList}>
              {unit.children.map((child) => (
                <li key={child.key}>
                  <Link to={unitHref(child, unit.company.key)} className={styles.child}>
                    <span>
                      {child.name} <span className={styles.childKind}>· {unitKindLabel[child.kind]}</span>
                    </span>
                    <ChevronRight aria-hidden size={16} />
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}
      </div>
    </>
  );
}
