'use client';

/** The frame a sport's scoreboard hangs in: heading, day controls, freshness. The sport decides what goes inside. */

import type { ReactNode } from 'react';
import type { Board, SportEvent } from '../types';
import { BoardFrame, UpdatedAt } from '../shared/BoardFrame';
import { useFollows } from '../shared/follows';
import { boardDay, dayName, todayLocal } from '../shared/time';
import { leagueLabel } from './leagues';
import type { BoardPageProps } from './registry';
import { useBoardNav } from './useBoardNav';
import { hasFollowed, orderGames, useSportBoard } from './useSportBoard';

export function BoardPage<D>({ sport, league, date, week = null, children }: BoardPageProps & { children: (events: SportEvent<D>[]) => ReactNode }) {
  const board = useSportBoard<D>(league, date, week);
  const { isFollowing } = useFollows();
  const l = sport.leagues.find((x) => x.id === league) || sport.leagues[0];
  const { byDay, day, heading: when, controls, goTo } = useBoardNav({ sport, league, date, week, shown: board.data });
  const heading = when || 'Scoreboard';
  const mine = (e: SportEvent<D>) => hasFollowed(e, isFollowing);
  const games = sport.unit?.[1] || 'games';
  const next = board.data?.events.find((e) => e.state === 'scheduled');

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <p className="sb-muted text-sm">{leagueLabel(sport, l)}</p>
          <h1 className="sb-title">{heading}</h1>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {controls}
          {board.data && <UpdatedAt at={board.data.fetchedAt} error={board.error} onRefresh={board.refresh} />}
        </div>
      </header>
      {byDay && !date && day && day > todayLocal() && next && (
        <p>No {leagueLabel(sport, l)} {games} today. The next ones are {dayName(next.start)}.</p>
      )}
      {byDay && !date && day && day < todayLocal() && board.data?.next && (
        <p>No {leagueLabel(sport, l)} {games} today. These are the last ones played. Play starts again {dayName(board.data.next)}.</p>
      )}
      <BoardFrame<Board<D>>
        board={board} isEmpty={(b) => b.events.length === 0}
        empty={{
          title: `No ${games}`, why: `ESPN lists no ${leagueLabel(sport, l)} ${games} for ${byDay && day ? boardDay(day) : week ? heading : 'this week'}.`,
          action: date || week ? { label: 'Go to the current scoreboard', onClick: () => goTo(null) } : undefined,
        }}
      >
        {(b) => children(orderGames(b.events, mine))}
      </BoardFrame>
      {!!board.data?.byes?.length && <p className="sb-muted text-sm">Not playing this week: {board.data.byes.join(', ')}</p>}
    </div>
  );
}
