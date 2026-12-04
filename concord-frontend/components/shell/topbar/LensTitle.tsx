'use client';

import { usePathname } from 'next/navigation';
import { getLensById } from '@/lib/lens-registry';
import { LensIdentityMark } from '@/components/hub/LensIdentityCard';

/** Non-lens routes whose first path segment doesn't read well title-cased. */
const ROUTE_TITLES: Record<string, string> = {
  hub: 'Hub',
  dtu: 'DTU',
};

/**
 * The page title in the Topbar, derived from the URL. It used to read the
 * UI store's `activeLens`, which lenses set on mount but nothing clears — so
 * /hub (or any non-lens page) kept showing the last lens visited.
 * A lens shows its identity mark (artwork / atmosphere) beside its name.
 */
export function LensTitle() {
  const pathname = usePathname() ?? '';
  const segments = pathname.split('/').filter(Boolean);
  const slug = segments[0] === 'lenses' ? segments[1] : undefined;

  const lensEntry = slug ? getLensById(slug) : null;
  const first = segments[0];
  const displayName =
    lensEntry?.name ||
    (slug ? slug.charAt(0).toUpperCase() + slug.slice(1) : null) ||
    (first ? ROUTE_TITLES[first] ?? first.charAt(0).toUpperCase() + first.slice(1).replace(/-/g, ' ') : 'Hub');

  return (
    <div className="flex min-w-0 items-center gap-2.5">
      {lensEntry && <LensIdentityMark lens={lensEntry} size={26} />}
      <h1 className="truncate text-[15px] font-semibold tracking-[-0.01em] text-white lg:text-base max-w-[150px] sm:max-w-none">
        {displayName}
      </h1>
    </div>
  );
}
