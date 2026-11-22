import { Menu, Search } from 'lucide-react';
import type { Ref } from 'react';
import { Link } from 'react-router';
import { useEnterprise } from '../api/queries';
import { Button } from '../components/Button';
import { blueprintStatusLabel } from '../features/overview/blueprint';
import styles from './Topbar.module.css';

export function isApplePlatform(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
}

interface TopbarProps {
  drawerOpen: boolean;
  onOpenDrawer: () => void;
  onOpenSearch: () => void;
  menuButtonRef: Ref<HTMLButtonElement>;
}

export function Topbar({ drawerOpen, onOpenDrawer, onOpenSearch, menuButtonRef }: TopbarProps) {
  const shortcut = isApplePlatform() ? '⌘K' : 'Ctrl K';
  return (
    <header className={styles.topbar}>
      <Button
        ref={menuButtonRef}
        variant="ghost"
        iconOnly
        className={styles.menuButton}
        aria-label="Open navigation"
        aria-expanded={drawerOpen}
        aria-controls="app-sidebar"
        onClick={onOpenDrawer}
      >
        <Menu aria-hidden size={20} />
      </Button>
      <button
        type="button"
        className={styles.search}
        onClick={onOpenSearch}
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K"
      >
        <Search aria-hidden size={16} />
        <span className={styles.searchLabel}>Search companies, units, agents, roles…</span>
        <kbd className={styles.kbd}>{shortcut}</kbd>
      </button>
      <span className={styles.spacer} />
      <BlueprintProvenance />
    </header>
  );
}

/** Always-visible reminder of where the organization data comes from. */
function BlueprintProvenance() {
  const { data } = useEnterprise();
  const blueprint = data?.blueprint;
  if (!blueprint) return null;
  const label = blueprintStatusLabel[blueprint.status];
  return (
    <Link
      to="/"
      className={[styles.provenance, blueprint.status === 'derived' ? styles.derived : ''].join(' ')}
      title={`Organization data comes from blueprint ${blueprint.key} ${blueprint.version} (${label.toLowerCase()}).`}
    >
      <span className={styles.provenanceDot} aria-hidden />
      Blueprint {blueprint.version} · {label}
    </Link>
  );
}
