'use client';

/**
 * useRecentEvents — one shared poll of `/api/events/paginated` for the shell.
 *
 * The notification bell (limit 20), the undo timeline (30) and the guide panel (8) each
 * polled the same endpoint under their own query key, every 10–60 s, so one tab asked
 * three times for overlapping rows. They now share one query: the largest page any of
 * them shows, fetched once per interval, each consumer slicing what it needs. The
 * activity feed keeps its own query, since it pages and filters.
 */

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { shellPoll, shellRetry } from '@/lib/shell-poll';

export const RECENT_EVENTS_KEY = ['events-recent'] as const;
export const RECENT_EVENTS_LIMIT = 30;
export const RECENT_EVENTS_POLL_MS = 15_000;

export interface RecentEventsPage<T = Record<string, unknown>> {
  items?: T[];
  events?: T[];
  [key: string]: unknown;
}

export function useRecentEvents<T = Record<string, unknown>>(limit: number, opts: { enabled?: boolean } = {}) {
  const q = useQuery<RecentEventsPage<T>>({
    queryKey: RECENT_EVENTS_KEY,
    queryFn: async () => (await api.get('/api/events/paginated', { params: { limit: RECENT_EVENTS_LIMIT } })).data,
    refetchInterval: shellPoll(RECENT_EVENTS_POLL_MS),
    retry: shellRetry,
    enabled: opts.enabled ?? true,
  });
  const rows = (q.data?.items || q.data?.events || []) as T[];
  return { ...q, items: rows.slice(0, Math.min(limit, RECENT_EVENTS_LIMIT)) };
}
