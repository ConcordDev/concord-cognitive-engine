'use client';

import { usePathname } from 'next/navigation';
import { getLensById } from '@/lib/lens-registry';
import { lensIdentity } from '@/lib/shell/lens-identity';
import { LensIdentityMark } from '@/components/hub/LensIdentityCard';
import styles from './Topbar.module.css';

/** Non-lens routes whose first path segment doesn't read well title-cased. */
const ROUTE_TITLES: Record<string, string> = {
  hub: 'Concord',
  dtu: 'DTU',
};

/**
 * The page title in the Topbar, derived from the URL. It used to read the
 * UI store's `activeLens`, which lenses set on mount but nothing clears — so
 * /hub (or any non-lens page) kept showing the last lens visited.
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
    (first ? ROUTE_TITLES[first] ?? first.charAt(0).toUpperCase() + first.slice(1).replace(/-/g, ' ') : 'Dashboard');

  const { color, family } = lensIdentity(pathname);

  return (
    <div className="flex min-w-0 items-center gap-1.5 sm:gap-2.5" data-testid="lens-title">
      {lensEntry && (
        <span
          data-testid="lens-title-chip"
          className={`${styles.lensMark} shrink-0 rounded-lg`}
          // The lens's artwork (or generated atmosphere), ringed in its accent.
          style={{ boxShadow: `0 0 0 1px color-mix(in srgb, ${color} 45%, transparent), 0 0 14px -4px ${color}` }}
        >
          <LensIdentityMark lens={lensEntry} size={28} className="rounded-lg" />
        </span>
      )}
      <div className="flex min-w-0 items-baseline gap-2">
        <h1
          className={`truncate tracking-tight ${first === 'hub' ? 'text-base font-normal sm:text-xl' : 'text-sm font-medium sm:text-lg'}`}
          title={displayName}
        >
          {displayName}
        </h1>
        {family && (
          <span className="hidden font-mono text-[10px] uppercase tracking-[0.22em] text-stone-400 lg:inline">
            {family}
          </span>
        )}
      </div>
    </div>
  );
}
