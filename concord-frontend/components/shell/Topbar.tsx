'use client';

import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Menu, MessageSquare, Search, Sparkles } from 'lucide-react';
import { useUIStore } from '@/store/ui';
import { safeGetItem } from '@/lib/safe-storage';
import { useGuest, useGuestAuth } from '@/lib/guest';
import { frameProps } from '@/lib/shell/app-frame';
import { setLensBarSlot } from '@/lib/shell/lens-bar-slot';
import { usePowerMode } from '@/hooks/usePowerMode';
import { useOnlineStatus } from '@/components/common/OfflineIndicator';
import { NotificationBell } from '@/components/social/NotificationBell';
import { DMIndicator } from '@/components/social/DMIndicator';
import { LensTitle } from './topbar/LensTitle';
import { StatusPopover } from './topbar/StatusPopover';
import { UserMenu, useShellUser } from './topbar/UserMenu';
import styles from './topbar/Topbar.module.css';
import frame from './Frame.module.css';

interface TopbarProps {
  trailing?: ReactNode;
  railTools?: HTMLElement | null;
  drawerTools?: HTMLElement | null;
}

export function Topbar({ trailing, railTools, drawerTools }: TopbarProps = {}) {
  const setCommandPaletteOpen = useUIStore((s) => s.setCommandPaletteOpen);
  const setSidebarOpen = useUIStore((s) => s.setSidebarOpen);
  const { isOnline } = useOnlineStatus();
  const { powerMode, togglePowerMode } = usePowerMode();
  const guest = useGuest();
  const { openAuth } = useGuestAuth();
  const pathname = usePathname() ?? '';
  const router = useRouter();
  const worn = frameProps(pathname);
  const base = worn.style.backgroundColor;
  // A phone paints its own status bar in this colour, so the frame runs to the top of the glass.
  useEffect(() => {
    let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) { meta = document.createElement('meta'); meta.name = 'theme-color'; document.head.append(meta); }
    meta.content = base ?? '';
  }, [base]);

  // Match Providers' client-visible session hint; don't probe /auth/me for visitors.
  const hasEntered = typeof window !== 'undefined' && !!safeGetItem(window.localStorage, 'concord_entered');
  const userData = useShellUser(!guest && hasEntered);
  const userId = userData?.user?.id || userData?.id || userData?._id;
  const account = <UserMenu powerMode={powerMode} onTogglePowerMode={togglePowerMode} />;
  const toolsHost = drawerTools ?? railTools;
  const tools = guest && railTools && !drawerTools ? null : (
    <div className={styles.tools}>
      {(!railTools || drawerTools) && <Link href="/lenses/chat" prefetch={false} data-app-navigation className={styles.control} aria-label="Ask Concord" title="Ask Concord">
        <MessageSquare size={18} aria-hidden />
      </Link>}
      {!guest && <>
        <StatusPopover key={pathname} online={isOnline} powerMode={powerMode}
          musicOnly={/^\/lenses\/studio(\/|$)/.test(pathname)} trailing={trailing} />
        <DMIndicator className={styles.messages} userId={userId} />
        {drawerTools && account}
      </>}
    </div>
  );

  return (
    <header
      role="banner"
      {...worn}
      className={`shell-dark sticky top-0 z-30 has-[[aria-expanded=true]]:z-50 h-14 lg:ml-16 ${frame.frame}`}
    >
      <div className={styles.bar}>
        {pathname.startsWith('/lenses/') && (
          <span
            aria-hidden="true"
            data-testid="lens-bar-underline"
            className="pointer-events-none absolute inset-x-0 -bottom-px h-px"
            style={{ background: 'linear-gradient(90deg, var(--inlay), color-mix(in srgb, var(--inlay) 45%, transparent) 60%, color-mix(in srgb, var(--inlay) 20%, transparent))' }}
          />
        )}
        <button
          type="button"
          className={`${styles.control} lg:hidden`}
          onClick={() => setSidebarOpen(true)}
          aria-label="Open navigation menu"
          data-app-navigation
        >
          <Menu size={20} aria-hidden />
        </button>
        <LensTitle />

        <div
          ref={setLensBarSlot}
          data-testid="lens-bar-slot"
          className="ml-4 hidden min-w-0 items-center empty:hidden md:flex"
        />

        <div className={styles.actions}>
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className={`${styles.control} ${styles.search}`}
            aria-label="Open command palette"
            data-app-navigation
            aria-keyshortcuts="Meta+k Control+k"
            title="Search or jump to… (⌘K / Ctrl+K)"
          >
            <Search size={18} aria-hidden />
            <span className="hidden lg:inline">Search apps, actions and work</span>
            <kbd className="hidden font-sans text-xs sm:inline" aria-hidden>⌘K</kbd>
          </button>
          <Link href="/lenses/conkay" prefetch={false} data-app-navigation className={`${styles.control} ${styles.ask}`} aria-label="ConKay" title="ConKay">
            <Sparkles size={18} strokeWidth={1.6} aria-hidden />
            <span className="hidden sm:inline">ConKay</span>
          </Link>
          {toolsHost ? createPortal(tools, toolsHost) : tools}
          <span className="mx-2 hidden h-5 w-px bg-white/15 sm:block" aria-hidden />

          {guest ? (
            <>
              <button className={styles.login} type="button" onClick={() => openAuth('signin')}>Log in</button>
              <button className={styles.signup} type="button" onClick={() => openAuth('signup')}>Sign up</button>
            </>
          ) : (
            <>
              <NotificationBell className={styles.notifications} userId={userId} onViewAll={() => router.push('/lenses/social?view=inbox')} />
              {!drawerTools && <div className="relative hidden md:block sm:ml-1">
                {account}
                <span
                  className={`pointer-events-none absolute bottom-1 right-0.5 h-2.5 w-2.5 rounded-full border-2 border-lattice-surface ${isOnline ? 'bg-green-400' : 'bg-zinc-400'}`}
                  title={isOnline ? 'Online' : 'Offline'}
                />
              </div>}
            </>
          )}
        </div>
      </div>
    </header>
  );
}
