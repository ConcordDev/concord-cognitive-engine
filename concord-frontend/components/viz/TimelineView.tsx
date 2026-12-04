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

  // TL-F1: every event used to render its full label centered on its
  // dot, so events clustered in time (a feed's posts are minutes
  // apart) painted their labels over each other into illegibility —
  // the above/below alternation separates rows, not neighbours.
  // Labels now go through a collision pass per side: a label shows
  // only when it clears the previously shown label on its side. The
  // selected event's label always shows. Every dot still plots,
  // still carries its title, and still opens the detail line on
  // click — thinning costs no event its reachability.
  const labelShown = useMemo(() => {
    const W = plotW > 0 ? plotW : 900;
    const lastRight: Record<'above' | 'below', number> = { above: -Infinity, below: -Infinity };
    return sorted.map((e, i) => {
      if (e.id === active) return true;
      const center = ((ms(e.time) - min) / span) * W;
      const w = Math.min(e.label.length, 40) * 5.6 + 6;
      const side = i % 2 === 0 ? 'above' : 'below';
      if (center - w / 2 >= lastRight[side] + 8) {
        lastRight[side] = center + w / 2;
        return true;
      }
      return false;
    });
  }, [sorted, min, span, plotW, active]);

  // CL-F7: TL-F1 thinned colliding labels, but a shown label at the
  // plot's edge still centered on its dot and painted half outside
  // the strip (Review 5, classroom's Class timeline: "cut at both
  // edges"). Each shown label now also carries a horizontal shift
  // that keeps its whole box inside the plot — the clamped center is
  // min(max(center, w/2), W − w/2) — applied on top of the centering
  // translate. Labels wider than the plot keep shift 0 (no worse
  // than before).
  const labelShift = useMemo(() => {
    const W = plotW > 0 ? plotW : 900;
    return sorted.map((e) => {
      const center = ((ms(e.time) - min) / span) * W;
      const w = Math.min(e.label.length, 40) * 5.6 + 6;
      if (w >= W) return 0;
      const clamped = Math.min(Math.max(center, w / 2), W - w / 2);
      return Math.round(clamped - center);
    });
  }, [sorted, min, span, plotW]);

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
              {labelShown[i] && (
                <span
                  className={`absolute left-1/2 whitespace-nowrap text-[10px] text-zinc-400 group-hover:text-zinc-100 ${
                    above ? 'bottom-3' : 'top-3'
                  }`}
                  style={{ transform: `translateX(calc(-50% + ${labelShift[i]}px))` }}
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
