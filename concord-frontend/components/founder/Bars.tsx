'use client';
import { useState } from 'react';
import { dayName } from '@/lib/founder/words';

/** Thirty days, one thin bar each. Hover for a day; `table` gives the same numbers in words. */
export function Bars({ days, say, label, height = 74, table = false }: { days: { day: string; value: number }[]; say: (v: number) => string; label: string; height?: number; table?: boolean }) {
  const [on, setOn] = useState<number | null>(null);
  const top = Math.max(1, ...days.map((d) => d.value));
  const spot = on === null ? null : days[on];
  return (
    <div>
      <div className="fd-bars" style={{ height }} role="img" aria-label={`${label}. Highest ${say(top === 1 ? Math.max(0, ...days.map((d) => d.value)) : top)}, latest ${say(days.at(-1)?.value ?? 0)}.`} onMouseLeave={() => setOn(null)}>
        {days.map((d, i) => <i key={d.day} data-day={d.day} style={{ '--v': Math.max(0, (d.value / top) * 100) } as React.CSSProperties} onMouseEnter={() => setOn(i)} onTouchStart={() => setOn(i)} />)}
        {spot && <span className="fd-tip fd-num" style={{ left: `clamp(54px, ${(((on ?? 0) + 0.5) / days.length) * 100}%, calc(100% - 54px))` }}>{dayName(spot.day)}: {say(spot.value)}</span>}
      </div>
      <div className="fd-ends"><span>{days[0] && dayName(days[0].day)}</span><span>Today</span></div>
      {table && (
        <details>
          <summary className="fd-quiet">See every day</summary>
          <table className="fd-table"><thead><tr><th scope="col">Day</th><th scope="col" className="fd-n">{label}</th></tr></thead>
            <tbody>{[...days].reverse().map((d) => <tr key={d.day}><td>{dayName(d.day)}</td><td className="fd-n">{say(d.value)}</td></tr>)}</tbody></table>
        </details>
      )}
    </div>
  );
}
