import { Link, useLocation } from 'react-router';
import { formatNumber } from '../lib/format';
import styles from './TabNav.module.css';

export interface TabItem {
  label: string;
  to: string;
  count?: number;
}

/** Secondary navigation rendered as tabs; each tab is a real route. */
export function TabNav({ label, items }: { label: string; items: TabItem[] }) {
  const { pathname } = useLocation();
  return (
    <nav aria-label={label} className={styles.tabs}>
      {items.map((tab) => (
        <Link
          key={tab.to}
          to={tab.to}
          className={styles.tab}
          preventScrollReset
          aria-current={pathname === tab.to ? 'page' : undefined}
        >
          {tab.label}
          {tab.count !== undefined ? (
            <span className={styles.count}>
              {formatNumber(tab.count)}
              <span className="visually-hidden"> items</span>
            </span>
          ) : null}
        </Link>
      ))}
    </nav>
  );
}
