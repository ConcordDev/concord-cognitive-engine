'use client';

/**
 * RailAccount — the sidebar's footer.
 *
 * Members: notifications, theme, sessions, help and the account menu (menus
 * open beside the rail, placement="side"); expanded, the account shows who is
 * signed in. Guests: Log in / Sign up plus theme and help — never member-only
 * controls they can't use. Search lives at the top of the sidebar.
 */

import { useQuery } from '@tanstack/react-query';
import { HelpCircle, LogIn, PanelRight } from 'lucide-react';
import { api } from '@/lib/api/client';
import { safeGetItem } from '@/lib/safe-storage';
import { usePowerMode } from '@/hooks/usePowerMode';
import { useOnlineStatus } from '@/components/common/OfflineIndicator';
import { NotificationBell } from '@/components/social/NotificationBell';
import { ThemeToggle } from '@/components/common/ThemeToggle';
import { useGuest, useGuestAuth } from '@/lib/guest';
import { UserMenu } from './topbar/UserMenu';
import { cn } from '@/lib/utils';

/** AppShell listens for this and toggles the session sidebar. */
export const TOGGLE_SESSIONS_EVENT = 'concord:toggle-sessions';

const railBtn =
  'flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 outline-none motion-safe:transition-colors ' +
  'hover:bg-white/[0.06] hover:text-zinc-100 focus-visible:ring-2 focus-visible:ring-violet-400/70';

export function RailAccount({ expanded }: { expanded: boolean }) {
  const guest = useGuest();
  const { openAuth } = useGuestAuth();
  const { powerMode, togglePowerMode } = usePowerMode();
  const { isOnline } = useOnlineStatus();
  const hasEntered = typeof window !== 'undefined' && !!safeGetItem(window.localStorage, 'concord_entered');
  // Same query key as the Topbar, so the two share one cached /auth/me.
  const { data: userData } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => api.get('/api/auth/me').then((r) => r.data).catch(() => null),
    enabled: hasEntered && !guest,
    staleTime: 60000,
    retry: false,
  });
  const userId = userData?.user?.id || userData?.id || userData?._id;
  const username: string | undefined = userData?.user?.username || userData?.username;

  const help = (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event('concord:open-help'))}
      className={railBtn}
      title="Help & feedback"
      aria-label="Help and feedback"
    >
      <HelpCircle className="h-4 w-4" />
    </button>
  );

  if (guest) {
    return (
      <div data-testid="rail-account" className={cn('flex gap-1.5', expanded ? 'flex-col' : 'flex-col items-center')}>
        {expanded ? (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => openAuth('signin')}
              className="h-9 flex-1 rounded-xl border border-white/10 text-[13px] text-zinc-200 outline-none hover:bg-white/[0.06] focus-visible:ring-2 focus-visible:ring-violet-400/70"
            >
              Log in
            </button>
            <button
              type="button"
              onClick={() => openAuth('signup')}
              className="h-9 flex-1 rounded-xl bg-white text-[13px] font-semibold text-black outline-none hover:bg-zinc-200 focus-visible:ring-2 focus-visible:ring-violet-400/70"
            >
              Sign up
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => openAuth('signin')} className={railBtn} title="Log in or sign up" aria-label="Log in or sign up">
            <LogIn className="h-4 w-4" />
          </button>
        )}
        <div className={cn('flex items-center gap-1', expanded ? 'flex-row' : 'flex-col')}>
          <ThemeToggle />
          {help}
        </div>
      </div>
    );
  }

  const avatar = (
    <div className="relative">
      <UserMenu powerMode={powerMode} onTogglePowerMode={togglePowerMode} placement="side" />
      <span
        className={`pointer-events-none absolute bottom-1 right-1 h-2.5 w-2.5 rounded-full border-2 border-[#06060c] ${isOnline ? 'bg-emerald-400' : 'bg-zinc-500'}`}
        title={isOnline ? 'Online' : 'Offline — changes saved locally'}
      />
    </div>
  );

  const tools = (
    <>
      <NotificationBell userId={userId} placement="side" />
      <ThemeToggle />
      <button
        type="button"
        onClick={() => window.dispatchEvent(new Event(TOGGLE_SESSIONS_EVENT))}
        className={railBtn}
        title="Sessions (Ctrl+Shift+S)"
        aria-label="Open sessions"
      >
        <PanelRight className="h-4 w-4" />
      </button>
      {help}
    </>
  );

  if (!expanded) {
    return (
      <div data-testid="rail-account" className="flex flex-col items-center gap-1">
        {tools}
        <div className="mt-1">{avatar}</div>
      </div>
    );
  }

  return (
    <div data-testid="rail-account" className="flex flex-col gap-2">
      <div className="flex flex-row items-center justify-between gap-1">{tools}</div>
      <div className="flex items-center gap-2 rounded-xl bg-white/[0.03] pr-2 ring-1 ring-inset ring-white/[0.06]">
        {avatar}
        <span className="min-w-0 flex-1 truncate text-[13px] text-zinc-300">{username || 'Your account'}</span>
      </div>
    </div>
  );
}

export default RailAccount;
