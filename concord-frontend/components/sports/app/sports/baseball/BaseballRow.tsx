'use client';
import { GamePanel, TeamName } from '../../shared/game-parts';
import { NumberPlate } from '../../shared/NumberPlate';
import type { BaseballEvent, Situation } from './types';

/** Who's on base, the outs and the count. */
export function Bases({ s }: { s: Situation }) {
  const on = [s.first && 'first', s.second && 'second', s.third && 'third'].filter(Boolean);
  const outs = `${s.outs} ${s.outs === 1 ? 'out' : 'outs'}`;
  const base = (x: number, y: number, full: boolean) => <rect x={x - 6} y={y - 6} width="12" height="12" transform={`rotate(45 ${x} ${y})`} className={full ? 'sb-base-on' : 'sb-base'} />;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      <svg viewBox="0 0 48 32" width="48" height="32" role="img" aria-label={on.length ? `Runner on ${on.join(' and ')}` : 'Bases empty'}>
        {base(39, 21, s.first)}{base(24, 9, s.second)}{base(9, 21, s.third)}
      </svg>
      <span>{outs}{s.balls != null && s.strikes != null && `, ${s.balls}–${s.strikes} count`}</span>
      {s.batter && <span className="sb-muted">{s.batter} batting</span>}
      {s.pitcher && <span className="sb-muted">{s.pitcher} pitching</span>}
    </div>
  );
}

/** Runs by inning, then runs, hits and errors. The half being played is marked. */
export function LineScore({ event }: { event: BaseballEvent }) {
  const d = event.detail;
  const n = d?.innings || 9;
  const innings = Array.from({ length: n }, (_, i) => i + 1);
  const batting = d?.half === 'top' ? 'away' : d?.half === 'bottom' ? 'home' : null;
  const over = event.state === 'final';
  return (
    <div className="sb-scroll">
      <table className="sb-line sb-line-ball">
        <caption className="sr-only">Runs by inning, {event.away.name} at {event.home.name}</caption>
        <thead>
          <tr>
            <th scope="col"><span className="sr-only">Team</span></th>
            {innings.map((i) => <th key={i} scope="col">{i}</th>)}
            <th scope="col" className="sb-total"><abbr title="Runs">R</abbr></th><th scope="col"><abbr title="Hits">H</abbr></th><th scope="col"><abbr title="Errors">E</abbr></th>
          </tr>
        </thead>
        <tbody>
          {(['away', 'home'] as const).map((side) => (
            <tr key={side}>
              <th scope="row"><TeamName side={event[side]} event={event} /></th>
              {innings.map((i) => {
                const runs = d?.[side].innings[i - 1] ?? null;
                // The home side doesn't bat in the last inning when it's already ahead.
                if (runs == null && over && side === 'home' && i === n) return <td key={i}><span className="sb-notplayed" title="Not played">x</span></td>;
                return <td key={i} className={batting === side && d?.inning === i ? 'sb-now' : undefined}><NumberPlate value={runs} /></td>;
              })}
              <td className="sb-total"><NumberPlate value={event[side].score} size="lg" win={event[side].winner} /></td>
              <td><NumberPlate value={d?.[side].hits ?? null} /></td>
              <td><NumberPlate value={d?.[side].errors ?? null} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pitchers({ event }: { event: BaseballEvent }) {
  const d = event.detail;
  if (d?.decisions) {
    const { win, loss, save } = d.decisions;
    return <>{win && <span>Won: {win}</span>}{loss && <span>Lost: {loss}</span>}{save && <span>Save: {save}</span>}</>;
  }
  if (!d?.probables?.away && !d?.probables?.home) return null;
  const name = (p: { name: string; record: string | null } | null) => (p ? `${p.name}${p.record ? ` ${p.record}` : ''}` : 'to be named');
  return <span>Pitching: {name(d.probables.away)} vs {name(d.probables.home)}</span>;
}

export function BaseballRow({ event }: { event: BaseballEvent }) {
  return (
    <GamePanel event={event} foot={<Pitchers event={event} />}>
      <LineScore event={event} />
      {event.detail?.situation && <Bases s={event.detail.situation} />}
    </GamePanel>
  );
}
