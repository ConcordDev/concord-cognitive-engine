'use client';

/**
 * JournalPanel — a free-form journal. Prompts to start from, a draft that keeps
 * itself (saved a moment after you stop typing, reopened where you left it),
 * edit, delete, search and export. Everything is stored by the server; the
 * "Draft saved" line only appears after the server confirms.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Loader2, Search } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { CrisisCard } from '@/components/mental-health/CrisisCard';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { downloadFile } from '@/components/hr/hrFormat';

interface Entry { id: string; title: string; body: string; prompt: string | null; status: 'draft' | 'saved'; date: string; updatedAt: string }
type SaveState = 'idle' | 'saving' | 'saved' | 'error';

const DEBOUNCE_MS = 700;

export function JournalPanel() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [total, setTotal] = useState(0);
  const [prompts, setPrompts] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [id, setId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [prompt, setPrompt] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [risk, setRisk] = useState(false);
  const idRef = useRef<string | null>(null);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirty = useRef(false);

  const refresh = useCallback(async (query: string) => {
    const r = await lensRun('mental-health', 'journal-list', { q: query });
    if (r.data?.ok === false) { setLoadError(r.data?.error || 'Could not load your journal.'); return null; }
    setLoadError(null);
    const res = r.data?.result as { entries: Entry[]; total: number };
    setEntries(res.entries);
    setTotal(res.total);
    return res.entries;
  }, []);

  useEffect(() => {
    let live = true;
    void (async () => {
      const [list, p] = await Promise.all([refresh(''), lensRun('mental-health', 'journal-prompts', {})]);
      if (!live) return;
      setPrompts((p.data?.result as { prompts?: string[] } | undefined)?.prompts || []);
      const draft = list?.find((e) => e.status === 'draft');
      if (draft) { setId(draft.id); idRef.current = draft.id; setTitle(draft.title); setBody(draft.body); setPrompt(draft.prompt); setSaveState('saved'); }
      setLoading(false);
    })();
    return () => { live = false; };
  }, [refresh]);

  // Saves run one after another so a fast typist never creates two drafts.
  const save = useCallback((status: 'draft' | 'saved', next: { title: string; body: string; prompt: string | null }) => {
    const run = async () => {
      setSaveState('saving');
      const r = await lensRun('mental-health', 'journal-save', { id: idRef.current || undefined, status, ...next });
      if (r.data?.ok === false) { setSaveState('error'); setError(r.data?.message || r.data?.error || 'Could not save.'); return null; }
      const res = r.data?.result as { entry: Entry; riskFlag?: boolean };
      idRef.current = res.entry.id;
      setId(res.entry.id);
      setError(null);
      setSaveState('saved');
      if (res.riskFlag) setRisk(true);
      return res.entry;
    };
    const p = chain.current.then(run, run);
    chain.current = p;
    return p as Promise<Entry | null>;
  }, []);

  useEffect(() => {
    if (!dirty.current) return;
    if (!body.trim() && !title.trim()) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void save('draft', { title, body, prompt }); }, DEBOUNCE_MS);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [title, body, prompt, save]);

  const edit = (setter: (v: string) => void) => (v: string) => { dirty.current = true; setSaveState('idle'); setter(v); };

  const finish = async () => {
    if (timer.current) clearTimeout(timer.current);
    if (!body.trim()) { setError('Write something first.'); return; }
    const e = await save('saved', { title, body, prompt });
    if (!e) return;
    dirty.current = false;
    idRef.current = null; setId(null); setTitle(''); setBody(''); setPrompt(null); setSaveState('idle');
    await refresh(q);
  };

  const openEntry = (e: Entry) => {
    if (timer.current) clearTimeout(timer.current);
    dirty.current = false;
    idRef.current = e.id; setId(e.id); setTitle(e.title); setBody(e.body); setPrompt(e.prompt); setSaveState('saved'); setError(null);
  };

  const discard = async () => {
    if (timer.current) clearTimeout(timer.current);
    if (idRef.current) await lensRun('mental-health', 'journal-delete', { id: idRef.current });
    dirty.current = false;
    idRef.current = null; setId(null); setTitle(''); setBody(''); setPrompt(null); setSaveState('idle');
    await refresh(q);
  };

  const remove = async (eid: string) => {
    const r = await lensRun('mental-health', 'journal-delete', { id: eid });
    if (r.data?.ok === false) { setError(r.data?.message || r.data?.error || 'Could not delete.'); return; }
    if (idRef.current === eid) { idRef.current = null; setId(null); setTitle(''); setBody(''); setPrompt(null); setSaveState('idle'); }
    await refresh(q);
  };

  const exportAll = async () => {
    const r = await lensRun('mental-health', 'journal-export', {});
    const res = r.data?.result as { fileName: string; mime: string; text: string } | undefined;
    if (r.data?.ok === false || !res) { setError(r.data?.error || 'Could not export.'); return; }
    downloadFile(res.fileName, res.mime, res.text);
  };

  if (loading) return <div className="flex items-center justify-center py-10 text-zinc-400"><Loader2 className="h-5 w-5 animate-spin" aria-label="Loading" /></div>;
  if (loadError) return <div role="alert" className="p-4 text-sm text-rose-300">{loadError}</div>;

  const saveLine = saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Draft saved' : saveState === 'error' ? 'Not saved' : '';
  const saved = entries.filter((e) => e.status === 'saved');

  return (
    <div className="mx-auto max-w-[680px] space-y-5" data-testid="journal-panel">
      {risk && <CrisisCard onDismiss={() => setRisk(false)} />}
      <section aria-label="Write">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Prompts">
          {prompts.slice(0, 4).map((p) => (
            <button key={p} type="button" onClick={() => { dirty.current = true; setSaveState('idle'); setPrompt(prompt === p ? null : p); }} aria-pressed={prompt === p}
              className={`rounded-full border px-3 py-1 text-xs ${prompt === p ? 'border-[#8FAF9A] bg-[#8FAF9A]/15 text-[#E9EDEA]' : 'border-zinc-700 text-zinc-300 hover:border-zinc-500'}`}>{p}</button>
          ))}
        </div>
        {prompt && <p className="mt-3 text-sm italic text-[#A7B0AB]">{prompt}</p>}
        <label className="sr-only" htmlFor="journal-title">Title (optional)</label>
        <input id="journal-title" value={title} onChange={(e) => edit(setTitle)(e.target.value)} placeholder="Title (optional)" maxLength={120}
          className="mt-3 w-full rounded-lg border border-zinc-800 bg-[#252A28] px-3 py-2 text-sm text-[#E9EDEA] placeholder:text-zinc-500" />
        <label className="sr-only" htmlFor="journal-body">Journal entry</label>
        <textarea id="journal-body" value={body} onChange={(e) => edit(setBody)(e.target.value)} rows={9} placeholder="Write whatever comes."
          className="mt-2 w-full resize-y rounded-lg border border-zinc-800 bg-[#252A28] px-4 py-3 text-[18px] leading-[30px] text-[#E9EDEA] placeholder:text-zinc-500" />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => void finish()} className="min-h-[44px] rounded-lg bg-[#F2B48C] px-5 text-sm font-semibold text-[#1C1F1E] hover:brightness-105">Save entry</button>
          {id && <button type="button" onClick={() => void discard()} className="min-h-[44px] rounded-lg border border-zinc-700 px-4 text-sm text-zinc-300">Discard draft</button>}
          <span role="status" aria-live="polite" className="text-xs text-[#A7B0AB]">{saveLine}</span>
        </div>
        {error && <p role="alert" className="mt-2 text-sm text-rose-300">{error}</p>}
      </section>

      <section aria-label="Past entries">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
            <input aria-label="Search journal" value={q} onChange={(e) => { setQ(e.target.value); void refresh(e.target.value); }} placeholder="Search your journal"
              className="w-full rounded-lg border border-zinc-800 bg-[#252A28] py-2 pl-9 pr-3 text-sm text-[#E9EDEA] placeholder:text-zinc-500" />
          </div>
          <button type="button" onClick={() => void exportAll()} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-zinc-700 px-3 text-sm text-zinc-200"><Download className="h-4 w-4" aria-hidden="true" /> Export</button>
        </div>
        {saved.length === 0 ? (
          <p className="mt-4 text-sm text-[#A7B0AB]">{q ? `No entries match "${q}" (of ${total}).` : 'Nothing here yet. When you save an entry, it shows up here. Only you can see it.'}</p>
        ) : (
          <ul className="mt-4 space-y-2">
            {saved.map((e) => (
              <li key={e.id} className="rounded-lg border border-zinc-800 bg-[#252A28] p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-xs text-[#A7B0AB]">{e.date}{e.title ? ` · ${e.title}` : ''}</div>
                    <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-sm text-[#E9EDEA]">{e.body}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button type="button" onClick={() => openEntry(e)} className="text-xs text-[#8FAF9A] underline" aria-label={`Edit entry from ${e.date}`}>Edit</button>
                    <StickyDeleteConfirm onConfirm={() => void remove(e.id)} armAriaLabel={`Delete entry from ${e.date}`} confirmLabel="Delete entry?" className="p-1 text-zinc-400 hover:text-rose-400" />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default JournalPanel;
