'use client';

/* eslint-disable @next/next/no-img-element */

/**
 * One player, inside their team's world: /lenses/sports/<sport>/team/<id>/player/<id>.
 * The team page has already set the colours and light, so this only lays out the player.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { BoardFrame, UpdatedAt } from '../shared/BoardFrame';
import { Logo, teamHref } from '../shared/game-parts';
import { calendarDate, dayName } from '../shared/time';
import { useLiveBoard, type LiveBoard } from '../shared/useLiveBoard';
import { lensCall } from '@/lib/lens-kit/api';
import { figure } from './numbers';
import { resultMark, resultWord, sized } from './pieces';
import type { CareerTable, PlayerPageData, Team } from './types';
import type { World } from './world';

type Person = PlayerPageData['player'];

/** `under` is the line below the name; `mark` stands in when there's no photo. */
export function PlayerHero({ data, mark, under, place, world, board }: { data: PlayerPageData; mark: Pick<Team, 'logo'> & Partial<Pick<Team, 'abbrev' | 'color'>>; under: ReactNode; place: string; world: World; board: LiveBoard<PlayerPageData> }) {
  const p = data.player;
  const [broken, setBroken] = useState(false);
  // "Shai Gilgeous-Alexander" splits after the first name; "Gabriel" is all surname.
  const [first, ...rest] = p.name.split(' ');
  const last = rest.join(' ');
  const longest = Math.max(...(last || first).split(/[\s-]+/).map((w) => w.length), 5);
  const photo = p.photo && !broken;
  return (
    <header className="tw-hero tw-person" data-stage="right" data-voice={world.voice}>
      <div className="tw-figure" data-photo={photo ? '' : undefined} aria-hidden>
        {p.number && <span>{p.number}</span>}
        {photo ? <img src={sized(p.photo!, 900, 654)} alt="" onError={() => setBroken(true)} /> : !p.number && <Logo side={mark} size={250} />}
      </div>
      <div className="tw-names">
        <h1 style={{ ['--len' as string]: longest }}>{last && <><span className="tw-place-name">{first}</span>{' '}</>}<span className="tw-nick">{last || first}</span></h1>
        <div className="tw-under">
          <span>{[p.number && `No. ${p.number}`, p.positionName].filter(Boolean).join(', ')}</span>
          {under}
          {p.injury && <span className="sb-warn">{p.injury.status}</span>}
          <UpdatedAt at={data.fetchedAt} error={board.error} onRefresh={board.refresh} what="numbers" />
        </div>
      </div>
      {data.season && data.season.stats.length > 0 && (
        <section className="tw-deck tw-season" aria-label={data.season.name || 'This season'}>
          {data.season.name && <h2 className="sb-muted">{data.season.name.replace(/ stats$/i, '')}</h2>}
          <dl data-long={data.season.stats.some((s) => s.value.length > 8) || undefined}>{data.season.stats.map((s) => (
            <div key={s.name}><dt>{s.name}</dt><dd>{s.value}</dd>{s.rank && <dd className="tw-ranked">{s.rank.replace(/^Tied-/i, 'Tied ')} {place}</dd>}</div>
          ))}</dl>
        </section>
      )}
    </header>
  );
}

/** What the chart opens on. A pitcher's table lists home runs too, but they're ones given up. */
const FIRST_PICK = ['PTS', 'TOT', 'YDS', 'HR', 'WINS', 'K', 'SO', 'G'], PITCHING = ['K', 'SO'];
/** A column can be drawn when at least two seasons hold a plain number of zero or more. */
const drawable = (t: CareerTable, i: number) => {
  const n = t.rows.map((r) => figure(r.cells[i]));
  return n.filter((v) => v != null).length > 1 && n.every((v) => v == null || v >= 0) && n.some((v) => v) && !t.rows.some((r) => /[:/]|\d-/.test(r.cells[i] || ''));
};
const cell = (v: string | null | undefined) => (!v || /^-+$/.test(v) ? '–' : v);
const firstColumn = (t: CareerTable) => {
  const can = t.columns.map((_, i) => i).filter((i) => drawable(t, i));
  for (const label of t.columns.some((c) => c.label === 'IP') ? PITCHING : FIRST_PICK) { const i = can.find((x) => t.columns[x].label === label); if (i != null) return i; }
  return can.find((i) => !/^G[PS]$/.test(t.columns[i].label)) ?? can[0] ?? null;
};

