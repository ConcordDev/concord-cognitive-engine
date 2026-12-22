'use client';

/** The margin: whether the source checks out, what you marked, how to cite it, and your notes about it. */

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Trash2 } from 'lucide-react';
import { call, checkSource, keys, type Highlight, type Source } from './data';
import { Tick, tickWords } from './Tick';

export const CITE_STYLES = [
  { id: 'apa', name: 'APA' }, { id: 'mla', name: 'MLA' }, { id: 'chicago', name: 'Chicago' }, { id: 'vancouver', name: 'Vancouver' }, { id: 'bibtex', name: 'BibTeX' }, { id: 'ris', name: 'RIS' },
] as const;
const REMEMBER = 'concord:research:cite-style';
export const savedStyle = () => { try { const v = window.localStorage.getItem(REMEMBER); return CITE_STYLES.some((s) => s.id === v) ? String(v) : 'apa'; } catch { return 'apa'; } };

function CheckCard({ source }: { source: Source }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { check } = source;
  const run = async () => { setBusy(true); setError(null); setError(await checkSource(qc, source.id)); setBusy(false); };
  return (
    <div className="rs-check">
      <Tick check={check} checking={busy} />
      <div>
        <p className="rs-strong" aria-live="polite">{tickWords(check, busy)}</p>
        {check?.state === 'mismatch' ? <p>That DOI is &ldquo;{check.title}&rdquo;. Fix the DOI or the title.</p> : null}
        {check?.reason ? <p>{check.reason}</p> : null}
        {!check && !busy ? <p>Concord hasn&rsquo;t looked this up yet.</p> : null}
        <div className="rs-row rs-mark-tools">{check?.url ? <a href={check.url} target="_blank" rel="noopener noreferrer">See the record</a> : null}
        {check?.state !== 'verified' ? <button type="button" className="rs-link" disabled={busy} onClick={() => void run()}>{check ? 'Check again' : 'Check it now'}</button> : null}</div>
        {error ? <p role="alert" className="rs-bad">{error}</p> : null}
      </div>
    </div>
  );
}

