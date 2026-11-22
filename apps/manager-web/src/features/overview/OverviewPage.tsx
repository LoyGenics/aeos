import { ArrowRight, FileWarning } from 'lucide-react';
import { Link } from 'react-router';
import { useCompanies, useEnterprise } from '../../api/queries';
import type { BlueprintRef, CompanySummary, EnterpriseOverview } from '../../api/types';
import { Badge } from '../../components/Badge';
import { CompanySwatch } from '../../components/CompanySwatch';
import { KeyText, Occupant } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { Stat, StatGrid } from '../../components/Stat';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatDateTime, formatNumber, pluralize, shortHash } from '../../lib/format';
import { paths } from '../../lib/routes';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { blueprintStatusExplanation, blueprintStatusLabel } from './blueprint';
import styles from './OverviewPage.module.css';

export function OverviewPage() {
  const enterprise = useEnterprise();
  useDocumentTitle('Enterprise Overview');

  if (enterprise.isPending) return <LoadingState label="Loading enterprise overview" rows={6} />;
  if (enterprise.isError)
    return <ErrorState error={enterprise.error} resource="Enterprise" onRetry={() => void enterprise.refetch()} />;

  const data = enterprise.data;
  return (
    <>
      <PageHeader
        eyebrow="Enterprise overview"
        title={data.name}
        description="The structural registry of the enterprise — companies, organization units, positions and the AI employees staffing them — as imported from the active organization blueprint. Counts describe the registry, not runtime activity."
      />
      <div className={styles.layout}>
        <div className={styles.main}>
          <StructuralCounts counts={data.counts} />
          <CompaniesPanel />
        </div>
        <aside className={styles.side} aria-label="Blueprint provenance">
          <BlueprintPanel blueprint={data.blueprint} />
        </aside>
      </div>
    </>
  );
}

function StructuralCounts({ counts }: { counts: EnterpriseOverview['counts'] }) {
  const holdings = Math.max(0, counts.companies - counts.subsidiaries);
  return (
    <Panel title="Structural counts" description="From the organization registry (GET /api/v1/enterprise).">
      <div className={styles.groups}>
        <section aria-labelledby="counts-structure">
          <h3 id="counts-structure" className={styles.groupTitle}>
            Structure
          </h3>
          <StatGrid>
            <Stat
              label="Companies"
              value={counts.companies}
              to={paths.organization()}
              hint={`${pluralize(holdings, 'holding')} · ${pluralize(counts.subsidiaries, 'subsidiary', 'subsidiaries')}`}
            />
            <Stat label="Executive domains" value={counts.executive_domains} />
            <Stat label="Offices" value={counts.offices} />
            <Stat label="Departments" value={counts.departments} />
          </StatGrid>
        </section>
        <section aria-labelledby="counts-workforce">
          <h3 id="counts-workforce" className={styles.groupTitle}>
            Workforce
          </h3>
          <StatGrid>
            <Stat label="Positions" value={counts.positions} hint="Defined seats in the structure" />
            <Stat label="Agents" value={counts.agents} to={paths.agents()} hint="AI employee identities" />
            <Stat
              label="Vacant positions"
              value={counts.vacant_positions}
              hint="Positions with no assigned agent"
              tone={counts.vacant_positions > 0 ? 'warning' : 'default'}
            />
          </StatGrid>
        </section>
        <section aria-labelledby="counts-capabilities">
          <h3 id="counts-capabilities" className={styles.groupTitle}>
            Roles &amp; capabilities
          </h3>
          <StatGrid>
            <Stat label="Roles" value={counts.roles} to={paths.roles()} hint="Role catalog entries" />
            <Stat
              label="Capabilities"
              value={counts.capabilities}
              to={paths.capabilities()}
              hint="Registered in the capability registry"
            />
            <Stat
              label="Critical-role gaps"
              value={counts.critical_role_gaps}
              to={`${paths.roles()}?critical=true`}
              hint="Critical roles with no position"
              tone={counts.critical_role_gaps > 0 ? 'warning' : 'default'}
            />
          </StatGrid>
        </section>
      </div>
    </Panel>
  );
}

