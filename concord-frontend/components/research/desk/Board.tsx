'use client';

/** Boards: cards you lay out by hand, joined with lines. Everything saves itself, and everything works from the keyboard. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { GripHorizontal, Link2, Trash2, X } from 'lucide-react';
import { LensAsync, LensError, LensLoading, statusOf } from '@/components/lens-kit';
import { call, shortAuthors, useNotes, type Source } from './data';

export interface Card { id: string; kind: 'note' | 'text' | 'link' | 'reference'; noteId: string | null; referenceId?: string | null; text: string; x: number; y: number; w: number; h: number; color: string }
interface Line { id: string; from: string; to: string; label: string }
interface BoardDoc { id: string; name: string; cards: Card[]; edges: Line[] }
interface Listed { id: string; name: string; cardCount: number; edgeCount: number }

// The names are the ones already stored on people's boards.
const COLORS = [['slate', 'Plain'], ['amber', 'Yellow'], ['emerald', 'Green'], ['fuchsia', 'Pink'], ['sky', 'Blue']] as const;
const LIST = ['research', 'boards'] as const;
const STEP = 20;
const fresh = (kind: string) => `${kind}_${crypto.randomUUID().slice(0, 12)}`;
const many = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** The first free spot, so a new card never lands on another. */
export function spot(cards: Card[], w: number, h: number, across: number): { x: number; y: number } {
  for (let y = 24; ; y += 40) for (let x = 24; x === 24 || x + w + 16 <= across; x += 40) {
    if (cards.every((c) => x + w + 16 <= c.x || c.x + c.w + 16 <= x || y + h + 16 <= c.y || c.y + c.h + 16 <= y)) return { x, y };
  }
}

/** Keeps the newest layout and sends one save at a time. */
function useBoard(start: BoardDoc) {
  const qc = useQueryClient();
  const [doc, setDoc] = useState(start);
  const [state, setState] = useState<'saved' | 'saving' | 'failed'>('saved');
  const [error, setError] = useState('');
  const now = useRef(start); const dirty = useRef(false); const running = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (running.current || !dirty.current) return;
    running.current = true; setState('saving');
    while (dirty.current) {
      dirty.current = false;
      const { id, name, cards, edges } = now.current;
      const r = await call('canvas-save', { id, name, cards, edges });
      if (!r.ok) { dirty.current = true; running.current = false; setState('failed'); setError(r.error || 'Try again.'); return; }
    }
    running.current = false; setState('saved'); void qc.invalidateQueries({ queryKey: LIST });
  }, [qc]);
  const change = useCallback((make: (d: BoardDoc) => BoardDoc) => {
    now.current = make(now.current); setDoc(now.current); dirty.current = true;
    clearTimeout(timer.current); timer.current = setTimeout(() => void flush(), 600);
  }, [flush]);
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => { if (dirty.current || running.current) { void flush(); e.preventDefault(); } };
    window.addEventListener('beforeunload', leave);
    return () => { window.removeEventListener('beforeunload', leave); void flush(); };
  }, [flush]);
  return { doc, change, flush, state, error };
}

interface Props { sources: Source[]; onOpenNote: (id: string) => void; onOpenSource: (id: string) => void }

