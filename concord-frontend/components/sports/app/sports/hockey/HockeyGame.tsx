'use client';
import { useState } from 'react';
import Link from 'next/link';
import { GamePage } from '../GamePage';
import type { GamePageProps } from '../registry';
import { BoxScore } from '../../shared/BoxScore';
import { playerHref } from '../../shared/game-parts';
import { PeriodLine } from '../../shared/PeriodLine';
import { TeamStats } from '../../shared/TeamStats';
import type { Half, HockeyPage, Skater } from './types';

const ORDINAL: Record<string, string> = { 1: '1st', 2: '2nd', 3: '3rd' };
/** Hockey's clock in a play counts up: "2nd 14:10" is 14:10 into the second. */
const at = (p: { period: string; clock: string | null }) => [ORDINAL[p.period] || p.period, p.clock].filter(Boolean).join(' ');
const abbrev = (page: HockeyPage, side: Half | null) => (side ? page.event[side].abbrev : null);

function Who({ page, side, who }: { page: HockeyPage; side: Half | null; who: Skater }) {
  const team = side && page.event[side].id;
  return <>{team && who.id ? <Link className="sb-name" href={playerHref(page.event.sport, page.event.league, team, who.id)}>{who.name}</Link> : who.name}{who.total != null && ` (${who.total})`}</>;
}

function Goals({ page }: { page: HockeyPage }) {
  if (!page.goals.length) return null;
  return (
    <section className="space-y-3">
      <div>
        <h2 className="sb-h2">Goals</h2>
        <p className="sb-muted text-sm">Numbers in brackets are for the season.</p>
      </div>
      <ol className="sb-plays sb-plays-team">
        {page.goals.map((g) => (
          <li key={g.id} className="sb-scored">
            <span className="sb-num sb-muted">{at(g)}</span>
            <span className="sb-num">{abbrev(page, g.side)}</span>
            <span className="min-w-0">
              {g.scorer ? <strong><Who page={page} side={g.side} who={g.scorer} /></strong> : g.text}
              {g.how && <>{' '}<span className="sb-tag">{g.how}</span></>}
              {g.scorer && <span className="sb-muted block text-sm">{g.assists.length ? <>Assists: {g.assists.map((a, i) => <span key={a.id || i}>{i > 0 && ', '}<Who page={page} side={g.side} who={a} /></span>)}</> : 'Unassisted'}</span>}
            </span>
            <span className="sb-num">{g.away}–{g.home}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Shootout({ page }: { page: HockeyPage }) {
  if (!page.shootout.length) return null;
  return (
    <section className="space-y-3">
      <h2 className="sb-h2">Shootout</h2>
      <ol className="sb-plays sb-plays-team">
        {page.shootout.map((a, i) => (
          <li key={a.id} className={a.scored ? 'sb-scored' : undefined}>
            <span className="sb-num sb-muted">Shot {i + 1}</span>
            <span className="sb-num">{abbrev(page, a.side)}</span>
            <span className="min-w-0">{a.name || a.text}</span>
            <span>{a.scored ? 'Scored' : 'No goal'}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Penalties({ page }: { page: HockeyPage }) {
  if (!page.penalties.length) return null;
  return (
    <section className="space-y-3">
      <h2 className="sb-h2">Penalties</h2>
      <ol className="sb-plays sb-plays-team">
        {page.penalties.map((p) => (
          <li key={p.id}>
            <span className="sb-num sb-muted">{at(p)}</span>
            <span className="sb-num">{abbrev(page, p.side)}</span>
            <span className="min-w-0">{p.name || 'Team penalty'}: {p.call}{p.on && <span className="sb-muted"> on {p.on}</span>}</span>
            <span className="sb-num">{p.minutes != null && `${p.minutes} min`}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Plays({ page }: { page: HockeyPage }) {
  const [every, setEvery] = useState(false);
  const [shown, setShown] = useState(30);
  if (!page.plays.length) return null;
  const list = page.plays.filter((p) => every || p.kind !== 'other').reverse();
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="sb-h2">Play by play</h2>
        <label className="sb-check"><input type="checkbox" checked={!every} onChange={(e) => { setEvery(!e.target.checked); setShown(30); }} /> Shots, goals and penalties only</label>
      </div>
      <ol className="sb-plays">
        {list.slice(0, shown).map((p) => (
          <li key={p.id} className={p.kind === 'goal' ? 'sb-scored' : undefined}>
            <span className="sb-num sb-muted">{at(p)}</span>
            <span className="sb-num">{abbrev(page, p.side)}</span>
            <span className="min-w-0">{p.text}</span>
            <span className="sb-num">{p.kind === 'goal' && p.away != null ? `${p.away}–${p.home}` : ''}</span>
          </li>
        ))}
      </ol>
      {list.length > shown && <button type="button" className="sb-button" onClick={() => setShown((n) => n + 60)}>Show earlier plays</button>}
    </section>
  );
}

export function HockeyGame(props: GamePageProps) {
  return (
    <GamePage<HockeyPage> {...props}>
      {(page) => (
        <>
          <section className="sb-panel sb-sheet space-y-3">
            <h2 className="sr-only">Score by period</h2>
            <PeriodLine event={page.event} unit="Goals" />
            {page.stars.length > 0 && (
              <p className="flex flex-wrap gap-x-4 text-sm"><span className="sb-muted">Three stars</span>
                {page.stars.map((s, i) => <span key={s.name}>{i + 1}. <Who page={page} side={s.side} who={{ ...s, total: null }} />{s.side && ` (${page.event[s.side].abbrev})`}</span>)}
              </p>
            )}
          </section>
          <Goals page={page} />
          <Shootout page={page} />
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <BoxScore event={page.event} box={page.box} />
            <TeamStats event={page.event} stats={page.teamStats} />
          </div>
          <Penalties page={page} />
          <Plays page={page} />
        </>
      )}
    </GamePage>
  );
}