function Mark({ h, active, writing, onOpen, onDone }: { h: Highlight; active: boolean; writing: boolean; onOpen: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(h.text || '');
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const row = useRef<HTMLLIElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const open = editing || writing;
  useEffect(() => { if (active) row.current?.scrollIntoView?.({ block: 'nearest' }); }, [active]);
  useEffect(() => { if (open) field.current?.focus(); }, [open]);
  const after = async (r: { ok: boolean; error?: string }) => {
    if (!r.ok) { setError(r.error || 'That wasn’t saved. Try again.'); return; }
    setError(null); setEditing(false); onDone();
    await qc.invalidateQueries({ queryKey: keys.highlights });
  };
  const page = h.anchor?.page ?? h.page;
  return (
    <li ref={row} className="rs-mark" data-color={h.color} data-active={active || undefined}>
      <button type="button" className="rs-mark-open" onClick={onOpen} disabled={!page}>
        {h.quote ? <q>{h.quote}</q> : null}
        {page ? <span className="rs-meta">Page {page}</span> : null}
      </button>
      {open ? (
        <form onSubmit={(e) => { e.preventDefault(); void call('annotation-update', { id: h.id, text }).then(after); }}>
          <textarea ref={field} aria-label="Your note on this highlight" rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="rs-row"><button type="submit" className="rs-btn">Save note</button><button type="button" className="rs-quiet" onClick={() => { setText(h.text || ''); setEditing(false); onDone(); }}>Cancel</button></div>
        </form>
      ) : h.text ? <p className="rs-note-text">{h.text}</p> : null}
      {error ? <p role="alert" className="rs-bad">{error}</p> : null}
      {!open ? (
        <div className="rs-row rs-mark-tools">
          <button type="button" className="rs-link" onClick={() => setEditing(true)}>{h.text ? 'Edit note' : 'Add a note'}</button>
          <button type="button" className="rs-link" onClick={() => { if (sure) void call('annotation-delete', { id: h.id }).then(after); else setSure(true); }} onBlur={() => setSure(false)}>
            <Trash2 aria-hidden="true" /> {sure ? 'Delete for good' : 'Delete'}
          </button>
        </div>
      ) : null}
    </li>
  );
}

function Cite({ source }: { source: Source }) {
  const [style, setStyle] = useState(savedStyle);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const q = useQuery({
    queryKey: ['research', 'cite', source.id, style, source.title, source.authors, source.year, source.doi, source.journal],
    queryFn: async () => { const r = await call<{ citation: string }>('cite-format', { id: source.id, style }); if (!r.ok || !r.result) throw new Error(r.error); return r.result.citation; },
  });
  const copy = async () => { try { await navigator.clipboard.writeText(q.data || ''); setCopied('yes'); } catch { setCopied('no'); } };
  return (
    <section aria-labelledby="rs-cite">
      <div className="rs-margin-head">
        <h3 id="rs-cite">Cite</h3>
        <select aria-label="Citation style" value={style} onChange={(e) => { setStyle(e.target.value); setCopied(null); try { window.localStorage.setItem(REMEMBER, e.target.value); } catch { /* private window */ } }}>
          {CITE_STYLES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
      {q.isError ? <p role="alert" className="rs-bad">{q.error.message || 'The citation couldn’t be made.'}</p>
        : <p className={style === 'bibtex' || style === 'ris' ? 'rs-citation rs-code' : 'rs-citation'} aria-busy={q.isPending}>{q.data || ' '}</p>}
      <button type="button" className="rs-btn" disabled={!q.data} onClick={() => void copy()}>{copied === 'yes' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />} {copied === 'yes' ? 'Copied' : 'Copy citation'}</button>
      {copied === 'no' ? <p role="alert" className="rs-bad">Your browser blocked copying. Select the text instead.</p> : null}
    </section>
  );
}

function Related({ source, sources, onOpen }: { source: Source; sources: Source[]; onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const key = ['research', 'related', source.id];
  const q = useQuery({ queryKey: key, queryFn: async () => (await call<{ related: { id: string; title: string }[] }>('reference-related', { id: source.id })).result?.related || [] });
  const change = async (relatedId: string, remove: boolean) => { const r = await call('reference-relate', { referenceId: source.id, relatedId, unrelate: remove }); setError(r.ok ? null : r.error || 'That didn’t save.'); await qc.invalidateQueries({ queryKey: ['research', 'related'] }); };
  const free = sources.filter((r) => r.id !== source.id && !q.data?.some((x) => x.id === r.id));
  if (!free.length && !q.data?.length) return null;
  return (
    <section aria-labelledby="rs-related">
      <h3 id="rs-related">Related sources</h3>
      {q.data?.length ? <ul className="rs-list">{q.data.map((r) => <li key={r.id}><button type="button" className="rs-link" onClick={() => onOpen(r.id)}>{r.title}</button> <button type="button" className="rs-link" aria-label={`Unlink ${r.title}`} onClick={() => void change(r.id, true)}>Unlink</button></li>)}</ul> : null}
      {free.length ? <select aria-label="Link another source" value="" onChange={(e) => void change(e.target.value, false)}><option value="">Link another source…</option>{free.map((r) => <option key={r.id} value={r.id}>{r.title.slice(0, 80)}</option>)}</select> : null}
      {error ? <p role="alert" className="rs-bad">{error}</p> : null}
    </section>
  );
}

interface Props {
  sources: Source[]; onOpenSource: (id: string) => void;
  source: Source; highlights: Highlight[]; activeId: string | null; writingId: string | null;
  onOpenHighlight: (id: string) => void; onWritten: () => void; onOpenNote: (id: string) => void; onNewNote: (about: Source) => void;
}

export function Margin({ source, sources, onOpenSource, highlights, activeId, writingId, onOpenHighlight, onWritten, onOpenNote, onNewNote }: Props) {
  const notes = useQuery({
    queryKey: [...keys.notes, 'about', source.title],
    queryFn: async () => { const r = await call<{ backlinks: { noteId: string; noteTitle: string }[] }>('backlinks-for', { title: source.title }); if (!r.ok || !r.result) throw new Error(r.error); return r.result.backlinks; },
  });
  return (
    <div className="rs-margin-in">
      <CheckCard key={source.id} source={source} />
      <section aria-labelledby="rs-marks">
        <h3 id="rs-marks">Highlights</h3>
        {highlights.length ? (
          <ul className="rs-list">{highlights.map((h) => <Mark key={h.id} h={h} active={h.id === activeId} writing={h.id === writingId} onOpen={() => onOpenHighlight(h.id)} onDone={onWritten} />)}</ul>
        ) : <p className="rs-meta">Open the paper and select a passage to mark it.</p>}
      </section>
      <Cite key={`cite-${source.id}`} source={source} />
      <Related source={source} sources={sources} onOpen={onOpenSource} />
      <section aria-labelledby="rs-about">
        <h3 id="rs-about">Notes about this</h3>
        {notes.isError ? <p role="alert" className="rs-bad">Your notes couldn&rsquo;t be loaded.</p> : null}
        {notes.data?.length ? <ul className="rs-list">{notes.data.map((n) => <li key={n.noteId}><button type="button" className="rs-link" onClick={() => onOpenNote(n.noteId)}>{n.noteTitle}</button></li>)}</ul> : null}
        <button type="button" className="rs-link" onClick={() => onNewNote(source)}>Start a note about this</button>
      </section>
    </div>
  );
}
