'use client';
import { lensCall } from '@/lib/lens-kit/api';
import type { Board, EventPage, SportEvent } from '../types';
import { useLiveBoard } from '../shared/useLiveBoard';

export function useSportBoard<D>(league: string, date: string | null, week: string | null = null) {
  return useLiveBoard<Board<D>>(
    `${league}:${date || week || 'now'}`,
    () => lensCall<Board<D>>('sports', 'sport-board', date ? { league, date: date.replaceAll('-', '') } : week ? { league, week } : { league }),
    (b) => b.events.some((e) => e.state === 'live'),
  );
}

export function useSportEvent<P extends EventPage>(league: string, eventId: string) {
  return useLiveBoard<P>(
    `${league}:${eventId}`,
    () => lensCall<P>('sports', 'sport-event', { league, eventId }),
    (p) => p.event.state === 'live',
  );
}

const RANK: Record<SportEvent['state'], number> = { live: 0, delayed: 1, scheduled: 2, final: 3, postponed: 4, canceled: 5 };
/** Followed teams first, then what's on now. */
export function orderGames<D>(events: SportEvent<D>[], mine: (e: SportEvent<D>) => boolean): SportEvent<D>[] {
  return [...events].sort((a, b) => Number(mine(b)) - Number(mine(a)) || RANK[a.state] - RANK[b.state] || a.start.localeCompare(b.start));
}
