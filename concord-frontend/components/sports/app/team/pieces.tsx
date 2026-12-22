'use client';

/* eslint-disable @next/next/no-img-element */

import { useMemo, useState, type PointerEvent } from 'react';
import Link from 'next/link';
import { Logo, startLabel, teamHref } from '../shared/game-parts';
import { dayName } from '../shared/time';
import type { Player, Rank, Team, TeamGame, TeamPageData } from './types';

export const sized = (url: string, w: number, h: number) => url.replace(/^https:\/\/a\.espncdn\.com(\/i\/headshots\/.+)$/, `https://a.espncdn.com/combiner/i?img=$1&w=${w}&h=${h}`);

/** A player's photo in front of their number; the number alone when there's no photo. */
export function Portrait({ player, big = false }: { player: Player; big?: boolean }) {
  const [broken, setBroken] = useState(false);
  const photo = player.photo && !broken;
  return (
    <span aria-hidden className={`tw-portrait${big ? ' tw-big' : ''}${photo ? '' : ' tw-nophoto'}`}>
      <span className="tw-number">{player.number || player.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>
      {photo && <img src={sized(player.photo!, 420, 306)} alt="" loading="lazy" onError={() => setBroken(true)} />}
    </span>
  );
}

const where = (g: TeamGame) => (g.at === 'away' ? 'at' : 'vs');
export const scoreOf = (g: TeamGame) => (g.us == null || g.them == null ? null : `${g.us}–${g.them}`);
const RESULT = { W: 'Won', L: 'Lost', D: 'Drew' } as const;
/** A level game is a draw in soccer and a tie everywhere else. */
export const resultMark = (r: TeamGame['result'], sport: string) => (r === 'D' && sport !== 'soccer' ? 'T' : r || '–');
export const resultWord = (r: TeamGame['result'], sport: string) => (r === 'D' && sport !== 'soccer' ? 'Tied' : r ? RESULT[r] : 'Played');

export function GameLine({ game, team, hasPages }: { game: TeamGame; team: Team; hasPages: boolean }) {
  const o = game.opponent;
  return (
    <li className="tw-game">
      <Logo side={o} size={34} />
      <span className="min-w-0 flex-1">
        <span className="sb-muted">{where(game)} </span>
        {o.id ? <Link href={teamHref(team.sport, team.league, o.id)} className="tw-link">{o.name}</Link> : o.name}
        <span className="sb-muted block text-sm">{game.state === 'final' ? dayName(game.start) : startLabel(game)}{game.broadcast && game.state !== 'final' ? `, ${game.broadcast}` : ''}</span>
      </span>
      {game.result && <span className={`tw-result tw-${game.result}`}><span className="sr-only">{resultWord(game.result, team.sport)} </span><span aria-hidden>{resultMark(game.result, team.sport)}</span></span>}
      {scoreOf(game) && (hasPages
        ? <Link href={`/lenses/sports/${team.sport}/game/${game.id}?league=${team.league}`} className="tw-score sb-num" aria-label={`${scoreOf(game)}, game page`}>{scoreOf(game)}</Link>
        : <span className="tw-score sb-num">{scoreOf(game)}</span>)}
    </li>
  );
}

/** Every finished game as a bar: up by how many it was won, down by how many it was lost. */
export function SeasonChart({ games, unit, sport }: { games: TeamGame[]; unit: string; sport: string }) {
  const [on, setOn] = useState<number | null>(null);
  const bars = useMemo(() => games.filter((g) => g.state === 'final' && g.us != null && g.them != null).map((g) => ({ g, by: g.us! - g.them! })), [games]);
  if (bars.length < 2) return null;
  const top = Math.max(1, ...bars.map((b) => b.by)), low = Math.max(1, ...bars.map((b) => -b.by)), all = top + low;
  const W = 1000, H = 220, step = W / bars.length, gap = Math.min(4, step * 0.28), zero = (top / all) * H;
  const wins = bars.filter((b) => b.g.result === 'W').length, losses = bars.filter((b) => b.g.result === 'L').length;
  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setOn(Math.min(bars.length - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * bars.length))));
  };
  const shown = on == null ? null : bars[on];
  return (
    <figure className="tw-chart">
      <figcaption>
        <h2 className="sb-h2">The season so far</h2>
        <p className="sb-muted text-sm">Every result by {unit}: won above the line, lost below. Biggest win by {top}, heaviest loss by {low}.</p>
      </figcaption>
      <div className="tw-plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${bars.length} games: ${wins} won, ${losses} lost. The schedule page lists each one.`} onPointerMove={pick} onPointerLeave={() => setOn(null)}>
          {bars.map(({ g, by }, i) => {
            const h = Math.max(by === 0 ? 3 : 4, (Math.abs(by) / all) * H);
            return <rect key={g.id} className={by > 0 ? 'tw-up' : by < 0 ? 'tw-down' : 'tw-level'} data-on={on === i || undefined} x={i * step + gap / 2} width={step - gap} y={by > 0 ? zero - h : by === 0 ? zero - 1.5 : zero} height={h} rx={Math.min(3, (step - gap) / 3)} />;
          })}
          <line x1="0" x2={W} y1={zero} y2={zero} className="tw-zero" vectorEffect="non-scaling-stroke" />
        </svg>
        {shown && (
          <p className="tw-tip" style={{ left: `${((on! + 0.5) / bars.length) * 100}%`, ['--shift' as string]: `${-((on! + 0.5) / bars.length) * 100}%` }}>
            <strong>{resultWord(shown.g.result, sport)} {scoreOf(shown.g)}</strong> {where(shown.g)} {shown.g.opponent.short}<span className="sb-muted block">{dayName(shown.g.start)}</span>
          </p>
        )}
      </div>
    </figure>
  );
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