function OpenBoard({ start, sources, onOpenNote, onOpenSource, onClose }: Props & { start: BoardDoc; onClose: () => void }) {
  const { doc, change, flush, state, error } = useBoard(start);
  const notes = useNotes();
  const [from, setFrom] = useState<string | null>(null);
  const room = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);

  const patch = (id: string, p: Partial<Card>) => change((d) => ({ ...d, cards: d.cards.map((c) => (c.id === id ? { ...c, ...p } : c)) }));
  const add = (kind: Card['kind'], over: Partial<Card> = {}) => change((d) => {
    const w = kind === 'text' ? 200 : 230; const h = kind === 'text' ? 130 : 140;
    return { ...d, cards: [...d.cards, { id: fresh('card'), kind, noteId: null, referenceId: null, text: '', w, h, color: 'slate', ...spot(d.cards, w, h, room.current?.clientWidth || 800), ...over }] };
  });
  const remove = (id: string) => { if (from === id) setFrom(null); change((d) => ({ ...d, cards: d.cards.filter((c) => c.id !== id), edges: d.edges.filter((e) => e.from !== id && e.to !== id) })); };
  const join = (to: string) => {
    const a = from; setFrom(null);
    if (!a) return;
    change((d) => (d.edges.some((e) => (e.from === a && e.to === to) || (e.from === to && e.to === a)) ? d : { ...d, edges: [...d.edges, { id: fresh('line'), from: a, to, label: '' }] }));
  };
  const nudge = (e: React.KeyboardEvent, c: Card) => {
    const by = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[e.key];
    if (!by) return;
    e.preventDefault(); const far = e.shiftKey ? STEP * 5 : STEP;
    patch(c.id, { x: Math.max(0, c.x + by[0] * far), y: Math.max(0, c.y + by[1] * far) });
  };
  const nameOf = (c: Card) => (c.kind === 'note' ? notes.data?.find((n) => n.id === c.noteId)?.title : c.kind === 'reference' ? sources.find((r) => r.id === c.referenceId)?.title : c.text.trim().slice(0, 40)) || 'empty card';
  const by = new Map(doc.cards.map((c) => [c.id, c]));
  const wide = Math.max(0, ...doc.cards.map((c) => c.x + c.w + 40)); const tall = Math.max(420, ...doc.cards.map((c) => c.y + c.h + 40));

  return (
    <section aria-label={doc.name}>
      <div className="rs-row rs-board-bar">
        <button type="button" className="rs-quiet" onClick={() => { void flush(); onClose(); }}>All boards</button>
        <h2>{doc.name}</h2>
        <span className="rs-meta" role="status">{state === 'saving' ? 'Saving' : state === 'saved' ? 'Saved' : ''}</span>
        <div className="rs-row rs-end">
          <button type="button" className="rs-btn" onClick={() => add('text')}>Add a card</button>
          <select aria-label="Add a source" value="" disabled={!sources.length} onChange={(e) => add('reference', { referenceId: e.target.value })}><option value="">Add a source…</option>{sources.map((r) => <option key={r.id} value={r.id}>{r.title.slice(0, 80)}</option>)}</select>
          <select aria-label="Add a note" value="" disabled={!notes.data?.length} onChange={(e) => add('note', { noteId: e.target.value })}><option value="">Add a note…</option>{(notes.data || []).map((n) => <option key={n.id} value={n.id}>{n.title}</option>)}</select>
        </div>
      </div>
      {state === 'failed' ? <div role="alert" className="rs-bad rs-row"><p>Not saved: {error}</p><button type="button" className="rs-btn" onClick={() => void flush()}>Save again</button></div> : null}
      {from ? <p role="status" className="rs-alert">Choose the card to join it to. <button type="button" className="rs-link" onClick={() => setFrom(null)}>Cancel</button></p> : null}
      <div ref={room} className="rs-board" tabIndex={0} role="region" aria-label="Cards">
        {doc.cards.length ? null : <p className="rs-board-empty">Add a card, then drag it by its top edge or move it with the arrow keys.</p>}
        <div className="rs-board-in" style={{ minWidth: wide, height: tall }}>
          <svg aria-hidden="true">{doc.edges.map((e) => { const a = by.get(e.from); const b = by.get(e.to); return a && b ? <line key={e.id} x1={a.x + a.w / 2} y1={a.y + a.h / 2} x2={b.x + b.w / 2} y2={b.y + b.h / 2} /> : null; })}</svg>
          {doc.cards.map((c) => {
            const note = c.kind === 'note' ? notes.data?.find((n) => n.id === c.noteId) : undefined;
            const source = c.kind === 'reference' ? sources.find((r) => r.id === c.referenceId) : undefined;
            const name = nameOf(c);
            return (
              <article key={c.id} className="rs-card" data-color={c.color} data-from={from === c.id || undefined} aria-label={name} style={{ left: c.x, top: c.y, width: c.w, height: c.h }}>
                <div className="rs-card-top">
                  <button type="button" className="rs-grip" aria-label={`Move ${name}`} title="Drag, or use the arrow keys" onKeyDown={(e) => nudge(e, c)}
                    onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { id: c.id, dx: e.clientX - c.x, dy: e.clientY - c.y }; }}
                    onPointerMove={(e) => { const d = drag.current; if (d?.id === c.id) patch(c.id, { x: Math.max(0, Math.round(e.clientX - d.dx)), y: Math.max(0, Math.round(e.clientY - d.dy)) }); }}
                    onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}><GripHorizontal aria-hidden="true" /></button>
                  <button type="button" className="rs-icon" aria-label={`Join ${name} to another card`} aria-pressed={from === c.id} title="Join to another card" onClick={() => setFrom(from === c.id ? null : c.id)}><Link2 aria-hidden="true" /></button>
                  <select aria-label={`Colour of ${name}`} value={c.color} onChange={(e) => patch(c.id, { color: e.target.value })}>{COLORS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
                  <button type="button" className="rs-icon" aria-label={`Remove ${name}`} title="Remove the card" onClick={() => remove(c.id)}><Trash2 aria-hidden="true" /></button>
                </div>
                {from && from !== c.id ? <button type="button" className="rs-card-join" onClick={() => join(c.id)}><span>Join here</span></button> : null}
                {c.kind === 'note' ? (note ? <><button type="button" className="rs-link" onClick={() => onOpenNote(note.id)}>{note.title}</button><p>{(note.preview || '').replace(/\[\[|\]\]/g, '')}</p></> : notes.isSuccess ? <p className="rs-meta">This note was deleted.</p> : null)
                  : c.kind === 'reference' ? (source ? <><button type="button" className="rs-link" onClick={() => onOpenSource(source.id)}>{source.title}</button><p className="rs-meta">{[shortAuthors(source.authors), source.year].filter(Boolean).join(', ')}</p></> : <p className="rs-meta">This source isn&rsquo;t in your library any more.</p>)
                    : <textarea aria-label="Card text" placeholder="Write here" maxLength={2000} value={c.text} onChange={(e) => patch(c.id, { text: e.target.value })} onBlur={() => void flush()} />}
              </article>
            );
          })}
          {doc.edges.map((e) => { const a = by.get(e.from); const b = by.get(e.to); return a && b ? <button key={e.id} type="button" className="rs-cut" aria-label={`Remove the line between ${nameOf(a)} and ${nameOf(b)}`} style={{ left: (a.x + b.x + (a.w + b.w) / 2) / 2, top: (a.y + b.y + (a.h + b.h) / 2) / 2 }} onClick={() => change((d) => ({ ...d, edges: d.edges.filter((x) => x.id !== e.id) }))}><X aria-hidden="true" /></button> : null; })}
        </div>
      </div>
    </section>
  );
}

