'use client';
import Link from 'next/link';
import { lensCall } from '@/lib/lens-kit/api';
import { BoardFrame, UpdatedAt } from '../../shared/BoardFrame';
import { dateRange, monthOf } from '../../shared/time';
import { useLiveBoard } from '../../shared/useLiveBoard';
import type { SportDef } from '../registry';
import type { Season } from './types';

/** The season's tournaments: what's coming first, then what's been played, latest first. */
export function GolfSchedule({ sport, league }: { sport: SportDef; league: string }) {
  const board = useLiveBoard<Season>(`season:${league}`, () => lensCall<Season>('sports', 'sport-season', { league }), () => false);
  const name = sport.leagues.find((l) => l.id === league)?.name;
  const months = (list: Season['events']) => [...new Set(list.map((e) => monthOf(e.start)))].map((m) => (
    <section key={m} className="sb-panel">
      <h3 className="font-semibold">{m}</h3>
      <ul className="sb-dates">{list.filter((e) => monthOf(e.start) === m).map((e) => (
        <li key={e.id}><Link href={`/lenses/sports/golf/game/${e.id}?league=${league}`} className="sb-name">{e.name}</Link><span className="sb-muted sb-num">{dateRange(e.start, e.end).replace(/, \d{4}$/, '')}</span></li>
      ))}</ul>
    </section>
  ));
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <h1 className="sb-title">{name} schedule</h1>
        {board.data && <UpdatedAt at={board.data.fetchedAt} error={board.error} onRefresh={board.refresh} what="schedule" />}
      </header>
      <BoardFrame<Season> board={board} isEmpty={(d) => !d.events.length} empty={{ title: 'No schedule yet', why: 'ESPN hasn’t listed this season’s tournaments.' }} loading="Loading schedule" failed="The schedule didn’t load">
        {(d) => {
          const now = new Date(d.fetchedAt).getTime(), day = 86_400_000;
          const ahead = d.events.filter((e) => new Date(e.end).getTime() + day > now), done = d.events.filter((e) => !ahead.includes(e)).reverse();
          return (
            <>
              {ahead.length > 0 && <section className="space-y-3"><h2 className="sb-h2">Coming up</h2><div className="sb-months">{months(ahead)}</div></section>}
              {done.length > 0 && <section className="space-y-3"><h2 className="sb-h2">Played</h2><div className="sb-months">{months(done)}</div></section>}
            </>
          );
        }}
      </BoardFrame>
    </div>
  );
}
