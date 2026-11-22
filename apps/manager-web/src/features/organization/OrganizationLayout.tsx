import { Link, Navigate, Outlet, useMatch } from 'react-router';
import { useCompanies, useOrgUnit } from '../../api/queries';
import type { CompanySummary } from '../../api/types';
import { CompanySwatch } from '../../components/CompanySwatch';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { formatNumber } from '../../lib/format';
import { paths } from '../../lib/routes';
import styles from './OrganizationLayout.module.css';

export function OrganizationLayout() {
  const companyMatch = useMatch('/organization/:companyKey');
  const unitMatch = useMatch('/organization/units/:unitKey');
  const unitKey = unitMatch?.params.unitKey;
  // Shares the cache entry the unit page uses, so this adds no extra request.
  const unit = useOrgUnit(unitKey);
  const activeCompanyKey = unitKey ? unit.data?.company.key : companyMatch?.params.companyKey;

  return (
    <div className={styles.layout}>
      <CompanyList activeKey={activeCompanyKey} />
      <div className={styles.content}>
        <Outlet />
      </div>
    </div>
  );
}

function CompanyList({ activeKey }: { activeKey: string | undefined }) {
  const companies = useCompanies();
  if (companies.isPending) {
    return (
      <nav aria-label="Companies" className={styles.companies}>
        <LoadingState label="Loading companies" rows={8} />
      </nav>
    );
  }
  if (companies.isError) {
    return (
      <nav aria-label="Companies" className={styles.companies}>
        <ErrorState error={companies.error} compact onRetry={() => void companies.refetch()} />
      </nav>
    );
  }
  const holding = companies.data.filter((company) => company.kind === 'holding');
  const subsidiaries = companies.data.filter((company) => company.kind === 'subsidiary');
  return (
    <nav aria-label="Companies" className={styles.companies}>
      {holding.length > 0 ? (
        <>
          <p className={styles.sectionLabel}>Holding</p>
          <ul role="list" className={styles.list}>
            {holding.map((company) => (
              <CompanyItem key={company.key} company={company} active={company.key === activeKey} />
            ))}
          </ul>
        </>
      ) : null}
      {subsidiaries.length > 0 ? (
        <>
          <p className={styles.sectionLabel}>
            <span>Subsidiaries</span>
            <span>{subsidiaries.length}</span>
          </p>
          <ul role="list" className={styles.list}>
            {subsidiaries.map((company) => (
              <CompanyItem key={company.key} company={company} active={company.key === activeKey} />
            ))}
          </ul>
        </>
      ) : null}
    </nav>
  );
}

function CompanyItem({ company, active }: { company: CompanySummary; active: boolean }) {
  return (
    <li>
      <Link
        to={paths.company(company.key)}
        className={styles.company}
        aria-current={active ? 'page' : undefined}
        title={company.name}
      >
        <span className={styles.number}>{company.kind === 'holding' ? 'H' : company.number}</span>
        <CompanySwatch color={company.color} />
        <span className={styles.name}>{company.short_name}</span>
        <span className={styles.count} title={`${company.counts.agents} agents`}>
          {formatNumber(company.counts.agents)}
          <span className="visually-hidden"> agents</span>
        </span>
      </Link>
    </li>
  );
}

/** `/organization` opens the first company (the holding, by API ordering). */
export function OrganizationIndex() {
  const companies = useCompanies();
  if (companies.isPending) return <LoadingState label="Loading organization" rows={6} />;
  if (companies.isError) return <ErrorState error={companies.error} onRetry={() => void companies.refetch()} />;
  const first = companies.data[0];
  if (!first) {
    return (
      <EmptyState title="No companies yet" description="Import an organization blueprint to populate the registry." />
    );
  }
  return <Navigate to={paths.company(first.key)} replace />;
}
