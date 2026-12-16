'use client';

/**
 * Lens Explorer — Full ecosystem view of all 112 lenses.
 *
 * Designed to feel like opening a city, not picking from a menu.
 * Searchable, categorized grid showing the SCALE of what's available.
 */

import { useState, useMemo } from 'react';
import {
  CORE_LENSES,
  LENS_REGISTRY,
  LENS_CATEGORIES,
  getLensById,
  type LensEntry,
  type LensCategory,
} from '@/lib/lens-registry';
import { cn } from '@/lib/utils';
import {
  Search, X, Sparkles, Grid3X3, LayoutGrid,
} from 'lucide-react';
import { useArtifacts, useCreateArtifact } from '@/lib/hooks/use-lens-artifacts';
import { SessionRail } from '@/components/lens/SessionRail';
import { useRouter } from 'next/navigation';
import { CalmHub } from '@/components/hub/CalmHub';
import { useGuest } from '@/lib/guest';
import { CosmicShell } from '@/components/hub/CosmicShell';
import { LensIdentityCard } from '@/components/hub/LensIdentityCard';

/** Display order for categories in the explorer */
const CATEGORY_ORDER: LensCategory[] = [
  'core', 'knowledge', 'creative', 'ai', 'science', 'governance', 'economy', 'system', 'specialized', 'superlens', 'progression', 'social', 'world',
];

