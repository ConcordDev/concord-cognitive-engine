'use client';

/**
 * Focus mode (S4) — full-screen prose with every piece of site chrome out of
 * the way: the sidebar rail, top bar, music bar, banners.
 *
 * The lens owns this: a fixed full-viewport overlay portaled to <body> above
 * everything the app shell renders (its highest layer is z-[100]). Nothing in
 * the shell is touched, so no other lens can be affected. Escape leaves. The
 * hook moves the caret and scroll position from one textarea to the other, so
 * the writer lands exactly where they were.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { galleyFontVars } from './fonts';

interface Place { top: number; start: number; end: number }

export function useFocusMode() {
  const [on, setOn] = useState(false);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const place = useRef<Place>({ top: 0, start: 0, end: 0 });

  const set = useCallback((next: boolean) => {
    const el = editorRef.current;
    if (el) place.current = { top: el.scrollTop, start: el.selectionStart, end: el.selectionEnd };
    setOn(next);
  }, []);
  const enter = useCallback(() => set(true), [set]);
  const exit = useCallback(() => set(false), [set]);

  // After the switch, the editor that is now mounted takes over caret + scroll.
  useLayoutEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    try { el.setSelectionRange(place.current.start, place.current.end); } catch { /* not selectable */ }
    el.scrollTop = place.current.top;
  }, [on]);

  useEffect(() => {
    if (!on) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); set(false); }
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [on, set]);

  return { on, enter, exit, editorRef };
}

export function FocusOverlay({ title, words, status, onExit, children }: {
  title: string;
  words: string;
  status: string;
  onExit: () => void;
  children: ReactNode;
}) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Focus mode"
      data-testid="writing-focus-overlay"
      className={`gl gl-focus ${galleyFontVars}`}
    >
      <div className="gl-focus-bar">
        <span className="truncate" style={{ fontFamily: 'var(--gl-font-prose), Georgia, serif', fontSize: 15, color: 'var(--gl-ink)' }}>{title || 'Untitled'}</span>
        <span className="gl-mono" data-testid="writing-focus-words">{words}</span>
        <span className="gl-save-state" role="status" aria-live="polite">{status}</span>
        <button type="button" className="gl-btn" style={{ marginLeft: 'auto' }} onClick={onExit} data-testid="writing-focus-exit">
          Leave focus <kbd className="gl-mono">Esc</kbd>
        </button>
      </div>
      <div className="gl-focus-scroll">{children}</div>
    </div>,
    document.body,
  );
}
