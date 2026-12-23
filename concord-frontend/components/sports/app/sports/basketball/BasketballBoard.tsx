'use client';
import { useMemo } from 'react';
import Link from 'next/link';
import { BoardPage } from '../BoardPage';
import type { BoardPageProps } from '../registry';
import { gameHref } from '../../shared/game-parts';
import { NumberPlate } from '../../shared/NumberPlate';
import { BasketballRow } from './BasketballRow';
import type { BasketballDetail, BasketballEvent } from './types';

/** Each team's best scorer, highest first. ESPN's board has only one per team, so this isn't the day's top five. */
export function topScorers(events: BasketballEvent[], limit = 5) {
  return events
    .filter((e) => e.state === 'live' || e.state === 'final')
    .flatMap((e) => (['away', 'home'] as const).flatMap((s) => {
      const l = e.detail?.leaders[s];
      return l && Number.isFinite(Number(l.points)) ? [{ ...l, n: Number(l.points), team: e[s].abbrev, event: e, key: `${e.id}-${s}` }] : [];
    }))
    .sort((a, b) => b.n - a.n).slice(0, limit);
}

function Games({ events }: { events: BasketballEvent[] }) {
  const top = useMemo(() => topScorers(events), [events]);
  return (
    <div className={top.length ? 'grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_16rem]' : ''}>
      <div className="sb-games">{events.map((e) => <BasketballRow key={e.id} event={e} />)}</div>
      {top.length > 0 && (
        <aside className="sb-panel" aria-labelledby="sb-top">
          <h2 id="sb-top" className="sb-h2">Team-high scorers</h2>
          <ol className="sb-toplist">
            {top.map((t) => (
              <li key={t.key}>
                <NumberPlate value={t.n} />
                <Link href={gameHref(t.event)} className="min-w-0 truncate">{t.name} <span className="sb-muted">{t.team}</span></Link>
              </li>
            ))}
          </ol>
        </aside>
      )}
    </div>
  );
}

export function BasketballBoard(props: BoardPageProps) {
  return <BoardPage<BasketballDetail> {...props}>{(events) => <Games events={events} />}</BoardPage>;
}
