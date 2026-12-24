'use client';
import { teamStyle } from '../../shared/game-parts';
import type { FieldSituation, FootballEvent } from './types';

/** Yards from the left goal line. The visitors defend the left end and drive right. */
export function fieldPosition(s: Pick<FieldSituation, 'spot' | 'possession' | 'toGo'>) {
  if (!s.spot) return null;
  const ball = s.spot.side === 'home' ? 100 - s.spot.yard : s.spot.yard;
  const line = s.possession && s.toGo ? Math.min(100, Math.max(0, ball + (s.possession === 'away' ? s.toGo : -s.toGo))) : null;
  // At first and goal the line to reach is the goal line, which is already drawn.
  return { ball, line: line === 0 || line === 100 ? null : line };
}

/** "Bills ball, 3rd & 4 at KC 22". */
export function situationWords(event: FootballEvent, s: FieldSituation): string {
  const play = [s.down, s.spotText && `${s.down ? 'at' : 'on'} ${s.spotText === '50' ? 'midfield' : s.spotText}`].filter(Boolean).join(' ');
  return [s.possession && `${event[s.possession].short} ball`, play].filter(Boolean).join(', ');
}

/** The field from above: the ball, which way it's going and the line to gain. */
export function Field({ event }: { event: FootballEvent }) {
  const s = event.detail?.situation;
  if (!s) return null;
  const at = fieldPosition(s);
  const words = situationWords(event, s);
  const x = (yard: number) => 10 + yard;
  return (
    <div className="space-y-1" style={{ ...teamStyle(event.away, '--away'), ...teamStyle(event.home, '--home') }}>
      {at && (
        <svg viewBox="0 0 120 14" className="sb-gridiron" role="img" aria-label={`The ball is on the field: ${words}`}>
          <rect className="sb-turf" width="120" height="14" rx="1.5" />
          <path className="sb-endzone-away" d="M10 0H1.5A1.5 1.5 0 0 0 0 1.5v11A1.5 1.5 0 0 0 1.5 14H10Z" />
          <path className="sb-endzone-home" d="M110 0h8.5a1.5 1.5 0 0 1 1.5 1.5v11a1.5 1.5 0 0 1-1.5 1.5H110Z" />
          {Array.from({ length: 11 }, (_, i) => <path key={i} className={i % 5 ? 'sb-yard' : 'sb-yard sb-yard-main'} d={`M${10 + i * 10} 0v14`} />)}
          {at.line != null && <path className="sb-togain" d={`M${x(at.line)} 0v14`} />}
          {s.possession && <path className="sb-heading" d={s.possession === 'away' ? `m${x(at.ball) + 2.7} 5.7 1.1 1.3-1.1 1.3` : `m${x(at.ball) - 2.7} 5.7-1.1 1.3 1.1 1.3`} />}
          <ellipse className="sb-ball" cx={x(at.ball)} cy="7" rx="2.1" ry="1.35" />
        </svg>
      )}
      <p className="flex flex-wrap items-center gap-x-4 text-sm">
        {words && <span>{words}</span>}
        {s.redZone && <span className="sb-redzone">Red zone</span>}
        {s.timeouts && <span className="sb-muted">Timeouts left: {event.away.abbrev} {s.timeouts.away}, {event.home.abbrev} {s.timeouts.home}</span>}
      </p>
    </div>
  );
}
