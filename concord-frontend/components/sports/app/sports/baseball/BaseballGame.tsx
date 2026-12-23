'use client';
import { useState } from 'react';
import { GamePage } from '../GamePage';
import type { GamePageProps } from '../registry';
import { StatTable } from '../../shared/game-parts';
import { Bases, LineScore, Pitchers } from './BaseballRow';
import type { BaseballPage } from './types';

function Innings({ page }: { page: BaseballPage }) {
  const [scoringOnly, setScoringOnly] = useState(false);
  if (!page.halves.length) return null;
  const halves = page.halves
    .map((h) => ({ ...h, plays: scoringOnly ? h.plays.filter((p) => p.scoring) : h.plays }))
    .filter((h) => h.plays.length);
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="sb-h2">Inning by inning</h2>
        <label className="sb-check"><input type="checkbox" checked={scoringOnly} onChange={(e) => setScoringOnly(e.target.checked)} /> Runs only</label>
      </div>
      {halves.length === 0 && <p className="sb-muted">No runs yet.</p>}
      <div className="sb-innings">
        {[...halves].reverse().map((h) => (
          <section key={h.label}>
            <h3>{h.label}</h3>
            <ol>{h.plays.map((p) => <li key={p.id} className={p.scoring ? 'sb-scored' : undefined}>{p.text}{p.scoring && <span className="sb-num"> {p.away}–{p.home}</span>}</li>)}</ol>
          </section>
        ))}
      </div>
    </section>
  );
}

export function BaseballGame(props: GamePageProps) {
  const [side, setSide] = useState<'away' | 'home'>('away');
  return (
    <GamePage<BaseballPage> {...props}>
      {(page) => {
        const { event, box } = page;
        const team = box[side];
        return (
          <>
            <section className="sb-panel sb-sheet space-y-3">
              <h2 className="sr-only">Line score</h2>
              <LineScore event={event} />
              {event.detail?.situation && <Bases s={event.detail.situation} />}
              <div className="sb-muted flex flex-wrap gap-x-4 text-sm"><Pitchers event={event} /></div>
            </section>
            {(box.away || box.home) && (
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="sb-h2">Box score</h2>
                  <div className="flex gap-1" role="group" aria-label="Team">
                    {(['away', 'home'] as const).map((s) => <button key={s} type="button" className="sb-button" aria-pressed={side === s} onClick={() => setSide(s)}>{event[s].short}</button>)}
                  </div>
                </div>
                {team?.batting && <StatTable caption="Batting" table={team.batting} event={event} side={side} />}
                {team?.pitching && <StatTable caption="Pitching" table={team.pitching} event={event} side={side} />}
              </section>
            )}
            <Innings page={page} />
          </>
        );
      }}
    </GamePage>
  );
}
