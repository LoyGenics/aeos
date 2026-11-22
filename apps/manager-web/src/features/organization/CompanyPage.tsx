import type { CSSProperties, ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { useCompanies, useCompany } from '../../api/queries';
import type { CompanyDetail, CompanySummary, PositionSummary } from '../../api/types';
import { Badge } from '../../components/Badge';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import { CompanySwatch } from '../../components/CompanySwatch';
import { Occupant } from '../../components/Identity';
import { ErrorState, LoadingState } from '../../components/States';
import { formatNumber, lifecycleLabel, pluralize } from '../../lib/format';
import { paths } from '../../lib/routes';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import styles from './CompanyPage.module.css';
import { UnitTree } from './UnitTree';

const HEX_COLOR = /^#[0-9a-f]{3,8}$/i;
const languageNames = new Intl.DisplayNames(['en'], { type: 'language' });

function languageName(code: string): string {
  try {
    return languageNames.of(code) ?? code;
  } catch {
    return code;
  }
}

export function CompanyPage() {
  const { companyKey } = useParams();
  const company = useCompany(companyKey);
  useDocumentTitle(company.data?.name ?? 'Organization');

  if (company.isPending) return <LoadingState label="Loading company" rows={8} />;
  if (company.isError)
    return <ErrorState error={company.error} resource="Company" onRetry={() => void company.refetch()} />;

  const data = company.data;
  const isHolding = data.kind === 'holding';
  const units = data.root_unit.children;
  const leadership = data.root_unit.positions;

  return (
    <div className={styles.page}>
      <Breadcrumbs items={[{ label: 'Organization', to: paths.organization() }, { label: data.name }]} />
      <CompanyHero company={data} />

      {leadership.length > 0 ? (
        <Section
          title="Leadership"
          description={`Positions held directly in ${data.root_unit.name}.`}
          id="company-leadership"
        >
          <ul role="list" className={styles.leadership}>
            {leadership.map((position) => (
              <LeaderCard key={position.key} position={position} />
            ))}
          </ul>
        </Section>
      ) : null}

      <Section
        id="company-structure"
        title={isHolding ? 'Executive domains & offices' : 'Departments'}
        description={
          isHolding
            ? 'Holding leadership areas and the offices inside them. Expand a unit to see its positions and occupants.'
            : 'Operating departments of the company. Expand a department to see its positions and occupants.'
        }
      >
        {units.length > 0 ? (
          <UnitTree
            units={units}
            label={isHolding ? 'Executive domains' : 'Departments'}
            initiallyExpanded={isHolding ? units.map((unit) => unit.key) : []}
          />
        ) : (
          <p className={styles.sectionDescription}>No organization units are defined for this company.</p>
        )}
      </Section>

      {isHolding ? <SubsidiariesSection /> : null}
    </div>
  );
}

function Section({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id}>
      <div className={styles.sectionHeader}>
        <div>
          <h2 id={id} className={styles.sectionTitle}>
            {title}
          </h2>
          {description ? <p className={styles.sectionDescription}>{description}</p> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

function CompanyHero({ company }: { company: CompanyDetail }) {
  const colorStyle =
    company.color && HEX_COLOR.test(company.color) ? ({ '--company-color': company.color } as CSSProperties) : undefined;
  const localized = Object.entries(company.localized_names).filter(([, value]) => value && value !== company.name);
  const ceo = company.ceo;

  return (
    <header className={styles.hero} style={colorStyle}>
      <div className={styles.heroTop}>
        <div>
          <p className={styles.eyebrow}>
            <CompanySwatch color={company.color} />
            {company.kind === 'holding' ? 'Holding company' : `Subsidiary ${company.number ?? ''}`.trim()}
          </p>
          <h1 className={styles.title}>{company.name}</h1>
          {localized.map(([lang, value]) => (
            <p key={lang} className={styles.localized}>
              <span className={styles.localizedLabel}>{languageName(lang)}</span>
              <span lang={lang}>{value}</span>
            </p>
          ))}
          {company.category ? <p className={styles.category}>{company.category}</p> : null}
        </div>
        {company.lifecycle_state !== 'active' ? (
          <div>
            <Badge tone="warning">{lifecycleLabel[company.lifecycle_state]}</Badge>
          </div>
        ) : null}
      </div>
      <dl className={styles.facts}>
        <div className={styles.fact}>
          <dt>{ceo?.title ?? 'Chief executive'}</dt>
          <dd>
            {ceo ? <Occupant agent={ceo.occupant} /> : <span className={styles.factSub}>Not defined</span>}
          </dd>
        </div>
        <div className={styles.fact}>
          <dt>Reports to</dt>
          <dd>
            {ceo?.reports_to ? ceo.reports_to.title : 'Top of the hierarchy'}
            {ceo?.reports_to ? <span className={styles.factSub}>{ceo.reports_to.key}</span> : null}
          </dd>
        </div>
        <div className={styles.fact}>
          <dt>Units</dt>
          <dd className="tabular">{formatNumber(company.counts.units)}</dd>
        </div>
        <div className={styles.fact}>
          <dt>Positions · agents</dt>
          <dd className="tabular">
            {formatNumber(company.counts.positions)} · {formatNumber(company.counts.agents)}
          </dd>
        </div>
      </dl>
    </header>
  );
}

function LeaderCard({ position }: { position: PositionSummary }) {
  return (
    <li className={styles.leader}>
      <div className={styles.leaderTitle}>
        <span>{position.title}</span>
        {position.is_head ? (
          <Badge tone="accent" size="sm">
            Head
          </Badge>
        ) : null}
      </div>
      <span className={styles.leaderRole}>
        {[
          position.role.title !== position.title ? `Role: ${position.role.title}` : null,
          position.reports_to ? `Reports to ${position.reports_to.title}` : 'Top of the hierarchy',
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
      <Occupant agent={position.occupant} withAvatar />
    </li>
  );
}

function SubsidiariesSection() {
  const companies = useCompanies();
  const subsidiaries: CompanySummary[] = (companies.data ?? []).filter((company) => company.kind === 'subsidiary');
  if (subsidiaries.length === 0) return null;
  return (
    <Section
      id="company-subsidiaries"
      title="Subsidiaries"
      description="Subsidiary companies of the holding. Open one to explore its departments."
    >
      <ul role="list" className={styles.subsidiaries}>
        {subsidiaries.map((company) => (
          <li key={company.key}>
            <Link to={paths.company(company.key)} className={styles.subsidiary}>
              <span className={styles.subsidiaryTop}>
                <CompanySwatch color={company.color} />
                {company.number}
              </span>
              <span className={styles.subsidiaryName}>{company.name}</span>
              <span className={styles.subsidiaryMeta}>
                {pluralize(company.counts.departments, 'department')} · {pluralize(company.counts.agents, 'agent')}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}
