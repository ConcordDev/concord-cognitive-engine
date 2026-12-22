'use client';

/**
 * SaveBar — the in-flow save control shared by the writing lenses.
 *
 * It sits at the top of the composer as ordinary page flow (sticky to the
 * top of the scrolling lens area, no z-index) so site chrome — the music
 * bar, the install banner — can never cover it. Every piece of state it
 * shows comes from the caller's real save result: nothing here invents
 * "Saved". Ctrl/Cmd+S and Ctrl/Cmd+Enter save while composing.
 */

import { useEffect, useRef, type ReactNode } from 'react';

export type SaveStatus =
  | { kind: 'idle' }
  | { kind: 'dirty' }
  | { kind: 'saving' }
  | { kind: 'saved'; at: Date }
  | { kind: 'error'; message: string };

export function formatSavedTime(at: Date): string {
  return at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function statusText(status: SaveStatus): string {
  switch (status.kind) {
    case 'dirty': return 'Unsaved changes';
    case 'saving': return 'Saving…';
    case 'saved': return `Saved ${formatSavedTime(status.at)}`;
    case 'error': return status.message;
    default: return '';
  }
}

export interface SaveBarProps {
  composing: boolean;
  title: string;
  /** e.g. "12 words" or "4 lines · 20 words" */
  stats: string;
  status: SaveStatus;
  saveLabel: string;
  newLabel: string;
  /** Overrides the button label while a save is in flight. */
  busyLabel?: string;
  busy: boolean;
  disabled: boolean;
  onPrimary: () => void;
  onSave: () => void;
  testId: string;
  /** 'galley' restyles the bar with the Galley tokens (the caller must sit inside a `.gl` root). */
  variant?: 'galley';
  /** Extra controls (e.g. Focus) shown beside the save button. */
  extra?: ReactNode;
}

export function SaveBar(props: SaveBarProps) {
  const { composing, title, stats, status, saveLabel, newLabel, busyLabel, busy, disabled, onPrimary, onSave, testId, variant, extra } = props;
  const saveRef = useRef(onSave);
  useEffect(() => {
    saveRef.current = onSave;
  }, [onSave]);

  useEffect(() => {
    if (!composing) return undefined;
    const handler = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 's' || key === 'enter') {
        event.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [composing]);

  const text = statusText(status);
  const galley = variant === 'galley';
  const label = composing ? (busy && busyLabel ? busyLabel : saveLabel) : newLabel;

  return (
    <div
      data-testid={testId}
      className={galley
        ? 'gl-savebar'
        : 'sticky top-0 mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-white/10 bg-zinc-950 px-4 py-3'}
    >
      {composing ? (
        <div className="flex min-w-0 flex-1 items-baseline gap-3">
          <span data-testid={`${testId}-title`} className={galley ? 'gl-savebar-name truncate' : 'truncate font-vault text-[1.05rem] text-zinc-100'}>
            {title.trim() || 'Untitled'}
          </span>
          <span data-testid={`${testId}-count`} className={galley ? 'gl-mono shrink-0' : 'shrink-0 font-mono text-[12px] text-zinc-400'}>{stats}</span>
        </div>
      ) : (
        <div className="min-w-0 flex-1" />
      )}
      <span
        role="status"
        aria-live="polite"
        data-testid={`${testId}-status`}
        data-kind={status.kind}
        className={galley
          ? 'gl-save-state'
          : `font-mono text-[12px] ${status.kind === 'error' ? 'text-rose-300' : 'text-zinc-400'}`}
      >
        {text}
      </span>
      <div className="flex items-center gap-2">
        {extra}
        <button
          type="button"
          onClick={onPrimary}
          disabled={disabled}
          className={galley
            ? 'gl-btn gl-btn-primary'
            : 'rounded-full bg-teal-400 px-5 py-2 text-[14px] font-medium text-black transition-colors hover:bg-teal-300 disabled:opacity-60'}
        >
          {label}
        </button>
        {composing ? (
          <kbd className={galley ? 'gl-mono' : 'rounded border border-white/15 px-1.5 py-0.5 font-mono text-[11px] text-zinc-400'} title="Keyboard shortcut: Ctrl/Cmd+S or Ctrl/Cmd+Enter">
            Ctrl/⌘ S
          </kbd>
        ) : null}
      </div>
    </div>
  );
}
