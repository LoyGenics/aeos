import { Layers, TriangleAlert } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { useCapabilities, useCompanies } from '../../api/queries';
import type { Capability } from '../../api/types';
import { Badge } from '../../components/Badge';
import { CompanySwatch } from '../../components/CompanySwatch';
import fieldStyles from '../../components/Field.module.css';
import { KeyText } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { SearchField } from '../../components/SearchField';
import { SelectField } from '../../components/SelectField';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatNumber } from '../../lib/format';
import { unitHref } from '../../lib/routes';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { useDebouncedSearchParam, useSearchParamSetter } from '../../lib/useSearchParamState';
import { SectionTabs } from '../agents/SectionTabs';
import styles from './CapabilitiesPage.module.css';

const taxonomyLabel: Record<Capability['taxonomy_status'], string> = {
  provisional: 'Provisional',
  reviewed: 'Reviewed',
};

export function CapabilitiesPage() {
  useDocumentTitle('Capabilities');
  const [searchParams] = useSearchParams();
  const search = useDebouncedSearchParam('q');
  const setParams = useSearchParamSetter();
  const company = searchParams.get('company') ?? '';
  const companies = useCompanies();
  const capabilities = useCapabilities({ q: search.committed || undefined, company: company || undefined });
  const rows = capabilities.data ?? [];
  const provisionalCount = rows.filter((capability) => capability.taxonomy_status === 'provisional').length;

  return (
    <>
      <PageHeader
        eyebrow="Agents & Skills"
        title="Capability registry"
        description="Capabilities the organization is accountable for, and the units that own or contribute to them. These describe units, not verified skills of individual agents."
      />
      <SectionTabs />
      {provisionalCount > 0 ? (
        <div className={styles.notice} role="note">
          <TriangleAlert aria-hidden size={16} />
          <div>
            <p className={styles.noticeTitle}>Provisional taxonomy</p>
            <p>
              {formatNumber(provisionalCount)} of {formatNumber(rows.length)} capabilities shown have a provisional
              taxonomy status: names and groupings have not been reviewed and may change.
            </p>
          </div>
        </div>
      ) : null}
      <Panel flush>
        <div className={fieldStyles.toolbar} role="search">
          <SearchField
            className={fieldStyles.grow}
            label="Search capabilities"
            placeholder="Capability name or key"
            value={search.draft}
            onChange={(event) => search.onChange(event.target.value)}
          />
          <SelectField
            className={fieldStyles.fixed}
            label="Owning company"
            value={company}
            onChange={(event) => setParams({ company: event.target.value || null })}
          >
            <option value="">All companies</option>
            {(companies.data ?? []).map((item) => (
              <option key={item.key} value={item.key}>
                {item.kind === 'holding' ? item.name : `${item.number} · ${item.short_name}`}
              </option>
            ))}
          </SelectField>
        </div>
        {capabilities.isPending ? (
          <LoadingState label="Loading capabilities" rows={8} />
        ) : capabilities.isError ? (
          <ErrorState error={capabilities.error} onRetry={() => void capabilities.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<Layers size={20} />} title="No capabilities match" description="Try a different search." />
        ) : (
          <div className={tableStyles.wrap}>
            <table className={[tableStyles.table, tableStyles.stack].join(' ')}>
              <thead>
                <tr>
                  <th scope="col">Capability</th>
                  <th scope="col">Owners</th>
                  <th scope="col">Taxonomy</th>
                  <th scope="col">Source</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((capability) => (
                  <tr key={capability.key}>
                    <td data-label="Capability">
                      <span className={styles.nameLine}>
                        <span className={tableStyles.primary}>{capability.name}</span>
                      </span>
                      <span className={tableStyles.secondary}>
                        <KeyText>{capability.key}</KeyText>
                      </span>
                      {capability.description ? (
                        <span className={tableStyles.secondary}>{capability.description}</span>
                      ) : null}
                    </td>
                    <td data-label="Owners">
                      {capability.owners.length === 0 ? (
                        <span className={tableStyles.muted}>No owner</span>
                      ) : (
                        <ul role="list" className={styles.owners}>
                          {capability.owners.map((owner) => (
                            <li key={`${owner.org_unit.key}-${owner.accountability}`} className={styles.owner}>
                              <CompanySwatch color={owner.company.color} />
                              <Link to={unitHref(owner.org_unit, owner.company.key)}>{owner.org_unit.name}</Link>
                              <span className={styles.accountability}>
                                {owner.company.short_name} · {owner.accountability}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td data-label="Taxonomy">
                      <Badge tone={capability.taxonomy_status === 'provisional' ? 'warning' : 'outline'}>
                        {taxonomyLabel[capability.taxonomy_status]}
                      </Badge>
                    </td>
                    <td data-label="Source" className={tableStyles.muted}>
                      {capability.source}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}
