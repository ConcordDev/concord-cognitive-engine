'use client';
// concord-frontend/components/conkay/useConkayContextBudget.ts
//
// Hook that fetches the real /api/chat/context-budget/:sessionId
// endpoint, polls it on a sane cadence, and returns the wire object
// plus a derived freshness tag for deriveBudgetState.
// All fetches route through `api.get` so credentials + base URL are
// inherited — never invent a URL.
//
// Refresh is event-driven (mount, bumpKey, focus, visibility) — no
// polling timer. lastFetchMs names freshness honestly.

import { useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import type { ContextBudgetWire } from './sessionContextBudget';

export type ContextBudgetState =
  | { kind: 'unreachable'; reason: string; lastFetchMs: number | null }
  | { kind: 'loaded'; data: ContextBudgetWire; lastFetchMs: number };

interface UseConkayContextBudgetArgs {
  sessionId: string | null | undefined;
  /** True when the user just submitted a message or invoked a macro
   *  (forces an immediate re-fetch). */
  bumpKey?: number | string;
}

export function useConkayContextBudget(
  args: UseConkayContextBudgetArgs,
): ContextBudgetState {
  const { sessionId, bumpKey } = args;
  const [state, setState] = useState<ContextBudgetState>({
    kind: 'unreachable',
    reason: 'never_fetched',
    lastFetchMs: null,
  });

  useEffect(() => {
    if (!sessionId) {
      setState({ kind: 'unreachable', reason: 'no_session', lastFetchMs: null });
      return;
    }

    let cancelled = false;

    const fetchOnce = async () => {
      try {
        const res = await api.get(
          `/api/chat/context-budget/${encodeURIComponent(sessionId)}`,
        );
        if (cancelled) return;
        const body = res?.data;
        if (!body || body.ok !== true) {
          setState({
            kind: 'unreachable',
            reason: 'bad_payload',
            lastFetchMs: Date.now(),
          });
          return;
        }
        setState({
          kind: 'loaded',
          data: body as ContextBudgetWire,
          lastFetchMs: Date.now(),
        });
      } catch (err) {
        if (cancelled) return;
        setState({
          kind: 'unreachable',
          reason: String((err as Error)?.message || 'fetch_failed'),
          lastFetchMs: state.kind === 'loaded' ? state.lastFetchMs : null,
        });
      }
    };

    // Event-driven refresh (no polling timer): mount/session/bump,
    // window focus, and tab becoming visible again.
    fetchOnce();
    const onFocus = () => { void fetchOnce(); };
    const onVis = () => { if (document.visibilityState === 'visible') void fetchOnce(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVis);
    };
    // bumpKey forces a re-run when the user action'd something.
    // We intentionally omit `state` from deps because the schedule
    // effect below uses a stale-closure-friendly pattern (state at
    // effect closure time only sets the initial interval).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, bumpKey]);

  return state;
}
