import { useId } from 'react';
import { Link, useLocation } from 'react-router';
import { useActionItems } from '../api/actionItems';
import type { SessionResponse } from '../api/types';
import { NAV_GROUPS, type NavGroup } from './nav';
import styles from './Sidebar.module.css';
import { UserMenu } from './UserMenu';

interface SidebarProps {
  session: SessionResponse;
  onNavigate?: () => void;
}

export function Sidebar({ session, onNavigate }: SidebarProps) {
  return (
    <div className={styles.sidebar}>
      <Link to="/" className={styles.brand} onClick={onNavigate}>
        <span className={styles.mark} aria-hidden>
          <svg viewBox="0 0 32 32" width="18" height="18">
            <path
              d="M9 23 16 8l7 15M11.8 17.5h8.4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <span className={styles.brandText}>
          <span className={styles.brandName}>AEOS</span>
          <span className={styles.brandSub}>Human Manager · {session.enterprise.name}</span>
        </span>
      </Link>
      <nav aria-label="Primary" className={styles.nav}>
        {NAV_GROUPS.map((group) => (
          <SidebarGroup key={group.label} group={group} onNavigate={onNavigate} />
        ))}
      </nav>
      <div className={styles.footer}>
        <UserMenu session={session} />
      </div>
    </div>
  );
}

function SidebarGroup({ group, onNavigate }: { group: NavGroup; onNavigate?: () => void }) {
  const labelId = useId();
  const { pathname, search } = useLocation();
  return (
    <div>
      <p id={labelId} className={styles.groupLabel}>
        {group.label}
      </p>
      <ul role="list" className={styles.list} aria-labelledby={labelId}>
        {group.items.map((item) => {
          const Icon = item.icon;
          if (item.status === 'available') {
            const current = item.match(pathname, search);
            return (
              <li key={item.id}>
                <Link
                  to={item.to}
                  className={[styles.item, styles.link].join(' ')}
                  aria-current={current ? 'page' : undefined}
                  onClick={onNavigate}
                >
                  <Icon aria-hidden size={17} className={styles.icon} />
                  <span className={styles.label}>{item.label}</span>
                  {item.count === 'actionItems' ? <ActionItemsCount /> : null}
                </Link>
              </li>
            );
          }
          return (
            <li key={item.id}>
              <div
                className={[styles.item, styles.planned].join(' ')}
                aria-disabled="true"
                title={item.note}
                data-testid={`nav-planned-${item.id}`}
              >
                <Icon aria-hidden size={17} className={styles.icon} />
                <span className={styles.label}>{item.label}</span>
                <span className={styles.plannedTag} aria-hidden>
                  Planned
                </span>
                <span className="visually-hidden">— {item.note}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Pending human actions this person may perform. Nothing is shown while the
 * count is loading, unavailable or zero; the page itself reports errors.
 */
function ActionItemsCount() {
  const items = useActionItems();
  const eligible = items.data?.meta.eligible ?? 0;
  if (eligible === 0) return null;
  return (
    <span className={styles.count} data-testid="nav-count-needs-you">
      <span aria-hidden>{eligible > 99 ? '99+' : eligible}</span>
      <span className="visually-hidden">, {eligible} pending {eligible === 1 ? 'action' : 'actions'} you can take</span>
    </span>
  );
}
