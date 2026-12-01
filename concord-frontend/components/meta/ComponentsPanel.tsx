'use client';

import { useState, useMemo, useRef, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Search, ChevronDown, ChevronRight
} from 'lucide-react';
import {
  ComponentEntry,
  baseName,
  tabContentVariants,
  WiredBadge,
  SearchBar,
  LoadingSpinner,
  EmptyState
} from '@/components/meta/meta-shared';

// FIX-meta-001: the Components tab rendered every inventory row at
// once — 4,043 components / ~55k DOM nodes at B6's live walk, each
// row a framer-motion node whose entrance delay grew with its index
// (cardVariants: i * 0.04s), which is the tab-crash mechanism the
// ticket names. The list is now windowed: rows are a uniform 48px
// stride (44px row + 4px gap), only the slice around the scroll
// position mounts, and spacer divs hold the full scroll height.
// One row can be expanded at a time; its wrapper goes auto-height,
// which shifts the offsets below it by that row's extra height —
// the window is recomputed from the real scrollTop on every scroll
// event, so the approximation self-corrects as you move.
const ROW_H = 48;
const OVERSCAN = 6;

export function ComponentsPanel() {
  const { data, isLoading } = useQuery<ComponentEntry[]>({
    queryKey: ['inventory-components'],
    queryFn: () => api.get('/api/inventory/components').then((r) => (r.data?.components ?? []) as ComponentEntry[]),
  });

  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (!data) return [];
    if (!search) return data;
    const q = search.toLowerCase();
    return data.filter(
      (c) => baseName(c.path).toLowerCase().includes(q) || c.directory.toLowerCase().includes(q),
    );
  }, [data, search]);

  // Windowing state (FIX-meta-001): the mounted slice follows the
  // scroller. viewportH is measured from the scroller once it exists
  // (the 560 fallback is roughly 70vh on a desktop viewport).
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(560);
  useEffect(() => {
    const el = scrollRef.current;
    if (el && el.clientHeight > 0) setViewportH(el.clientHeight);
  }, [data]);
  const winStart = Math.max(0, Math.min(filtered.length, Math.floor(scrollTop / ROW_H) - OVERSCAN));
  const winEnd = Math.min(filtered.length, Math.ceil((scrollTop + viewportH) / ROW_H) + OVERSCAN);
  const windowRows = filtered.slice(winStart, winEnd);

  if (isLoading) return <LoadingSpinner message="Loading components..." />;

  return (
    <motion.div {...tabContentVariants} transition={{ duration: 0.25 }} className="space-y-4">
      <SearchBar
        value={search}
        onChange={(v) => { setSearch(v); setScrollTop(0); scrollRef.current?.scrollTo({ top: 0 }); }}
        placeholder="Search components..."
      />

      <p className="text-xs text-gray-400">
        {filtered.length} component{filtered.length !== 1 ? 's' : ''} shown
        {search && ` (of ${data?.length ?? 0})`}
      </p>

      <div
        ref={scrollRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        className="max-h-[70vh] overflow-y-auto pr-1"
      >
        <div style={{ height: winStart * ROW_H }} aria-hidden="true" />
        {windowRows.map((comp) => {
          const key = comp.path;
          const expanded = expandedId === key;
          return (
            <div key={key} style={expanded ? undefined : { height: ROW_H }} className="pb-1">
              <button
                onClick={() => setExpandedId(expanded ? null : key)}
                className="w-full h-[44px] flex items-center justify-between px-3 bg-lattice-deep rounded-lg hover:bg-lattice-surface transition-colors text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {expanded ? (
                    <ChevronDown className="w-4 h-4 text-gray-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-gray-400 shrink-0" />
                  )}
                  <span className="text-sm font-medium truncate">{baseName(comp.path)}</span>
                  <span className="text-xs text-gray-400 truncate hidden md:inline">{comp.directory}</span>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-xs text-gray-400 font-mono">{comp.lineCount} lines</span>
                  <WiredBadge wired={!comp.isOrphaned} />
                </div>
              </button>
              <AnimatePresence>
                {expanded && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2 }}
                    className="overflow-hidden"
                  >
                    <div className="p-4 ml-7 border-l border-white/5 space-y-3">
                      <div>
                        <p className="text-xs text-gray-400 mb-1">Directory</p>
                        <p className="text-sm text-gray-300 font-mono">{comp.directory}</p>
                      </div>
                      {comp.exports.length > 0 && (
                        <div>
                          <p className="text-xs text-gray-400 mb-1">Exports</p>
                          <div className="flex flex-wrap gap-1">
                            {comp.exports.map((e) => (
                              <span
                                key={e}
                                className="text-xs px-1.5 py-0.5 bg-lattice-surface rounded text-gray-300 font-mono"
                              >
                                {e}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      {comp.usedByLenses.length > 0 && (
                        <div>
                          <p className="text-xs text-gray-400 mb-1">Imported by</p>
                          <div className="flex flex-wrap gap-1">
                            {comp.usedByLenses.map((l) => (
                              <span
                                key={l}
                                className="text-xs px-1.5 py-0.5 bg-neon-purple/10 text-neon-purple-bright rounded"
                              >
                                {l}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      {comp.usedByLenses.length === 0 && (
                        <p className="text-xs text-yellow-400">Not imported by any lens.</p>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
        <div style={{ height: (filtered.length - winEnd) * ROW_H }} aria-hidden="true" />
        {filtered.length === 0 && <EmptyState message="No components match your search." />}
      </div>
    </motion.div>
  );
}
