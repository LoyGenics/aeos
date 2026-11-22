import { BadgeCheck } from 'lucide-react';
import { useEffect } from 'react';
import { useSearchParams } from 'react-router';
import { useRoles } from '../../api/queries';
import type { Role } from '../../api/types';
import { Badge } from '../../components/Badge';
import fieldStyles from '../../components/Field.module.css';
import { KeyText } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { SearchField } from '../../components/SearchField';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatNumber } from '../../lib/format';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { useDebouncedSearchParam, useSearchParamSetter } from '../../lib/useSearchParamState';
import { SectionTabs } from '../agents/SectionTabs';
import styles from './RolesPage.module.css';

/** A critical role with no position anywhere in the structure. */
export function isCapabilityGap(role: Role): boolean {
  return role.critical && role.position_count === 0;
}

function Coverage({ role }: { role: Role }) {
  if (isCapabilityGap(role)) return <Badge tone="danger">Capability gap · no positions</Badge>;
  if (role.position_count === 0) return <Badge tone="neutral">No positions</Badge>;
  const vacant = role.position_count - role.staffed_count;
  if (vacant > 0) return <Badge tone="warning">{formatNumber(vacant)} vacant</Badge>;
  return <Badge tone="outline">Staffed</Badge>;
}

export function RolesPage() {
  useDocumentTitle('Roles');
  const [searchParams] = useSearchParams();
  const search = useDebouncedSearchParam('q');
  const setParams = useSearchParamSetter();
  const criticalOnly = searchParams.get('critical') === 'true';
  const gapsOnly = searchParams.get('gaps') === 'true';
  const focusRole = searchParams.get('role');

  const roles = useRoles({ q: search.committed || undefined, critical: criticalOnly ? true : undefined });
  const allRows = roles.data ?? [];
  const rows = gapsOnly ? allRows.filter(isCapabilityGap) : allRows;
  const criticalCount = allRows.filter((role) => role.critical).length;
  const gapCount = allRows.filter(isCapabilityGap).length;

  useEffect(() => {
    if (!focusRole || !roles.data) return;
    document.getElementById(`role-${focusRole}`)?.scrollIntoView({ block: 'center' });
  }, [focusRole, roles.data]);

  return (
    <>
      <PageHeader
        eyebrow="Agents & Skills"
        title="Role catalog"
        description="Roles defined by the role catalog and how many positions in the structure use them. A critical role with no positions is a capability gap."
      />
      <SectionTabs />
      <Panel flush>
        <div className={fieldStyles.toolbar} role="search">
          <SearchField
            className={fieldStyles.grow}
            label="Search roles"
            placeholder="Role title or key"
            value={search.draft}
            onChange={(event) => search.onChange(event.target.value)}
          />
          <label className={fieldStyles.checkbox}>
            <input
              type="checkbox"
              checked={criticalOnly}
              onChange={(event) => setParams({ critical: event.target.checked ? 'true' : null })}
            />
            Critical roles only
          </label>
          <label className={fieldStyles.checkbox}>
            <input
              type="checkbox"
              checked={gapsOnly}
              onChange={(event) => setParams({ gaps: event.target.checked ? 'true' : null })}
            />
            Capability gaps only
          </label>
        </div>
        {roles.isPending ? (
          <LoadingState label="Loading roles" rows={8} />
        ) : roles.isError ? (
          <ErrorState error={roles.error} onRetry={() => void roles.refetch()} />
        ) : (
          <>
            <p className={styles.summary} aria-live="polite">
              <span>
                <strong>{formatNumber(allRows.length)}</strong> roles
              </span>
              <span>
                <strong>{formatNumber(criticalCount)}</strong> critical
              </span>
              <span className={gapCount > 0 ? styles.gapCount : undefined}>
                <strong>{formatNumber(gapCount)}</strong> critical-role {gapCount === 1 ? 'gap' : 'gaps'}
              </span>
            </p>
            {rows.length === 0 ? (
              <EmptyState
                icon={<BadgeCheck size={20} />}
                title={gapsOnly ? 'No capability gaps' : 'No roles match'}
                description={
                  gapsOnly ? 'Every critical role in this view has at least one position.' : 'Try a different search.'
                }
              />
            ) : (
              <div className={tableStyles.wrap}>
                <table className={[tableStyles.table, tableStyles.stack].join(' ')}>
                  <thead>
                    <tr>
                      <th scope="col">Role</th>
                      <th scope="col">Family</th>
                      <th scope="col" className={tableStyles.numeric}>
                        Positions
                      </th>
                      <th scope="col" className={tableStyles.numeric}>
                        Staffed
                      </th>
                      <th scope="col">Coverage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((role) => (
                      <tr
                        key={role.key}
                        id={`role-${role.key}`}
                        className={[
                          isCapabilityGap(role) ? styles.gapRow : '',
                          focusRole === role.key ? tableStyles.highlight : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        aria-current={focusRole === role.key ? 'true' : undefined}
                      >
                        <td data-label="Role">
                          <span className={styles.roleTitle}>
                            <span className={tableStyles.primary}>{role.title}</span>
                            {role.critical ? (
                              <Badge tone="warning" size="sm">
                                Critical
                              </Badge>
                            ) : null}
                          </span>
                          <span className={tableStyles.secondary}>
                            <KeyText>{role.key}</KeyText>
                          </span>
                          {role.description ? <span className={tableStyles.secondary}>{role.description}</span> : null}
                        </td>
                        <td data-label="Family">{role.family ?? <span className={tableStyles.muted}>—</span>}</td>
                        <td data-label="Positions" className={tableStyles.numeric}>
                          {formatNumber(role.position_count)}
                        </td>
                        <td data-label="Staffed" className={tableStyles.numeric}>
                          {formatNumber(role.staffed_count)}
                        </td>
                        <td data-label="Coverage">
                          <Coverage role={role} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Panel>
    </>
  );
}