/** Friendly descriptions for each category */
const CATEGORY_DESCRIPTIONS: Partial<Record<LensCategory, string>> = {
  core: 'Primary workspaces — your daily tools',
  knowledge: 'Capture, organize, and retrieve knowledge',
  creative: 'Art, music, games, and generative tools',
  ai: 'Machine learning, reasoning, and cognitive engines',
  science: 'Biology, chemistry, physics, and mathematics',
  governance: 'Voting, markets, ethics, and community',
  economy: 'Bounties, staking, sponsorship, and markets',
  progression: 'Levels, quests, and long-term growth',
  social: 'People, alliances, and community surfaces',
  world: 'The living world and its places',
  system: 'Administration, queues, audit, and debugging',
  specialized: 'Domain-specific tools and utilities',
  superlens: 'Full industry solutions — healthcare to aviation',
};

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
  const calm = !showAll && !search;

  // Persist favourite-lens picks as 'favourite' artifacts so the hub
  // can surface a personalised top-strip across sessions.
  const favourites = useArtifacts<{ lensId: string; at: string }>('hub', { type: 'favourite', limit: 10 });
  const createFavourite = useCreateArtifact<{ lensId: string; at: string }>('hub');
  const favouriteLensIds = useMemo(
    () => new Set((favourites.data?.artifacts ?? []).map((a) => (a.data as { lensId?: string }).lensId).filter(Boolean) as string[]),
    [favourites.data]
  );
  function toggleFavourite(lensId: string, ev: React.MouseEvent) {
    ev.preventDefault();
    if (favouriteLensIds.has(lensId)) return;
    createFavourite.mutate({
      type: 'favourite',
      title: lensId,
      data: { lensId, at: new Date().toISOString() },
      meta: { tags: ['hub', 'favourite'], status: 'completed', visibility: 'private' },
    });
  }
  void toggleFavourite;

  // All lenses (except hub/global which are meta)
  const allLenses = useMemo(() =>
    LENS_REGISTRY.filter(l => l.id !== 'hub' && l.id !== 'global'),
  []);

  // Filtered lenses based on search
  const filteredLenses = useMemo(() => {
    if (!search) return allLenses;
    const q = search.toLowerCase();
    return allLenses.filter(
      l =>
        l.name.toLowerCase().includes(q) ||
        l.description.toLowerCase().includes(q) ||
        l.id.toLowerCase().includes(q) ||
        (l.keywords || []).some(k => k.toLowerCase().includes(q)) ||
        l.category.toLowerCase().includes(q)
    );
  }, [search, allLenses]);

  // Group filtered lenses by category
  const grouped = useMemo(() => {
    const map = new Map<LensCategory, LensEntry[]>();
    for (const lens of filteredLenses) {
      const list = map.get(lens.category) || [];
      list.push(lens);
      map.set(lens.category, list);
    }
    return map;
  }, [filteredLenses]);

  // Sections render for every category actually present: the curated order
  // first, then any category it does not name. A lens whose category is
  // missing from CATEGORY_ORDER was previously COUNTED by the search
  // ("1 of 268 lenses match") but its section never rendered, so its card
  // could not appear in grid or compact view — the whole 'economy'
  // category (Careers, Auction, Bounties, …) was cardless this way.
  const sectionOrder = useMemo(() => {
    const extra = [...grouped.keys()].filter((c) => !CATEGORY_ORDER.includes(c));
    return [...CATEGORY_ORDER, ...extra];
  }, [grouped]);

  // Stats
  const filteredCount = filteredLenses.length;

  if (calm) {
    return (
      <CosmicShell>
        <CalmHub onExplore={() => setShowAll(true)} />
      </CosmicShell>
    );
  }

  return (
    <CosmicShell>
    <div>
      {/* Hero Header */}
      <div className="border-b border-white/10 bg-transparent backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-4 lg:px-6 py-8 lg:py-12">
          <div className="flex items-start justify-between gap-6">
            <div>
              <h1 className="text-3xl lg:text-4xl font-bold text-white mb-2">
                Lens Explorer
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
                placeholder="Search lenses by name, category, or keyword..."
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
              onClick={() => { setSearch(''); setShowAll(false); }}
              className="shrink-0 rounded-lg border border-white/15 px-3 py-2.5 text-sm text-gray-200 transition-colors hover:border-neon-cyan/50 hover:text-white"
            >
              ← Where to start
            </button>
            <div className="flex items-center bg-lattice-deep border border-lattice-border rounded-lg overflow-hidden">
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
            </div>
          </div>

          {/* Search result count */}
          {search && (
            <p className="mt-3 text-xs text-gray-400">
              {filteredCount} {filteredCount === 1 ? 'match' : 'matches'} for &ldquo;{search}&rdquo;
            </p>
          )}
        </div>
      </div>

      {/* Content */}
      <div className="max-w-7xl mx-auto px-4 lg:px-6 py-6 space-y-8">
        {/* Phase 5 — open multi-step sessions across all lenses. */}
        {!search && !guest && (
          <SessionRail
            limit={8}
            hideWhenEmpty
            onSelect={(_id, row) => router.push(`/lenses/${row.lensId}`)}
          />
        )}
        {/* Core 5 Hero Section (only when not searching) */}
        {!search && (
          <section>
            <div className="flex items-center gap-2 mb-4">
              <Sparkles className="w-4 h-4 text-neon-cyan" />
              <h2 className="text-sm font-semibold uppercase tracking-wider text-neon-cyan">
                Core Workspaces
              </h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
              {CORE_LENSES.map(core => {
                const entry = getLensById(core.id);
                return entry ? <LensIdentityCard key={core.id} lens={entry} variant="tile" line={core.description} /> : null;
              })}
            </div>
          </section>
        )}

        {/* Category Sections */}
        {sectionOrder.map(category => {
          const lenses = grouped.get(category);
          if (!lenses || lenses.length === 0) return null;
          // Skip core category items in non-search mode (shown in hero section)
          if (!search && category === 'core') {
            const nonCoreItems = lenses.filter(l => !['chat', 'board', 'graph', 'code', 'studio'].includes(l.id));
            if (nonCoreItems.length === 0) return null;
          }

          const catMeta = LENS_CATEGORIES[category];
          const desc = CATEGORY_DESCRIPTIONS[category];
          const displayLenses = !search && category === 'core'
            ? lenses.filter(l => !['chat', 'board', 'graph', 'code', 'studio'].includes(l.id))
            : lenses;

          return (
            <section key={category}>
              <div className="flex items-center justify-between mb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className={cn('text-sm font-semibold uppercase tracking-wider', catMeta?.color || 'text-gray-400')}>
                      {catMeta?.label || category}
                    </h2>
                  </div>
                  {desc && !search && (
                    <p className="text-xs text-gray-300 mt-0.5">{desc}</p>
                  )}
                </div>
              </div>

              {viewMode === 'grid' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                  {displayLenses.sort((a, b) => a.order - b.order).map(lens => (
                    <LensIdentityCard key={lens.id} lens={lens} variant="tile" line={lens.description} />
                  ))}
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {displayLenses.sort((a, b) => a.order - b.order).map(lens => (
                    <LensIdentityCard key={lens.id} lens={lens} variant="chip" />
                  ))}
                </div>
              )}
            </section>
          );
        })}

        {/* No results */}
        {filteredLenses.length === 0 && search && (
          <div className="text-center py-16">
            <Search className="w-10 h-10 mx-auto mb-4 text-gray-700" />
            <p className="text-gray-400">No lenses match &ldquo;{search}&rdquo;</p>
            <p className="text-gray-600 text-sm mt-1">Try a different keyword or browse the categories</p>
            <button
              onClick={() => setSearch('')}
              className="mt-4 px-4 py-2 text-sm rounded-lg bg-lattice-surface border border-lattice-border hover:border-neon-cyan/50 text-gray-300 hover:text-white transition-all"
            >
              Clear search
            </button>
          </div>
        )}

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

// ============================================================================
// Sub-components
// ============================================================================
