'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Compass, MessageSquare, Search, Wallet, User } from 'lucide-react';
import { useUIStore } from '@/store/ui';
import { cn } from '@/lib/utils';

interface NavTab {
  href: string;
  label: string;
  icon: typeof Compass;
  /** Match any path starting with this prefix (defaults to exact match on href). */
  matchPrefix?: string;
}

// Home is the hub (the old Home → "/" and Lenses → /lenses both ended at
// /hub for members; one tab now). Search opens the ⌘K palette: every lens,
// page and action, one tap from anywhere.
const LEFT: NavTab[] = [
  { href: '/hub', label: 'Home', icon: Compass, matchPrefix: '/hub' },
];
const RIGHT: NavTab[] = [
  { href: '/lenses/chat', label: 'Chat', icon: MessageSquare, matchPrefix: '/lenses/chat' },
  { href: '/lenses/wallet', label: 'Wallet', icon: Wallet, matchPrefix: '/lenses/wallet' },
  { href: '/profile', label: 'Profile', icon: User, matchPrefix: '/profile' },
];

const tabCls =
  'relative flex flex-1 flex-col items-center justify-center gap-0.5 h-full text-[10px] font-medium outline-none ' +
  'motion-safe:transition-colors focus-visible:text-white focus-visible:bg-white/[0.04]';

/**
 * MobileNav — fixed bottom navigation for phones (< md): Home, Search, Chat,
 * Wallet, Profile. Uses safe-area inset padding for devices with a home
 * indicator.
 */
export function MobileNav() {
  const pathname = usePathname() ?? '';
  const setCommandPaletteOpen = useUIStore((s) => s.setCommandPaletteOpen);

  const isActive = (tab: NavTab): boolean =>
    tab.matchPrefix ? pathname === tab.href || pathname.startsWith(`${tab.matchPrefix}/`) || pathname.startsWith(`${tab.matchPrefix}?`) : pathname === tab.href;

  const renderTab = (tab: NavTab) => {
    const active = isActive(tab);
    const Icon = tab.icon;
    return (
      <Link
        key={tab.href}
        href={tab.href}
        aria-current={active ? 'page' : undefined}
        className={cn(tabCls, active ? 'text-white' : 'text-zinc-500 active:text-zinc-300')}
      >
        {active && <span aria-hidden="true" className="absolute top-0 h-[2px] w-8 rounded-b-full bg-violet-400 shadow-[0_0_10px_rgba(167,139,250,0.9)]" />}
        <Icon className="h-5 w-5" strokeWidth={active ? 2.25 : 1.75} />
        <span>{tab.label}</span>
      </Link>
    );
  };

  return (
    <nav
      role="navigation"
      aria-label="Mobile navigation"
      data-testid="mobile-nav"
      className="fixed bottom-0 left-0 right-0 z-50 md:hidden border-t border-white/[0.07] bg-[#06060c]/90 backdrop-blur-xl"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div className="flex h-14 items-center justify-around">
        {LEFT.map(renderTab)}
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className={cn(tabCls, 'text-zinc-500 active:text-zinc-300')}
          aria-label="Search"
        >
          <Search className="h-5 w-5" strokeWidth={1.75} />
          <span>Search</span>
        </button>
        {RIGHT.map(renderTab)}
      </div>
    </nav>
  );
}
