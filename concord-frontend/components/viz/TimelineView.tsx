'use client';

/**
 * TimelineView — horizontal time axis with plotted events. Used by any
 * lens that needs a chronological surface (history, event-timeline,
 * cognitive-replay, project milestones, audit trails, etc.).
 */

import { useEffect, useMemo, useRef, useState } from 'react';

export interface TimelineEvent {
  id: string;
  label: string;
  /** epoch ms, or ISO string, or any Date-parseable value */
  time: number | string;
  tone?: 'default' | 'good' | 'warn' | 'bad' | 'info';
  detail?: string;
}

const TONE: Record<string, string> = {
  default: 'bg-zinc-400 border-zinc-300',
  good: 'bg-emerald-500 border-emerald-300',
  warn: 'bg-amber-500 border-amber-300',
  bad: 'bg-rose-500 border-rose-300',
  info: 'bg-indigo-500 border-indigo-300',
};

function ms(t: number | string): number {
  if (typeof t === 'number') return t;
  const n = Date.parse(t);
  return Number.isFinite(n) ? n : 0;
}

export function TimelineView({
  events,
  height = 120,
  onSelect,
}: {
  events: TimelineEvent[];
  height?: number;
  onSelect?: (e: TimelineEvent) => void;
}) {
  const [active, setActive] = useState<string | null>(null);
  const plotRef = useRef<HTMLDivElement | null>(null);
  const [plotW, setPlotW] = useState(0);

  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const measure = () => setPlotW(el.clientWidth || 0);
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
  }, []);

  const sorted = useMemo(
    () => [...events].sort((a, b) => ms(a.time) - ms(b.time)),
    [events],
  );
  const { min, span } = useMemo(() => {
    if (sorted.length === 0) return { min: 0, span: 1 };
    const lo = ms(sorted[0].time);
    const hi = ms(sorted[sorted.length - 1].time);
    return { min: lo, span: Math.max(1, hi - lo) };
  }, [sorted]);

  // TL-F1 + CL-F7: every event used to render its full label
  // centered on its dot, so events clustered in time painted their
  // labels over each other, and a shown label at the plot's edge
  // painted half outside the strip. Labels now go through one
  // layout pass per side: each label's box is first clamped inside
  // the plot (clamped center = min(max(center, w/2), W − w/2)),
  // and the collision test runs on the CLAMPED box — a label
  // shows only when its clamped box clears the previously shown
  // label on its side. The selected event's label always shows.
  // Every dot still plots, still carries its title, and still
  // opens the detail line on click — thinning costs no event its
  // reachability.
  //
  // CL-F7 density remainder (Review 5 re-walk, 2026-12-04): the
  // two passes used to run separately — thinning on unclamped
  // boxes, then clamping the survivors — so a right-hand cluster
  // that cleared thinning unclamped collapsed onto itself after
  // the inward shifts and overprinted. The width estimate also
  // capped at 40 chars while the strip renders the full label
  // (classroom announcement texts run longer), under-thinning
  // exactly the dense strips. The estimate now uses the full
  // rendered label length, and thinning sees the boxes as they
  // will actually paint.
  const labelLayout = useMemo(() => {
    const W = plotW > 0 ? plotW : 900;
    const lastRight: Record<'above' | 'below', number> = { above: -Infinity, below: -Infinity };
    return sorted.map((e, i) => {
      const center = ((ms(e.time) - min) / span) * W;
      const w = Math.min(e.label.length * 5.6 + 6, W);
      const clamped = w >= W ? W / 2 : Math.min(Math.max(center, w / 2), W - w / 2);
      const shift = Math.round(clamped - center);
      const side = i % 2 === 0 ? 'above' : 'below';
      if (e.id === active) {
        lastRight[side] = clamped + w / 2;
        return { shown: true, shift };
      }
      if (clamped - w / 2 >= lastRight[side] + 8) {
        lastRight[side] = clamped + w / 2;
        return { shown: true, shift };
      }
      return { shown: false, shift };
    });
  }, [sorted, min, span, plotW, active]);

  if (sorted.length === 0) {
    return (
      <div
        className="flex items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950/40 text-xs text-zinc-400"
        style={{ height }}
      >
        No events on the timeline yet.
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-4" style={{ minHeight: height }}>
      <div className="relative" ref={plotRef} style={{ height: height - 32 }}>
        <div className="absolute left-0 right-0 top-1/2 h-px bg-zinc-700" />
        {sorted.map((e, i) => {
          const pct = ((ms(e.time) - min) / span) * 100;
          const above = i % 2 === 0;
          return (
            <button
              key={e.id}
              onClick={() => { setActive(e.id); onSelect?.(e); }}
              className="absolute -translate-x-1/2 group"
              style={{ left: `${pct}%`, top: '50%' }}
              title={e.label}
            >
              <span
                className={`block w-3 h-3 rounded-full border-2 ${TONE[e.tone || 'default']} ${
                  active === e.id ? 'ring-2 ring-white/50 scale-125' : ''
                } transition-transform -translate-y-1/2`}
              />
              {labelLayout[i].shown && (
                <span
                  className={`absolute left-1/2 whitespace-normal break-words text-center text-[10px] text-zinc-400 group-hover:text-zinc-100 ${
                    above ? 'bottom-3' : 'top-3'
                  }`}
                  style={{ transform: `translateX(calc(-50% + ${labelLayout[i].shift}px))`, maxWidth: plotW > 0 ? `${plotW}px` : '100%', width: 'max-content' }}
                >
                  {e.label}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {active && (
        <p className="mt-2 text-[11px] text-zinc-400 border-t border-zinc-800 pt-2">
          {(() => {
            const e = sorted.find((x) => x.id === active);
            if (!e) return null;
            return (
              <>
                <span className="text-zinc-200 font-medium">{e.label}</span>
                {' · '}
                {new Date(ms(e.time)).toLocaleString()}
                {e.detail ? ` — ${e.detail}` : ''}
              </>
            );
          })()}
        </p>
      )}
    </div>
  );
}
