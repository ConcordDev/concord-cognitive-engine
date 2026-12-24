'use client';

import { startLabel } from '../../shared/game-parts';
import { NumberPlate } from '../../shared/NumberPlate';
import { PeopleSide } from '../../shared/people';
import type { TennisMatch, TennisSet } from './types';

/** A deciding tie-break played instead of a set is listed as 1–0 with the points beside it. The points are the score. */
export function setsOf(m: TennisMatch): [TennisSet, TennisSet][] {
  const [a, b] = m.sides;
  if (!a || !b) return [];
  return a.sets.map((s, i) => {
    const o = b.sets[i] || { games: null, tiebreak: null, won: false };
    const decider = s.tiebreak != null && o.tiebreak != null && (s.games ?? 0) + (o.games ?? 0) === 1;
    return decider ? [{ ...s, games: s.tiebreak, tiebreak: null }, { ...o, games: o.tiebreak, tiebreak: null }] : [s, o];
  });
}
export const setsWon = (m: TennisMatch, side: 0 | 1) => m.sides[side]?.sets.filter((s) => s.won).length ?? 0;
export const matchName = (m: TennisMatch) => m.sides.map((s) => s.name).join(' v ');

export function MatchStatus({ match: m }: { match: TennisMatch }) {
  if (m.state === 'live') return <span className="sb-live"><span className="sb-lamp" aria-hidden />{m.statusText || 'Live'}</span>;
  if (m.state === 'scheduled') return <span>{startLabel(m)}</span>;
  return <span>{m.ending === 'Walkover' ? 'Walkover, not played' : m.ending || (m.state === 'final' ? 'Finished' : m.statusText || m.state)}</span>;
}

/** One match on number plates: games in each set, then sets won. */
export function MatchCard({ match: m, sport, league, showRound = false }: { match: TennisMatch; sport: string; league: string; showRound?: boolean }) {
  const sets = setsOf(m), played = sets.length > 0;
  const where = [showRound && m.round, m.court].filter(Boolean).join(', ');
  return (
    <article className={`sb-panel sb-game sb-match${m.state === 'live' ? ' sb-is-live' : ''}`} aria-label={matchName(m)}>
      <div className="flex items-center justify-between gap-3 text-sm"><MatchStatus match={m} />{where && <span className="sb-muted truncate">{where}</span>}</div>
      <table className="sb-line sb-line-sets">
        <caption className="sr-only">Games in each set, {matchName(m)}</caption>
        <thead className={played ? undefined : 'sr-only'}><tr><th scope="col"><span className="sr-only">Player</span></th>{sets.map((_, i) => <th key={i} scope="col"><span className="sr-only">Set </span>{i + 1}</th>)}{played && <th scope="col" className="sb-total">Sets</th>}</tr></thead>
        <tbody>
          {m.sides.map((s, i) => (
            <tr key={i}>
              <th scope="row"><PeopleSide players={s.players} seed={s.seed} winner={s.winner} sport={sport} league={league} /></th>
              {sets.map((set, n) => <td key={n} className={set[i as 0 | 1].won ? 'sb-took' : 'sb-lost'}><span className="sb-setbox"><NumberPlate value={set[i as 0 | 1].games} />{set[i as 0 | 1].tiebreak != null && <sup><span className="sr-only"> tie-break </span>{set[i as 0 | 1].tiebreak}</sup>}</span></td>)}
              {played && <td className="sb-total"><NumberPlate value={setsWon(m, i as 0 | 1)} size="lg" win={s.winner} /></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </article>
  );
}
