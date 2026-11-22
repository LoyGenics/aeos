import { ChevronsUpDown, LogOut } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useSignOut } from '../api/queries';
import type { Grant, SessionResponse } from '../api/types';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Avatar } from '../components/Identity';
import { ThemeSwitcher } from '../components/ThemeSwitcher';
import styles from './UserMenu.module.css';

const grantRoleLabel: Record<Grant['role'], string> = {
  enterprise_admin: 'Enterprise admin',
  company_manager: 'Company manager',
  viewer: 'Viewer',
  auditor: 'Auditor',
};

export function grantLabel(grant: Grant): string {
  const role = grantRoleLabel[grant.role];
  return grant.scope_type === 'enterprise' ? role : `${role} · ${grant.scope_key}`;
}

export function UserMenu({ session }: { session: SessionResponse }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverId = useId();
  const signOut = useSignOut();
  const { principal, grants } = session;
  const primaryGrant = grants[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div className={styles.root} ref={rootRef}>
      {open ? (
        <div id={popoverId} className={styles.popover} role="group" aria-label="Account">
          <div className={styles.section}>
            <span className={styles.sectionLabel}>Signed in as</span>
            <span className={styles.email}>{principal.email ?? principal.display_name}</span>
          </div>
          {grants.length > 0 ? (
            <div className={styles.section}>
              <span className={styles.sectionLabel}>Access</span>
              <div className={styles.grants}>
                {grants.map((grant) => (
                  <Badge key={`${grant.role}-${grant.scope_type}-${grant.scope_key}`} tone="outline">
                    {grantLabel(grant)}
                  </Badge>
                ))}
              </div>
            </div>
          ) : null}
          <ThemeSwitcher />
          {signOut.isError ? (
            <p className={styles.error} role="alert">
              Sign-out failed. Try again.
            </p>
          ) : null}
          <Button block onClick={() => signOut.mutate()} disabled={signOut.isPending}>
            <LogOut aria-hidden size={16} />
            {signOut.isPending ? 'Signing out…' : 'Sign out'}
          </Button>
        </div>
      ) : null}
      <button
        ref={triggerRef}
        type="button"
        className={styles.trigger}
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Avatar name={principal.display_name} />
        <span className={styles.who}>
          <span className={styles.name}>{principal.display_name}</span>
          <span className={styles.role}>{primaryGrant ? grantLabel(primaryGrant) : 'No grants'}</span>
        </span>
        <ChevronsUpDown aria-hidden size={16} className={styles.chevron} />
        <span className="visually-hidden">Account menu</span>
      </button>
    </div>
  );
}
