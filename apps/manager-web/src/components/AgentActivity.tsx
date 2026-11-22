import { CircleDashed } from 'lucide-react';
import type { ActivitySnapshot } from '../api/types';
import { activityStateLabel, formatDateTime } from '../lib/format';
import styles from './AgentActivity.module.css';

/**
 * Honest execution state. Milestone 1 has no execution backend, so this is a
 * static, neutral label — never animated, never colored as "live".
 */
export function ActivityLabel({ activity }: { activity: ActivitySnapshot }) {
  return (
    <span className={styles.inline}>
      <span className={styles.marker} aria-hidden />
      {activityStateLabel[activity.state]}
    </span>
  );
}

export function ActivityBlock({ activity }: { activity: ActivitySnapshot }) {
  const none = activity.state === 'no_activity_recorded';
  return (
    <div className={styles.block}>
      <div className={styles.statement}>
        <CircleDashed aria-hidden size={18} className={styles.statementIcon} />
        <div>
          <p className={styles.statementTitle}>{activityStateLabel[activity.state]}</p>
          <p className={styles.statementBody}>
            {none
              ? 'No execution backend is connected yet, so AEOS has no verified runs for this agent. No status, token usage or cost is shown because none has been measured.'
              : 'Reported by the execution backend.'}
          </p>
        </div>
      </div>
      <dl className={styles.facts}>
        <div className={styles.fact}>
          <dt>Last verified activity</dt>
          <dd className={activity.last_verified_activity_at ? undefined : styles.unset}>
            {activity.last_verified_activity_at ? formatDateTime(activity.last_verified_activity_at) : 'None recorded'}
          </dd>
        </div>
        <div className={styles.fact}>
          <dt>Execution backend</dt>
          <dd className={activity.execution_backend ? undefined : styles.unset}>
            {activity.execution_backend ?? 'Not connected'}
          </dd>
        </div>
        <div className={styles.fact}>
          <dt>Model</dt>
          <dd className={activity.model ? undefined : styles.unset}>{activity.model ?? 'Not assigned'}</dd>
        </div>
      </dl>
    </div>
  );
}
