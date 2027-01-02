'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowLeft, ArrowRight, Check, ChevronRight, Pin, Plus, Search, X } from 'lucide-react';
import { LensIdentityMark } from '@/components/hub/LensIdentityCard';
import { DESTINATIONS } from '@/lib/destinations';
import { useGuest } from '@/lib/guest';
import { useRecentLenses, lensIdFromPath } from '@/lib/recent-lenses';
import { appName, resolveApps, searchApps, useAppDirectory } from '@/lib/shell/app-directory';
import { SHELF_CATEGORIES } from '@/lib/shell/shelf';
import { useUIStore, type LayoutSlice } from '@/store/ui';
import styles from './Rail.module.css';

type View = LayoutSlice['sidebarView'] | 'all';
const titles = { ...SHELF_CATEGORIES, destinations: 'Destinations', apps: 'Apps', pins: 'Edit pins', recent: 'Recently opened', all: 'All apps', more: 'Account and data' };

export function AppDrawer({ children }: { children: ReactNode }) {
  const open = useUIStore((s) => s.sidebarOpen);
  const palette = useUIStore((s) => s.commandPaletteOpen);
  const setOpen = useUIStore((s) => s.setSidebarOpen);
  const initial = useUIStore((s) => s.sidebarView);
  const pathname = usePathname();
  useEffect(() => { setOpen(false); }, [pathname, setOpen]);
  useEffect(() => { if (palette) setOpen(false); }, [palette, setOpen]);
  return open ? <DrawerContent initial={initial}>{children}</DrawerContent> : null;
}

