import { CircleDashed, Route } from 'lucide-react';
import { useId } from 'react';
import { Link } from 'react-router';
import { useRegistryGoldenPaths, useRegistryStandards } from '../../api/queries';
import type { RegistryGoldenPath, RegistryStandard } from '../../api/types';
import { Badge } from '../../components/Badge';
import { KeyText } from '../../components/Identity';
import { Panel } from '../../components/Panel';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { paths } from '../../lib/routes';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import styles from './Registry.module.css';
import { VersionHistory } from './RegistryParts';
import { formatCommand, goldenPathStatusMeta, standardStatusMeta } from './registryFormat';

const GOLDEN_PATH_STATUSES: RegistryGoldenPath['status'][] = ['candidate', 'verified', 'deprecated'];

export function GoldenPathsTab() {
  useDocumentTitle('Golden paths');
  const goldenPaths = useRegistryGoldenPaths();
  // Unfiltered standards (shared cache with the Standards tab) to name linked ids.
  const standards = useRegistryStandards();
  const byKey = new Map((standards.data ?? []).map((standard) => [standard.key, standard]));

  return (
    <Panel flush>
      <dl className={styles.legend} aria-label="Golden path status legend">
        {GOLDEN_PATH_STATUSES.map((value) => (
          <div key={value} className={styles.legendItem}>
            <dt>
              <Badge tone={goldenPathStatusMeta[value].tone}>{goldenPathStatusMeta[value].label}</Badge>
            </dt>
            <dd>{goldenPathStatusMeta[value].meaning}</dd>
          </div>
        ))}
      </dl>
      {goldenPaths.isPending ? (
        <LoadingState label="Loading golden paths" rows={6} />
      ) : goldenPaths.isError ? (
        <ErrorState error={goldenPaths.error} onRetry={() => void goldenPaths.refetch()} />
      ) : goldenPaths.data.length === 0 ? (
        <EmptyState icon={<Route size={20} />} title="No golden paths in the registry" />
      ) : (
        <ul role="list" className={styles.cards} style={{ padding: 'var(--space-5)' }}>
          {goldenPaths.data.map((goldenPath) => (
            <li key={goldenPath.key}>
              <GoldenPathCard goldenPath={goldenPath} standards={byKey} standardsLoaded={Boolean(standards.data)} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function GoldenPathCard({
  goldenPath,
  standards,
  standardsLoaded,
}: {
  goldenPath: RegistryGoldenPath;
  standards: Map<string, RegistryStandard>;
  standardsLoaded: boolean;
}) {
  const titleId = useId();
  const status = goldenPathStatusMeta[goldenPath.status];
  return (
    <article className={styles.card} aria-labelledby={titleId}>
      <header className={styles.cardHeader}>
        <div className={styles.cardIds}>
          <KeyText>{goldenPath.key}</KeyText>
          <Badge tone={status.tone} title={status.meaning}>
            {status.label}
          </Badge>
          {goldenPath.retired ? <Badge tone="warning">Retired</Badge> : null}
          <span className={styles.cardVersion}>v{goldenPath.version}</span>
        </div>
        <h3 id={titleId} className={styles.cardTitle}>
          {goldenPath.title}
        </h3>
        <p className={styles.cardDescription}>{goldenPath.description}</p>
        <dl className={styles.meta}>
          <div>
            <dt>Project type</dt>
            <dd>{goldenPath.project_type}</dd>
          </div>
        </dl>
        {goldenPath.status === 'candidate' ? (
          <p className={styles.note} role="note">
            <CircleDashed aria-hidden size={14} />
            Candidate: this golden path has not been verified end to end yet.
          </p>
        ) : null}
      </header>

      <div className={styles.split}>
        <div>
          <h4 className={styles.sectionTitle}>Pinned technologies</h4>
          {goldenPath.technologies.length === 0 ? (
            <p className={styles.muted}>None pinned.</p>
          ) : (
            <ul role="list" className={styles.chips}>
              {goldenPath.technologies.map((technology) => (
                <li key={technology.name} className={[styles.chip, styles.chipMono].join(' ')}>
                  {technology.name} {technology.version}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h4 className={styles.sectionTitle}>Guaranteed standards</h4>
          {goldenPath.standards.length === 0 ? (
            <p className={styles.muted}>No standards listed.</p>
          ) : (
            <ul role="list" className={styles.standardLinks} aria-label={`Standards guaranteed by ${goldenPath.title}`}>
              {goldenPath.standards.map((key) => {
                const standard = standards.get(key);
                return (
                  <li key={key} className={styles.standardLink}>
                    <Link to={paths.standard(key)}>
                      <KeyText>{key}</KeyText>
                    </Link>
                    {standard ? (
                      <>
                        <span>{standard.name}</span>
                        <Badge tone={standardStatusMeta[standard.status].tone} size="sm">
                          {standardStatusMeta[standard.status].label}
                        </Badge>
                      </>
                    ) : standardsLoaded ? (
                      <span className={styles.muted}>Not in the current registry</span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <div>
        <h4 className={styles.sectionTitle}>Verification commands</h4>
        {goldenPath.verification.length === 0 ? (
          <p className={styles.muted}>No verification commands listed.</p>
        ) : (
          <ol className={styles.steps}>
            {goldenPath.verification.map((step) => (
              <li key={`${step.description}-${step.command.join(' ')}`}>
                {step.description}
                <pre className={styles.pre}>
                  <code>{formatCommand(step.command, step.env)}</code>
                </pre>
              </li>
            ))}
          </ol>
        )}
      </div>

      <VersionHistory versions={goldenPath.versions} current={goldenPath.version} />
    </article>
  );
}
