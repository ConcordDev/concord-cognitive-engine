'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { History, Home, LayoutGrid, MessageCircle, Plus, Settings } from 'lucide-react';
import { LensIdentityMark } from '@/components/hub/LensIdentityCard';
import { lensIdFromPath, recordLensVisit } from '@/lib/recent-lenses';
import { appName, resolveApps, useAppDirectory } from '@/lib/shell/app-directory';
import { parentApp } from '@/lib/shell/shelf';
import { useDeskSync } from '@/lib/shell/desk';
import { useGuest } from '@/lib/guest';
import { safeGetItem } from '@/lib/safe-storage';
import { useUIStore } from '@/store/ui';
import { frameProps } from '@/lib/shell/app-frame';
import styles from './Rail.module.css';
import frame from './Frame.module.css';

export function Rail() {
  const pathname = usePathname();
  const here = lensIdFromPath(pathname);
  const hereApp = here ? parentApp(here)?.id : undefined;
  const onHome = pathname === '/hub' || pathname === '/';
  const open = useUIStore((s) => s.sidebarOpen);
  const show = useUIStore((s) => s.setSidebarOpen);
  const pins = useUIStore((s) => s.pinnedApps);
  const apps = useAppDirectory();
  useEffect(() => { if (here) recordLensVisit(here); }, [here]);
  const guest = useGuest();
  useDeskSync(!guest && typeof window !== 'undefined' && !!safeGetItem(window.localStorage, 'concord_entered'));

  return (
    <nav aria-label="Concord" data-testid="rail" data-app-navigation
      {...(onHome ? {} : frameProps(pathname))}
      className={`shell-dark fixed inset-y-0 left-0 z-50 hidden w-16 flex-col lg:flex ${onHome ? 'bg-[#080b11]' : `${frame.frame} ${frame.upright}`}`}>
      <Link href="/hub" aria-label="Concord home" className={styles.brand} />
      <div className={styles.spine} data-home={onHome}>
        <Link href="/hub" data-testid="rail-anchor-home" aria-current={onHome ? 'page' : undefined}>
          <Home /><span>Home</span>
        </Link>
        <button aria-haspopup="dialog" aria-expanded={open} onClick={() => show(true)}>
          <LayoutGrid /><span>Apps</span>
        </button>
        <Link href="/lenses/chat" data-testid="rail-anchor-chat" aria-current={here === 'chat' ? 'page' : undefined}>
          <MessageCircle /><span>Chat</span>
        </Link>
        <div className={styles.pins}>
          {resolveApps(pins ?? [], apps).map((app) => (
            <Link key={app.id} href={app.path} title={appName(app)} aria-label={appName(app)}
              aria-current={hereApp === app.id ? 'page' : undefined} prefetch={false}>
              <LensIdentityMark lens={app} size={34} />
            </Link>
          ))}
          <button aria-label="Edit pinned apps" title="Edit pinned apps" onClick={() => show(true, 'pins')}>
            <Plus />
          </button>
        </div>
        <button onClick={() => show(true, 'recent')}><History /><span>Recent</span></button>
        <Link href="/settings" aria-current={pathname === '/settings' ? 'page' : undefined}>
          <Settings /><span>Settings</span>
        </Link>
      </div>
    </nav>
  );
}

export default Rail;
