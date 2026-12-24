'use client';
import { useState } from 'react';
import { BoardPage } from '../BoardPage';
import type { BoardPageProps } from '../registry';
import { boardDay } from '../../shared/time';
import { FootballRow } from './FootballRow';
import type { FootballDetail, FootballEvent } from './types';

const localDay = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** A week runs over several days: what's on now, then the days still to come, then the days already played, latest first. */
export function weekSections(events: FootballEvent[]) {
  const live = events.filter((e) => e.state === 'live' || e.state === 'delayed');
  const rest = events.filter((e) => !live.includes(e));
  const byDay = new Map<string, FootballEvent[]>();
  for (const e of rest) byDay.set(localDay(e.start), [...(byDay.get(localDay(e.start)) || []), e]);
  const days = [...byDay].sort(([a], [b]) => a.localeCompare(b));
  const ahead = days.filter(([, g]) => g.some((e) => e.state === 'scheduled'));
  const done = days.filter((d) => !ahead.includes(d)).reverse();
  return [...(live.length ? [{ title: 'On now', games: live }] : []), ...[...ahead, ...done].map(([day, games]) => ({ title: boardDay(day), games }))];
}

function Week({ events, college }: { events: FootballEvent[]; college: boolean }) {
  const [rankedOnly, setRankedOnly] = useState(false);
  const ranked = events.filter((e) => e.away.rank || e.home.rank);
  const shown = rankedOnly && ranked.length ? ranked : events;
  return (
    <div className="space-y-6">
      {college && ranked.length > 0 && ranked.length < events.length && (
        <label className="sb-check"><input type="checkbox" checked={rankedOnly} onChange={(e) => setRankedOnly(e.target.checked)} /> Top 25 only ({ranked.length} of {events.length} games)</label>
      )}
      {weekSections(shown).map((s) => (
        <section key={s.title} className="space-y-3" aria-label={s.title}>
          <h2 className="sb-h2">{s.title}</h2>
          <div className="sb-games">{s.games.map((e) => <FootballRow key={e.id} event={e} />)}</div>
        </section>
      ))}
    </div>
  );
}

export function FootballBoard(props: BoardPageProps) {
  return <BoardPage<FootballDetail> {...props}>{(events) => <Week key={props.league} events={events} college={props.league === 'ncaaf'} />}</BoardPage>;
}
