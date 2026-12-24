'use client';
import { useState } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { SportEvent } from '../../types';
import { BoardPage } from '../BoardPage';
import type { BoardPageProps } from '../registry';
import { DrawPicker, drawsIn, Round, tournamentHref } from './parts';
import type { TennisEvent } from './types';

function Day({ events }: { events: TennisEvent[] }) {
  const draws = drawsIn(events.map((e) => e.detail));
  const [picked, setPicked] = useState<string | null>(null);
  const draw = picked && draws.includes(picked) ? picked : draws[0];
  const on = events.filter((e) => e.detail.matches.some((m) => m.draw === draw));
  return (
    <div className="space-y-8">
      <DrawPicker draws={draws} on={draw} onPick={setPicked} />
      {on.map((e) => {
        const matches = e.detail.matches.filter((m) => m.draw === draw);
        const rounds = (e.detail.rounds[draw] || []).filter((r) => matches.some((m) => m.round === r));
        return (
          <section key={e.id} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-x-6">
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-3"><h2 className="sb-h2">{e.name}</h2>{e.detail.major && <span className="sb-tag">Grand Slam</span>}{e.venue && <span className="sb-muted">{e.venue}</span>}</div>
              <Link href={tournamentHref({ ...e, on: e.detail.on })} className="sb-open" aria-label={`Every round of ${e.name}`}>Every round<ChevronRight size={16} aria-hidden /></Link>
            </div>
            {rounds.map((r) => <Round key={`${draw}-${r}`} name={r} matches={matches.filter((m) => m.round === r)} sport={e.sport} league={e.league} />)}
            {matches.some((m) => !m.round) && <Round name="Matches" matches={matches.filter((m) => !m.round)} sport={e.sport} league={e.league} />}
          </section>
        );
      })}
    </div>
  );
}

export function TennisBoard(props: BoardPageProps) {
  return <BoardPage {...props}>{(events: SportEvent[]) => <Day events={events as unknown as TennisEvent[]} />}</BoardPage>;
}
