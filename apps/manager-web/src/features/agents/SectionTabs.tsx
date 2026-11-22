import { Link, useLocation } from 'react-router';
import { paths } from '../../lib/routes';
import styles from './SectionTabs.module.css';

const TABS = [
  { label: 'Agents', to: paths.agents() },
  { label: 'Roles', to: paths.roles() },
  { label: 'Capabilities', to: paths.capabilities() },
];

/** Secondary navigation inside "Agents & Skills". */
export function SectionTabs() {
  const { pathname } = useLocation();
  return (
    <nav aria-label="Agents & Skills" className={styles.tabs}>
      {TABS.map((tab) => (
        <Link key={tab.to} to={tab.to} className={styles.tab} aria-current={pathname === tab.to ? 'page' : undefined}>
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
