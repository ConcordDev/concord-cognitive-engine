'use client';

/**
 * BracketView — renders the live bracket / match list for any format and
 * lets the organizer report scores inline (auto-advance UI).
 *
 * - single/double elimination → a tree: one column per round, named back
 *   from the final, with undecided bouts shown as "Winners of …"
 * - round robin / swiss        → flat round-grouped match list
 */

import { useState } from 'react';
import { Swords, Check } from 'lucide-react';
import type { Tournament, TMatch, TEntrant } from './types';

function nameOf(t: Tournament, id: string | null): string {
  if (!id) return '—';
  return t.entrants.find((e) => e.id === id)?.name ?? id.slice(0, 8);
}

function MatchCard({
  t,
  m,
  canReport,
  onReport,
  busy,
}: {
  t: Tournament;
  m: TMatch;
  canReport: boolean;
  onReport: (matchId: string, a: number, b: number) => void;
  busy: boolean;
}) {
  const [a, setA] = useState(0);
  const [b, setB] = useState(0);
  const [editing, setEditing] = useState(false);
  const aName = nameOf(t, m.aId);
  const bName = nameOf(t, m.bId);
  const aWin = m.winnerId && m.winnerId === m.aId;
  const bWin = m.winnerId && m.winnerId === m.bId;

  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/80 p-2.5 text-[12px]">
      <div className={`flex items-center justify-between ${aWin ? 'font-semibold text-emerald-300' : 'text-slate-200'}`}>
        <span className="truncate">{aName}</span>
        <span className="ml-2 tabular-nums text-slate-400">{m.status !== 'pending' ? m.scoreA : ''}</span>
      </div>
      <div className="my-1 text-center text-[10px] uppercase tracking-wider text-slate-400">
        {m.status === 'bye' ? 'bye' : 'vs'}
      </div>
      <div className={`flex items-center justify-between ${bWin ? 'font-semibold text-emerald-300' : 'text-slate-200'}`}>
        <span className="truncate">{m.status === 'bye' ? '— bye —' : bName}</span>
        <span className="ml-2 tabular-nums text-slate-400">{m.status !== 'pending' && m.status !== 'bye' ? m.scoreB : ''}</span>
      </div>

      {canReport && m.status === 'pending' && m.aId && m.bId && (
        editing ? (
          <div className="mt-2 flex items-center gap-1.5">
            <input
              type="number"
              min={0}
              value={a}
              onChange={(e) => setA(Number(e.target.value))}
              aria-label={`${aName} score`}
              className="w-12 rounded bg-slate-900 px-1.5 py-0.5 text-center text-[11px]"
            />
            <span className="text-slate-600">–</span>
            <input
              type="number"
              min={0}
              value={b}
              onChange={(e) => setB(Number(e.target.value))}
              aria-label={`${bName} score`}
              className="w-12 rounded bg-slate-900 px-1.5 py-0.5 text-center text-[11px]"
            />
            {a === b && (
              <span role="note" className="text-[10px] leading-tight text-amber-300/90">
                A match needs a winner — tied scores can&apos;t be submitted.
              </span>
            )}
            <button
              onClick={() => onReport(m.id, a, b)}
              disabled={busy || a === b}
              className="ml-auto flex items-center gap-0.5 rounded bg-emerald-700 px-2 py-0.5 text-[10px] hover:bg-emerald-600 disabled:opacity-40"
            >
              <Check className="h-3 w-3" /> Submit
            </button>
          </div>
        ) : (
          <button
            onClick={() => setEditing(true)}
            className="mt-2 w-full rounded bg-amber-700/80 px-2 py-0.5 text-[10px] hover:bg-amber-600"
          >
            Report result
          </button>
        )
      )}
    </div>
  );
}

