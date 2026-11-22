import { ArrowUpRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { formatNumber } from '../lib/format';
import styles from './Stat.module.css';

export function StatGrid({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <dl className={styles.grid} aria-label={label}>
      {children}
    </dl>
  );
}

interface StatProps {
  label: string;
  value: number;
  hint?: ReactNode;
  to?: string;
  tone?: 'default' | 'warning';
}

/** One structural count. Must be rendered inside <StatGrid>. */
export function Stat({ label, value, hint, to, tone = 'default' }: StatProps) {
  return (
    <div className={[styles.stat, tone === 'warning' ? styles.warning : ''].filter(Boolean).join(' ')}>
      <dt className={styles.label}>
        {to ? (
          <Link to={to} className={styles.link}>
            {label}
          </Link>
        ) : (
          label
        )}
        {to ? <ArrowUpRight aria-hidden size={14} className={styles.arrow} /> : null}
      </dt>
      <dd className={styles.value}>{formatNumber(value)}</dd>
      {hint ? <dd className={styles.hint}>{hint}</dd> : null}
    </div>
  );
}
