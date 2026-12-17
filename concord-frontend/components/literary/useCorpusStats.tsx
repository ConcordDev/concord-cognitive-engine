'use client';

/**
 * Literary corpus status — one `literary.stats` read shared by every view.
 *
 * The corpus is filled by an administrator (Project Gutenberg ingest), so a
 * fresh install honestly has 0 works. Every view reads the same status and
 * shows ONE empty state instead of tools that cannot return anything. A failed
 * stats call is its own state (with the reason) — never rendered as "0".
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { BookOpen, AlertTriangle } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { EmptyState } from '@/components/common/EmptyState';
import type { Stats } from '@/components/literary/literary-shared';

export type CorpusStatus = 'loading' | 'error' | 'empty' | 'ready';

export interface CorpusState {
  status: CorpusStatus;
  stats: Stats | null;
  error: string | null;
  reload: () => void;
}

export const LIBRARY_EMPTY_TITLE = 'No works in the library yet';
export const LIBRARY_EMPTY_TEXT =
  "The library is being filled. Public-domain books from Project Gutenberg are added by an administrator; once they're in, you can search passages, annotate them and cite them into your writing.";

function useFetchCorpus(enabled: boolean): CorpusState {
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setLoading(true);
    setError(null);
    Promise.resolve(lensRun<Stats>('literary', 'stats', {}))
      .then((r) => {
        if (!live) return;
        const res = r.data?.result;
        if (r.data?.ok === false) { setError(String((r.data as { error?: string }).error || 'stats_failed')); return; }
        if (!res) { setError('no_response'); return; }
        if (res.ok === false) { setError(String((res as { reason?: string }).reason || 'stats_failed')); return; }
        setStats(res);
      })
      .catch((e: unknown) => { if (live) setError(e instanceof Error ? e.message : 'request_failed'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [enabled, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  const status: CorpusStatus = loading ? 'loading'
    : error ? 'error'
    : stats && stats.chunks === 0 ? 'empty'
    : stats ? 'ready' : 'loading';
  return useMemo(() => ({ status, stats, error, reload }), [status, stats, error, reload]);
}

const CorpusContext = createContext<CorpusState | null>(null);

export function CorpusProvider({ children, onState }: { children: ReactNode; onState?: (s: CorpusState) => void }) {
  const state = useFetchCorpus(true);
  const value = useMemo(() => state, [state]);
  useEffect(() => { onState?.(value); }, [value, onState]);
  return <CorpusContext.Provider value={value}>{children}</CorpusContext.Provider>;
}

/** Shared status when under a provider; falls back to its own read otherwise. */
export function useCorpus(): CorpusState {
  const ctx = useContext(CorpusContext);
  const own = useFetchCorpus(ctx == null);
  return ctx ?? own;
}

export function LibraryEmptyState() {
  return <EmptyState icon={<BookOpen className="h-6 w-6" />} title={LIBRARY_EMPTY_TITLE} description={LIBRARY_EMPTY_TEXT} />;
}

export function CorpusError({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  return (
    <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-rose-900/50 bg-rose-950/20 p-4 text-sm text-rose-200">
      <span className="flex items-center gap-2">
        <AlertTriangle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
        The library counts couldn&apos;t be loaded ({error || 'unavailable'}).
      </span>
      <button type="button" onClick={onRetry} className="px-3 py-1 rounded bg-rose-700 hover:bg-rose-600 text-xs font-medium flex-shrink-0">Retry</button>
    </div>
  );
}

/** Wraps a view: empty / error corpus replaces the view; loading + ready pass through. */
export function CorpusGate({ children }: { children: ReactNode }) {
  const c = useCorpus();
  if (c.status === 'empty') return <LibraryEmptyState />;
  if (c.status === 'error') return <CorpusError error={c.error} onRetry={c.reload} />;
  return <>{children}</>;
}

/** The manifest declares this lens real free data — true only once works are ingested. */
export function badgeOverrideFor(state: Pick<CorpusState, 'status'>) {
  if (state.status === 'empty') {
    return { label: 'Library empty', caption: 'No works have been added to the library yet — Project Gutenberg books are added by an administrator.' };
  }
  if (state.status === 'error') {
    return { label: 'Library unavailable', caption: 'The library counts could not be loaded, so this lens cannot say whether it holds any works.' };
  }
  return null;
}
