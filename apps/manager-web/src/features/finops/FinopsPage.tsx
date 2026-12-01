import { Coins, Info, Scale } from 'lucide-react';
import { useState } from 'react';
import { useCompanies, useFinopsSummary } from '../../api/queries';
import type { FinopsBucket, FinopsSummary } from '../../api/types';
import { Badge, type BadgeTone } from '../../components/Badge';
import { KeyText } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { SelectField } from '../../components/SelectField';
import { Stat, StatGrid } from '../../components/Stat';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatNumber, pluralize } from '../../lib/format';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { BudgetAlertsPanel, CompanyBudgetsPanel, CostBreakdownPanels } from './BudgetPanels';
import styles from './FinopsPage.module.css';

type MeasurementKey = keyof FinopsSummary['by_measurement'];

interface ProvenanceSpec {
  key: MeasurementKey;
  title: string;
  subtitle: string;
  tone: BadgeTone;
  emptyText: string;
}

const PROVENANCE_SPECS: readonly ProvenanceSpec[] = [
  {
    key: 'actual',
    title: 'Actual',
    subtitle: 'Provider telemetry',
    tone: 'success',
    emptyText: 'No actual provider billing telemetry recorded.',
  },
  {
    key: 'estimated',
    title: 'Estimated',
    subtitle: 'Rate-card estimates',
    tone: 'warning',
    emptyText: 'No rate-card estimated usage recorded.',
  },
  {
    key: 'allocated_subscription',
    title: 'Allocated Subscription',
    subtitle: 'BYOR quota/subscription allocation',
    tone: 'accent',
    emptyText: 'No allocated BYOR subscription usage recorded.',
  },
  {
    key: 'unknown',
    title: 'Unknown',
    subtitle: 'Unexposed telemetry — never shown as fake zero',
    tone: 'outline',
    emptyText: 'No unexposed-telemetry events recorded.',
  },
];

const CANONICAL_PHASES: readonly { key: string; label: string }[] = [
  { key: 'execution', label: 'Execution' },
  { key: 'retrieval', label: 'Retrieval' },
  { key: 'validation', label: 'Validation' },
  { key: 'learning', label: 'Learning' },
  { key: 'rework', label: 'Rework' },
  { key: 'storage', label: 'Storage' },
];

const PHASE_LABELS: Record<string, string> = Object.fromEntries(CANONICAL_PHASES.map((p) => [p.key, p.label]));

function formatDecimalString(raw: string): string {
  const [intPart = '', fracPart] = raw.split('.');
  const withCommas = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fracPart !== undefined ? `${withCommas}.${fracPart}` : withCommas;
}

function formatKind(kind: string): string {
  return kind.replaceAll('_', ' ');
}

function formatBucketValue(bucket: FinopsBucket, unknown: boolean): string {
  if (unknown || bucket.total === null) {
    return 'Unexposed (not reported)';
  }
  const amount = formatDecimalString(bucket.total);
  return bucket.currency ? `${amount} ${bucket.currency}` : `${amount} ${bucket.unit}`;
}

export function FinopsPage() {
  useDocumentTitle('Costs & FinOps');
  const [company, setCompany] = useState('');
  const companies = useCompanies();
  const finops = useFinopsSummary({ company: company || undefined });
  const summary = finops.data;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Costs & FinOps"
        title="Costs & FinOps"
        description="External resource usage and economic costs strictly separated by measurement provenance and execution phase."
      />

      <div className={styles.filterPanel} role="search">
        <SelectField
          className={styles.filterField}
          label="Company scope"
          value={company}
          onChange={(event) => setCompany(event.target.value)}
        >
          <option value="">All visible companies</option>
          {(companies.data ?? []).map((item) => (
            <option key={item.key} value={item.key}>
              {item.kind === 'holding' ? item.name : `${item.number} · ${item.short_name}`}
            </option>
          ))}
        </SelectField>
        {summary ? (
          <div className={styles.integrityBadge} aria-live="polite">
            <Scale aria-hidden size={15} />
            <span>
              Internal chargebacks excluded:{' '}
              <strong>{formatNumber(summary.internal_chargeback_excluded_count)}</strong>
            </span>
          </div>
        ) : null}
      </div>

      <div className={styles.note} role="note">
        <Info aria-hidden size={16} />
        <span>
          <span className={styles.noteTitle}>Strict measurement provenance &amp; no double-counting:</span> Internal
          inter-company chargebacks are excluded from external spend totals so they are never double-counted as external
          economic costs. Provider billing actuals, rate-card estimates, BYOR subscription allocations, and unexposed
          telemetry are never summed across categories — unknown telemetry is never displayed as a fake zero.
        </span>
      </div>

      <CompanyBudgetsPanel company={company || undefined} />
      <BudgetAlertsPanel company={company || undefined} />

      {finops.isPending ? (
        <Panel>
          <LoadingState label="Loading FinOps summary" rows={6} />
        </Panel>
      ) : finops.isError ? (
        <Panel>
          <ErrorState error={finops.error} resource="FinOps summary" onRetry={() => void finops.refetch()} />
        </Panel>
      ) : (
        <>
          <StatGrid label="FinOps ledger summary">
            <Stat
              label="External usage events"
              value={finops.data.event_count}
              hint="Append-only external resource events in scope"
            />
            <Stat
              label="Internal chargebacks excluded"
              value={finops.data.internal_chargeback_excluded_count}
              hint="Inter-company transfers excluded to prevent double-counting"
              tone={finops.data.internal_chargeback_excluded_count > 0 ? 'warning' : 'default'}
            />
          </StatGrid>

          {finops.data.event_count === 0 ? (
            <Panel title="Usage & cost breakdown">
              <EmptyState
                icon={<Coins size={20} />}
                title="No external usage events recorded"
                description={
                  finops.data.internal_chargeback_excluded_count > 0
                    ? `${pluralize(finops.data.internal_chargeback_excluded_count, 'internal chargeback event')} were excluded from external economic cost. External usage events appear here once runs complete with provider, estimated, or BYOR usage telemetry.`
                    : 'External provider telemetry, rate-card estimates, BYOR subscription allocations, and unexposed usage records appear here once agent runs report usage events.'
                }
              />
            </Panel>
          ) : (
            <>
              <section className={styles.provenanceSection} aria-label="Measurement provenance">
                <div className={styles.sectionHeading}>
                  <h2>Measurement provenance</h2>
                  <p className={styles.sectionSubtitle}>
                    Strictly separated — totals are never combined across provenance categories.
                  </p>
                </div>
                <div className={styles.provenanceGrid}>
                  {PROVENANCE_SPECS.map((spec) => (
                    <ProvenancePanel key={spec.key} spec={spec} buckets={finops.data.by_measurement[spec.key]} />
                  ))}
                </div>
              </section>

              <PhaseBreakdownPanel summary={finops.data} />
              <CostBreakdownPanels byOrgUnit={finops.data.by_org_unit} byAgent={finops.data.by_agent} />
            </>
          )}
        </>
      )}
    </div>
  );
}

