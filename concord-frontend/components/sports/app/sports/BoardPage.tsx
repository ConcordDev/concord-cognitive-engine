'use client';

/** The frame a sport's scoreboard hangs in: heading, day controls, freshness. The sport decides what goes inside. */

import { useCallback, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Board, SportEvent } from '../types';
import { BoardFrame, UpdatedAt } from '../shared/BoardFrame';
import { useFollows } from '../shared/follows';
import { boardDay, dayName, shiftDay, todayLocal } from '../shared/time';
import { leagueLabel } from './leagues';
import type { BoardPageProps } from './registry';
import { orderGames, useSportBoard } from './useSportBoard';

export function BoardPage<D>({ sport, league, date, children }: BoardPageProps & { children: (events: SportEvent<D>[]) => ReactNode }) {
  const router = useRouter();
  const board = useSportBoard<D>(league, date);
  const { isFollowing } = useFollows();
  const l = sport.leagues.find((x) => x.id === league) || sport.leagues[0];
  const day = date || board.data?.date || null;
  const byDay = sport.nav === 'day';
  const goTo = useCallback((d: string | null) => {
    router.push(`/lenses/sports/${sport.id}?league=${league}${d ? `&date=${d}` : ''}`, { scroll: false });
  }, [router, sport.id, league]);
  const mine = (e: SportEvent<D>) => isFollowing(league, e.away.id) || isFollowing(league, e.home.id);
  const next = board.data?.events.find((e) => e.state === 'scheduled');

  let heading = 'Scoreboard';
  if (byDay && day) heading = boardDay(day);
  else if (!byDay && board.data?.week && !date) heading = `Week ${board.data.week}`;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <p className="sb-muted text-sm">{leagueLabel(sport, l)}</p>
          <h1 className="sb-title">{heading}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {byDay && day && (
            <div className="flex items-center gap-1" role="group" aria-label="Choose a day">
              <button type="button" className="sb-icon" aria-label="Day before" onClick={() => goTo(shiftDay(day, -1))}><ChevronLeft size={20} aria-hidden /></button>
              <input type="date" className="sb-input" aria-label="Go to a date" value={day} onChange={(e) => { if (/^\d{4}-\d\d-\d\d$/.test(e.target.value)) goTo(e.target.value); }} />
              <button type="button" className="sb-icon" aria-label="Day after" onClick={() => goTo(shiftDay(day, 1))}><ChevronRight size={20} aria-hidden /></button>
              {date && date !== todayLocal() && <button type="button" className="sb-button" onClick={() => goTo(todayLocal())}>Today</button>}
            </div>
          )}
          {board.data && <UpdatedAt at={board.data.fetchedAt} error={board.error} onRefresh={board.refresh} />}
        </div>
      </header>
      {byDay && !date && day && day > todayLocal() && next && (
        <p>No {leagueLabel(sport, l)} games today. The next ones are {dayName(next.start)}.</p>
      )}
      <BoardFrame<Board<D>>
        board={board} isEmpty={(b) => b.events.length === 0}
        empty={{
          title: 'No games', why: `ESPN lists no ${leagueLabel(sport, l)} games for ${byDay && day ? boardDay(day) : 'this week'}.`,
          action: date ? { label: 'Go to the current scoreboard', onClick: () => goTo(null) } : undefined,
        }}
      >
        {(b) => children(orderGames(b.events, mine))}
      </BoardFrame>
    </div>
  );
}
