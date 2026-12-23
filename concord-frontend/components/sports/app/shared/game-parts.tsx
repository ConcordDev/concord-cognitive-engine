'use client';

/* eslint-disable @next/next/no-img-element */

/** Pieces more than one sport's board and game page use. */

import Link from 'next/link';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Side, SportEvent, Table } from '../types';
import { teamColor } from './teamColor';
import { clockTime, dayName, todayLocal } from './time';

export const gameHref = (e: SportEvent) => `/lenses/sports/${e.sport}/game/${e.id}?league=${e.league}`;
export const personHref = (sport: string, league: string, id: string) => `/lenses/sports/${sport}/player/${id}?league=${league}`;
export const teamHref = (sport: string, league: string, id: string, view?: string) => `/lenses/sports/${sport}/team/${id}${view ? `/${view}` : ''}?league=${league}`;

/** Soccer names the home side first; the American sports name the visitor first. */
const HOME_FIRST = new Set(['soccer']);
export type SideKey = 'away' | 'home';
export const sidesOf = (e: Pick<SportEvent, 'sport'>): SideKey[] => (HOME_FIRST.has(e.sport) ? ['home', 'away'] : ['away', 'home']);
export const matchName = (e: Pick<SportEvent, 'sport' | 'away' | 'home'>) => (HOME_FIRST.has(e.sport) ? `${e.home.name} v ${e.away.name}` : `${e.away.name} at ${e.home.name}`);

export const playerHref = (sport: string, league: string, team: string, id: string) => teamHref(sport, league, team, `player/${id}`);

/**
 * Where to look for a logo, best first. ESPN keeps a version of each drawn for
 * dark backgrounds, and its resizer sends about 5 KB instead of 100 KB.
 */
export function logoSources(url: string | null, px: number): string[] {
  if (!url) return [];
  const path = /^https:\/\/a\.espncdn\.com(\/i\/teamlogos\/.+)$/.exec(url)?.[1];
  if (!path) return [url];
  // A flag is the same on any background.
  const flag = path.includes('/countries/');
  const at = (p: string) => `https://a.espncdn.com/combiner/i?img=${p}&w=${px * 2}&h=${px * 2}`;
  return flag ? [at(path)] : [...new Set([at(path.replace('/500/', '/500-dark/')), at(path)])];
}
/** Sets --team, which the rows and headers tint themselves with. */
export const teamStyle = (side: Pick<Side, 'color'>, name = '--team') => ({ [name]: teamColor(side.color) }) as CSSProperties;

export function Logo({ side, size = 24 }: { side: Pick<Side, 'logo'> & Partial<Pick<Side, 'abbrev' | 'color'>>; size?: number }) {
  const [broken, setBroken] = useState<string[]>([]);
  const src = logoSources(side.logo, size).find((s) => !broken.includes(s));
  return src
    ? <img src={src} alt="" width={size} height={size} loading="lazy" className="sb-logo" style={{ width: size, height: size }} onError={() => setBroken((b) => [...b, src])} />
    : <span aria-hidden className="sb-logo sb-crest" style={{ width: size, height: size, fontSize: size * 0.4, ...teamStyle(side) }}>{side.abbrev?.slice(0, 3)}</span>;
}

/** "7:30 PM", or "Sat, Dec 26, 7:30 PM" when it isn't today. */
export function startLabel(e: Pick<SportEvent, 'start' | 'timeTbd'>): string {
  const d = new Date(e.start);
  const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const time = e.timeTbd ? 'time to be set' : clockTime(e.start);
  return key === todayLocal() ? time : `${dayName(e.start)}, ${time}`;
}

export function Status({ event }: { event: SportEvent }) {
  if (event.state === 'live') return <span className="sb-live"><span className="sb-lamp" aria-hidden />{event.statusText || 'Live'}</span>;
  if (event.state === 'scheduled') return <span>{startLabel(event)}</span>;
  return <span>{event.statusText || event.state}</span>;
}

/** Team name for a board row, linked to the team's page: the full name when there's room, letters on a phone. */
export function TeamName({ side, event }: { side: Side; event: Pick<SportEvent, 'sport' | 'league'> }) {
  const Tag = side.id ? Link : 'span';
  return (
    <Tag href={side.id ? teamHref(event.sport, event.league, side.id) : ''} className="sb-side" style={teamStyle(side)}>
      <Logo side={side} />
      <span className={`sb-team${side.winner ? ' sb-winner' : ''}`}>
        {side.rank ? <span className="sb-muted sb-rank">{side.rank}</span> : null}
        <span className="sb-wide">{side.short}</span>
        <abbr className="sb-narrow" title={side.name}>{side.abbrev || side.short}</abbr>
      </span>
    </Tag>
  );
}

/** One game on a board: the sport supplies the table, this supplies the frame and the link. */
export function GamePanel({ event, children, foot }: { event: SportEvent; children: ReactNode; foot?: ReactNode }) {
  return (
    <article className={`sb-panel sb-game${event.state === 'live' ? ' sb-is-live' : ''}`}>
      <div className="flex items-center justify-between gap-3 text-sm">
        <Status event={event} />
        <Link href={gameHref(event)} className="sb-open" aria-label={`${matchName(event)}, game page`}>Game page<ChevronRight size={16} aria-hidden /></Link>
      </div>
      {children}
      {(foot || event.note) && <div className="sb-muted flex flex-wrap gap-x-4 gap-y-1 text-sm">{foot}{event.note && <span>{event.note}</span>}</div>}
    </article>
  );
}

/** `event` and `side` link each name to that player's page. */
export function StatTable({ caption, table, limit, event, side }: { caption: string; table: Table; limit?: (p: Table['players'][number]) => boolean; event?: SportEvent; side?: 'away' | 'home' }) {
  const rows = limit ? table.players.filter(limit) : table.players;
  if (!rows.length) return null;
  const team = event && side ? event[side].id : null;
  return (
    <div className="sb-scroll" tabIndex={0} role="region" aria-label={caption}>
      <table className="sb-stats">
        <caption>{caption}</caption>
        <thead><tr><th scope="col">Player</th>{table.columns.map((c, i) => <th key={`${c}-${i}`} scope="col">{c}</th>)}</tr></thead>
        <tbody>
          {rows.map((p, i) => (
            <tr key={p.id || i}>
              <th scope="row">{team && p.id ? <Link href={playerHref(event!.sport, event!.league, team, p.id)} className="sb-name">{p.name}</Link> : p.name} {p.position && <span className="sb-muted">{p.position}</span>}</th>
              {p.stats.map((s, j) => <td key={j}>{s}</td>)}
            </tr>
          ))}
        </tbody>
        {table.totals && !limit && (
          <tfoot><tr><th scope="row">Team</th>{table.totals.map((s, j) => <td key={j}>{s}</td>)}</tr></tfoot>
        )}
      </table>
    </div>
  );
}

export function Recap({ recap }: { recap: { headline: string; body: string } | null }) {
  if (!recap) return null;
  return (
    <section className="sb-recap">
      <h2>{recap.headline}</h2>
      {recap.body.split('\n').map((p, i) => <p key={i}>{p}</p>)}
      <p className="sb-muted text-sm">From ESPN</p>
    </section>
  );
}
