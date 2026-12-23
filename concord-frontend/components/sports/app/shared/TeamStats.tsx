'use client';
import type { SportEvent } from '../types';

/** The two teams' totals, one either side of each stat's name. */
export function TeamStats({ event, stats }: { event: SportEvent; stats: { label: string; away: string | null; home: string | null }[] }) {
  if (!stats.length) return null;
  return (
    <section>
      <table className="sb-compare">
        <caption className="sb-h2">Team stats</caption>
        <thead><tr><th scope="col">{event.away.abbrev}</th><th scope="col"><span className="sr-only">Stat</span></th><th scope="col">{event.home.abbrev}</th></tr></thead>
        <tbody>{stats.map((s) => <tr key={s.label}><td>{s.away}</td><th scope="row">{s.label}</th><td>{s.home}</td></tr>)}</tbody>
      </table>
    </section>
  );
}
