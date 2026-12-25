'use client';

import { memo } from 'react';
import type { SessionMap } from '@/lib/daw/session-map';

/** Who plays when, one line per track. */
export const SessionMapView = memo(function SessionMapView({ map, rowHeight = 5, gap = 2, className }: { map: SessionMap; rowHeight?: number; gap?: number; className?: string }) {
  const step = rowHeight + gap;
  const h = map.rows.length * step - gap;
  return (
    <svg viewBox={`0 0 ${map.beats} ${Math.max(1, h)}`} preserveAspectRatio="none" className={className} style={{ height: h }} aria-hidden>
      {map.rows.map((r, i) => (
        <g key={r.name} fill={r.color}>
          <rect x={0} y={i * step} width={map.beats} height={rowHeight} fill="rgba(255,226,190,0.05)" />
          {r.spans.map(([a, n], j) => <rect key={j} x={a + map.beats * 0.001} y={i * step} width={Math.max(map.beats * 0.004, n - map.beats * 0.002)} height={rowHeight} opacity={0.9} />)}
        </g>
      ))}
    </svg>
  );
});
