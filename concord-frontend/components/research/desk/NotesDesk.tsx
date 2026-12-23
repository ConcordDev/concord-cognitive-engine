'use client';

/** Notes: the list, and one page that saves itself as you write. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LensError, LensLoading } from '@/components/lens-kit';
import { AutoSourceButton } from '@/components/common/AutoSourceButton';
import { call, download, keys, useNotes, type Highlight, type Note, type Source, when } from './data';
import { savedStyle } from './cite-styles';
import { LinkedText } from './LinkedText';

interface Version { id: string; title: string; createdAt: string; label: string | null }
const day = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const at = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Start a note: blank, on a topic, or about a source with what you marked in it. */
export async function startNote(from: { topic?: string; about?: Source; highlights?: Highlight[]; body?: string } = {}): Promise<{ note?: Note; error?: string }> {
  const { about } = from;
  const quotes = (from.highlights || []).filter((h) => h.quote || h.text)
    .map((h) => { const p = h.anchor?.page ?? h.page; return `${h.quote ? `> ${h.quote}${p ? ` (p. ${p})` : ''}\n` : ''}${h.text ? `${h.text}\n` : ''}`; });
  const body = about ? [`About [[${about.title}]]`, ...quotes, ''].join('\n\n') : from.body || '';
  const title = about ? `Notes on ${about.title}`.slice(0, 200) : (from.topic || '').slice(0, 200);
  const r = await call<{ note: Note }>('note-create', { title, body, untitled: true });
  return r.ok && r.result ? { note: r.result.note } : { error: r.error || 'The note wasn’t made. Try again.' };
}

/** Runs one save at a time and always finishes with the newest text. */
function useSaved(note: Note) {
  const qc = useQueryClient();
  const [title, setTitle] = useState(note.title);
  const [body, setBody] = useState(note.body);
  const [state, setState] = useState<'saved' | 'saving' | 'failed'>('saved');
  const [error, setError] = useState<string | null>(null);
  const next = useRef<{ title?: string; body?: string }>({});
  const running = useRef(false);
  const kept = useRef(false);
  const gone = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (running.current) return;
    running.current = true;
    while (Object.keys(next.current).length && !gone.current) {
      const send = next.current; next.current = {};
      setState('saving');
      if (!kept.current) { kept.current = (await call('note-snapshot', { noteId: note.id, label: 'before this edit' })).ok; }
      const r = await call<{ note: Note }>('note-update', { id: note.id, ...send });
      if (!r.ok) {
        next.current = { ...send, ...next.current }; // nothing typed is lost; the next try sends it
        setState('failed'); setError(r.error || 'Not saved.'); running.current = false; return;
      }
      setError(null);
      if (send.title !== undefined || !Object.keys(next.current).length) void qc.invalidateQueries({ queryKey: keys.notes });
    }
    setState('saved'); running.current = false;
  }, [note.id, qc]);

  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') void flush(); };
    const leave = (e: BeforeUnloadEvent) => { if (Object.keys(next.current).length || running.current) e.preventDefault(); };
    document.addEventListener('visibilitychange', hide); window.addEventListener('beforeunload', leave);
    return () => { document.removeEventListener('visibilitychange', hide); window.removeEventListener('beforeunload', leave); void flush(); };
  }, [flush]);

  const write = (text: string) => { setBody(text); next.current.body = text; setState('saving'); clearTimeout(timer.current); timer.current = setTimeout(() => void flush(), 700); };
  // A title is sent when you leave it, so links to the note are rewritten once, not at every letter.
  const settle = () => { const t = title.trim(); if (!t) { setTitle(note.title); return; } if (t !== note.title) { next.current.title = t; void flush(); } };
  return { title, setTitle, settle, body, write, state, error, flush, stop: () => { gone.current = true; clearTimeout(timer.current); } };
}

