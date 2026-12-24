'use client';
import Link from 'next/link';
import { BoardFrame, UpdatedAt } from '../../shared/BoardFrame';
import { dayName } from '../../shared/time';
import type { Board } from '../../types';
import { leagueLabel } from '../leagues';
import type { BoardPageProps } from '../registry';
import { useSportBoard } from '../useSportBoard';
import { Tournament } from './Tournament';
import type { GolfDetail, GolfEvent } from './types';

/** The tournament being played, or the last one. */
export function GolfBoard({ sport, league }: BoardPageProps) {
  const board = useSportBoard<GolfDetail>(league, null);
  const l = sport.leagues.find((x) => x.id === league) || sport.leagues[0];
  const name = leagueLabel(sport, l);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <p>
          {board.data && board.data.events.every((e) => e.state === 'final') && board.data.events.length > 0 && 'The latest tournament is over. '}
          {board.data?.nextName && board.data.next && <>Next: <Link href={`/lenses/sports/golf/schedule?league=${league}`} className="tw-link underline underline-offset-4">{board.data.nextName}</Link>, {dayName(board.data.next)}</>}
        </p>
        {board.data && <UpdatedAt at={board.data.fetchedAt} error={board.error} onRefresh={board.refresh} />}
      </div>
      <BoardFrame<Board<GolfDetail>> board={board} isEmpty={(b) => !b.events.length} empty={{ title: 'No tournament', why: `ESPN lists no ${name} tournament right now.` }} loading="Loading leaderboard" failed="No leaderboard right now">
        {(b) => <>{(b.events as unknown as GolfEvent[]).map((e) => <Tournament key={e.id} event={e} at={b.fetchedAt} />)}</>}
      </BoardFrame>
    </div>
  );
}
