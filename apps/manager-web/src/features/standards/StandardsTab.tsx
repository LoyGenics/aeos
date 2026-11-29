import { ExternalLink, ShieldCheck, ShieldQuestion, TriangleAlert } from 'lucide-react';
import { useEffect, useId } from 'react';
import { useLocation, useSearchParams } from 'react-router';
import { useRegistryStandards } from '../../api/queries';
import type { RegistryStandard, StandardKind, StandardStatus } from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import fieldStyles from '../../components/Field.module.css';
import { KeyText } from '../../components/Identity';
import { Panel } from '../../components/Panel';
import { SearchField } from '../../components/SearchField';
import { SelectField } from '../../components/SelectField';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { formatDate, formatNumber } from '../../lib/format';
import { standardAnchor } from '../../lib/routes';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { useDebouncedSearchParam, useSearchParamSetter } from '../../lib/useSearchParamState';
import styles from './Registry.module.css';
import { AppliesWhen, VersionHistory } from './RegistryParts';
import { groupByKind, isExternalLocation, standardKindMeta, standardStatusMeta } from './registryFormat';

const KINDS = ['policy', 'rule'] as const;
const STATUSES = ['enforced', 'documented', 'proposed'] as const;

function pick<T extends string>(value: string | null, allowed: readonly T[]): T | undefined {
  return allowed.find((option) => option === value);
}