function DrawerContent({ initial, children }: { initial: View; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [view, setView] = useState(initial);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const pathname = usePathname();
  const apps = useAppDirectory();
  const guest = useGuest();
  const pins = useUIStore((s) => s.pinnedApps);
  const toggle = useUIStore((s) => s.toggleAppPin);
  const setOpen = useUIStore((s) => s.setSidebarOpen);
  const pinned = resolveApps(pins, apps);
  const here = lensIdFromPath(pathname);
  const recent = resolveApps(useRecentLenses().filter((id) => id !== here), apps);
  const searching = !!query.trim();
  const matches = searching ? searchApps(apps, query) : view === 'recent' ? recent
    : view === 'destinations' ? resolveApps(DESTINATIONS.map(({ id }) => id), apps)
    : view in SHELF_CATEGORIES ? apps.filter((app) => app.shelf?.category === view)
    : [...apps].sort((a, b) => a.name.localeCompare(b.name));

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  function navigate(next: View) {
    setQuery('');
    setGroup('');
    setView(next);
    if (dialog.current) dialog.current.scrollTop = 0;
    dialog.current?.querySelector<HTMLElement>('#drawer-title')?.focus();
  }

  return (
    <dialog ref={dialog} className={`shell-dark ${styles.drawer}`} aria-labelledby="drawer-title" data-app-navigation
      onCancel={() => setOpen(false)}
      onClick={(event) => {
        if (event.target === event.currentTarget || (event.target instanceof Element && event.target.closest('a'))) setOpen(false);
      }}>
      <div className={styles.panel}>
        <div className={styles.heading}>
          {view !== 'apps' && <button onClick={() => navigate('apps')} aria-label="Back to apps"><ArrowLeft /></button>}
          <h2 id="drawer-title" tabIndex={-1}>{titles[view]}</h2>
          <button onClick={() => setOpen(false)} aria-label="Close app drawer"><X /></button>
        </div>
        {view === 'more' ? children : (
          <>
            <div className={styles.search}>
              <Search />
              <input ref={search} value={query} onChange={(e) => setQuery(e.target.value)}
                placeholder={view in SHELF_CATEGORIES ? 'Search all apps' : 'Find an app or tool'} aria-label="Find an app or tool"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searching && matches.length && !e.nativeEvent.isComposing) {
                    dialog.current?.querySelector<HTMLElement>('[data-match]')?.click();
                  } else if (e.key === 'Escape' && query) {
                    e.preventDefault();
                    setQuery('');
                  }
                }} />
              {query && <button aria-label="Clear search" onClick={() => { setQuery(''); search.current?.focus(); }}><X /></button>}
            </div>
            {!searching && (view === 'apps' || view === 'pins') && (
              <>
                <div className={styles.label}>{guest ? 'Pinned on this device' : 'Pinned'}
                  <button onClick={() => navigate(view === 'pins' ? 'apps' : 'pins')}>{view === 'pins' ? 'Done' : 'Edit'}</button>
                </div>
                <div className={styles.shelf}>
                  {pinned.map((app) => view === 'pins' ? (
                    <button key={app.id} onClick={() => toggle(app.id)} aria-label={`Unpin ${appName(app)}`}>
                      <LensIdentityMark lens={app} size={44} />{appName(app)}<X />
                    </button>
                  ) : (
                    <Link key={app.id} href={app.path} prefetch={false}>
                      <LensIdentityMark lens={app} size={44} />{appName(app)}
                    </Link>
                  ))}
                  {view === 'apps' && <button onClick={() => navigate('pins')}><Plus />Pin app</button>}
                </div>
              </>
            )}
            {view === 'apps' && !searching ? (
              <>
                {recent.length > 0 && (
                  <>
                    <div className={styles.label}>Recently opened<button onClick={() => navigate('recent')}>View all</button></div>
                    <div className={styles.recent}>
                      {recent.slice(0, 2).map((app) => (
                        <Link key={app.id} href={app.path} prefetch={false}>
                          <LensIdentityMark lens={app} size={32} /><span>{appName(app)}{app.page && <small>{app.page}</small>}</span>
                        </Link>
                      ))}
                    </div>
                  </>
                )}
                <h3 className={styles.label}>Browse by purpose</h3>
                {Object.entries(SHELF_CATEGORIES).map(([id, label]) => {
                  const inside = apps.filter((app) => app.shelf?.category === id);
                  return inside.length > 0 && (
                    <div key={id}>
                      <button className={styles.group} aria-expanded={group === id}
                        onClick={() => setGroup(group === id ? '' : id)}>
                        {label}<small>{inside.slice(0, 3).map(appName).join(', ')}</small><ChevronRight />
                      </button>
                      {group === id && inside.map((app) => (
                        <Link className={styles.tile} key={app.id} href={app.path} prefetch={false}
                          aria-current={pathname === app.path ? 'page' : undefined}>
                          <LensIdentityMark lens={app} size={32} /><span>{appName(app)}<small>{app.description}</small></span>
                        </Link>
                      ))}
                    </div>
                  );
                })}
                <button className={styles.all} onClick={() => navigate('all')}>All apps <ArrowRight /></button>
                <button className={styles.more} onClick={() => navigate('destinations')}>Destinations</button>
                <button className={styles.more} onClick={() => navigate('more')}>Account and data</button>
                <button className={styles.more} onClick={() => { setOpen(false); window.dispatchEvent(new Event('concord:open-help')); }}>Help &amp; feedback</button>
              </>
            ) : (
              <div className={styles.results}>
                {matches.length === 0 && <p role="status">{searching ? 'No app matches. Try another word.' : 'Apps you open will appear here.'}</p>}
                {matches.map((app) => {
                  const saved = pinned.some((pin) => pin.id === app.id);
                  const name = `${saved ? 'Unpin' : 'Pin'} ${appName(app)}`;
                  return (
                    <div key={app.id}>
                      <Link data-match href={app.path} prefetch={false} aria-current={pathname === app.path ? 'page' : undefined}>
                        <LensIdentityMark lens={app} size={34} /><span>{appName(app)}{app.page ? <small>{app.page}</small> : !searching && view in SHELF_CATEGORIES && <small>{app.description}</small>}</span>
                      </Link>
                      <button title={name} aria-label={name} aria-pressed={saved} onClick={() => toggle(app.id)}>
                        {saved ? <Check /> : <Pin />}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
