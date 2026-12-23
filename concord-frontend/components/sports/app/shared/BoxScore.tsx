'use client';
import { useState } from 'react';
import type { SportEvent, Table } from '../types';
import { StatTable } from './game-parts';

/** Player lines for one team at a time, in as many tables as the sport keeps. */
export function BoxScore({ event, box, order = ['away', 'home'] }: { event: SportEvent; box: Record<'away' | 'home', { name: string; table: Table }[] | null>; order?: readonly ('away' | 'home')[] }) {
  const [side, setSide] = useState(order[0]);
  if (!box.away && !box.home) return null;
  const tables = box[side] || [];
  return (
    <section className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="sb-h2">Box score</h2>
        <div className="flex gap-1" role="group" aria-label="Team">
          {order.map((s) => <button key={s} type="button" className="sb-button" aria-pressed={side === s} onClick={() => setSide(s)}>{event[s].short}</button>)}
        </div>
      </div>
      {tables.length
        ? tables.map((t) => <StatTable key={t.name} caption={t.name} table={t.table} event={event} side={side} />)
        : <p className="sb-muted">ESPN has no box score for {event[side].name} yet.</p>}
    </section>
  );
}