export function StandardsTab() {
  useDocumentTitle('Standards');
  const [searchParams] = useSearchParams();
  const search = useDebouncedSearchParam('q');
  const setParams = useSearchParamSetter();
  const kind = pick<StandardKind>(searchParams.get('kind'), KINDS);
  const status = pick<StandardStatus>(searchParams.get('status'), STATUSES);
  const domain = searchParams.get('domain') || undefined;
  const filtered = Boolean(kind || status || domain || search.committed);

  const all = useRegistryStandards();
  const standards = useRegistryStandards({ kind, status, domain, q: search.committed || undefined });
  const domains = [...new Set((all.data ?? []).map((standard) => standard.domain))].sort();

  const { hash } = useLocation();
  const prefix = `#${standardAnchor('')}`;
  const focusKey = hash.startsWith(prefix) ? decodeURIComponent(hash.slice(prefix.length)) : null;
  const rows = standards.data ?? [];
  const focusMissing = Boolean(focusKey && standards.data && !rows.some((standard) => standard.key === focusKey));

  useEffect(() => {
    if (!focusKey || !standards.data) return;
    const card = document.getElementById(standardAnchor(focusKey));
    if (!card) return;
    card.scrollIntoView({ block: 'start' });
    card.focus({ preventScroll: true });
  }, [focusKey, standards.data]);

  return (
    <Panel flush>
      <StatusLegend />
      <div className={fieldStyles.toolbar} role="search">
        <SearchField
          className={fieldStyles.grow}
          label="Search standards"
          placeholder="ID, name or description"
          value={search.draft}
          onChange={(event) => search.onChange(event.target.value)}
        />
        <SelectField
          className={fieldStyles.fixed}
          label="Kind"
          value={kind ?? ''}
          onChange={(event) => setParams({ kind: event.target.value || null })}
        >
          <option value="">All kinds</option>
          {KINDS.map((value) => (
            <option key={value} value={value}>
              {standardKindMeta[value].label}
            </option>
          ))}
        </SelectField>
        <SelectField
          className={fieldStyles.fixed}
          label="Verification"
          value={status ?? ''}
          onChange={(event) => setParams({ status: event.target.value || null })}
        >
          <option value="">All statuses</option>
          {STATUSES.map((value) => (
            <option key={value} value={value}>
              {standardStatusMeta[value].label}
            </option>
          ))}
        </SelectField>
        <SelectField
          className={fieldStyles.fixed}
          label="Domain"
          value={domain ?? ''}
          onChange={(event) => setParams({ domain: event.target.value || null })}
        >
          <option value="">All domains</option>
          {domain && !domains.includes(domain) ? <option value={domain}>{domain}</option> : null}
          {domains.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </SelectField>
        {filtered ? (
          <Button
            variant="ghost"
            onClick={() => {
              search.onChange('');
              setParams({ kind: null, status: null, domain: null, q: null });
            }}
          >
            Clear filters
          </Button>
        ) : null}
      </div>
      {standards.isPending ? (
        <LoadingState label="Loading standards" rows={8} />
      ) : standards.isError ? (
        <ErrorState error={standards.error} onRetry={() => void standards.refetch()} />
      ) : (
        <>
          <p className={styles.resultsNote} aria-live="polite">
            {filtered && all.data
              ? `Showing ${formatNumber(rows.length)} of ${formatNumber(all.data.length)} standards`
              : `${formatNumber(rows.length)} standards`}
          </p>
          {focusMissing ? (
            <p className={styles.resultsNote} role="note">
              {focusKey} is not among the standards shown. It may be filtered out or not in the current registry.
            </p>
          ) : null}
          {rows.length === 0 ? (
            <EmptyState
              icon={<ShieldQuestion size={20} />}
              title={filtered ? 'No standards match these filters' : 'No standards in the registry'}
              description={filtered ? 'Try another kind, status, domain or search.' : undefined}
            />
          ) : (
            <div className={styles.groups} style={{ padding: '0 var(--space-5) var(--space-5)' }}>
              {groupByKind(rows).map((group) => (
                <StandardGroup key={group.kind} kind={group.kind} items={group.items} focusKey={focusKey} />
              ))}
            </div>
          )}
        </>
      )}
    </Panel>
  );
}

function StatusLegend() {
  return (
    <dl className={styles.legend} aria-label="Verification status legend">
      {STATUSES.map((value) => (
        <div key={value} className={styles.legendItem}>
          <dt>
            <Badge tone={standardStatusMeta[value].tone}>{standardStatusMeta[value].label}</Badge>
          </dt>
          <dd>{standardStatusMeta[value].meaning}</dd>
        </div>
      ))}
    </dl>
  );
}

function StandardGroup({
  kind,
  items,
  focusKey,
}: {
  kind: StandardKind;
  items: RegistryStandard[];
  focusKey: string | null;
}) {
  const headingId = useId();
  const meta = standardKindMeta[kind];
  return (
    <section aria-labelledby={headingId}>
      <div className={styles.groupHeader}>
        <h2 id={headingId} className={styles.groupTitle}>
          {meta.plural}
        </h2>
        <span className={styles.groupCount}>{formatNumber(items.length)}</span>
        <span className={styles.groupMeaning}>{meta.meaning}</span>
      </div>
      <ul role="list" className={styles.cards}>
        {items.map((standard) => (
          <li key={standard.key}>
            <StandardCard standard={standard} focused={standard.key === focusKey} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function StandardCard({ standard, focused }: { standard: RegistryStandard; focused: boolean }) {
  const titleId = useId();
  const status = standardStatusMeta[standard.status];
  return (
    <article
      id={standardAnchor(standard.key)}
      tabIndex={-1}
      className={[styles.card, focused ? styles.highlight : ''].join(' ')}
      aria-labelledby={titleId}
      aria-current={focused ? 'true' : undefined}
    >
      <header className={styles.cardHeader}>
        <div className={styles.cardIds}>
          <KeyText>{standard.key}</KeyText>
          <Badge tone="accent">{standardKindMeta[standard.kind].label}</Badge>
          <Badge tone={status.tone} title={status.meaning}>
            {status.label}
          </Badge>
          {standard.deprecated ? <Badge tone="warning">Deprecated</Badge> : null}
          {standard.retired ? <Badge tone="warning">Retired</Badge> : null}
          <span className={styles.cardVersion}>v{standard.version}</span>
        </div>
        <h3 id={titleId} className={styles.cardTitle}>
          {standard.name}
        </h3>
        <p className={styles.cardDescription}>{standard.description}</p>
        <dl className={styles.meta}>
          <div>
            <dt>Domain</dt>
            <dd>{standard.domain}</dd>
          </div>
          <div>
            <dt>Owner</dt>
            <dd>
              <KeyText>{standard.owner}</KeyText>
            </dd>
          </div>
        </dl>
      </header>

      <AppliesWhen value={standard.applies_when} emptyLabel="Always — no conditions, applies to all work." />

      <div>
        <h4 className={styles.sectionTitle}>Guidance</h4>
        {standard.guidance.length > 0 ? (
          <ul className={styles.bullets}>
            {standard.guidance.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : (
          <p className={styles.muted}>No guidance recorded.</p>
        )}
      </div>

      <div className={styles.split}>
        <QualityChecks standard={standard} />
        <Sources standard={standard} />
      </div>

      <VersionHistory versions={standard.versions} current={standard.version} />
    </article>
  );
}

const statusNote: Record<StandardStatus, string> = {
  enforced: 'Enforced: the checks below run in CI.',
  documented: 'Documented: guidance only — compliance is not checked automatically.',
  proposed: 'Proposed: not yet adopted, so nothing is enforced.',
};

function QualityChecks({ standard }: { standard: RegistryStandard }) {
  return (
    <div>
      <h4 className={styles.sectionTitle}>Quality checks</h4>
      <p className={styles.statusNote}>{statusNote[standard.status]}</p>
      {standard.quality_checks.length === 0 ? (
        <p className={styles.muted}>No automated check is defined.</p>
      ) : (
        <ul role="list" className={styles.list}>
          {standard.quality_checks.map((check) => (
            <li key={`${check.command}-${check.tool ?? ''}`} className={styles.listItem}>
              <code className={styles.code}>{check.command}</code>
              <span className={styles.listLine}>
                {check.tool ? <span className={styles.muted}>{check.tool}</span> : null}
                {check.runs_in_ci ? (
                  <Badge tone="success" size="sm">
                    Runs in CI
                  </Badge>
                ) : (
                  <Badge tone="outline" size="sm">
                    Not run in CI
                  </Badge>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {standard.status === 'enforced' && !standard.quality_checks.some((check) => check.runs_in_ci) ? (
        <p className={[styles.note, styles.noteDanger].join(' ')} role="note">
          <TriangleAlert aria-hidden size={14} />
          Marked enforced, but no listed check runs in CI.
        </p>
      ) : null}
    </div>
  );
}

function Sources({ standard }: { standard: RegistryStandard }) {
  return (
    <div>
      <h4 className={styles.sectionTitle}>Sources</h4>
      {standard.sources.length === 0 ? (
        <p className={styles.muted}>No sources recorded.</p>
      ) : (
        <ul role="list" className={styles.list}>
          {standard.sources.map((source) => (
            <li key={`${source.title}-${source.location}`} className={styles.listItem}>
              <span className={styles.sourceTitle}>
                {isExternalLocation(source.location) ? (
                  <a href={source.location} target="_blank" rel="noreferrer noopener">
                    {source.title}
                    <ExternalLink aria-hidden size={12} style={{ display: 'inline', marginLeft: 4 }} />
                    <span className="visually-hidden"> (opens in a new tab)</span>
                  </a>
                ) : (
                  source.title
                )}
                {source.version ? <span className={styles.muted}> · v{source.version}</span> : null}
              </span>
              {!isExternalLocation(source.location) ? <code className={styles.code}>{source.location}</code> : null}
              {source.reviewed ? (
                <span className={styles.reviewed}>
                  <ShieldCheck aria-hidden size={13} />
                  Reviewed{source.reviewed_at ? ` ${formatDate(source.reviewed_at)}` : ''}
                </span>
              ) : (
                <span className={styles.unreviewed}>
                  <ShieldQuestion aria-hidden size={13} />
                  Not yet reviewed
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
