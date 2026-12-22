'use client';

/** The writing area. Typing [[ offers your sources and notes to link. */

import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNotes } from './data';

interface Props { label: string; value: string; onChange: (v: string) => void; onLeave?: () => void; titles: string[] }

export function LinkedText({ label, value, onChange, onLeave, titles }: Props) {
  const box = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  const listId = useId();
  const notes = useNotes();
  const [typed, setTyped] = useState<string | null>(null);
  const [at, setAt] = useState(0);

  const offers = useMemo(() => {
    if (typed === null) return [];
    const w = typed.toLowerCase();
    return [...new Set([...titles, ...(notes.data || []).map((n) => n.title)])].filter((t) => t.toLowerCase().includes(w) && !/[[\]]/.test(t)).slice(0, 7);
  }, [typed, titles, notes.data]);

  // The page grows with the writing, so the browser scrolls one thing, not two.
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`;
    if (caret.current !== null) { el.setSelectionRange(caret.current, caret.current); caret.current = null; }
  }, [value]);

  const look = (el: HTMLTextAreaElement) => {
    const open = /\[\[([^[\]\n]{0,120})$/.exec(el.value.slice(0, el.selectionStart));
    setTyped(open ? open[1] : null); setAt(0);
  };
  const pick = (title: string) => {
    const el = box.current; if (!el) return;
    const start = el.value.lastIndexOf('[[', el.selectionStart);
    const rest = el.value.slice(el.selectionStart).replace(/^\]\]/, '');
    caret.current = start + title.length + 4;
    onChange(`${el.value.slice(0, start)}[[${title}]]${rest}`); setTyped(null); el.focus();
  };
  const open = offers.length > 0;
  return (
    <div className="rs-writing">
      <textarea ref={box} className="rs-note-body" aria-label={label} rows={12} maxLength={100000} value={value} placeholder="Start writing"
        aria-haspopup="listbox" aria-controls={open ? listId : undefined} aria-autocomplete="list" aria-activedescendant={open ? `${listId}-${at}` : undefined}
        onChange={(e) => { onChange(e.target.value); look(e.target); }} onClick={(e) => look(e.currentTarget)}
        onBlur={() => { setTyped(null); onLeave?.(); }}
        onKeyDown={(e) => {
          if (!open || e.nativeEvent.isComposing) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => (i + 1) % offers.length); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => (i - 1 + offers.length) % offers.length); }
          else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(offers[at]); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setTyped(null); }
        }} />
      <ul id={listId} role="listbox" aria-label="Sources and notes" hidden={!open} className="rs-offers">
        {offers.map((t, i) => <li key={t} id={`${listId}-${i}`} role="option" aria-selected={i === at} onMouseDown={(e) => { e.preventDefault(); pick(t); }}>{t}</li>)}
      </ul>
    </div>
  );
}
