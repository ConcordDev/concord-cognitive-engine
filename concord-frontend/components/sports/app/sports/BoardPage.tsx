'use client';

/** The frame a sport's scoreboard hangs in: heading, day controls, freshness. The sport decides what goes inside. */

import { useCallback, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Board, SeasonWeek, SportEvent } from '../types';
import { BoardFrame, UpdatedAt } from '../shared/BoardFrame';
import { useFollows } from '../shared/follows';
import { boardDay, dayName, shiftDay, todayLocal } from '../shared/time';
import { leagueLabel } from './leagues';
import type { BoardPageProps } from './registry';
import { hasFollowed, orderGames, useSportBoard } from './useSportBoard';

export function BoardPage<D>({ sport, league, date, week = null, children }: BoardPageProps & { children: (events: SportEvent<D>[]) => ReactNode }) {
  const router = useRouter();
  const board = useSportBoard<D>(league, date, week);
  const { isFollowing } = useFollows();
  const l = sport.leagues.find((x) => x.id === league) || sport.leagues[0];
  const day = date || board.data?.date || null;
  const byDay = sport.nav === 'day';
  const goTo = useCallback((d: string | null) => {
    router.push(`/lenses/sports/${sport.id}?league=${league}${d ? `&date=${d}` : ''}`, { scroll: false });
  }, [router, sport.id, league]);
  const goToWeek = useCallback((w: string | null) => {
    router.push(`/lenses/sports/${sport.id}?league=${league}${w ? `&week=${w}` : ''}`, { scroll: false });
  }, [router, sport.id, league]);
  // The season's weeks come with each board; keep them so the picker stays put while the next one loads.
  const [season, setSeason] = useState<{ league: string; weeks: SeasonWeek[] }>({ league, weeks: [] });
  const fresh = board.data?.weeks;
  if (fresh?.length && (season.league !== league || season.weeks !== fresh)) setSeason({ league, weeks: fresh });
  const weeks = byDay || season.league !== league ? [] : season.weeks;
  const weekNow = week || board.data?.weekKey || null;
  const weekAt = weeks.findIndex((w) => w.key === weekNow);
  const mine = (e: SportEvent<D>) => hasFollowed(e, isFollowing);
  const games = sport.unit?.[1] || 'games';
  const next = board.data?.events.find((e) => e.state === 'scheduled');

  let heading = 'Scoreboard';
  if (byDay && day) heading = boardDay(day);
  else if (weekAt >= 0) heading = weeks[weekAt].label;
  else if (!byDay && board.data?.week) heading = `Week ${board.data.week}`;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <p className="sb-muted text-sm">{leagueLabel(sport, l)}</p>
          <h1 className="sb-title">{heading}</h1>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {byDay && day && (
            <div className="flex items-center gap-1" role="group" aria-label="Choose a day">
              <button type="button" className="sb-icon" aria-label="Day before" onClick={() => goTo(shiftDay(day, -1))}><ChevronLeft size={20} aria-hidden /></button>
              <input type="date" className="sb-input" aria-label="Go to a date" value={day} onChange={(e) => { if (/^\d{4}-\d\d-\d\d$/.test(e.target.value)) goTo(e.target.value); }} />
              <button type="button" className="sb-icon" aria-label="Day after" onClick={() => goTo(shiftDay(day, 1))}><ChevronRight size={20} aria-hidden /></button>
              {date && date !== todayLocal() && <button type="button" className="sb-button" onClick={() => goTo(todayLocal())}>Today</button>}
            </div>
          )}
          {weeks.length > 0 && (
            <div className="flex min-w-0 max-w-full items-center gap-1" role="group" aria-label="Choose a week">
              <button type="button" className="sb-icon" aria-label="Week before" disabled={weekAt < 1} onClick={() => goToWeek(weeks[weekAt - 1].key)}><ChevronLeft size={20} aria-hidden /></button>
              <select className="sb-input flex-1" aria-label="Go to a week" value={weekAt >= 0 ? weekNow! : ''} onChange={(e) => goToWeek(e.target.value)}>
                {weekAt < 0 && <option value="" disabled>Pick a week</option>}
                {[...new Set(weeks.map((w) => w.part))].map((part) => (
                  <optgroup key={part || 'season'} label={part || 'Season'}>
                    {weeks.filter((w) => w.part === part).map((w) => <option key={w.key} value={w.key}>{w.label}{w.dates ? `, ${w.dates}` : ''}</option>)}
                  </optgroup>
                ))}
              </select>
              <button type="button" className="sb-icon" aria-label="Week after" disabled={weekAt < 0 || weekAt === weeks.length - 1} onClick={() => goToWeek(weeks[weekAt + 1].key)}><ChevronRight size={20} aria-hidden /></button>
              {week && <button type="button" className="sb-button" onClick={() => goToWeek(null)}>This week</button>}
            </div>
          )}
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
