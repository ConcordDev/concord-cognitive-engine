'use client';

/**
 * useLiveBoard — keeps one server read fresh without lying about it.
 *
 * Every 30 seconds while something is live, otherwise every five minutes, and
 * not at all in a hidden tab. If a refresh fails the last scores stay up and
 * `error` is set beside them, so the page can say how old they are.
 */

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { LensEnvelope } from '@/lib/lens-kit/api';

const LIVE_MS = 30_000;
const IDLE_MS = 300_000;

/** The site's request limit speaks to developers ("Authenticate for higher limits"). */
const plain = (error: string | undefined) =>
  !error ? 'No answer.' : /rate limit|too many/i.test(error) ? 'Too many requests in the last minute. Try again shortly.' : error;

export interface LiveBoard<T> { data: T | null; error: string | null; loading: boolean; refresh: () => void }

/** What has already loaded, so going back or changing tab shows it at once while it refreshes. Only inside the lens. */
export const KeptBoards = createContext<Map<string, unknown> | null>(null);
const KEEP = 40;
function keep(kept: Map<string, unknown> | null, key: string, data: unknown) {
  if (!kept) return;
  kept.delete(key); kept.set(key, data);
  if (kept.size > KEEP) kept.delete(kept.keys().next().value!);
}

export function useLiveBoard<T>(key: string, load: () => Promise<LensEnvelope<T>>, hasLive: (data: T) => boolean): LiveBoard<T> {
  const kept = useContext(KeptBoards);
  const before = () => (kept?.get(key) as T | undefined) ?? null;
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null }>(() => ({ key, data: before(), error: null }));
  const latest = useRef({ load, hasLive });
  useEffect(() => { latest.current = { load, hasLive }; });
  const kick = useRef<() => void>(() => {});

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastRun = 0;
    let wait = LIVE_MS;

    const run = async () => {
      clearTimeout(timer);
      lastRun = Date.now();
      const r = await latest.current.load();
      if (stopped) return;
      if (r.ok && r.result) {
        const data = r.result;
        wait = latest.current.hasLive(data) ? LIVE_MS : IDLE_MS;
        keep(kept, key, data);
        setState({ key, data, error: null });
      } else {
        wait = LIVE_MS;
        setState((s) => ({ key, data: s.key === key ? s.data : (kept?.get(key) as T | undefined) ?? null, error: plain(r.error) }));
      }
      clearTimeout(timer);
      if (!document.hidden) timer = setTimeout(run, wait);
    };
    const onVisible = () => {
      clearTimeout(timer);
      if (document.hidden) return;
      const due = lastRun + wait - Date.now();
      if (due <= 0) void run(); else timer = setTimeout(run, due);
    };

    kick.current = () => { void run(); };
    void run();
    document.addEventListener('visibilitychange', onVisible);
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [key, kept]);

  const refresh = useCallback(() => kick.current(), []);
  const current = state.key === key ? state : { data: before(), error: null };
  return { data: current.data, error: current.error, loading: !current.data && !current.error, refresh };
}