export function Board(props: Props) {
  const qc = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sure, setSure] = useState<string | null>(null);
  const list = useQuery({ queryKey: LIST, queryFn: async () => { const r = await call<{ canvases: Listed[] }>('canvas-list'); if (!r.ok || !r.result) throw new Error(r.error); return r.result.canvases; } });
  const board = useQuery({ queryKey: ['research', 'board', openId], enabled: !!openId, gcTime: 0, staleTime: Infinity, queryFn: async () => { const r = await call<{ canvas: BoardDoc }>('canvas-get', { id: openId }); if (!r.ok || !r.result) throw new Error(r.error); return r.result.canvas; } });

  const make = async () => {
    const r = await call<{ canvas: BoardDoc }>('canvas-save', { name: name.trim(), cards: [], edges: [] });
    if (!r.ok || !r.result) { setError(r.error || 'The board wasn’t made.'); return; }
    setError(null); setName(''); setOpenId(r.result.canvas.id); await qc.invalidateQueries({ queryKey: LIST });
  };
  const remove = async (id: string) => {
    if (sure !== id) { setSure(id); return; }
    const r = await call('canvas-delete', { id });
    if (!r.ok) { setError(r.error || 'It wasn’t deleted.'); return; }
    await qc.invalidateQueries({ queryKey: LIST });
  };

  if (openId) {
    if (board.data) return <OpenBoard key={board.data.id} start={board.data} {...props} onClose={() => setOpenId(null)} />;
    return board.isError ? <div className="rs-pad"><LensError error={board.error} onRetry={() => void board.refetch()} /><button type="button" className="rs-btn" onClick={() => setOpenId(null)}>All boards</button></div> : <LensLoading label="Opening the board" />;
  }
  return (
    <div className="rs-boards">
      <form className="rs-row" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void make(); }}>
        <input aria-label="Name for a new board" placeholder="Name for a new board" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        <button type="submit" className="rs-btn rs-main" disabled={!name.trim()}>Make a board</button>
      </form>
      {error ? <p role="alert" className="rs-bad">{error}</p> : null}
      <LensAsync status={statusOf(list, (d) => !(d as Listed[] | undefined)?.length)} error={list.error} onRetry={() => void list.refetch()} loadingLabel="Loading your boards" empty={{ title: 'No boards yet', why: 'A board is a wall for your sources and notes: lay them out, group them, join them with lines.' }}>
        <ul className="rs-list">{(list.data || []).map((b) => (
          <li key={b.id} className="rs-row"><button type="button" className="rs-link" onClick={() => setOpenId(b.id)}>{b.name}</button><span className="rs-meta">{many(b.cardCount, 'card')}, {many(b.edgeCount, 'line')}</span>
            <button type="button" className="rs-link rs-end" aria-label={sure === b.id ? `Delete ${b.name} for good` : `Delete ${b.name}`} onClick={() => void remove(b.id)} onBlur={() => setSure(null)}>{sure === b.id ? 'Delete it for good' : 'Delete'}</button></li>
        ))}</ul>
      </LensAsync>
    </div>
  );
}
