'use client';

import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronLeft, Loader2, Play, Square, Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import { previewKey, type PreviewItem, type PreviewState } from '@/lib/daw/sounds/preview';

export const DRAG_TYPE = 'application/x-concord-music';

/** What every shelf needs to list, play, star and add sounds. */
export interface ShelfProps {
  query: string;
  wide: boolean;
  preview: PreviewState | null;
  onPreview: (item: PreviewItem | null) => void;
  starred: ReadonlySet<string>;
  onStar: (key: string) => void;
  /** Show only starred sounds. */
  onlyStarred: boolean;
}

export function PlayKey({ item, name, preview, onPreview, size = 'sm' }: { item: PreviewItem; name: string; preview: PreviewState | null; onPreview: ShelfProps['onPreview']; size?: 'sm' | 'lg' }) {
  const on = preview?.key === previewKey(item) && !preview.error;
  const Icon = on && preview?.loading ? Loader2 : on ? Square : Play;
  return (
    <button
      type="button"
      data-play
      onClick={() => onPreview(on ? null : item)}
      aria-label={on ? `Stop ${name}` : `Play ${name}`}
      aria-pressed={on}
      className={cn('bo-play flex flex-shrink-0 items-center justify-center rounded-full', size === 'lg' ? 'h-9 w-9' : 'h-7 w-7 max-sm:h-10 max-sm:w-10')}
    >
      <Icon className={cn(size === 'lg' ? 'h-3.5 w-3.5' : 'h-3 w-3', on && preview?.loading && 'animate-spin', !on && 'translate-x-px')} aria-hidden />
    </button>
  );
}

export function Wave({ peaks, active }: { peaks: string; active?: boolean }) {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const n = peaks.length;
  let d = '';
  for (let i = 0; i < n; i++) {
    const h = Math.max(0.7, (abc.indexOf(peaks[i]) / 63) * 9);
    d += `M${i * 2 + 1} ${(10 - h).toFixed(1)}V${(10 + h).toFixed(1)}`;
  }
  return (
    <svg viewBox={`0 0 ${n * 2} 20`} preserveAspectRatio="none" className="h-5 w-full" aria-hidden>
      <path d={d} strokeWidth="1.1" className={active ? 'stroke-[var(--bo-amber)]' : 'stroke-[var(--bo-muted)]'} fill="none" />
    </svg>
  );
}

export function SoundRow({ item, name, detail, extra, badge, title, payload, onAdd, testId, preview, onPreview, starred, onStar }: Pick<ShelfProps, 'preview' | 'onPreview' | 'starred' | 'onStar'> & {
  item: PreviewItem;
  name: string;
  detail?: ReactNode;
  /** A waveform or other picture under the name. */
  extra?: ReactNode;
  badge?: ReactNode;
  title?: string;
  /** What a drag carries. */
  payload: object;
  /** May take a moment when the sound still has to arrive. */
  onAdd: () => void | Promise<void>;
  testId: string;
}) {
  const [adding, setAdding] = useState(false);
  const add = () => {
    const work = onAdd();
    if (!work) return;
    setAdding(true);
    void work.finally(() => setAdding(false));
  };
  const key = previewKey(item);
  const fav = starred.has(key);
  return (
    <div className="bo-row group flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1" data-testid={testId} data-on={preview?.key === key && !preview.error}>
      <PlayKey item={item} name={name} preview={preview} onPreview={onPreview} />
      <button
        type="button"
        draggable
        data-row
        onDragStart={(e) => e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(payload))}
        onClick={add}
        aria-busy={adding || undefined}
        title={title || 'Click to add it, or drag it onto the timeline'}
        className="min-w-0 flex-1 cursor-grab text-left max-sm:min-h-11"
        data-testid={`${testId}-add`}
      >
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-xs text-[var(--bo-text)] max-sm:text-sm">{name}</span>
          {!adding && <span className="bo-key flex-shrink-0 rounded px-2 text-[11px] leading-6 sm:hidden" aria-hidden>Add</span>}
          {adding && <Loader2 className="h-3 w-3 flex-shrink-0 animate-spin self-center text-[var(--bo-amber)]" aria-label="Adding" />}
          {badge && <span className="bo-led flex-shrink-0 text-[10px]">{badge}</span>}
        </span>
        {extra}
        {detail && <span className="block truncate text-[10px] text-[var(--bo-muted)]">{detail}</span>}
      </button>
      <button
        type="button"
        onClick={() => onStar(key)}
        aria-label={fav ? `Remove star from ${name}` : `Star ${name}`}
        aria-pressed={fav}
        className={cn('flex h-6 w-6 flex-shrink-0 items-center justify-center rounded max-sm:h-10 max-sm:w-8', fav ? 'text-[var(--bo-amber)]' : 'text-[var(--bo-faint)] hover:text-[var(--bo-soft)] sm:opacity-0 sm:focus-visible:opacity-100 sm:group-hover:opacity-100')}
      >
        <Star className={cn('h-3 w-3', fav && 'fill-current')} aria-hidden />
      </button>
    </div>
  );
}

