'use client';
/** Scores only, for a sport whose own pages aren't built yet. */
import { Status, TeamName } from '../../shared/game-parts';
import { NumberPlate } from '../../shared/NumberPlate';
import type { SportEvent } from '../../types';

export function SimpleRow({ event }: { event: SportEvent }) {
  // Soccer names the home side first; the American sports name the visitor first.
  const sides = event.sport === 'soccer' ? (['home', 'away'] as const) : (['away', 'home'] as const);
  return (
    <article className={`sb-panel sb-game${event.state === 'live' ? ' sb-is-live' : ''}`} aria-label={`${event.away.name} at ${event.home.name}`}>
      <div className="text-sm"><Status event={event} /></div>
      <div className="grid content-center gap-1">
        {sides.map((s) => (
          <div key={s} className="flex items-center justify-between gap-3">
            <TeamName side={event[s]} event={event} />
            {event[s].score == null
              ? <span className="sb-muted sb-num text-sm">{event[s].record}</span>
              : <NumberPlate value={event[s].score} size="lg" win={event[s].winner} />}
          </div>
        ))}
      </div>
      {event.note && <p className="sb-muted text-sm">{event.note}</p>}
    </article>
  );
}
