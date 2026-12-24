'use client';

/** The world ranking in tennis, the season's points in golf: followed players first, then the list. */

import { useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { lensCall } from '@/lib/lens-kit/api';
import { BoardFrame, UpdatedAt } from '../shared/BoardFrame';
import { FollowButton } from '../shared/FollowButton';
import { useFollows } from '../shared/follows';
import { Flag, PersonLink } from '../shared/people';
import { useLiveBoard } from '../shared/useLiveBoard';
import type { Ranking, RankRow } from '../types';
import type { SportDef } from './registry';

const FIRST = 50;
const Moved = ({ by }: { by: number }) => (by === 0 ? null : (
  <span className={by > 0 ? 'sb-up' : 'sb-down'}>{by > 0 ? <ArrowUp size={14} aria-hidden /> : <ArrowDown size={14} aria-hidden />}<span className="sr-only">{by > 0 ? 'Up ' : 'Down '}</span>{Math.abs(by)}</span>
));

export function RankingView({ sport, league }: { sport: SportDef; league: string }) {
  const board = useLiveBoard<Ranking>(`ranking:${league}`, () => lensCall<Ranking>('sports', 'sport-ranking', { league }), () => false);
  const { isFollowing, signedIn } = useFollows();
  const [all, setAll] = useState(false);
  const row = (r: RankRow, group: string) => (
    <tr key={`${group}-${r.id}`}>
      <th scope="row"><span className="sb-ranked"><span className="sb-num sb-place">{r.rank}</span><Flag person={r} size={26} /><span className="min-w-0"><PersonLink person={r} sport={sport.id} league={league} />{r.country && <span className="sb-muted block text-sm" aria-hidden>{r.country}</span>}</span><Moved by={r.moved} /></span></th>
      {r.cells.map((c, i) => <td key={i}>{c || '–'}</td>)}
      {signedIn && <td><FollowButton league={league} team={r} /></td>}
    </tr>
  );
  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <h1 className="sb-title">{board.data?.name || 'Ranking'}</h1>
        {board.data && <UpdatedAt at={board.data.fetchedAt} error={board.error} onRefresh={board.refresh} what="ranking" />}
      </header>
      <BoardFrame<Ranking> board={board} isEmpty={(d) => !d.rows.length} empty={{ title: 'No ranking yet', why: 'ESPN hasn’t published one for this season.' }} loading="Loading ranking" failed="The ranking didn’t load">
        {(d) => {
          const mine = d.rows.filter((r) => isFollowing(league, r.id));
          return (
            <section className="sb-panel space-y-3">
              <div className="sb-scroll" tabIndex={0} role="region" aria-label={d.name}>
                <table className="sb-stats sb-ranking">
                  <caption className="sr-only">{d.name}</caption>
                  <thead><tr><th scope="col">Player</th>{d.columns.map((c) => <th key={c.name} scope="col"><abbr title={c.name}>{c.label}</abbr></th>)}{signedIn && <th scope="col"><span className="sr-only">Follow</span></th>}</tr></thead>
                  {mine.length > 0 && <tbody><tr className="sb-band"><th scope="rowgroup" colSpan={d.columns.length + 2}>Players you follow</th></tr>{mine.map((r) => row(r, 'mine'))}<tr className="sb-band"><th scope="rowgroup" colSpan={d.columns.length + 2}>Everyone</th></tr></tbody>}
                  <tbody>{(all ? d.rows : d.rows.slice(0, FIRST)).map((r) => row(r, 'all'))}</tbody>
                </table>
              </div>
              {d.rows.length > FIRST && <button type="button" className="sb-button" aria-expanded={all} onClick={() => setAll((v) => !v)}>{all ? `Show the top ${FIRST}` : `Show all ${d.rows.length}`}</button>}
            </section>
          );
        }}
      </BoardFrame>
    </div>
  );
}
