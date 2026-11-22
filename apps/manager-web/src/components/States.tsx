import { CircleAlert, Inbox, LockKeyhole, SearchX, WifiOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { isApiError, isUnavailableError } from '../api/client';
import { Button } from './Button';
import styles from './States.module.css';

export function LoadingState({ label = 'Loading', rows = 4 }: { label?: string; rows?: number }) {
  return (
    <div className={styles.skeletonGroup} role="status" aria-live="polite" aria-busy="true">
      <span className="visually-hidden">{label}…</span>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className={styles.skeleton} style={{ width: `${92 - ((index * 17) % 40)}%` }} aria-hidden />
      ))}
    </div>
  );
}

interface EmptyStateProps {
  title: string;
  description?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  compact?: boolean;
}

export function EmptyState({ title, description, icon, actions, compact }: EmptyStateProps) {
  return (
    <div className={[styles.state, compact ? styles.compact : ''].join(' ')}>
      <div className={styles.icon} aria-hidden>
        {icon ?? <Inbox size={20} />}
      </div>
      <p className={styles.title}>{title}</p>
      {description ? <p className={styles.description}>{description}</p> : null}
      {actions ? <div className={styles.actions}>{actions}</div> : null}
    </div>
  );
}

function describeError(error: unknown, resource: string): { title: string; description: string; icon: ReactNode } {
  if (isUnavailableError(error)) {
    return {
      title: 'Core API unavailable',
      description:
        'The AEOS Core API did not respond successfully. Check that the core-api service is running, then retry.',
      icon: <WifiOff size={20} />,
    };
  }
  if (isApiError(error, 404)) {
    return {
      title: `${resource} not found`,
      description: error.problem.detail ?? `No ${resource.toLowerCase()} exists with this key, or it is not visible to you.`,
      icon: <SearchX size={20} />,
    };
  }
  if (isApiError(error, 403)) {
    return {
      title: 'Not permitted',
      description: error.problem.detail ?? 'Your grants do not include access to this information.',
      icon: <LockKeyhole size={20} />,
    };
  }
  if (isApiError(error)) {
    return {
      title: error.problem.title,
      description: error.problem.detail ?? `The request failed with HTTP ${error.status}.`,
      icon: <CircleAlert size={20} />,
    };
  }
  return {
    title: 'Something went wrong',
    description: error instanceof Error ? error.message : 'An unexpected error occurred.',
    icon: <CircleAlert size={20} />,
  };
}

interface ErrorStateProps {
  error: unknown;
  resource?: string;
  onRetry?: () => void;
  compact?: boolean;
}

export function ErrorState({ error, resource = 'Resource', onRetry, compact }: ErrorStateProps) {
  const { title, description, icon } = describeError(error, resource);
  const retryable = !isApiError(error, 404) && !isApiError(error, 403);
  return (
    <div className={[styles.state, compact ? styles.compact : ''].join(' ')} role="alert">
      <div className={[styles.icon, styles.iconDanger].join(' ')} aria-hidden>
        {icon}
      </div>
      <p className={styles.title}>{title}</p>
      <p className={styles.description}>{description}</p>
      {onRetry && retryable ? (
        <div className={styles.actions}>
          <Button size="sm" onClick={onRetry}>
            Retry
          </Button>
        </div>
      ) : null}
    </div>
  );
}
