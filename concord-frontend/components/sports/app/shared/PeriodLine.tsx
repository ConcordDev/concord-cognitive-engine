'use client';
import type { SportEvent } from '../types';
import { TeamName } from './game-parts';
import { NumberPlate } from './NumberPlate';

type Periods = { periods: string[]; away: (number | null)[]; home: (number | null)[] };

/** Points by quarter (halves in college basketball), then the total. */
export function PeriodLine({ event }: { event: SportEvent<Periods> }) {
  const d = event.detail;
  const periods = d?.periods || ['1', '2', '3', '4'];
  return (
    <div className="sb-scroll">
      <table className="sb-line sb-line-hoops">
        <caption className="sr-only">Points by period, {event.away.name} at {event.home.name}</caption>
        <thead><tr><th scope="col"><span className="sr-only">Team</span></th>{periods.map((p) => <th key={p} scope="col">{p}</th>)}<th scope="col" className="sb-total">Total</th></tr></thead>
        <tbody>
          {(['away', 'home'] as const).map((side) => (
            <tr key={side}>
              <th scope="row"><TeamName side={event[side]} event={event} /></th>
              {periods.map((p, i) => <td key={p}><NumberPlate value={d?.[side][i] ?? null} /></td>)}
              <td className="sb-total"><NumberPlate value={event[side].score} size="lg" win={event[side].winner} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
