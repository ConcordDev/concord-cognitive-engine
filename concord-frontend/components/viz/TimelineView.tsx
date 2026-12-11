'use client';

/**
 * TimelineView — horizontal time axis with plotted events. Used by any
 * lens that needs a chronological surface (history, event-timeline,
 * cognitive-replay, project milestones, audit trails, etc.).
 */

import { useEffect, useMemo, useRef, useState, Fragment } from 'react';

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
  zoomable,
}: {
  events: TimelineEvent[];
  height?: number;
  onSelect?: (e: TimelineEvent) => void;
  // FIX-timeline-001: the Post history axis had no zoom control at all
  // (no buttons, slider, or percentage anywhere in the view), so
  // same-date posts bunched on one spot with no way to spread them.
  // Pass zoomable to show Zoom in / Zoom out / Reset above the axis.
  // Other consumers omit it and render exactly as before.
  zoomable?: boolean;
}) {
  const [active, setActive] = useState<string | null>(null);
  const plotRef = useRef<HTMLDivElement | null>(null);
  const [plotW, setPlotW] = useState(0);
  // FIX-timeline-001: zoom factor (1 = full span) and the window centre.
  // The centre defaults to the full range midpoint; selecting an event
  // recentres on it, so zooming in spreads the cluster around that event.
  const [zoom, setZoom] = useState(1);
  const [focusMs, setFocusMs] = useState<number | null>(null);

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

  // FIX-timeline-001: the visible window. At 1x it is the full span
  // (focus is ignored, so every event plots exactly as before);
  // zoomed in, it narrows around the centre and only events inside
  // it plot, so same-date posts spread across the strip.
  const { winMin, winSpan, visible } = useMemo(() => {
    if (sorted.length === 0) return { winMin: 0, winSpan: 1, visible: sorted };
    if (zoom <= 1) return { winMin: min, winSpan: span, visible: sorted };
    const centre = focusMs ?? min + span / 2;
    const wSpan = span / zoom;
    const wMin = centre - wSpan / 2;
    return {
      winMin: wMin,
      winSpan: wSpan,
      visible: sorted.filter((e) => {
        const t = ms(e.time);
        return t >= wMin && t <= wMin + wSpan;
      }),
    };
  }, [sorted, min, span, zoom, focusMs]);

  // TL-F1 + CL-F7: every event used to render its full label
  // centered on its dot, so events clustered in time painted their
  // labels over each other, and a shown label at the plot's edge
  // painted half outside the strip. Labels now go through one
  // layout pass per side: each label's box is first clamped inside
  // the plot (clamped center = min(max(center, w/2), W − w/2)),
  // and the collision test runs on the CLAMPED box — a label
  // shows only when its clamped box clears the previously shown
  // label on its side. Every dot still plots, still carries its
  // title, and still opens the detail line on click — thinning
  // costs no event its reachability.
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
  //
  // FIX-inheritance-009 (Review 3 re-walk 2026-12-08; B8 live
  // premise 2026-12-08): two more defects in the same pass.
  //  (a) A shown label used to be a CHILD of its dot button, so a
  //      later (hidden-label) button at the same clustered
  //      position painted above the earlier button's label and
  //      intercepted clicks meant for it — three of four visible
  //      labels were unclickable ("covered"), while the hidden
  //      buttons' clicks landed. Labels are now SIBLINGS of the
  //      dot buttons, positioned on the plot above the dots
  //      (zIndex 10) with their own click handler, so clicking a
  //      visible label selects its own event and no later button
  //      can cover it. The dot buttons keep the keyboard path
  //      (Tab to the dot, Enter selects) and the title tooltip.
  //  (b) The selected event's label used to force-show even when
  //      it collided with the shown label on its side, overprinting
  //      it into garbled doubled text. A selected label now shows
  //      on the axis only when it clears the collision test like
  //      any other — otherwise it appears in the detail line below
  //      the plot only, which already renders the full label +
  //      time cleanly. Selection never reshuffles the axis labels.
  const labelLayout = useMemo(() => {
    const W = plotW > 0 ? plotW : 900;
    const lastRight: Record<'above' | 'below', number> = { above: -Infinity, below: -Infinity };
    // FIX-timeline-001: labels lay out over the VISIBLE events in the
    // VISIBLE window, so zooming in re-thins them on the narrowed span.
    return visible.map((e, i) => {
      const center = ((ms(e.time) - winMin) / winSpan) * W;
      const w = Math.min(e.label.length * 5.6 + 6, W);
      const clamped = w >= W ? W / 2 : Math.min(Math.max(center, w / 2), W - w / 2);
      const shift = Math.round(clamped - center);
      const side = i % 2 === 0 ? 'above' : 'below';
      if (clamped - w / 2 >= lastRight[side] + 8) {
        lastRight[side] = clamped + w / 2;
        return { shown: true, shift };
      }
      return { shown: false, shift };
    });
  }, [visible, winMin, winSpan, plotW]);

  // FIX-inheritance-009 residual (Review 3 re-walk 2026-12-08, dossier
  // 8573, superseding governing SPLIT 8458): two events 4 seconds apart
  // on a 35-day axis plot at the same pixel, so the later dot button
  // covers the earlier one exactly and mouse clicks on the occluded
  // event are refused as "covered" (keyboard Tab + Enter still reaches
  // it). Dots whose centres fall within one dot diameter (12px) of each
  // other form a cluster; the cluster's dots stagger vertically by 0,
  // -14, +14, -28, +28px ... — each dot keeps its exact x (its time),
  // only its y moves, so no dot can cover another. The 14px step
  // clears the 12px dot with a 2px gap. Labels are untouched (they
  // already thin by collision); the staggered dots keep the keyboard
  // path and the title tooltip.
  const dotOffsets = useMemo(() => {
    const W = plotW > 0 ? plotW : 900;
    const xs = sorted.map((e) => ((ms(e.time) - min) / span) * W);
    const offsets = new Array<number>(sorted.length).fill(0);
    let j = 0; // index within the current collision cluster
    for (let i = 1; i < sorted.length; i++) {
      if (xs[i] - xs[i - 1] < 12) {
        j++;
      } else {
        j = 0;
      }
      offsets[i] = j === 0 ? 0 : j % 2 === 1 ? -14 * Math.ceil(j / 2) : 14 * (j / 2);
    }
    return offsets;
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

  // FIX-timeline-001: the selected event, when it is inside the
  // visible window — the detail line below the plot shows it.
  const activeEvent = active ? visible.find((x) => x.id === active) ?? null : null;

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-4" style={{ minHeight: height }}>
      {zoomable && (
        <div className="mb-2 flex flex-wrap items-center gap-2" role="group" aria-label="Timeline zoom">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(1, z / 2))}
            disabled={zoom <= 1}
            aria-label="Zoom out"
            className="rounded border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 hover:text-zinc-100 disabled:opacity-40"
          >
            − Zoom out
          </button>
          <span role="status" aria-label="Zoom level" className="text-[11px] text-zinc-400">
            {zoom}×
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(8, z * 2))}
            disabled={zoom >= 8}
            aria-label="Zoom in"
            className="rounded border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 hover:text-zinc-100 disabled:opacity-40"
          >
            + Zoom in
          </button>
          <button
            type="button"
            onClick={() => { setZoom(1); setFocusMs(null); }}
            disabled={zoom === 1}
            aria-label="Reset zoom"
            className="rounded border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 hover:text-zinc-100 disabled:opacity-40"
          >
            Reset
          </button>
          <span className="text-[11px] text-zinc-400">
            {visible.length} of {sorted.length} events
          </span>
        </div>
      )}
      <div className="relative" ref={plotRef} style={{ height: height - 32 }}>
        <div className="absolute left-0 right-0 top-1/2 h-px bg-zinc-700" />
        {visible.map((e, i) => {
          const pct = ((ms(e.time) - winMin) / winSpan) * 100;
          const above = i % 2 === 0;
          const select = () => { setActive(e.id); setFocusMs(ms(e.time)); onSelect?.(e); };
          return (
            <Fragment key={e.id}>
              <button
                onClick={select}
                className="absolute -translate-x-1/2"
                style={{
                  left: `${pct}%`,
                  top: dotOffsets[i] === 0 ? '50%' : `calc(50% + ${dotOffsets[i]}px)`,
                }}
                title={e.label}
              >
                <span
                  className={`block w-3 h-3 rounded-full border-2 ${TONE[e.tone || 'default']} ${
                    active === e.id ? 'ring-2 ring-white/50 scale-125' : ''
                  } transition-transform -translate-y-1/2`}
                />
              </button>
              {labelLayout[i].shown && (
                <span
                  onClick={select}
                  className="absolute whitespace-normal break-words text-center text-[10px] text-zinc-400 hover:text-zinc-100 cursor-pointer"
                  style={{
                    left: `${pct}%`,
                    top: above ? '50%' : 'calc(50% + 12px)',
                    transform: above
                      ? `translate(calc(-50% + ${labelLayout[i].shift}px), -100%)`
                      : `translateX(calc(-50% + ${labelLayout[i].shift}px))`,
                    maxWidth: plotW > 0 ? `${plotW}px` : '100%',
                    width: 'max-content',
                    zIndex: 10,
                  }}
                >
                  {e.label}
                </span>
              )}
            </Fragment>
          );
        })}
      </div>
      {activeEvent && (
        <p className="mt-2 text-[11px] text-zinc-400 border-t border-zinc-800 pt-2">
          <span className="text-zinc-200 font-medium">{activeEvent.label}</span>
          {' · '}
          {new Date(ms(activeEvent.time)).toLocaleString()}
          {activeEvent.detail ? ` — ${activeEvent.detail}` : ''}
        </p>
      )}
    </div>
  );
}
