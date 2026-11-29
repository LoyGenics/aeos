import { ChevronLeft, ChevronRight, History } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { useOrganizationChanges } from '../../api/queries';
import type { CompanySummary, OrganizationChangeEvent } from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { SelectField } from '../../components/SelectField';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { formatDateTime, formatNumber } from '../../lib/format';
import styles from './OperationsNetwork.module.css';
import { humanize } from './operationsGraph';

const PER_PAGE = 100;

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function defaultRange(): { from: string; to: string } {
  const today = new Date();
  const from = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000);
  return { from: isoDate(from), to: isoDate(today) };
}

interface Range {
  from: string;
  to: string;
  company: string;
}

/**
 * Organization change history over a date range, oldest first, with
 * step-by-step replay of the persisted change events (ADR-0026). Shows only
 * changes to companies the principal may see.
 */
export function OrganizationHistoryPanel({ companies }: { companies: readonly CompanySummary[] }) {
  const fromId = useId();
  const toId = useId();
  const [draft, setDraft] = useState<Range>(() => ({ ...defaultRange(), company: '' }));
  const [range, setRange] = useState<Range>(draft);
  const [page, setPage] = useState(1);
  const [step, setStep] = useState(0);
  const query = useOrganizationChanges({
    from: range.from || undefined,
    to: range.to || undefined,
    company: range.company || undefined,
    page,
    per_page: PER_PAGE,
  });

  const apply = (event: FormEvent) => {
    event.preventDefault();
    setRange(draft);
    setPage(1);
    setStep(0);
  };

  const changes = query.data?.data ?? [];
  const meta = query.data?.meta;
  const current: OrganizationChangeEvent | undefined = changes[step];
  const pageCount = meta ? Math.max(1, Math.ceil(meta.total / meta.per_page)) : 1;

  return (
    <section className={styles.panelCard} aria-label="Organization history">
      <header className={styles.panelHeader}>
        <h2 className={styles.panelTitle}>
          <History size={16} aria-hidden /> Organization history
        </h2>
        <span className={styles.graphCounts}>Recorded organization changes, oldest first</span>
      </header>
      <form className={styles.filterBar} onSubmit={apply} aria-label="Organization history range">
        <label className={styles.fieldLabel} htmlFor={fromId}>
          From
          <input
            id={fromId}
            className={styles.dateInput}
            type="date"
            value={draft.from}
            onChange={(event) => setDraft((d) => ({ ...d, from: event.target.value }))}
          />
        </label>
        <label className={styles.fieldLabel} htmlFor={toId}>
          To
          <input
            id={toId}
            className={styles.dateInput}
            type="date"
            value={draft.to}
            onChange={(event) => setDraft((d) => ({ ...d, to: event.target.value }))}
          />
        </label>
        <SelectField
          label="Company"
          value={draft.company}
          onChange={(event) => setDraft((d) => ({ ...d, company: event.target.value }))}
        >
          <option value="">All visible companies</option>
          {companies.map((company) => (
            <option key={company.key} value={company.key}>
              {company.name}
            </option>
          ))}
        </SelectField>
        <Button size="sm" type="submit">
          Show changes
        </Button>
      </form>

      {query.isPending ? (
        <LoadingState label="Loading organization history" rows={3} />
      ) : query.error ? (
        <ErrorState error={query.error} resource="Organization history" onRetry={() => void query.refetch()} compact />
      ) : changes.length === 0 ? (
        <EmptyState compact title="No organization changes recorded in this range" description="Widen the date range or clear the company filter." />
      ) : (
        <>
          <div className={styles.badgeRow}>
            <span className={styles.graphCounts}>{formatNumber(meta?.total ?? changes.length)} changes</span>
            {Object.entries(meta?.counts_by_change_type ?? {}).map(([type, count]) => (
              <Badge key={type} tone="neutral" size="sm">
                {humanize(type)}: {formatNumber(count)}
              </Badge>
            ))}
          </div>
          <div className={styles.replayControls}>
            <Button size="sm" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step <= 0}>
              <ChevronLeft size={14} aria-hidden />
              <span>Previous change</span>
            </Button>
            <Button size="sm" onClick={() => setStep((s) => Math.min(changes.length - 1, s + 1))} disabled={step >= changes.length - 1}>
              <span>Next change</span>
              <ChevronRight size={14} aria-hidden />
            </Button>
            <span className={styles.graphCounts}>
              Change {(page - 1) * PER_PAGE + step + 1} of {formatNumber(meta?.total ?? changes.length)}
            </span>
            {pageCount > 1 ? (
              <>
                <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => { setPage((p) => p - 1); setStep(0); }}>
                  Previous page
                </Button>
                <Button size="sm" variant="ghost" disabled={page >= pageCount} onClick={() => { setPage((p) => p + 1); setStep(0); }}>
                  Next page
                </Button>
              </>
            ) : null}
          </div>
          {current ? (
            <dl className={styles.factList} aria-label="Selected organization change">
              <dt>When</dt>
              <dd>{formatDateTime(current.occurred_at)}</dd>
              <dt>Change</dt>
              <dd>{humanize(current.change_type)}</dd>
              <dt>Subject</dt>
              <dd className={styles.mono}>
                {current.subject_type.split('::').pop()} {current.subject_key}
              </dd>
              <dt>Before</dt>
              <dd className={styles.mono}>{current.before ? JSON.stringify(current.before) : '—'}</dd>
              <dt>After</dt>
              <dd className={styles.mono}>{current.after ? JSON.stringify(current.after) : '—'}</dd>
              <dt>Source</dt>
              <dd>
                {current.blueprint_import_id
                  ? 'Blueprint import'
                  : current.organization_change_application_id
                    ? 'Applied organization change proposal'
                    : current.organization_change_proposal_id
                      ? 'Organization change proposal'
                      : 'Recorded change'}
              </dd>
            </dl>
          ) : null}
          <ol className={styles.traceList} aria-label="Organization changes in range">
            {changes.map((change, index) => (
              <li
                key={change.id}
                className={[styles.traceItem, index === step ? styles.traceItemCurrent : ''].filter(Boolean).join(' ')}
                aria-current={index === step ? 'step' : undefined}
              >
                <button type="button" className={styles.nodeListBtn} onClick={() => setStep(index)}>
                  <span className={styles.nodeListLabel}>
                    {humanize(change.change_type)} · {change.subject_key}
                  </span>
                  <span className={styles.nodeListMeta}>{formatDateTime(change.occurred_at)}</span>
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
