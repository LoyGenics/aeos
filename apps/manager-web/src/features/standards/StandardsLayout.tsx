import { Outlet } from 'react-router';
import { useRegistrySummary } from '../../api/queries';
import type { RegistrySummary } from '../../api/types';
import { CopyButton } from '../../components/CopyButton';
import { KeyText } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { Stat, StatGrid } from '../../components/Stat';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { TabNav } from '../../components/TabNav';
import { formatDateTime, formatNumber } from '../../lib/format';
import { paths } from '../../lib/routes';
import styles from './Registry.module.css';
import { shortDigest } from './registryFormat';

export function StandardsLayout() {
  const summary = useRegistrySummary();
  const counts = summary.data?.counts;
  return (
    <>
      <PageHeader
        eyebrow="Standards & Compliance"
        title="Standards registry"
        description="Engineering standards, agent skills and golden paths from the AEOS standards registry, as imported into the control plane."
      />
      <div className={styles.summaryPanel}>
        {summary.isPending ? (
          <Panel title="Registry snapshot">
            <LoadingState label="Loading registry summary" rows={3} />
          </Panel>
        ) : summary.isError ? (
          <Panel title="Registry snapshot">
            <ErrorState error={summary.error} compact onRetry={() => void summary.refetch()} />
          </Panel>
        ) : (
          <RegistrySummaryPanel summary={summary.data} />
        )}
      </div>
      <TabNav
        label="Standards registry"
        items={[
          { label: 'Standards', to: paths.standards(), count: counts?.standards },
          { label: 'Skills', to: paths.skills(), count: counts?.skills },
          { label: 'Golden paths', to: paths.goldenPaths(), count: counts?.golden_paths },
        ]}
      />
      <Outlet />
    </>
  );
}

function RegistrySummaryPanel({ summary }: { summary: RegistrySummary }) {
  const { counts } = summary;
  if (!summary.registry_version) {
    return (
      <Panel title="Registry snapshot">
        <EmptyState
          compact
          title="No registry imported yet"
          description="The control plane has not imported a standards registry snapshot, so there is nothing to show."
        />
      </Panel>
    );
  }
  return (
    <Panel
      title="Registry snapshot"
      description={`The latest imported snapshot: ${formatNumber(counts.standards)} active standards, ${formatNumber(counts.skills)} skills and ${formatNumber(counts.golden_paths)} golden paths.`}
    >
      <dl className={styles.summaryMeta}>
        <div>
          <dt>Registry version</dt>
          <dd className={styles.version}>{summary.registry_version}</dd>
        </div>
        <div>
          <dt>Digest</dt>
          <dd>
            {summary.digest ? (
              <>
                <span title={summary.digest}>
                  <KeyText>{shortDigest(summary.digest)}</KeyText>
                </span>
                <CopyButton value={summary.digest} label="Copy full registry digest" />
              </>
            ) : (
              <span className={styles.muted}>Not recorded</span>
            )}
          </dd>
        </div>
        <div>
          <dt>Imported</dt>
          <dd>
            {formatDateTime(summary.imported_at)}
            <span className={styles.sub}>
              {[
                summary.imported_by ? `by ${summary.imported_by}` : null,
                summary.outcome === 'applied' ? 'changes applied' : summary.outcome === 'unchanged' ? 'no changes' : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </dd>
        </div>
      </dl>
      <StatGrid label="Registry counts">
        <Stat
          label="Policies"
          value={counts.policies}
          hint="Mandatory whenever they apply"
          to={paths.standardsFiltered({ kind: 'policy' })}
        />
        <Stat
          label="Rules"
          value={counts.rules}
          hint="Conventions for a context"
          to={paths.standardsFiltered({ kind: 'rule' })}
        />
        <Stat
          label="Enforced"
          value={counts.enforced}
          hint="Automated check runs in CI"
          to={paths.standardsFiltered({ status: 'enforced' })}
        />
        <Stat
          label="Documented"
          value={counts.documented}
          hint="Guidance only, not checked"
          to={paths.standardsFiltered({ status: 'documented' })}
        />
        <Stat
          label="Proposed"
          value={counts.proposed}
          hint="Not yet adopted"
          to={paths.standardsFiltered({ status: 'proposed' })}
        />
        <Stat label="Skills" value={counts.skills} to={paths.skills()} />
        <Stat label="Golden paths" value={counts.golden_paths} to={paths.goldenPaths()} />
      </StatGrid>
    </Panel>
  );
}
