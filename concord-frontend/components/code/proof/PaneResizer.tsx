'use client';

/**
 * A width the member sets for a side pane (the Agent pane): drag the handle on
 * its edge, or focus it and use the arrow keys. The width is remembered in this
 * browser only (a convenience; it falls back to the default when storage is
 * unavailable).
 */

import { useCallback, useEffect, useRef, useState } from 'react';

export const PANE_MIN = 256;
export const PANE_MAX = 760;
export const PANE_STEP = 32;

/** Clamp a pane width: at least PANE_MIN, at most PANE_MAX and 60% of the viewport. */
export function clampPaneWidth(w: number, viewport: number): number {
  const max = Math.max(PANE_MIN, Math.min(PANE_MAX, Math.round(viewport * 0.6)));
  return Math.round(Math.min(max, Math.max(PANE_MIN, Number.isNaN(w) ? PANE_MIN : w)));
}

const vw = () => (typeof window === 'undefined' ? 1440 : window.innerWidth);

export function usePaneWidth(key: string, initial: number): [number, (w: number) => void] {
  const [width, setWidth] = useState(initial);
  useEffect(() => {
    try {
      const saved = Number(window.localStorage.getItem(key));
      if (saved) setWidth(clampPaneWidth(saved, vw()));
    } catch { /* storage unavailable: keep the default */ }
  }, [key]);
  const set = useCallback((w: number) => {
    const c = clampPaneWidth(w, vw());
    setWidth(c);
    try { window.localStorage.setItem(key, String(c)); } catch { /* not remembered */ }
  }, [key]);
  return [width, set];
}

export function PaneResizer({ width, onChange, label }: { width: number; onChange: (w: number) => void; label: string }) {
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; w: number } | null>(null);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={PANE_MIN}
      aria-valuemax={clampPaneWidth(Infinity, vw())}
      tabIndex={0}
      className="pf-resize"
      data-dragging={dragging ? 'true' : 'false'}
      data-testid="pf-pane-resize"
      onPointerDown={(e) => {
        start.current = { x: e.clientX, w: width };
        setDragging(true);
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => { if (start.current) onChange(start.current.w + (e.clientX - start.current.x)); }}
      onPointerUp={(e) => { start.current = null; setDragging(false); (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId); }}
      onPointerCancel={() => { start.current = null; setDragging(false); }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') { e.preventDefault(); onChange(width + PANE_STEP); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); onChange(width - PANE_STEP); }
        else if (e.key === 'Home') { e.preventDefault(); onChange(PANE_MIN); }
        else if (e.key === 'End') { e.preventDefault(); onChange(Infinity); }
      }}
    />
  );
}
