'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Bell, Home, Layers, MessageSquare, Search, Sparkles, Wallet, User } from 'lucide-react';
import { useUIStore } from '@/store/ui';
import { frameProps } from '@/lib/shell/app-frame';
import styles from './Rail.module.css';
import frame from './Frame.module.css';

interface NavTab {
  href: string;
  label: string;
  icon: typeof Home;
  /** Match any path starting with this prefix (defaults to exact match on href). */
  matchPrefix?: string;
  action?: 'search' | 'account' | 'apps';
}

const TABS: NavTab[] = [
  { href: '/hub', label: 'Home', icon: Home },
  { href: '/lenses/chat', label: 'Chat', icon: MessageSquare, matchPrefix: '/lenses/chat' },
  // The centre tab is the gem (rendered specially below): all lenses.
  { href: '/lenses', label: 'Apps', icon: Layers, action: 'apps' },
  { href: '/lenses/wallet', label: 'Wallet', icon: Wallet, matchPrefix: '/lenses/wallet' },
  { href: '/profile', label: 'Profile', icon: User, matchPrefix: '/profile' },
];

const MEMBER_TABS: NavTab[] = [
  TABS[0],
  { href: 'search', label: 'Search', icon: Search, action: 'search' },
  { href: '/lenses/conkay', label: 'ConKay', icon: Sparkles, matchPrefix: '/lenses/conkay' },
  { href: '/lenses/social?view=inbox', label: 'Activity', icon: Bell },
  { href: '/profile', label: 'Me', icon: User, action: 'account' },
];

export function MobileNav({ member = false }: { member?: boolean } = {}) {
  const pathname = usePathname();
  const open = useUIStore((s) => s.sidebarOpen);
  const show = useUIStore((s) => s.setSidebarOpen);
  const view = useUIStore((s) => s.sidebarView);
  const search = useUIStore((s) => s.setCommandPaletteOpen);
  const searching = useUIStore((s) => s.commandPaletteOpen);

  const isActive = (tab: NavTab): boolean => {
    if (tab.matchPrefix) {
      return pathname.startsWith(tab.matchPrefix);
    }
    return pathname === tab.href.split('?')[0];
  };

  return (
    <nav
      role="navigation"
      aria-label="Mobile navigation"
      data-app-navigation
      {...frameProps(pathname)}
      className={`shell-dark fixed bottom-0 left-0 right-0 z-50 md:hidden ${frame.frame} ${frame.sill}`}
    >
      <div className={styles.mobile}>
        {(member ? MEMBER_TABS : TABS).map((tab) => {
          const active = isActive(tab);
          const Icon = tab.icon;

          if (tab.action) {
            const apps = tab.action === 'apps';
            const palette = tab.action === 'search';
            return (
              <button
                key={tab.href}
                onClick={() => palette ? search(true) : show(true, apps ? 'apps' : 'more')}
                aria-haspopup="dialog"
                aria-expanded={palette ? searching : open && (apps || view === 'more')}
                data-testid={apps ? 'mobile-nav-gem' : undefined}
                className="flex h-full flex-1 flex-col items-center justify-center gap-0.5 text-[11px]"
              >
                {apps ? <span className={styles.gem} aria-hidden="true" /> : <Icon size={20} aria-hidden />}
                {tab.label}
              </button>
            );
          }

          return (
            <Link
              key={tab.href}
              href={tab.href}
              prefetch={false}
              aria-current={active ? 'page' : undefined}
              className="relative flex flex-col items-center justify-center flex-1 h-full gap-0.5 text-[11px] font-medium transition-colors"
            >
              {active && (
                <span aria-hidden="true" className="absolute top-0 h-[2px] w-8 rounded-full bg-[var(--inlay)]" />
              )}
              <Icon
                className="w-5 h-5 transition-colors"
                strokeWidth={active ? 2.25 : 1.75}
              />
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
