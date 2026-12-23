'use client';

/** The whole field, best first. Each row opens that player's scorecard. */

import { Fragment, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown } from 'lucide-react';
import { useFollows } from '../../shared/follows';
import { Flag, PersonLink } from '../../shared/people';
import { clockTime } from '../../shared/time';
import { Scorecard } from './Scorecard';
import type { GolfEvent, GolfPlayer } from './types';

const FIRST = 20;
/** ESPN writes "-12"; a minus sign lines up with the plus. */
export const par = (score: string | null) => score?.replace(/^-/, '−') ?? null;
const under = (score: string | null) => (score?.startsWith('-') ? 'sb-under' : undefined);

export function Names({ player, sport, league }: { player: GolfPlayer; sport: string; league: string }) {
  const pair = player.players.length > 1;
  return <span className="min-w-0">{player.players.map((p, i) => <Fragment key={p.id || i}>{i > 0 && ' / '}{pair ? <PersonLink person={p} sport={sport} league={league} short /> : <><span className="sb-wide"><PersonLink person={p} sport={sport} league={league} /></span><span className="sb-narrow"><PersonLink person={p} sport={sport} league={league} short /></span></>}</Fragment>)}</span>;
}

export function Leaderboard({ event: e }: { event: GolfEvent }) {
  const { isFollowing } = useFollows();
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const d = e.detail, over = e.state === 'final', before = e.state === 'scheduled';
  const mine = d.players.filter((p) => p.players.some((x) => isFollowing(e.league, x.id)));
  const field = d.players.filter((p) => p.status !== 'cut' && p.status !== 'out');
  const cut = d.players.filter((p) => p.status === 'cut'), out = d.players.filter((p) => p.status === 'out');
  const rounds = before ? [] : Array.from({ length: d.rounds }, (_, i) => i);
  const now = !over && !before;
  const width = 3 + (now ? 2 : 0) + (before ? 0 : 1) + rounds.length + (over ? 1 : 0);

  const row = (p: GolfPlayer, group: string) => {
    const key = `${group}-${p.id}`, shown = open === key;
    return (
      <Fragment key={key}>
        <tr data-open={shown || undefined}>
          <td className="sb-num sb-place">{p.position || '–'}</td>
          <th scope="row"><span className="sb-ranked">{p.players.map((x, i) => <Flag key={x.id || i} person={x} size={24} />)}<Names player={p} sport={e.sport} league={e.league} />
            {p.playoff && <span className="sb-tag">Playoff</span>}
            {now && p.moved !== 0 && <span className={`sb-roomy ${p.moved > 0 ? 'sb-up' : 'sb-down'}`}>{p.moved > 0 ? <ArrowUp size={14} aria-hidden /> : <ArrowDown size={14} aria-hidden />}<span className="sr-only">{p.moved > 0 ? 'Up ' : 'Down '}</span>{Math.abs(p.moved)}</span>}
          </span></th>
          {before
            ? <td>{p.teeTime ? clockTime(p.teeTime) : '–'}</td>
            : <td><span className={`sb-plate sb-topar${p.winner || (now && p.position?.replace('T', '') === '1') ? ' sb-win' : ''} ${under(p.score) || ''}`}>{par(p.score) ?? '–'}</span></td>}
          {now && <><td className={under(p.today)}>{par(p.today) ?? '–'}</td><td>{p.thru || (p.teeTime ? clockTime(p.teeTime) : p.statusText || '–')}</td></>}
          {rounds.map((r) => <td key={r} className="sb-roomy">{p.rounds[r] ?? '–'}</td>)}
          {over && <td className="sb-roomy">{p.strokes ?? '–'}</td>}
          <td>{!before && <button type="button" className="sb-icon" aria-expanded={shown} aria-label={`${p.name}, scorecard`} onClick={() => setOpen(shown ? null : key)}><ChevronDown size={18} aria-hidden /></button>}</td>
        </tr>
        {shown && <tr className="sb-opened"><td colSpan={width}><Scorecard event={e} player={p.id} /></td></tr>}
      </Fragment>
    );
  };
  const band = (name: ReactNode) => <tr className="sb-band"><th scope="rowgroup" colSpan={width}>{name}</th></tr>;
  const shownField = all ? field : field.slice(0, FIRST);
  return (
    <section className="sb-panel space-y-3" aria-label="Leaderboard">
      <table className="sb-stats sb-leaders">
        <caption className="sr-only">{e.name}, {before ? 'the field' : 'leaderboard'}</caption>
        <thead><tr>
          <th scope="col"><abbr title="Position">Pos</abbr></th><th scope="col">Player</th>
          <th scope="col">{before ? 'Tee time' : 'To par'}</th>
          {now && <><th scope="col">Today</th><th scope="col">Thru</th></>}
          {rounds.map((r) => <th key={r} scope="col" className="sb-roomy"><abbr title={`Round ${r + 1}`}>R{r + 1}</abbr></th>)}
          {over && <th scope="col" className="sb-roomy">Total</th>}
          <th scope="col"><span className="sr-only">Scorecard</span></th>
        </tr></thead>
        {mine.length > 0 && <tbody>{band('Players you follow')}{mine.map((p) => row(p, 'mine'))}{band('Everyone')}</tbody>}
        <tbody>{shownField.map((p) => row(p, 'all'))}</tbody>
        {all && cut.length > 0 && <tbody>{band('Missed the cut')}{cut.map((p) => row(p, 'cut'))}</tbody>}
        {all && out.length > 0 && <tbody>{band('Withdrew or disqualified')}{out.map((p) => row(p, 'out'))}</tbody>}
      </table>
      {now && d.players.some((p) => p.thru?.endsWith('*')) && <p className="sb-muted text-sm">* started on the 10th hole</p>}
      {(field.length > FIRST || cut.length > 0 || out.length > 0) && <button type="button" className="sb-button" aria-expanded={all} onClick={() => setAll((v) => !v)}>{all ? 'Show the leaders' : `Show all ${d.players.length}`}</button>}
    </section>
  );
}
