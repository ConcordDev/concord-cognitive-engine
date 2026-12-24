'use client';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { tournamentHref, useMatchOrder } from './parts';
import { MatchCard } from './Match';
import type { TennisEvent } from './types';

const FIRST = 4;
/** One tournament's day, on Today and All scores. */
export function TennisRow({ event: e }: { event: TennisEvent }) {
  const order = useMatchOrder(e.league);
  const list = order(e.detail.matches);
  return (
    <section className="sb-tourney">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h3 className="text-lg font-semibold">{e.name}</h3>
        <Link href={tournamentHref({ ...e, on: e.detail.on })} className="sb-open" aria-label={`${e.name}, every round`}>{list.length > FIRST ? `All ${list.length} matches` : 'Tournament'}<ChevronRight size={16} aria-hidden /></Link>
      </div>
      <div className="sb-games">{list.slice(0, FIRST).map((m) => <MatchCard key={m.id} match={m} sport={e.sport} league={e.league} showRound />)}</div>
    </section>
  );
}