function ProvenancePanel({ spec, buckets }: { spec: ProvenanceSpec; buckets: FinopsBucket[] }) {
  const isUnknown = spec.key === 'unknown';
  const totalEvents = buckets.reduce((acc, bucket) => acc + bucket.event_count, 0);

  return (
    <Panel
      className={styles.provenancePanel}
      headingLevel={3}
      title={spec.title}
      description={spec.subtitle}
      actions={
        <Badge tone={spec.tone}>
          {pluralize(totalEvents, 'event')}
        </Badge>
      }
    >
      {buckets.length === 0 ? (
        <p className={styles.emptyProvenance}>{spec.emptyText}</p>
      ) : (
        <ul role="list" className={styles.bucketList}>
          {buckets.map((bucket) => (
            <li key={`${bucket.kind}-${bucket.unit}-${bucket.currency ?? 'none'}`} className={styles.bucketRow}>
              <div className={styles.bucketInfo}>
                <span className={styles.bucketKind}>{formatKind(bucket.kind)}</span>
                <span className={styles.bucketMeta}>
                  {pluralize(bucket.event_count, 'event')} · unit: {bucket.unit}
                  {bucket.currency ? ` · ${bucket.currency}` : ''}
                </span>
              </div>
              <span className={isUnknown || bucket.total === null ? styles.bucketUnknown : styles.bucketAmount}>
                {formatBucketValue(bucket, isUnknown)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function PhaseBreakdownPanel({ summary }: { summary: FinopsSummary }) {
  const canonicalKeys = new Set(CANONICAL_PHASES.map((phase) => phase.key));
  const extraPhases = Object.keys(summary.by_phase)
    .filter((key) => !canonicalKeys.has(key))
    .sort()
    .map((key) => ({ key, label: key.replaceAll('_', ' ') }));
  const phases = [...CANONICAL_PHASES, ...extraPhases];

  return (
    <Panel
      title="Cost by phase"
      description="External usage broken down across execution, retrieval, validation, learning, rework, and storage — keeping each measurement provenance in its own column."
      flush
    >
      <div className={tableStyles.wrap}>
        <table className={[tableStyles.table, tableStyles.stack].join(' ')}>
          <thead>
            <tr>
              <th scope="col">Phase</th>
              <th scope="col">Actual (Provider)</th>
              <th scope="col">Estimated (Rate card)</th>
              <th scope="col">Allocated Subscription (BYOR)</th>
              <th scope="col">Unknown (Unexposed)</th>
            </tr>
          </thead>
          <tbody>
            {phases.map((phase) => {
              const phaseBuckets = summary.by_phase[phase.key];
              return (
                <tr key={phase.key}>
                  <td data-label="Phase">
                    <span className={styles.phaseName}>{PHASE_LABELS[phase.key] ?? phase.label}</span>
                    <span className={styles.phaseKey}>
                      <KeyText>{phase.key}</KeyText>
                    </span>
                  </td>
                  <td data-label="Actual (Provider)">
                    <PhaseCell buckets={phaseBuckets?.actual} unknown={false} />
                  </td>
                  <td data-label="Estimated (Rate card)">
                    <PhaseCell buckets={phaseBuckets?.estimated} unknown={false} />
                  </td>
                  <td data-label="Allocated Subscription (BYOR)">
                    <PhaseCell buckets={phaseBuckets?.allocated_subscription} unknown={false} />
                  </td>
                  <td data-label="Unknown (Unexposed)">
                    <PhaseCell buckets={phaseBuckets?.unknown} unknown />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function PhaseCell({ buckets, unknown }: { buckets: FinopsBucket[] | undefined; unknown: boolean }) {
  if (!buckets || buckets.length === 0) {
    return <span className={tableStyles.muted}>—</span>;
  }
  return (
    <div className={styles.phaseCellList}>
      {buckets.map((bucket) => (
        <div key={`${bucket.kind}-${bucket.unit}-${bucket.currency ?? 'none'}`} className={styles.phaseCellLine}>
          <span className={styles.phaseCellKind}>{formatKind(bucket.kind)}</span>
          <span className={unknown || bucket.total === null ? styles.phaseCellUnknown : styles.phaseCellVal}>
            {unknown || bucket.total === null
              ? `Unexposed (${pluralize(bucket.event_count, 'event')})`
              : formatBucketValue(bucket, false)}
          </span>
        </div>
      ))}
    </div>
  );
}
