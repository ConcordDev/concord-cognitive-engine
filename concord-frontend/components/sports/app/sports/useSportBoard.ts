'use client';
import { lensCall } from '@/lib/lens-kit/api';
import type { Board, EventPage, Person, SportEvent } from '../types';
import { useLiveBoard } from '../shared/useLiveBoard';

export function useSportBoard<D>(league: string, date: string | null, week: string | null = null) {
  return useLiveBoard<Board<D>>(
    `${league}:${date || week || 'now'}`,
    () => lensCall<Board<D>>('sports', 'sport-board', date ? { league, date: date.replaceAll('-', '') } : week ? { league, week } : { league }),
    (b) => b.events.some((e) => e.state === 'live'),
  );
}

/** `date` only matters to a sport whose tournaments are found by day. */
export function useSportEvent<P extends { event: { state: string } } = EventPage>(league: string, eventId: string, date: string | null = null) {
  return useLiveBoard<P>(
    `${league}:${eventId}${date ? `:${date}` : ''}`,
    () => lensCall<P>('sports', 'sport-event', { league, eventId, ...(date ? { date } : {}) }),
    (p) => p.event.state === 'live',
  );
}

/** Whether anyone the viewer follows is in it, whatever kind of event it is. */
export function hasFollowed(e: SportEvent<unknown>, isFollowing: (league: string, id: string | null) => boolean): boolean {
  const d = e.detail as { matches?: { sides: { players: Person[] }[] }[]; players?: { players: Person[] }[] } | null;
  const people = e.kind === 'tournament' ? d?.matches?.flatMap((m) => m.sides) : e.kind === 'leaderboard' ? d?.players : null;
  if (e.kind !== 'match') return !!people?.some((s) => s.players.some((p) => isFollowing(e.league, p.id)));
  return isFollowing(e.league, e.away.id) || isFollowing(e.league, e.home.id);
}

const RANK: Record<SportEvent['state'], number> = { live: 0, delayed: 1, scheduled: 2, final: 3, postponed: 4, canceled: 5 };
/** Followed teams first, then what's on now. */
export function orderGames<D>(events: SportEvent<D>[], mine: (e: SportEvent<D>) => boolean): SportEvent<D>[] {
  return [...events].sort((a, b) => Number(mine(b)) - Number(mine(a)) || RANK[a.state] - RANK[b.state] || a.start.localeCompare(b.start));
}
