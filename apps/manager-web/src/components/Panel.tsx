import { useId, type ReactNode } from 'react';
import styles from './Panel.module.css';

interface PanelProps {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Remove body padding (tables, lists that draw their own rows). */
  flush?: boolean;
  headingLevel?: 2 | 3;
  className?: string;
  children: ReactNode;
}

export function Panel({ title, description, actions, flush, headingLevel = 2, className, children }: PanelProps) {
  const id = useId();
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section className={[styles.panel, className].filter(Boolean).join(' ')} aria-labelledby={title ? id : undefined}>
      {title ? (
        <header className={styles.header}>
          <div className={styles.headerText}>
            <Heading id={id} className={styles.title}>
              {title}
            </Heading>
            {description ? <p className={styles.description}>{description}</p> : null}
          </div>
          {actions ? <div className={styles.actions}>{actions}</div> : null}
        </header>
      ) : null}
      <div className={flush ? styles.flush : styles.body}>{children}</div>
    </section>
  );
}
