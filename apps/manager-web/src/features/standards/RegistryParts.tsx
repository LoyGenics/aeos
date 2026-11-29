import type { RegistryVersion } from '../../api/types';
import { KeyText } from '../../components/Identity';
import { formatDate } from '../../lib/format';
import styles from './Registry.module.css';
import { describeAppliesWhen, shortDigest } from './registryFormat';

/** `applies_when` as readable, labelled conditions. */
export function AppliesWhen({ value, emptyLabel }: { value: Record<string, unknown>; emptyLabel: string }) {
  const conditions = describeAppliesWhen(value);
  return (
    <div>
      <h4 className={styles.sectionTitle}>Applies when</h4>
      {conditions.length === 0 ? (
        <p className={styles.always}>{emptyLabel}</p>
      ) : (
        <dl className={styles.conditions}>
          {conditions.map((condition) => (
            <div key={condition.label} className={styles.condition}>
              <dt>{condition.label}</dt>
              <dd>
                <ul role="list" className={styles.chips}>
                  {condition.values.map((value) => (
                    <li
                      key={value}
                      className={[styles.chip, condition.label === 'Technologies' ? styles.chipMono : ''].join(' ')}
                    >
                      {value}
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/** Immutable released versions, newest first. */
export function VersionHistory({ versions, current }: { versions: RegistryVersion[]; current: string }) {
  if (versions.length === 0) return <p className={styles.muted}>No released versions recorded.</p>;
  return (
    <details className={styles.history}>
      <summary>
        Version history ({versions.length} {versions.length === 1 ? 'release' : 'releases'})
      </summary>
      <div className={styles.historyWrap}>
      <table className={styles.historyTable}>
        <thead>
          <tr>
            <th scope="col">Version</th>
            <th scope="col">Status</th>
            <th scope="col">Released</th>
            <th scope="col">Digest</th>
          </tr>
        </thead>
        <tbody>
          {versions.map((entry) => (
            <tr key={`${entry.version}-${entry.digest}`}>
              <td>
                {entry.version}
                {entry.version === current ? ' (current)' : ''}
              </td>
              <td>{entry.status}</td>
              <td>{formatDate(entry.released_at)}</td>
              <td title={entry.digest}>
                <KeyText>{shortDigest(entry.digest)}</KeyText>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </details>
  );
}
