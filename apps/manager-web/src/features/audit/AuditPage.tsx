import { FileClock, ScrollText } from 'lucide-react';
import { useAuditEvents, useBlueprintImports } from '../../api/queries';
import type { AuditEvent, BlueprintImport } from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { KeyText } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatDateTime, formatNumber, shortHash } from '../../lib/format';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { blueprintStatusLabel } from '../overview/blueprint';
import styles from './AuditPage.module.css';

const actorTypeLabel: Record<AuditEvent['actor']['type'], string> = {
  human: 'Human',
  ai: 'AI',
  service: 'Service',
  system: 'System',
};

export function AuditPage() {
  useDocumentTitle('Audit & Security');
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Audit & Security"
        title="Audit trail"
        description="Organization blueprint imports and the append-only audit log recorded by the Core API."
      />
      <BlueprintImportsPanel />
      <AuditLogPanel />
    </div>
  );
}

function BlueprintImportsPanel() {
  const imports = useBlueprintImports();
  return (
    <Panel title="Blueprint imports" description="Every import attempt, newest first." flush>
      {imports.isPending ? (
        <LoadingState label="Loading blueprint imports" />
      ) : imports.isError ? (
        <ErrorState error={imports.error} compact onRetry={() => void imports.refetch()} />
      ) : imports.data.length === 0 ? (
        <EmptyState compact icon={<FileClock size={20} />} title="No imports recorded" />
      ) : (
        <div className={tableStyles.wrap}>
          <table className={[tableStyles.table, tableStyles.stack].join(' ')}>
            <thead>
              <tr>
                <th scope="col">Imported</th>
                <th scope="col">Blueprint</th>
                <th scope="col">Status</th>
                <th scope="col">Outcome</th>
                <th scope="col">Changes</th>
                <th scope="col">Source</th>
                <th scope="col">By</th>
              </tr>
            </thead>
            <tbody>
              {imports.data.map((item) => (
                <ImportRow key={item.id} item={item} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function ImportRow({ item }: { item: BlueprintImport }) {
  const stats = Object.entries(item.stats);
  return (
    <tr>
      <td data-label="Imported" className={tableStyles.nowrap}>
        {formatDateTime(item.imported_at)}
      </td>
      <td data-label="Blueprint">
        <KeyText>{item.blueprint_key}</KeyText>
        <span className={tableStyles.secondary}>v{item.version}</span>
      </td>
      <td data-label="Status">
        <Badge tone={item.status === 'canonical' ? 'success' : 'warning'}>{blueprintStatusLabel[item.status]}</Badge>
      </td>
      <td data-label="Outcome">
        <Badge tone={item.outcome === 'applied' ? 'accent' : 'neutral'}>
          {item.outcome === 'applied' ? 'Applied' : 'Unchanged'}
        </Badge>
      </td>
      <td data-label="Changes">
        {stats.length === 0 ? (
          <span className={tableStyles.muted}>—</span>
        ) : (
          <span className={styles.stats}>
            {stats.map(([key, value]) => (
              <span key={key} className={styles.stat}>
                {key.replaceAll('_', ' ')} <strong>{formatNumber(value)}</strong>
              </span>
            ))}
          </span>
        )}
      </td>
      <td data-label="Source" title={item.source_sha256}>
        <KeyText>{`${shortHash(item.source_sha256)}…`}</KeyText>
      </td>
      <td data-label="By">{item.imported_by ?? <span className={tableStyles.muted}>Unknown</span>}</td>
    </tr>
  );
}

function AuditLogPanel() {
  const events = useAuditEvents();
  const rows = events.data?.pages.flat() ?? [];
  return (
    <Panel title="Audit log" description="Append-only record of changes, newest first." flush>
      {events.isPending ? (
        <LoadingState label="Loading audit log" rows={6} />
      ) : events.isError ? (
        <ErrorState error={events.error} resource="Audit log" compact onRetry={() => void events.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState compact icon={<ScrollText size={20} />} title="No audit events yet" />
      ) : (
        <>
          <div className={tableStyles.wrap}>
            <table className={[tableStyles.table, tableStyles.stack].join(' ')}>
              <thead>
                <tr>
                  <th scope="col">Occurred</th>
                  <th scope="col">Action</th>
                  <th scope="col">Actor</th>
                  <th scope="col">Subject</th>
                  <th scope="col">Details</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((event) => (
                  <AuditRow key={event.id} event={event} />
                ))}
              </tbody>
            </table>
          </div>
          <div className={styles.more}>
            {events.hasNextPage ? (
              <Button size="sm" onClick={() => void events.fetchNextPage()} disabled={events.isFetchingNextPage}>
                {events.isFetchingNextPage ? 'Loading…' : 'Load older events'}
              </Button>
            ) : (
              <span className={styles.end}>Beginning of the audit log</span>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}

function AuditRow({ event }: { event: AuditEvent }) {
  const hasData = Object.keys(event.data).length > 0;
  return (
    <tr>
      <td data-label="Occurred" className={tableStyles.nowrap}>
        {formatDateTime(event.occurred_at)}
      </td>
      <td data-label="Action">
        <span className={styles.action}>{event.action}</span>
        {event.correlation_id ? (
          <span className={tableStyles.secondary} title="Correlation ID">
            <KeyText>{event.correlation_id}</KeyText>
          </span>
        ) : null}
      </td>
      <td data-label="Actor">
        {event.actor.display_name}
        <span className={tableStyles.secondary}>{actorTypeLabel[event.actor.type]}</span>
      </td>
      <td data-label="Subject">
        {event.subject_key ? <KeyText>{event.subject_key}</KeyText> : <span className={tableStyles.muted}>—</span>}
        {event.subject_type ? <span className={tableStyles.secondary}>{event.subject_type}</span> : null}
      </td>
      <td data-label="Details">
        {hasData ? (
          <details className={styles.data}>
            <summary>View data</summary>
            <pre>{JSON.stringify(event.data, null, 2)}</pre>
          </details>
        ) : (
          <span className={tableStyles.muted}>—</span>
        )}
      </td>
    </tr>
  );
}