export function BracketView({
  t,
  canReport,
  onReport,
  busy,
}: {
  t: Tournament;
  canReport: boolean;
  onReport: (matchId: string, a: number, b: number) => void;
  busy: boolean;
}) {
  if (t.matches.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-slate-700 p-6 text-center text-sm text-slate-400">
        <Swords className="mx-auto mb-2 h-6 w-6 text-slate-700" />
        Bracket generates when the tournament starts.
      </div>
    );
  }

  const winners = t.matches.filter((m) => m.bracket === 'winners');
  if (winners.length > 0) return <EliminationTree t={t} winners={winners} canReport={canReport} onReport={onReport} busy={busy} />;

  const rounds = [...new Set(t.matches.map((m) => `${m.bracket}|${m.round}`))]
    .sort((x, y) => Number(x.split('|')[1]) - Number(y.split('|')[1]));

  return (
    <div
      className="grid gap-4 overflow-x-auto pb-2"
      style={{ gridTemplateColumns: `repeat(${rounds.length}, minmax(180px, 1fr))` }}
    >
      {rounds.map((rk) => {
        const [, round] = rk.split('|');
        const bouts = t.matches
          .filter((m) => `${m.bracket}|${m.round}` === rk)
          .sort((m1, m2) => m1.slotIndex - m2.slotIndex);
        return (
          <div key={rk}>
            <div className="mb-2 text-[10px] uppercase tracking-wider text-slate-400">Round {round}</div>
            <div className="space-y-2">
              {bouts.map((m) => (
                <MatchCard key={m.id} t={t} m={m} canReport={canReport} onReport={onReport} busy={busy} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** What a winners-bracket round is called, counted back from the final. */
export function roundName(round: number, totalRounds: number, doubleElim: boolean): string {
  const left = totalRounds - round;
  if (left === 0) return doubleElim ? 'Winners final' : 'Final';
  if (left === 1) return 'Semifinals';
  if (left === 2) return 'Quarterfinals';
  return `Round ${round}`;
}

/**
 * An elimination bracket drawn as a tree: every round is a column, later
 * rounds sit between the two bouts that feed them, and bouts that aren't
 * decided yet show as "Winner of …" until the server creates them.
 */
function EliminationTree({ t, winners, canReport, onReport, busy }: {
  t: Tournament; winners: TMatch[]; canReport: boolean;
  onReport: (matchId: string, a: number, b: number) => void; busy: boolean;
}) {
  const firstRound = winners.filter((m) => m.round === 1).length || 1;
  const totalRounds = Math.round(Math.log2(firstRound)) + 1;
  const doubleElim = t.matches.some((m) => m.bracket === 'grand_final');
  const columns = Array.from({ length: totalRounds }, (_, i) => {
    const round = i + 1, slots = Math.max(1, firstRound / 2 ** i);
    const byIndex = new Map(winners.filter((m) => m.round === round).map((m) => [m.slotIndex, m]));
    return { round, bouts: Array.from({ length: slots }, (_, slot) => ({ slot, match: byIndex.get(slot) || null })) };
  });
  const finals = t.matches.filter((m) => m.bracket === 'grand_final');
  const prev = (round: number, slot: number) => `${roundName(round - 1, totalRounds, doubleElim)} bouts ${slot * 2 + 1} and ${slot * 2 + 2}`;
  return (
    <div className="overflow-x-auto pb-2" role="group" aria-label="Bracket">
      <div className="grid gap-6" style={{ gridTemplateColumns: `repeat(${columns.length + finals.length}, minmax(180px, 1fr))`, minHeight: `${firstRound * 84}px` }}>
        {columns.map((c) => (
          <div key={c.round} className="flex flex-col" data-testid={`bracket-round-${c.round}`}>
            <div className="mb-2 text-[10px] uppercase tracking-wider text-slate-400">{roundName(c.round, totalRounds, doubleElim)}</div>
            <div className="flex flex-1 flex-col justify-around gap-2">
              {c.bouts.map(({ slot, match }) => match
                ? <MatchCard key={match.id} t={t} m={match} canReport={canReport} onReport={onReport} busy={busy} />
                : <div key={`tbd-${slot}`} className="rounded-lg border border-dashed border-slate-700 p-2 text-[11px] text-slate-400">Winners of {prev(c.round, slot)}</div>)}
            </div>
          </div>
        ))}
        {finals.map((m) => (
          <div key={m.id} className="flex flex-col">
            <div className="mb-2 text-[10px] uppercase tracking-wider text-slate-400">Grand final</div>
            <div className="flex flex-1 flex-col justify-around"><MatchCard t={t} m={m} canReport={canReport} onReport={onReport} busy={busy} /></div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function entrantById(t: Tournament, id: string | null): TEntrant | null {
  if (!id) return null;
  return t.entrants.find((e) => e.id === id) ?? null;
}
