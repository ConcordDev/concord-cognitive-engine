'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home, Layers, MessageSquare, Wallet, User } from 'lucide-react';
import { cn } from '@/lib/utils';

interface NavTab {
  href: string;
  label: string;
  icon: typeof Home;
  /** Match any path starting with this prefix (defaults to exact match on href). */
  matchPrefix?: string;
}

const TABS: NavTab[] = [
  { href: '/', label: 'Home', icon: Home },
  { href: '/lenses/chat', label: 'Chat', icon: MessageSquare, matchPrefix: '/lenses/chat' },
  // The centre tab is the gem (rendered specially below): all lenses.
  { href: '/lenses', label: 'Lenses', icon: Layers, matchPrefix: '/lenses' },
  { href: '/lenses/wallet', label: 'Wallet', icon: Wallet, matchPrefix: '/lenses/wallet' },
  { href: '/profile', label: 'Profile', icon: User, matchPrefix: '/profile' },
];

/**
 * MobileNav — Fixed bottom navigation bar for viewports < 768px (md breakpoint).
 *
 * Renders 5 tabs (Home, Chat, Lenses, Wallet, Profile). The centre tab is
 * the Concord gem, raised out of the bar (concept D, 2026-12-10); the active
 * tab gets the gem's violet→teal bar. Highlights the active route. Uses safe-area inset padding for devices
 * with a home indicator (iPhone X+, etc.).
 */
export function MobileNav() {
  const pathname = usePathname();

  const isActive = (tab: NavTab): boolean => {
    if (tab.matchPrefix) {
      // For the root Lenses tab, only match exact /lenses (not /lenses/chat etc.)
      if (tab.href === '/lenses') {
        return pathname === '/lenses' || pathname === '/lenses/all';
      }
      return pathname.startsWith(tab.matchPrefix);
    }
    return pathname === tab.href;
  };

  return (
    <nav
      role="navigation"
      aria-label="Mobile navigation"
      className="shell-dark fixed bottom-0 left-0 right-0 z-50 md:hidden border-t border-white/[0.07] bg-[rgba(12,9,28,0.9)] backdrop-blur-xl"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      {/* Facet highlight along the bar's top edge. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-violet-300/40 to-transparent" />
      <div className="flex items-center justify-around h-14">
        {TABS.map((tab) => {
          const active = isActive(tab);
          const Icon = tab.icon;

          if (tab.href === '/lenses') {
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-label="All lenses"
                aria-current={active ? 'page' : undefined}
                data-testid="mobile-nav-gem"
                className="flex flex-1 justify-center"
              >
                <span
                  className={cn(
                    '-mt-6 flex h-14 w-14 items-center justify-center rounded-full border bg-[radial-gradient(circle_at_50%_40%,#2a1f55,#120d28)] shadow-[0_10px_30px_-8px_rgba(124,58,237,0.6)] transition-colors',
                    active ? 'border-teal-300/60' : 'border-violet-300/40',
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/logo-cosmic.svg" alt="" aria-hidden="true" width={34} height={34} />
                </span>
              </Link>
            );
          }

          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'relative flex flex-col items-center justify-center flex-1 h-full gap-0.5 text-[10px] font-medium transition-colors',
                active
                  ? 'text-stone-50'
                  : 'text-stone-400 active:text-stone-200',
              )}
            >
              {active && (
                <span aria-hidden="true" className="absolute top-0 h-[2px] w-8 rounded-full bg-gradient-to-r from-violet-400 to-teal-300" />
              )}
              <Icon
                className={cn(
                  'w-5 h-5 transition-colors',
                  active ? 'text-violet-200' : 'text-stone-400',
                )}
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
