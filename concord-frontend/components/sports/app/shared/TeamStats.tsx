'use client';
import type { SportEvent } from '../types';
import { sidesOf } from './game-parts';

/** The two teams' totals, one either side of each stat's name. */
export function TeamStats({ event, stats }: { event: SportEvent; stats: { label: string; away: string | null; home: string | null }[] }) {
  if (!stats.length) return null;
  const [first, second] = sidesOf(event);
  return (
    <section>
      <table className="sb-compare">
        <caption className="sb-h2">Team stats</caption>
        <thead><tr><th scope="col">{event[first].abbrev}</th><th scope="col"><span className="sr-only">Stat</span></th><th scope="col">{event[second].abbrev}</th></tr></thead>
        <tbody>{stats.map((s) => <tr key={s.label}><td>{s[first]}</td><th scope="row">{s.label}</th><td>{s[second]}</td></tr>)}</tbody>
      </table>
    </section>
  );
}