function CareerChart({ table, column }: { table: CareerTable; column: number }) {
  const bars = table.rows.map((r) => ({ season: r.season, team: r.team, shown: r.cells[column], n: figure(r.cells[column]) })).filter((b) => b.n != null);
  const top = Math.max(...bars.map((b) => b.n!));
  const strip = useRef<HTMLDivElement>(null);
  // On a phone the seasons run off the side; open on the latest.
  useEffect(() => { if (strip.current) strip.current.scrollLeft = strip.current.scrollWidth; }, [table.id]);
  const moved = new Set(bars.map((b) => b.team)).size > 1;
  return (
    <figure className="tw-career">
      <figcaption><h3 className="sb-h2">{table.columns[column].name} by season</h3></figcaption>
      <div ref={strip} className="sb-scroll" tabIndex={0} role="region" aria-label={`${table.columns[column].name} by season, chart`}>
        <ol>{bars.map((b, i) => (
          <li key={i} data-latest={i === bars.length - 1 || undefined}>
            <strong>{b.shown}</strong><i style={{ height: `${(b.n! / top) * 9.5}rem` }} aria-hidden /><span>{b.season}</span>{moved && <span className="sb-muted">{b.team}</span>}
          </li>
        ))}</ol>
      </div>
    </figure>
  );
}

export function Career({ tables, seasons }: { tables: CareerTable[]; seasons: boolean }) {
  const [open, setOpen] = useState(0);
  const [picked, setPicked] = useState<Record<string, number>>({});
  const table = tables[Math.min(open, tables.length - 1)];
  const column = seasons ? picked[table.id] ?? firstColumn(table) : null;
  const rows = seasons ? [...table.rows].reverse() : table.rows;
  const teams = table.rows.some((r) => r.team);
  return (
    <section className="sb-panel tw-full" aria-labelledby="tw-career">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="tw-career" className="sb-h2">{seasons ? 'Career' : 'This season'}</h2>
        {tables.length > 1 && <div className="flex flex-wrap gap-1" role="group" aria-label="Kind of numbers">{tables.map((t, i) => <button key={t.id} type="button" className="sb-button" aria-pressed={t === table} onClick={() => setOpen(i)}>{t.name}</button>)}</div>}
      </div>
      {column != null && <CareerChart table={table} column={column} />}
      <div className="sb-scroll" tabIndex={0} role="region" aria-label={`${table.name}, table`}>
        <table className="sb-stats tw-table">
          <caption className="sr-only">{table.name}</caption>
          <thead><tr><th scope="col">{seasons ? 'Season' : 'Competition'}</th>{teams && <th scope="col">Team</th>}{table.columns.map((c, i) => (
            <th key={i} scope="col">{seasons && drawable(table, i)
              ? <button type="button" title={`Chart ${c.name}`} aria-pressed={i === column} onClick={() => setPicked((s) => ({ ...s, [table.id]: i }))}>{c.label}</button>
              : <abbr title={c.name}>{c.label}</abbr>}</th>
          ))}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}><th scope="row">{r.season}</th>{teams && <td>{r.team}</td>}{table.columns.map((_, j) => <td key={j} data-on={j === column || undefined}>{cell(r.cells[j])}</td>)}</tr>)}</tbody>
          {table.total && <tfoot><tr><th scope="row">Career</th>{teams && <td />}{table.columns.map((_, j) => <td key={j}>{cell(table.total![j])}</td>)}</tr></tfoot>}
        </table>
      </div>
      {column != null && <p className="sb-muted text-sm">Pick a column heading to chart it.</p>}
    </section>
  );
}

