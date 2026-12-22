'use client';
import { GamePanel, TeamName } from '../../shared/game-parts';
import { NumberPlate } from '../../shared/NumberPlate';
import type { BasketballEvent } from './types';

/** Points by quarter (halves in college), then the total. */
export function BasketballLine({ event }: { event: BasketballEvent }) {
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

export function BasketballRow({ event }: { event: BasketballEvent }) {
  const l = event.detail?.leaders;
  // Before tip-off ESPN sends season averages under the same name as game points.
  const suffix = event.state === 'scheduled' ? ' a game' : ' pts';
  const lead = (['away', 'home'] as const).filter((s) => l?.[s]);
  return (
    <GamePanel event={event} foot={lead.map((s) => <span key={s}>{event[s].abbrev}: {l![s]!.name} {l![s]!.points}{suffix}</span>)}>
      <BasketballLine event={event} />
    </GamePanel>
  );
}