function BlueprintPanel({ blueprint }: { blueprint: BlueprintRef | null }) {
  if (!blueprint) {
    return (
      <Panel title="Active blueprint">
        <EmptyState
          compact
          title="No blueprint imported"
          description="The organization registry is empty until a blueprint is imported."
        />
      </Panel>
    );
  }
  const derived = blueprint.status === 'derived';
  return (
    <Panel title="Active blueprint" description="Where the organization structure comes from.">
      <div className={styles.blueprintHead}>
        <span className={styles.blueprintVersion}>v{blueprint.version}</span>
        <Badge tone={blueprint.status === 'canonical' ? 'success' : 'warning'}>
          {blueprintStatusLabel[blueprint.status]}
        </Badge>
      </div>
      <p className={[styles.callout, derived ? styles.calloutWarning : ''].join(' ')}>
        {derived ? (
          <strong className={styles.calloutTitle}>
            <FileWarning aria-hidden size={14} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }} />
            Not the canonical blueprint
          </strong>
        ) : null}
        {blueprintStatusExplanation[blueprint.status]}
      </p>
      <dl className={styles.facts}>
        <div className={styles.fact}>
          <dt>Blueprint key</dt>
          <dd>
            <KeyText>{blueprint.key}</KeyText>
          </dd>
        </div>
        <div className={styles.fact}>
          <dt>Imported</dt>
          <dd>{formatDateTime(blueprint.imported_at)}</dd>
        </div>
        <div className={styles.fact}>
          <dt>Source SHA-256</dt>
          <dd title={blueprint.source_sha256}>
            <KeyText>{`${shortHash(blueprint.source_sha256)}…`}</KeyText>
          </dd>
        </div>
      </dl>
      <Link to={paths.audit()} className={styles.blueprintLink}>
        Import history <ArrowRight aria-hidden size={14} />
      </Link>
    </Panel>
  );
}

function CompaniesPanel() {
  const companies = useCompanies();
  return (
    <Panel title="Companies" description="Holding first, then subsidiaries by number." flush>
      {companies.isPending ? (
        <LoadingState label="Loading companies" />
      ) : companies.isError ? (
        <ErrorState error={companies.error} compact onRetry={() => void companies.refetch()} />
      ) : companies.data.length === 0 ? (
        <EmptyState compact title="No companies" description="No companies are registered yet." />
      ) : (
        <div className={tableStyles.wrap}>
          <table className={[tableStyles.table, tableStyles.stack].join(' ')}>
            <thead>
              <tr>
                <th scope="col">Company</th>
                <th scope="col">Chief executive</th>
                <th scope="col" className={tableStyles.numeric}>
                  Units
                </th>
                <th scope="col" className={tableStyles.numeric}>
                  Positions
                </th>
                <th scope="col" className={tableStyles.numeric}>
                  Agents
                </th>
              </tr>
            </thead>
            <tbody>
              {companies.data.map((company) => (
                <CompanyRow key={company.key} company={company} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function CompanyRow({ company }: { company: CompanySummary }) {
  return (
    <tr>
      <td data-label="Company">
        <span className={styles.companyCell}>
          <span className={styles.companyNumber}>{company.kind === 'holding' ? 'H' : company.number}</span>
          <CompanySwatch color={company.color} />
          <Link to={paths.company(company.key)} className={tableStyles.primary}>
            {company.name}
          </Link>
        </span>
      </td>
      <td data-label="Chief executive">
        {company.ceo ? (
          <>
            <Occupant agent={company.ceo.occupant} />
            <span className={tableStyles.secondary}>{company.ceo.title}</span>
          </>
        ) : (
          <span className={tableStyles.muted}>Not defined</span>
        )}
      </td>
      <td data-label="Units" className={tableStyles.numeric}>
        {formatNumber(company.counts.units)}
      </td>
      <td data-label="Positions" className={tableStyles.numeric}>
        {formatNumber(company.counts.positions)}
      </td>
      <td data-label="Agents" className={tableStyles.numeric}>
        {formatNumber(company.counts.agents)}
      </td>
    </tr>
  );
}
