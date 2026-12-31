'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Share of the room the bottom editor may take, in percent. */
export const DOCK_MIN = 20;
export const DOCK_MAX = 85;
export const DOCK_EXPANDED = 75;
const KEY = (id: string) => `concord.studio.dock.${id}`;

export const clampDock = (pct: number) => Math.max(DOCK_MIN, Math.min(DOCK_MAX, Math.round(pct)));

export function loadDock(id: string, fallback: number): number {
  try {
    const n = Number(window.localStorage.getItem(KEY(id)));
    return Number.isFinite(n) && n > 0 ? clampDock(n) : fallback;
  } catch {
    return fallback;
  }
}

function saveDock(id: string, pct: number) {
  try { window.localStorage.setItem(KEY(id), String(clampDock(pct))); } catch { /* not remembered */ }
}

/**
 * The bottom panel that holds the piano roll and device rack. Drag its top
 * edge, use the arrow keys on it, or press Expand to give the editor most of
 * the room. The height is remembered per room.
 */
export function EditorDock({ id, defaultPct, className, children, testId }: {
  id: string;
  defaultPct: number;
  className?: string;
  children: ReactNode;
  testId?: string;
}) {
  const [pct, setPctState] = useState(() => loadDock(id, defaultPct));
  const restore = useRef(pct >= DOCK_EXPANDED ? defaultPct : pct);
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y0: number; pct0: number; h: number } | null>(null);
  const setPct = (n: number) => { const v = clampDock(n); setPctState(v); saveDock(id, v); };
  const expanded = pct >= DOCK_EXPANDED;

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      setPct(d.pct0 - ((e.clientY - d.y0) / d.h) * 100);
    };
    const up = () => { drag.current = null; };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = () => {
    if (expanded) setPct(restore.current);
    else { restore.current = pct; setPct(DOCK_EXPANDED); }
  };

  return (
    <div ref={ref} className={cn('relative flex min-h-[200px] flex-shrink-0 flex-col border-t border-white/5 bg-[var(--bo-console)]', className)} style={{ height: `${pct}%` }} data-testid={testId} data-dock-pct={pct}>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize editor"
        aria-valuemin={DOCK_MIN}
        aria-valuemax={DOCK_MAX}
        aria-valuenow={pct}
        tabIndex={0}
        title="Drag to resize the editor"
        className="absolute -top-1 left-0 right-0 z-20 h-2 touch-none cursor-ns-resize hover:bg-white/10 focus:bg-white/10 focus:outline-none"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          const h = ref.current?.parentElement?.getBoundingClientRect().height || window.innerHeight;
          drag.current = { y0: e.clientY, pct0: pct, h: Math.max(1, h) };
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp') { e.preventDefault(); setPct(pct + 5); }
          if (e.key === 'ArrowDown') { e.preventDefault(); setPct(pct - 5); }
        }}
      />
      <button
        type="button"
        onClick={toggle}
        aria-label={expanded ? 'Shrink editor' : 'Expand editor'}
        title={expanded ? 'Shrink editor' : 'Expand editor'}
        data-testid="editor-dock-toggle"
        className="absolute right-1 top-1 z-20 rounded bg-white/5 p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
      >
        {expanded ? <Minimize2 className="h-3 w-3" aria-hidden /> : <Maximize2 className="h-3 w-3" aria-hidden />}
      </button>
      {children}
    </div>
  );
}
