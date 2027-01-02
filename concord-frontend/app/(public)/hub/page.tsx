'use client';

/**
 * /hub is Home. The explorer has its own URL so Home and Back both
 * leave it, even when a search is active.
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { getLensById } from '@/lib/lens-registry';
import { SHELF_CATEGORIES } from '@/lib/shell/shelf';
import { cn } from '@/lib/utils';
import {
  Search, X, Grid3X3, LayoutGrid,
} from 'lucide-react';
import { SessionRail } from '@/components/lens/SessionRail';
import { useRouter } from 'next/navigation';
import { CalmHub } from '@/components/hub/CalmHub';
import { StartHere } from '@/components/hub/StartHere';
import { useUIStore } from '@/store/ui';
import { useGuest } from '@/lib/guest';
import { CosmicShell } from '@/components/hub/CosmicShell';
import { LensIdentityCard } from '@/components/hub/LensIdentityCard';
import { STARTER_GROUPS } from '@/lib/starter-apps';
import { searchApps, useAppDirectory } from '@/lib/shell/app-directory';

const GRID = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3';

export default function LensHubPage() {
  const router = useRouter();
  const starting = useUIStore((s) => s.startHereOpen);
  const setStarting = useUIStore((s) => s.setStartHereOpen);
  // A link from an app crosses Next root layouts and loses the in-memory store.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('view') !== 'start') return;
    url.searchParams.delete('view');
    window.history.replaceState(window.history.state, '', url);
    setStarting(true);
  }, [setStarting]);
  // /hub is a static public shell: reading the query with
  // useSearchParams would bail this page out of prerendering, so the
  // explore view is read from the URL after mount instead. The
  // prerendered copy is the calm hub; ?view=explore swaps in on load
  // and on back/forward navigation.
  const [exploreOverride, setExploreOverride] = useState<boolean | null>(null);
  const urlExplore = useSyncExternalStore(
    (onStoreChange) => {
      const read = () => {
        setExploreOverride(null);
        onStoreChange();
      };
      window.addEventListener('popstate', read);
      return () => window.removeEventListener('popstate', read);
    },
    () => new URLSearchParams(window.location.search).get('view') === 'explore',
    () => false,
  );
  const explore = exploreOverride ?? urlExplore;
  const setExplore = setExploreOverride;
  return (
    <CosmicShell>
      {starting && <StartHere onClose={() => setStarting(false)} />}
      {explore ? (
        <AppExplorer onExit={() => setExplore(false)} />
      ) : (
        <CalmHub
          onExplore={() => {
            setExplore(true);
            router.push('/hub?view=explore');
          }}
        />
      )}
    </CosmicShell>
  );
}

function AppExplorer({ onExit }: { onExit: () => void }) {
  const router = useRouter();
  // A guest has no sessions; SessionRail's write-shaped list call would be refused
  // by the guest backstop and (after a click on Explore) bounce them to signup.
  const guest = useGuest();
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'compact'>('grid');
  const [everyApp, setEveryApp] = useState(false);
  // The page scrolls inside the shell, so a new view has to be brought to its top.
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { top.current?.scrollIntoView?.({ block: 'start' }); }, [everyApp]);

  const apps = useAppDirectory();
  const matches = useMemo(() => searchApps(apps, search), [search, apps]);

  const searching = search.trim() !== '';

  return (
    <div ref={top} className="pb-12">
      {/* Hero Header */}
      <div className="border-b border-white/10 bg-transparent backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-4 lg:px-6 py-8 lg:py-12">
          <div className="flex items-start justify-between gap-6">
            <div>
              <h1 className="text-3xl lg:text-4xl font-bold text-white mb-2">
                {everyApp && !searching ? 'Every app' : 'Explore'}
              </h1>
              <p className="text-gray-300 max-w-2xl text-sm lg:text-base">
                Make something, listen, read, or build.
              </p>
            </div>
          </div>

          {/* Search + View Toggle */}
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <div className="relative w-full sm:flex-1 max-w-xl">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="What do you want to do? Try budget, recipes or guitar"
                className="w-full pl-10 pr-10 py-3 bg-lattice-deep border border-lattice-border rounded-xl text-white placeholder-gray-500 focus:outline-none focus:border-neon-cyan/50 focus:ring-1 focus:ring-neon-cyan/20 transition-all text-sm"
                aria-label="Search apps"
              />
              {search && (
                <button
                  onClick={() => setSearch('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white transition-colors"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                onExit();
                router.push('/hub');
              }}
              className="shrink-0 rounded-lg border border-white/15 px-3 py-2.5 text-sm text-gray-200 transition-colors hover:border-neon-cyan/50 hover:text-white"
            >
              ← Where to start
            </button>
            {everyApp && !searching && <div className="flex items-center bg-lattice-deep border border-lattice-border rounded-lg overflow-hidden">
              <button
                onClick={() => setViewMode('grid')}
                className={cn('p-2.5 transition-colors', viewMode === 'grid' ? 'bg-lattice-elevated text-white' : 'text-gray-400 hover:text-gray-300')}
                aria-label="Grid view"
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                onClick={() => setViewMode('compact')}
                className={cn('p-2.5 transition-colors', viewMode === 'compact' ? 'bg-lattice-elevated text-white' : 'text-gray-400 hover:text-gray-300')}
                aria-label="Compact view"
              >
                <Grid3X3 className="w-4 h-4" />
              </button>
            </div>}
          </div>

          {searching && matches.length > 0 && (
            <p className="mt-3 text-xs text-gray-400" role="status">
              {matches.length} {matches.length === 1 ? 'app' : 'apps'} for &ldquo;{search.trim()}&rdquo;, best match first
            </p>
          )}
        </div>
      </div>

      {/* Content */}
      <div className="max-w-7xl mx-auto px-4 lg:px-6 py-6 space-y-8">
        {/* Phase 5 — open multi-step sessions across all lenses. */}
        {!searching && !guest && (
          <SessionRail
            limit={8}
            hideWhenEmpty
            onSelect={(_id, row) => router.push(`/lenses/${row.lensId}`)}
          />
        )}
        {searching && matches.length > 0 && (
          <div className={GRID} data-testid="hub-results">
            {matches.map((app) => (
              <LensIdentityCard key={app.id} lens={app} variant="tile" line={app.page ? `Opens ${app.page}` : app.description} />
            ))}
          </div>
        )}

        {searching && matches.length === 0 && (
          <div className="text-center py-16">
            <Search className="w-10 h-10 mx-auto mb-4 text-gray-600" aria-hidden="true" />
            <p className="text-gray-300">No app matches &ldquo;{search.trim()}&rdquo;</p>
            <p className="text-gray-400 text-sm mt-1">Try another word, or look through the main apps.</p>
            <button
              onClick={() => setSearch('')}
              className="mt-4 min-h-11 px-4 py-2 text-sm rounded-lg bg-lattice-surface border border-lattice-border hover:border-neon-cyan/50 text-gray-300 hover:text-white transition-all"
            >
              Clear search
            </button>
          </div>
        )}

        {!searching && !everyApp && (
          <>
            {STARTER_GROUPS.map((group) => (
              <section key={group.label}>
                <h2 className="mb-3 text-base font-semibold text-white">{group.label}</h2>
                <div className={GRID}>
                  {group.apps.map((app) => {
                    const lens = getLensById(app.id);
                    return lens ? <LensIdentityCard key={app.id} lens={lens} variant="tile" line={app.line} /> : null;
                  })}
                </div>
              </section>
            ))}
            <div className="text-center pt-2">
              <p className="text-sm text-gray-300">Looking for something else? Search above.</p>
              <button
                type="button"
                onClick={() => setEveryApp(true)}
                className="mt-3 min-h-11 rounded-lg border border-white/15 px-4 py-2 text-sm text-gray-200 transition-colors hover:border-neon-cyan/50 hover:text-white"
              >
                Show every app
              </button>
            </div>
          </>
        )}

        {!searching && everyApp && Object.entries(SHELF_CATEGORIES).map(([category, label]) => (
          <section key={category}>
            <h2 className="mb-3 text-base font-semibold text-white">{label}</h2>
            <div className={viewMode === 'grid' ? GRID : 'flex flex-wrap gap-2'}>
              {apps.filter((app) => app.shelf?.category === category).map((app) => (
                <LensIdentityCard key={app.id} lens={app} variant={viewMode === 'grid' ? 'tile' : 'chip'} line={app.description} />
              ))}
            </div>
          </section>
        ))}

        {/* Footer stats */}
        <div className="border-t border-lattice-border pt-6 pb-8 text-center">
          <p className="text-xs text-gray-400">
            Free to use. No ads, no subscriptions.
          </p>
        </div>
      </div>
    </div>
  );
}