export interface Crate { id: string; label: string; count: number; hint?: string; icon: ReactNode }

/** The front of a shelf: one crate per kind of sound. */
export function Crates({ crates, onOpen, wide, testId }: { crates: Crate[]; onOpen: (id: string) => void; wide: boolean; testId: string }) {
  return (
    <div className={cn('grid gap-1.5 p-1.5', wide ? 'grid-cols-2 min-[420px]:grid-cols-3 md:grid-cols-4' : 'grid-cols-2')}>
      {crates.map((c) => (
        <button key={c.id} type="button" onClick={() => onOpen(c.id)} className="bo-crate rounded-md px-2.5 py-2 text-left" data-testid={testId}>
          <span className="flex items-center justify-between text-[var(--bo-amber)]">{c.icon}<span className="bo-led text-[10px]">{c.count}</span></span>
          <span className="mt-1.5 block truncate text-xs text-[var(--bo-text)]">{c.label}</span>
          {c.hint && <span className="block truncate text-[10px] text-[var(--bo-muted)]">{c.hint}</span>}
        </button>
      ))}
    </div>
  );
}

export function CrateHead({ label, onBack, right }: { label: string; onBack: () => void; right?: ReactNode }) {
  return (
    <div className="sticky top-0 z-[1] flex items-center gap-1.5 border-b border-[var(--bo-edge)] bg-[var(--bo-console)] px-1.5 py-1.5">
      <button type="button" onClick={onBack} className="flex h-6 items-center gap-0.5 rounded pr-1.5 text-[11px] text-[var(--bo-soft)] hover:text-[var(--bo-text)]" data-testid="studio-shelf-back">
        <ChevronLeft className="h-3.5 w-3.5" aria-hidden /> All
      </button>
      <span className="min-w-0 flex-1 truncate text-xs text-[var(--bo-text)]">{label}</span>
      {right}
    </div>
  );
}

export const rowGrid = (wide: boolean) => cn('grid p-1', wide && 'gap-x-3 sm:grid-cols-2');

export const Nothing = ({ children }: { children: ReactNode }) => <p className="px-3 py-4 text-[11px] leading-relaxed text-[var(--bo-muted)]">{children}</p>;

/** Up and down walk the list and play each sound, so you can shop by ear. */
export function walkRows(e: KeyboardEvent<HTMLElement>): void {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const at = (e.target as HTMLElement).closest('.bo-row');
  if (!at) return;
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('.bo-row')];
  const next = rows[rows.indexOf(at as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1)];
  if (!next) return;
  e.preventDefault();
  next.querySelector<HTMLElement>('[data-row]')?.focus();
  next.querySelector<HTMLElement>('[data-play][aria-pressed="false"]')?.click();
}
