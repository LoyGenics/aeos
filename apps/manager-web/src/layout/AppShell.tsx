import { useCallback, useEffect, useRef, useState } from 'react';
import { Outlet, ScrollRestoration, useLocation } from 'react-router';
import type { SessionResponse } from '../api/types';
import { CommandPalette } from '../features/search/CommandPalette';
import styles from './AppShell.module.css';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';

export function AppShell({ session }: { session: SessionResponse }) {
  const location = useLocation();
  const isFullBleed = location.pathname === '/world';
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLDivElement>(null);

  const restoreFocusOnClose = useRef(false);

  /** Dismissal (Escape, backdrop) returns focus to the menu button; navigation does not. */
  const closeDrawer = useCallback(() => {
    restoreFocusOnClose.current = true;
    setDrawerOpen(false);
  }, []);

  // Global shortcut: Cmd/Ctrl+K opens search from anywhere.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setDrawerOpen(false);
        setPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Mobile drawer: move focus in, close on Escape, lock page scroll.
  useEffect(() => {
    if (!drawerOpen) return;
    const menuButton = menuButtonRef.current;
    sidebarRef.current?.querySelector<HTMLElement>('a[href], button')?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeDrawer();
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
      if (restoreFocusOnClose.current) {
        restoreFocusOnClose.current = false;
        menuButton?.focus();
      }
    };
  }, [drawerOpen, closeDrawer]);

  return (
    <div className={styles.shell}>
      <a className={styles.skipLink} href="#main-content">
        Skip to main content
      </a>
      <div
        id="app-sidebar"
        ref={sidebarRef}
        className={[styles.sidebar, drawerOpen ? styles.sidebarOpen : ''].join(' ')}
      >
        <Sidebar session={session} onNavigate={() => setDrawerOpen(false)} />
      </div>
      {drawerOpen ? (
        <button type="button" className={styles.backdrop} aria-label="Close navigation" onClick={closeDrawer} />
      ) : null}
      <div className={styles.main} inert={drawerOpen}>
        <Topbar
          drawerOpen={drawerOpen}
          onOpenDrawer={() => setDrawerOpen(true)}
          onOpenSearch={() => setPaletteOpen(true)}
          menuButtonRef={menuButtonRef}
        />
        <main id="main-content" className={isFullBleed ? styles.contentFullBleed : styles.content} tabIndex={-1}>
          <Outlet />
        </main>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      {/* New pages start at the top; back/forward restores the previous position. */}
      <ScrollRestoration />
    </div>
  );
}
