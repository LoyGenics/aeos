import { CircleAlert } from 'lucide-react';
import { isApiError } from '../../api/client';
import styles from './ExperiencePage.module.css';

/** Shows a server refusal verbatim: problem title, HTTP status, detail and every problem code. */
export function LessonProblemAlert({ error, label }: { error: unknown; label: string }) {
  if (!error) return null;
  if (isApiError(error)) {
    const fieldErrors = error.problem.errors ? Object.entries(error.problem.errors) : [];
    return (
      <div className={styles.problemAlert} role="alert" aria-label={label}>
        <CircleAlert aria-hidden size={16} />
        <div>
          <p className={styles.problemTitle}>
            {error.problem.title} (HTTP {error.status})
          </p>
          {error.problem.detail ? <p className={styles.problemDetail}>{error.problem.detail}</p> : null}
          {fieldErrors.length > 0 ? (
            <ul className={styles.problemList}>
              {fieldErrors.map(([field, messages]) => (
                <li key={field}>
                  <strong>{field}:</strong> {messages.join('; ')}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <div className={styles.problemAlert} role="alert" aria-label={label}>
      <CircleAlert aria-hidden size={16} />
      <div>
        <p className={styles.problemTitle}>Operation failed</p>
        <p className={styles.problemDetail}>{error instanceof Error ? error.message : 'An unexpected error occurred.'}</p>
      </div>
    </div>
  );
}
