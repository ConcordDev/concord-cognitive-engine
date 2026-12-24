'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home, Layers, MessageSquare, Wallet, User } from 'lucide-react';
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
}

const TABS: NavTab[] = [
  { href: '/hub', label: 'Home', icon: Home },
  { href: '/lenses/chat', label: 'Chat', icon: MessageSquare, matchPrefix: '/lenses/chat' },
  // The centre tab is the gem (rendered specially below): all lenses.
  { href: '/lenses', label: 'Apps', icon: Layers },
  { href: '/lenses/wallet', label: 'Wallet', icon: Wallet, matchPrefix: '/lenses/wallet' },
  { href: '/profile', label: 'Profile', icon: User, matchPrefix: '/profile' },
];

export function MobileNav() {
  const pathname = usePathname();
  const open = useUIStore((s) => s.sidebarOpen);
  const show = useUIStore((s) => s.setSidebarOpen);

  const isActive = (tab: NavTab): boolean => {
    if (tab.matchPrefix) {
      return pathname.startsWith(tab.matchPrefix);
    }
    return pathname === tab.href;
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
        {TABS.map((tab) => {
          const active = isActive(tab);
          const Icon = tab.icon;

          if (tab.href === '/lenses') {
            return (
              <button
                key={tab.href}
                onClick={() => show(true)}
                aria-haspopup="dialog"
                aria-expanded={open}
                data-testid="mobile-nav-gem"
                className="flex flex-1 flex-col items-center text-[10px]"
              >
                <span className={styles.gem} aria-hidden="true" />
                Apps
              </button>
            );
          }

          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? 'page' : undefined}
              className="relative flex flex-col items-center justify-center flex-1 h-full gap-0.5 text-[10px] font-medium transition-colors"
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
