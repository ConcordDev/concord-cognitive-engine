'use client';
import { GamePanel, sidesOf, TeamName } from '../../shared/game-parts';
import { NumberPlate } from '../../shared/NumberPlate';
import { Card } from './marks';
import type { Half, Scorer, SoccerEvent } from './types';

/** "D. Gómez 36', 59' (penalty)": one entry a player, however many they score. */
export function byScorer(goals: Scorer[]) {
  const out = new Map<string, string[]>();
  for (const g of goals) {
    if (!g.name) continue;
    out.set(g.name, [...(out.get(g.name) || []), [g.minute, (g.how === 'Penalty' || g.how === 'Own goal') && `(${g.how.toLowerCase()})`].filter(Boolean).join(' ')]);
  }
  return [...out].map(([name, times]) => ({ name, times: times.join(', ') }));
}

export function SoccerRow({ event }: { event: SoccerEvent }) {
  const d = event.detail;
  const line = (s: Half) => {
    const goals = byScorer(d?.goals.filter((g) => g.side === s) || []);
    const reds = d?.reds.filter((r) => r.side === s && r.name) || [];
    if (!goals.length && !reds.length) return null;
    return (
      <p className="sb-muted sb-scorers text-sm">
        {goals.map((g) => <span key={g.name}>{g.name} {g.times}</span>)}
        {reds.map((r) => <span key={`red-${r.name}`}><Card kind="red" /> {r.name} {r.minute}</span>)}
      </p>
    );
  };
  // A second leg's note already gives the total.
  const total = d?.aggregate && !event.note ? `On aggregate: ${event.home.short} ${d.aggregate.home}, ${event.away.short} ${d.aggregate.away}` : null;
  return (
    <GamePanel event={event} foot={total && <span>{total}</span>}>
      <div className="grid content-center gap-1">
        {sidesOf(event).map((s) => (
          <div key={s}>
            <div className="flex items-center justify-between gap-2">
              <TeamName side={event[s]} event={event} />
              {d?.shootout && <span className="sb-num shrink-0" aria-label={`${d.shootout[s]} in the shootout`}>({d.shootout[s]})</span>}
              {event[s].score == null
                ? <span className="sb-muted sb-num shrink-0 text-sm">{event[s].record}</span>
                : <NumberPlate value={event[s].score} size="lg" win={event[s].winner} />}
            </div>
            {line(s)}
          </div>
        ))}
      </div>
    </GamePanel>
  );
}
