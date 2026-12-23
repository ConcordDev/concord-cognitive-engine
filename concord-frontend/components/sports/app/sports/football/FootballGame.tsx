'use client';
import { useState } from 'react';
import { GamePage } from '../GamePage';
import type { GamePageProps } from '../registry';
import { StatTable } from '../../shared/game-parts';
import { PeriodLine } from '../../shared/PeriodLine';
import { TeamStats } from '../../shared/TeamStats';
import { Field } from './Field';
import type { Drive, FootballPage, Half } from './types';

const at = (p: { period: string; clock: string | null }) => `${p.period.endsWith('OT') ? p.period : `Q${p.period}`}${p.clock ? ` ${p.clock}` : ''}`;

function Scoring({ page }: { page: FootballPage }) {
  if (!page.scoring.length) return null;
  return (
    <section className="space-y-3">
      <h2 className="sb-h2">Scoring</h2>
      <ol className="sb-plays">
        {page.scoring.map((p) => (
          <li key={p.id} className="sb-scored">
            <span className="sb-num sb-muted">{at(p)}</span>
            <span className="sb-num">{p.side && page.event[p.side].abbrev}</span>
            <span className="min-w-0">{p.kind && <strong>{p.kind}. </strong>}{p.text}</span>
            <span className="sb-num">{p.away}–{p.home}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function BoxScore({ page }: { page: FootballPage }) {
  const [side, setSide] = useState<Half>('away');
  if (!page.box.away && !page.box.home) return null;
  const tables = page.box[side] || [];
  return (
    <section className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="sb-h2">Box score</h2>
        <div className="flex gap-1" role="group" aria-label="Team">
          {(['away', 'home'] as const).map((s) => <button key={s} type="button" className="sb-button" aria-pressed={side === s} onClick={() => setSide(s)}>{page.event[s].short}</button>)}
        </div>
      </div>
      {tables.length
        ? tables.map((t) => <StatTable key={t.name} caption={t.name} table={t.table} event={page.event} side={side} />)
        : <p className="sb-muted">ESPN has no box score for {page.event[side].name} yet.</p>}
    </section>
  );
}

function DriveRow({ drive, page, open }: { drive: Drive; page: FootballPage; open: boolean }) {
  const outcome = drive.result || (page.event.state === 'live' ? 'In progress' : 'No result given');
  return (
    <li>
      <details open={open} className="sb-drive">
        <summary>
          <span className="sb-num">{drive.side && page.event[drive.side].abbrev}</span>
          <span className={drive.scored ? 'sb-scored' : undefined}>{outcome}</span>
          <span className="sb-muted">{[drive.summary, drive.start && `from ${drive.start}`].filter(Boolean).join(', ')}</span>
        </summary>
        <ol>
          {drive.plays.map((p) => (
            <li key={p.id} className={p.scoring ? 'sb-scored' : undefined}>
              <span className="sb-num sb-muted">{at(p)}{p.down && `, ${p.down}`}</span>
              <span>{p.text}{p.scoring && <span className="sb-num"> {p.away}–{p.home}</span>}</span>
            </li>
          ))}
        </ol>
      </details>
    </li>
  );
}

function Drives({ page }: { page: FootballPage }) {
  const [scoringOnly, setScoringOnly] = useState(false);
  if (!page.drives.length) return null;
  const list = page.drives.filter((d) => d.scored || !scoringOnly).reverse();
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="sb-h2">Drive by drive</h2>
        <label className="sb-check"><input type="checkbox" checked={scoringOnly} onChange={(e) => setScoringOnly(e.target.checked)} /> Scoring drives only</label>
      </div>
      {list.length === 0 && <p className="sb-muted">No scoring drives yet.</p>}
      <ol>{list.map((d) => <DriveRow key={d.id} drive={d} page={page} open={page.event.state === 'live' && d === page.drives.at(-1)} />)}</ol>
    </section>
  );
}

export function FootballGame(props: GamePageProps) {
  return (
    <GamePage<FootballPage> {...props}>
      {(page) => (
        <>
          <section className="sb-panel sb-sheet space-y-3">
            <h2 className="sr-only">Score by quarter</h2>
            <PeriodLine event={page.event} />
            <Field event={page.event} />
            {page.event.detail?.situation?.lastPlay && <p className="text-sm"><span className="sb-muted">Last play: </span>{page.event.detail.situation.lastPlay}</p>}
          </section>
          <Scoring page={page} />
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <BoxScore page={page} />
            <TeamStats event={page.event} stats={page.teamStats} />
          </div>
          <Drives page={page} />
        </>
      )}
    </GamePage>
  );
}