function Page({ note, sources, onOpenNote, onOpenSource, onGone, onReload }: { note: Note; sources: Source[]; onOpenNote: (id: string) => void; onOpenSource: (id: string) => void; onGone: () => void; onReload: () => void }) {
  const qc = useQueryClient();
  const s = useSaved(note);
  const [history, setHistory] = useState(false);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const links = useQuery({ queryKey: [...keys.notes, 'about', note.title], queryFn: async () => (await call<{ backlinks: { noteId: string; noteTitle: string; context: string }[] }>('backlinks-for', { title: note.title })).result?.backlinks || [] });
  const versions = useQuery({ queryKey: [...keys.notes, 'versions', note.id], enabled: history, queryFn: async () => (await call<{ snapshots: Version[] }>('note-snapshots', { noteId: note.id })).result?.snapshots || [] });
  const cited = sources.filter((r) => s.body.includes(`[[${r.title}]]`));

  const remove = async () => {
    if (!sure) { setSure(true); return; }
    s.stop();
    const r = await call('note-delete', { id: note.id });
    if (!r.ok) { setError(r.error || 'It wasn’t deleted.'); return; }
    onGone(); await qc.invalidateQueries({ queryKey: keys.notes });
  };
  const save = async (format: string) => {
    await s.flush();
    const r = await call<{ filename: string; mime: string; content: string }>('note-export', { noteId: note.id, format, style: savedStyle() });
    if (r.ok && r.result) { setError(null); download(r.result.filename, r.result.mime, r.result.content); } else setError(r.error || 'The file wasn’t made.');
  };
  const restore = async (snapshotId: string) => {
    await s.flush();
    const r = await call('note-restore', { noteId: note.id, snapshotId });
    if (r.ok) { s.stop(); onReload(); } else setError(r.error || 'That version couldn’t be brought back.');
  };

  return (
    <>
      <article className="rs-sheet rs-page-note">
        <input className="rs-note-title" aria-label="Note title" maxLength={200} value={s.title} onChange={(e) => s.setTitle(e.target.value)} onBlur={s.settle} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        <LinkedText label="Note" value={s.body} onChange={s.write} onLeave={() => void s.flush()} titles={sources.map((r) => r.title)} />
      </article>
      <aside className="rs-margin" aria-label="About this note"><h2 className="sr-only">About this note</h2>
        <div className="rs-margin-in">
          <p className="rs-meta" role="status">{s.state === 'saving' ? 'Saving' : s.state === 'saved' ? 'Saved' : ''}</p>
          {s.state === 'failed' ? <div role="alert" className="rs-bad"><p>Not saved: {s.error}</p><button type="button" className="rs-btn" onClick={() => void s.flush()}>Save again</button></div> : null}
          {error ? <p role="alert" className="rs-bad">{error}</p> : null}
          <section><h3>Sources in this note</h3>
            {cited.length ? <ul className="rs-list">{cited.map((r) => <li key={r.id}><button type="button" className="rs-link" onClick={() => onOpenSource(r.id)}>{r.title}</button></li>)}</ul> : <p className="rs-meta">Type [[ to link a source or another note.</p>}
          </section>
          {links.data?.length ? <section><h3>Linked from</h3><ul className="rs-list">{links.data.map((b) => <li key={b.noteId}><button type="button" className="rs-link" onClick={() => onOpenNote(b.noteId)}>{b.noteTitle}</button></li>)}</ul></section> : null}
          <section>
            <button type="button" className="rs-link" aria-expanded={history} onClick={() => setHistory((v) => !v)}>Earlier versions</button>
            {history && versions.data ? (versions.data.length ? <ul className="rs-list">{versions.data.map((v) => <li key={v.id}><button type="button" className="rs-link" onClick={() => void restore(v.id)}>Go back to {when(v.createdAt)}, {at(v.createdAt)}</button></li>)}</ul> : <p className="rs-meta">A version is kept each time you start editing.</p>) : null}
          </section>
          <section><h3>Save as a file</h3><div className="rs-row"><button type="button" className="rs-link" onClick={() => void save('md')}>Markdown</button><button type="button" className="rs-link" onClick={() => void save('tex')}>LaTeX with its references</button></div></section>
          <button type="button" className="rs-link" onClick={() => void remove()} onBlur={() => setSure(false)}>{sure ? 'Delete it for good' : 'Delete this note'}</button>
        </div>
      </aside>
    </>
  );
}

interface Props { noteId: string | null; onOpen: (id: string | null) => void; sources: Source[]; onOpenSource: (id: string) => void }

export function NotesDesk({ noteId, onOpen, sources, onOpenSource }: Props) {
  const qc = useQueryClient();
  const list = useNotes();
  const [words, setWords] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const all = list.data || [];
  const id = noteId && noteId !== 'none' ? noteId : noteId === 'none' ? null : all[0]?.id || null;
  const note = useQuery({
    queryKey: ['research', 'note', id, round], enabled: !!id, gcTime: 0, staleTime: Infinity,
    queryFn: async () => { const r = await call<{ note: Note }>('note-get', { id }); if (!r.ok || !r.result) throw new Error(r.error === 'not found' ? 'That note was deleted.' : r.error); return r.result.note; },
  });
  const found = useQuery({
    queryKey: [...keys.notes, 'find', words.trim()], enabled: words.trim().length > 1,
    queryFn: async () => (await call<{ hits: { id: string }[] }>('notes-search', { query: words })).result?.hits.map((h) => h.id) || [],
  });
  const templates = useQuery({ queryKey: ['research', 'templates'], staleTime: Infinity, queryFn: async () => (await call<{ templates: { id: string; title: string; body: string }[] }>('templates-list')).result?.templates || [] });
  const shown = words.trim().length > 1 ? all.filter((n) => found.data?.includes(n.id)) : all;

  const opened = async (r: { note?: Note; error?: string }) => { if (!r.note) { setError(r.error || 'The note wasn’t made.'); return; } setError(null); setWords(''); onOpen(r.note.id); await qc.invalidateQueries({ queryKey: keys.notes }); };
  const today = async () => { const r = await call<{ note: Note }>('daily-note', { date: day() }); await opened({ note: r.result?.note, error: r.error }); };

  return (
    <div className="rs-cols rs-notes" data-testid="research-workbench" data-has={noteId && id ? 'note' : undefined}>
      <aside className="rs-rail" aria-label="Your notes">
        <div className="rs-rail-head">
          <div className="rs-row">
            <button type="button" className="rs-btn" onClick={() => void today()}>Today&rsquo;s note</button>
            <select aria-label="Start from a template" value="" onChange={(e) => { const t = templates.data?.find((x) => x.id === e.target.value); if (t) void startNote({ topic: t.title, body: t.body }).then(opened); }}>
              <option value="">From a template…</option>{(templates.data || []).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
            </select>
          </div>
          <input type="search" aria-label="Search your notes" placeholder="Search your notes" value={words} onChange={(e) => setWords(e.target.value)} />
        </div>
        {error ? <p role="alert" className="rs-bad rs-pad">{error}</p> : null}
        {list.isPending ? <LensLoading label="Loading your notes" /> : list.isError ? <LensError error={list.error} onRetry={() => void list.refetch()} /> : null}
        <ul className="rs-list rs-shelf">
          {shown.map((n) => <li key={n.id} data-open={n.id === id || undefined}><button type="button" aria-current={n.id === id ? 'true' : undefined} onClick={() => onOpen(n.id)}><span className="rs-shelf-title">{n.title}</span><span className="rs-meta">{when(n.updatedAt)}</span></button></li>)}
        </ul>
        {words.trim().length > 1 && found.isSuccess && !shown.length ? <div className="rs-pad"><p className="rs-meta">None of your notes mention that.</p><AutoSourceButton key={words} topic={words} lensDomain="research" /></div> : null}
      </aside>
      <div className="rs-centre">
        <button type="button" className="rs-quiet rs-back" onClick={() => onOpen(null)}>All notes</button>
        {note.data ? <Page key={`${note.data.id}:${round}`} note={note.data} sources={sources} onOpenNote={onOpen} onOpenSource={onOpenSource} onGone={() => onOpen('none')} onReload={() => setRound((n) => n + 1)} />
          : note.isError ? <LensError error={note.error} onRetry={() => void note.refetch()} />
            : id || list.isPending ? <LensLoading label="Opening the note" />
              : <div className="rs-blank"><h2>{all.length ? 'Pick a note' : 'Your first note'}</h2><p>Write what a source says and what you make of it. Notes save themselves.</p><button type="button" className="rs-btn rs-main" onClick={() => void startNote().then(opened)}>Start a note</button></div>}
      </div>
    </div>
  );
}
