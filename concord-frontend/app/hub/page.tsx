'use client';

/**
 * /hub — a calm first look, then the explorer: about twenty main apps, a
 * search over all of them, and "Show every app" for the full list by category.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  LENS_REGISTRY,
  LENS_CATEGORIES,
  getLensById,
  type LensEntry,
  type LensCategory,
} from '@/lib/lens-registry';
import { cn } from '@/lib/utils';
import {
  Search, X, Grid3X3, LayoutGrid,
} from 'lucide-react';
import { SessionRail } from '@/components/lens/SessionRail';
import { useRouter } from 'next/navigation';
import { CalmHub } from '@/components/hub/CalmHub';
import { useGuest } from '@/lib/guest';
import { CosmicShell } from '@/components/hub/CosmicShell';
import { LensIdentityCard } from '@/components/hub/LensIdentityCard';
import { STARTER_GROUPS } from '@/lib/starter-apps';
import { scoreEntry, WEAK_MATCH } from '@/lib/palette-search';

/** Display order for categories in the explorer */
const CATEGORY_ORDER: LensCategory[] = [
  'core', 'knowledge', 'creative', 'ai', 'science', 'governance', 'economy', 'system', 'specialized', 'superlens', 'progression', 'social', 'world',
];

/** Friendly descriptions for each category */
const CATEGORY_DESCRIPTIONS: Partial<Record<LensCategory, string>> = {
  core: 'Primary workspaces — your daily tools',
  knowledge: 'Capture, organize, and retrieve knowledge',
  creative: 'Art, music, games, and generative tools',
  ai: 'Reasoning, agents and machine learning',
  science: 'Biology, chemistry, physics, and mathematics',
  governance: 'Voting, markets, ethics, and community',
  economy: 'Bounties, staking, sponsorship, and markets',
  progression: 'Levels, quests, and long-term growth',
  social: 'People, alliances, and community surfaces',
  world: 'The living world and its places',
  system: 'Settings, logs and administration',
  specialized: 'Tools for one kind of work',
  superlens: 'Whole industries, from healthcare to aviation',
};

const GRID = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3';

export default function LensHubPage() {
  const router = useRouter();
  // A guest has no sessions; SessionRail's write-shaped list call would be refused
  // by the guest backstop and (after a click on Explore) bounce them to signup.
  const guest = useGuest();
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'compact'>('grid');
  // First look is calm: a few entry points. The full explorer is one click
  // (or any search) away.
  const [showAll, setShowAll] = useState(false);
  const [everyApp, setEveryApp] = useState(false);
  const calm = !showAll && !search;
  // The page scrolls inside the shell, so a new view has to be brought to its top.
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { if (showAll) top.current?.scrollIntoView?.({ block: 'start' }); }, [showAll, everyApp]);

  // All lenses (except hub/global which are meta)
  const allLenses = useMemo(() =>
    LENS_REGISTRY.filter(l => l.id !== 'hub' && l.id !== 'global'),
  []);

  // Best match first, with the same matching as the search box in the top bar.
  // Guesses (typos) only show when nothing really matched.
  const matches = useMemo(() => {
    if (!search.trim()) return [];
    const scored = allLenses
      .map((lens) => ({ lens, score: scoreEntry(lens, search) }))
      .filter((m) => m.score !== -1)
      .sort((a, b) => a.score - b.score || a.lens.order - b.lens.order);
    const real = scored.filter((m) => m.score < WEAK_MATCH);
    return (real.length ? real : scored).map((m) => m.lens);
  }, [search, allLenses]);

  const grouped = useMemo(() => {
    const map = new Map<LensCategory, LensEntry[]>();
    for (const lens of allLenses) {
      const list = map.get(lens.category) || [];
      list.push(lens);
      map.set(lens.category, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.order - b.order);
    return map;
  }, [allLenses]);

  // The curated order first, then any category it does not name, so no app is
  // left without a card.
  const sectionOrder = useMemo(() => {
    const extra = [...grouped.keys()].filter((c) => !CATEGORY_ORDER.includes(c));
    return [...CATEGORY_ORDER, ...extra];
  }, [grouped]);

  const searching = search.trim() !== '';

  if (calm) {
    return (
      <CosmicShell>
        <CalmHub onExplore={() => setShowAll(true)} />
      </CosmicShell>
    );
  }

  return (
    <CosmicShell>
    <div ref={top}>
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
          <div className="mt-6 flex items-center gap-3">
            <div className="relative flex-1 max-w-xl">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="What do you want to do? Try budget, recipes or guitar"
                className="w-full pl-10 pr-10 py-3 bg-lattice-deep border border-lattice-border rounded-xl text-white placeholder-gray-500 focus:outline-none focus:border-neon-cyan/50 focus:ring-1 focus:ring-neon-cyan/20 transition-all text-sm"
                aria-label="Search lenses"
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
              onClick={() => { setSearch(''); setEveryApp(false); setShowAll(false); }}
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
            {matches.map((lens) => <LensIdentityCard key={lens.id} lens={lens} variant="tile" line={lens.description} />)}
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

        {!searching && everyApp && sectionOrder.map((category) => {
          const lenses = grouped.get(category);
          if (!lenses?.length) return null;
          const catMeta = LENS_CATEGORIES[category];
          return (
            <section key={category}>
              <div className="mb-3">
                <h2 className="text-base font-semibold text-white">{catMeta?.label || category}</h2>
                {CATEGORY_DESCRIPTIONS[category] && (
                  <p className="text-xs text-gray-300 mt-0.5">{CATEGORY_DESCRIPTIONS[category]}</p>
                )}
              </div>
              <div className={viewMode === 'grid' ? GRID : 'flex flex-wrap gap-2'}>
                {lenses.map((lens) => (
                  <LensIdentityCard key={lens.id} lens={lens} variant={viewMode === 'grid' ? 'tile' : 'chip'} line={lens.description} />
                ))}
              </div>
            </section>
          );
        })}

        {/* Footer stats */}
        <div className="border-t border-lattice-border pt-6 pb-8 text-center">
          <p className="text-xs text-gray-400">
            Free to use. No ads, no subscriptions.
          </p>
        </div>
      </div>
    </div>
    </CosmicShell>
  );
}
