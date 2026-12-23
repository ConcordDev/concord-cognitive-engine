'use client';
import { useState } from 'react';
import { GamePage } from '../GamePage';
import type { GamePageProps } from '../registry';
import { StatTable } from '../../shared/game-parts';
import { BasketballLine } from './BasketballRow';
import type { BasketballPage, BasketballPlay } from './types';

function Plays({ page }: { page: BasketballPage }) {
  const [scoringOnly, setScoringOnly] = useState(true);
  const [shown, setShown] = useState(30);
  if (!page.plays.length) return null;
  const list = page.plays.filter((p) => p.scoring || !scoringOnly).reverse();
  const team = (p: BasketballPlay) => (p.side ? page.event[p.side].abbrev : '');
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="sb-h2">Play by play</h2>
        <label className="sb-check"><input type="checkbox" checked={scoringOnly} onChange={(e) => { setScoringOnly(e.target.checked); setShown(30); }} /> Baskets only</label>
      </div>
      <ol className="sb-plays">
        {list.slice(0, shown).map((p) => (
          <li key={p.id} className={p.scoring ? 'sb-scored' : undefined}>
            <span className="sb-num sb-muted">{p.period.endsWith('H') || p.period.endsWith('OT') ? p.period : `Q${p.period}`} {p.clock}</span>
            <span className="sb-num">{team(p)}</span>
            <span className="min-w-0">{p.text}</span>
            <span className="sb-num">{p.scoring ? `${p.away}–${p.home}` : ''}</span>
          </li>
        ))}
      </ol>
      {list.length > shown && <button type="button" className="sb-button" onClick={() => setShown((n) => n + 60)}>Show earlier plays</button>}
    </section>
  );
}

function BoxScore({ page }: { page: BasketballPage }) {
  const [side, setSide] = useState<'away' | 'home'>('away');
  const table = page.box[side];
  if (!page.box.away && !page.box.home) return null;
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="sb-h2">Box score</h2>
        <div className="flex gap-1" role="group" aria-label="Team">
          {(['away', 'home'] as const).map((s) => <button key={s} type="button" className="sb-button" aria-pressed={side === s} onClick={() => setSide(s)}>{page.event[s].short}</button>)}
        </div>
      </div>
      {table ? (
        <>
          <StatTable caption="Starters" table={table} event={page.event} side={side} limit={(p) => p.starter && !!p.played} />
          <StatTable caption="Bench" table={table} event={page.event} side={side} limit={(p) => !p.starter && !!p.played} />
          {table.players.some((p) => !p.played) && <p className="sb-muted text-sm">Did not play: {table.players.filter((p) => !p.played).map((p) => p.name).join(', ')}</p>}
        </>
      ) : <p className="sb-muted">ESPN has no box score for {page.event[side].name} yet.</p>}
    </section>
  );
}

export function BasketballGame(props: GamePageProps) {
  return (
    <GamePage<BasketballPage> {...props}>
      {(page) => (
        <>
          <section className="sb-panel sb-sheet"><h2 className="sr-only">Score by period</h2><BasketballLine event={page.event} /></section>
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <BoxScore page={page} />
            {page.teamStats.length > 0 && (
              <section>
                <table className="sb-compare">
                  <caption className="sb-h2">Team stats</caption>
                  <thead><tr><th scope="col">{page.event.away.abbrev}</th><th scope="col"><span className="sr-only">Stat</span></th><th scope="col">{page.event.home.abbrev}</th></tr></thead>
                  <tbody>{page.teamStats.map((s) => <tr key={s.label}><td>{s.away}</td><th scope="row">{s.label}</th><td>{s.home}</td></tr>)}</tbody>
                </table>
              </section>
            )}
          </div>
          <Plays page={page} />
        </>
      )}
    </GamePage>
  );
}
