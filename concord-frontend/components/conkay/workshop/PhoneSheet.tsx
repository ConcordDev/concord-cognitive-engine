'use client';

/**
 * PhoneSheet — on a phone, everything that used to float on top of the model
 * (parameters, results, save, view buttons, the build report) lives here: a
 * drawer under the 3D view. Closed it is one line with the result; open it
 * takes the lower part of the screen and the view shrinks to stay whole above
 * it, so the model is never covered.
 */

import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { cn } from '@/lib/utils';

const ROOMY = '(min-width: 1024px), (min-width: 768px) and (min-height: 501px)';
const subscribe = (cb: () => void) => {
  const m = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(ROOMY) : null;
  m?.addEventListener?.('change', cb);
  return () => m?.removeEventListener?.('change', cb);
};
const read = () => Boolean(typeof window !== 'undefined' && window.matchMedia && !window.matchMedia(ROOMY)?.matches);

/** True on phone-size screens (also a phone on its side). */
export const useIsPhone = () => useSyncExternalStore(subscribe, read, () => false);

export interface SheetTab { id: string; label: string; content: ReactNode }

const SWIPE_PX = 24;

export function PhoneSheet({ summary, tone, tabs, tab, onTab, open, onOpen }: {
  /** One line: what the solvers say about what is on the table. */
  summary: string;
  tone?: 'go' | 'bad' | 'warn';
  tabs: SheetTab[]; tab: string; onTab: (id: string) => void;
  open: boolean; onOpen: (open: boolean) => void;
}) {
  const from = useRef<number | null>(null);
  const swiped = useRef(false);
  const [dragging, setDragging] = useState(false);
  const current = tabs.find((t) => t.id === tab) ?? tabs[0];
  if (!current) return null;
  return (
    <div data-testid="phone-sheet" data-open={open} onKeyDown={(e) => { if (open && e.key === 'Escape') onOpen(false); }} className={cn('ws-glass flex min-h-0 shrink-0 flex-col rounded-xl', open ? 'h-[44%]' : '')}>
      <button
        type="button" data-testid="phone-sheet-handle" aria-expanded={open} aria-controls="phone-sheet-body"
        className="relative flex min-h-[44px] w-full touch-none items-center gap-2 px-4 pt-1.5 text-left"
        onPointerDown={(e) => { from.current = e.clientY; swiped.current = false; setDragging(true); e.currentTarget.setPointerCapture?.(e.pointerId); }}
        onPointerMove={(e) => {
          if (from.current == null || swiped.current) return;
          const d = e.clientY - from.current;
          if (Math.abs(d) >= SWIPE_PX) { swiped.current = true; onOpen(d < 0); }
        }}
        onPointerUp={() => { from.current = null; setDragging(false); }}
        onPointerCancel={() => { from.current = null; setDragging(false); }}
        onClick={() => { if (swiped.current) { swiped.current = false; return; } onOpen(!open); }}
      >
        <span aria-hidden className={cn('absolute left-1/2 top-1.5 h-1 w-10 -translate-x-1/2 rounded-full', dragging ? 'bg-[color:var(--ws-arc)]' : 'bg-[color:var(--ws-line-strong)]')} />
        <span className={cn('min-w-0 flex-1 truncate text-[13px] font-medium', tone === 'go' ? 'text-[color:var(--ws-go)]' : tone === 'bad' ? 'text-[color:var(--ws-red)]' : tone === 'warn' ? 'text-[color:var(--ws-amber)]' : 'text-[color:var(--ws-text)]')} data-testid="phone-sheet-summary">{summary}</span>
        {open ? <ChevronDown className="h-5 w-5 shrink-0 text-[color:var(--ws-muted)]" aria-hidden /> : <ChevronUp className="h-5 w-5 shrink-0 text-[color:var(--ws-muted)]" aria-hidden />}
      </button>
      {open && (
        <div id="phone-sheet-body" className="flex min-h-0 flex-1 flex-col">
          {tabs.length > 1 && (
            <div role="tablist" aria-label="Design details" className="flex shrink-0 gap-1 border-b border-[color:var(--ws-line)] px-2">
              {tabs.map((t) => (
                <button key={t.id} type="button" role="tab" aria-selected={t.id === current.id} onClick={() => onTab(t.id)}
                  className={cn('min-h-[40px] flex-1 border-b-2 px-2 text-[12.5px] font-medium', t.id === current.id ? 'border-[color:var(--ws-arc)] text-[color:var(--ws-arc)]' : 'border-transparent text-[color:var(--ws-muted)]')}>
                  {t.label}
                </button>
              ))}
            </div>
          )}
          <div role={tabs.length > 1 ? 'tabpanel' : undefined} aria-label={current.label} className="phone-sheet-body flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">{current.content}</div>
        </div>
      )}
    </div>
  );
}
