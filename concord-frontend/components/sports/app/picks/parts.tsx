'use client';

/** Pieces the pick'em pages share. */

import { useState, type ReactNode } from 'react';
import { Check, Clock, Minus, X } from 'lucide-react';
import { Logo } from '../shared/game-parts';
import { leagueLabel, SPORT_INFO } from '../sports/leagues';
import type { PickResult, Tally } from './types';

const MARKS = { won: [Check, 'Right'], lost: [X, 'Wrong'], void: [Minus, 'Doesn’t count'], pending: [Clock, 'Waiting'] } as const;

/** "College football", not just "College": these lists mix sports. */
export function leagueOf(p: { sport: string; league: string }): string {
  const sport = SPORT_INFO.find((s) => s.id === p.sport), league = sport?.leagues.find((l) => l.id === p.league);
  return sport && league ? leagueLabel(sport, league) : p.league;
}

/** The badge of whoever was picked. A draw has none, but keeps the space so names line up. */
export const PickMark = ({ logo, name, size = 28 }: { logo: string | null; name: string; size?: number }) =>
  (name === 'Draw' && !logo ? <span className="flex-none" style={{ width: size }} aria-hidden /> : <Logo side={{ logo, abbrev: name }} size={size} />);

/** How a pick turned out: a mark and a word, never colour alone. */
export function Outcome({ result, why, waiting }: { result: PickResult; why?: string | null; waiting?: string }) {
  const [Icon, word] = MARKS[result];
  return <span className="sb-outcome" data-result={result}><Icon size={16} strokeWidth={2.6} aria-hidden />{result === 'pending' ? waiting || word : word}{result === 'void' && why ? `: ${why.toLowerCase()}` : ''}</span>;
}

/** "12–5", right then wrong, read out as words. */
export const Score = ({ of }: { of: Pick<Tally, 'won' | 'lost'> }) => <span className="sb-num"><span aria-hidden>{of.won}–{of.lost}</span><span className="sr-only">{of.won} right, {of.lost} wrong</span></span>;

/** Something that can't be undone: asks once, where it was pressed. */
export function Sure({ label, ask, yes, onYes }: { label: ReactNode; ask: string; yes: string; onYes: () => Promise<string | null> }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (!asking) return <button type="button" className="sb-button" onClick={() => setAsking(true)}>{label}</button>;
  return (
    <span className="flex flex-wrap items-center gap-2" role="group" aria-label={ask}>
      <span>{ask}</span>
      <button type="button" className="sb-button" autoFocus disabled={busy} onClick={async () => { setBusy(true); setNote(await onYes()); setBusy(false); }}>{yes}</button>
      <button type="button" className="sb-button" onClick={() => { setAsking(false); setNote(null); }}>Cancel</button>
      {note && <span role="alert" className="sb-warn text-sm">{note}</span>}
    </span>
  );
}