function Recent({ recent, team, hasPages }: { recent: NonNullable<PlayerPageData['recent']>; team: Team; hasPages: boolean }) {
  // A soccer player's last games mix competitions, so those opponents may have no page here.
  const known = team.sport !== 'soccer';
  return (
    <section className="sb-panel tw-full" aria-labelledby="tw-recent">
      <h2 id="tw-recent" className="sb-h2">{recent.name}</h2>
      <div className="sb-scroll" tabIndex={0} role="region" aria-label={recent.name}>
        <table className="sb-stats tw-table tw-log">
          <caption className="sr-only">{recent.name}</caption>
          <thead><tr><th scope="col">Game</th><th scope="col">Result</th>{recent.columns.map((c, i) => <th key={i} scope="col"><abbr title={c.name}>{c.label}</abbr></th>)}</tr></thead>
          <tbody>{recent.rows.map((g) => (
            <tr key={g.id}>
              <th scope="row"><span className="flex items-center gap-2"><Logo side={g.opponent} size={26} /><span>
                <span className="sb-muted">{g.at === 'away' ? 'at' : 'vs'} </span>
                {known && g.opponent.id ? <Link href={teamHref(team.sport, team.league, g.opponent.id)} className="tw-link">{g.opponent.abbrev || g.opponent.name}</Link> : g.opponent.abbrev || g.opponent.name}
                <span className="sb-muted block text-sm">{dayName(g.start)}</span>
              </span></span></th>
              <td><span className="tw-outcome"><span className={`tw-result tw-${g.result}`}><span className="sr-only">{resultWord(g.result, team.sport)} </span><span aria-hidden>{resultMark(g.result, team.sport)}</span></span>
                {g.score && (hasPages ? <Link href={`/lenses/sports/${team.sport}/game/${g.id}?league=${team.league}`} className="tw-link" aria-label={`${g.score}, game page`}>{g.score}</Link> : <span>{g.score}</span>)}</span></td>
              {recent.columns.map((_, j) => <td key={j}>{cell(g.cells[j])}</td>)}
            </tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  );
}

export function About({ p }: { p: Person }) {
  const facts = [
    [p.age != null && 'Age', p.age], ['Born', p.born && calendarDate(p.born)], ['From', p.from], ['Height', p.height], ['Weight', p.weight], [p.hand?.includes('/') ? 'Bats and throws' : 'Hand', p.hand],
    ['College', p.college], ['Draft', p.draft], ['Experience', p.experience], ['First season', p.debut],
  ].filter(([k, v]) => k && v) as [string, string | number][];
  if (!facts.length) return null;
  return <section className="sb-panel tw-about"><h2 className="sb-h2">About {p.name}</h2><dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>;
}

export function Awards({ awards }: { awards: PlayerPageData['awards'] }) {
  const [all, setAll] = useState(false);
  if (!awards.length) return null;
  return (
    <section className="sb-panel tw-awards"><h2 className="sb-h2">Awards</h2>
      <ul>{(all ? awards : awards.slice(0, 6)).map((a) => <li key={a.name}><strong className="sb-num">{a.times || '1x'}</strong><span>{a.name}<span className="sb-muted block text-sm">{a.seasons.join(', ')}</span></span></li>)}</ul>
      {awards.length > 6 && !all && <button type="button" className="sb-button" onClick={() => setAll(true)}>Show all {awards.length}</button>}
    </section>
  );
}

export function PlayerView({ team, playerId, world, hasPages }: { team: Team; playerId: string; world: World; hasPages: boolean }) {
  const board = useLiveBoard<PlayerPageData>(`player:${team.league}:${playerId}`, () => lensCall<PlayerPageData>('sports', 'sport-player', { league: team.league, athleteId: playerId }), () => false);
  return (
    <BoardFrame<PlayerPageData> board={board} isEmpty={() => false} empty={{ title: '', why: '' }} loading="Loading player" failed="This player’s page didn’t load">
      {(d) => (
        <div key={d.player.id} className="tw">
          <PlayerHero data={d} mark={team} under={<Link href={teamHref(team.sport, team.league, team.id)} className="tw-link">{team.name}</Link>} place="in the league" world={world} board={board} />
          {d.missing.length > 0 && <p role="status" className="sb-warn text-sm">Missing right now because ESPN didn’t answer: {d.missing.join(', ')}.</p>}
          <div className="tw-grid tw-view">
            {d.career.length > 0 && <Career tables={d.career} seasons={d.career[0].id !== 'competitions'} />}
            {d.recent && d.recent.rows.length > 0 && <Recent recent={d.recent} team={team} hasPages={hasPages} />}
            <div className="tw-pair tw-full"><About p={d.player} /><Awards awards={d.awards} /></div>
          </div>
        </div>
      )}
    </BoardFrame>
  );
}