/** Where the team stands in its league on one number, with every other team marked on the same line. */
export function RankLine({ rank, noun }: { rank: Rank; noun: string }) {
  const lo = Math.min(...rank.field), hi = Math.max(...rank.field), span = hi - lo || 1;
  const x = (v: number) => (rank.low ? 1 - (v - lo) / span : (v - lo) / span) * 100;
  const label = rank.id === 'scored' ? `${noun} scored` : rank.id === 'allowed' ? `${noun} allowed` : `${noun} difference`;
  return (
    <div className="tw-rank">
      <p><span>{label}{rank.perGame ? ' a game' : ''}</span><strong className="sb-num">{rank.shown}</strong></p>
      <div className="tw-strip" aria-hidden>{rank.field.map((v, i) => <i key={i} style={{ left: `${x(v)}%` }} />)}<b style={{ left: `${x(rank.value)}%` }} /></div>
      <p className="sb-muted text-sm">{ordinal(rank.rank)} of {rank.of} in the league</p>
    </div>
  );
}

export function TableSlice({ table, team }: { table: NonNullable<TeamPageData['table']>; team: Team }) {
  // A long table is shown around the team; the whole of it sits on the standings page.
  const at = table.rows.findIndex((r) => r.id === team.id);
  const from = table.rows.length <= 8 ? 0 : Math.max(0, Math.min(at - 3, table.rows.length - 7));
  const rows = table.rows.length <= 8 ? table.rows : table.rows.slice(from, from + 7);
  return (
    <div className="sb-scroll" tabIndex={0} role="region" aria-label={`${table.name || 'League'} standings`}>
      <table className="sb-stats tw-table">
        <caption className="sb-h2">{table.name || 'Standings'}</caption>
        <thead><tr><th scope="col">Team</th>{table.columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id} aria-current={r.id === team.id || undefined}>
              <th scope="row"><span className="flex items-center gap-2"><span className="sb-muted sb-num tw-place">{from + i + 1}</span><Logo side={r} size={24} />{r.id === team.id ? r.name : <Link href={teamHref(team.sport, team.league, r.id)} className="tw-link">{r.name}</Link>}</span></th>
              {r.cells.map((c, j) => <td key={j}>{c ?? '–'}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
