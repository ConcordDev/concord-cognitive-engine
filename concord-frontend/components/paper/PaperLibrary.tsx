'use client';

/**
 * PaperLibrary — Semantic Scholar / Zotero-shape reading library:
 * save papers, track reading status, rate, take notes and organise
 * into collections. Wires the paper.paper-* and paper.collection-*
 * macros.
 */

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Library, Plus, Trash2, Loader2, Star } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { cn } from '@/lib/utils';
import { PaperVersionHistory } from '@/components/paper/PaperVersionHistory';
import { useLensData } from '@/lib/hooks/use-lens-data';
import { requestManuscriptSeed } from './EditorPanel';
import { KeepRecordActions } from '@/components/lens/KeepRecordActions';
import { paperItemKeepRecord } from '@/components/lens/recordKeep';

interface Paper {
  id: string; title: string; authors: string[]; year: number | null; venue: string | null;
  abstract: string; doi?: string | null; url?: string | null; status: string; rating: number | null;
  tags: string[]; notes: string; collectionIds: string[];
}
interface CollectionMeta { id: string; name: string; paperCount: number }
interface Dash { totalPapers: number; toRead: number; reading: number; read: number; collections: number }

const STATUS = [
  { id: 'to_read', label: 'To read', cls: 'bg-zinc-700 text-zinc-200' },
  { id: 'reading', label: 'Reading', cls: 'bg-amber-700 text-amber-100' },
  { id: 'read', label: 'Read', cls: 'bg-emerald-700 text-emerald-100' },
];

function readPapers(payload: { data?: { result?: unknown } }): Paper[] {
  const result = payload.data?.result as { papers?: Paper[]; result?: { papers?: Paper[] } } | Paper[] | null | undefined;
  if (Array.isArray(result)) return result;
  if (result && Array.isArray(result.papers)) return result.papers;
  if (result?.result && Array.isArray(result.result.papers)) return result.result.papers;
  return [];
}

export const PAPER_ADD_EVENT = 'paper:add';
let paperAddPending = false;
export function requestAddPaper() {
  paperAddPending = true;
  window.dispatchEvent(new Event(PAPER_ADD_EVENT));
}

export function PaperLibrary() {
  // Every field carries a real label (FIX-paper-007: placeholders were the only names).
  const fid = useId();
  const [papers, setPapers] = useState<Paper[]>([]);
  const [collections, setCollections] = useState<CollectionMeta[]>([]);
  const [dash, setDash] = useState<Dash | null>(null);
  const [filter, setFilter] = useState('');
  const [active, setActive] = useState<Paper | null>(null);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ title: '', authors: '', year: '', venue: '' });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [newCollection, setNewCollection] = useState('');
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const focus = () => {
      const el = titleRef.current;
      if (!el) return;
      paperAddPending = false;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.focus();
    };
    const raf = requestAnimationFrame(() => { if (paperAddPending) focus(); });
    window.addEventListener(PAPER_ADD_EVENT, focus);
    return () => { cancelAnimationFrame(raf); window.removeEventListener(PAPER_ADD_EVENT, focus); };
  }, [loading]);

  const refresh = useCallback(async () => {
    const [pl, cl, d] = await Promise.all([
      lensRun('paper', 'paper-list', filter ? { status: filter } : {}),
      lensRun('paper', 'collection-list', {}),
      lensRun('paper', 'library-dashboard', {}),
    ]);
    setPapers(readPapers(pl));
    setCollections((cl.data?.result?.collections as CollectionMeta[]) || []);
    setDash((d.data?.result as Dash) || null);
    setLoading(false);
  }, [filter]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function save() {
    if (!form.title.trim() || saving) return;
    // FIX-paper-003: refuse a non-year at the field instead of sending
    // it to be silently stored as 'Unknown' (or as 99999).
    if (form.year.trim() && !/^\d{1,4}$/.test(form.year.trim())) {
      setSaveError('Year must be a whole calendar year (e.g. 2024).');
      return;
    }
    setSaving(true);
    setSaveError(null);
    const res = await lensRun<{ paper?: Paper }>('paper', 'paper-add', {
      title: form.title.trim(),
      authors: form.authors.split(',').map(a => a.trim()).filter(Boolean),
      year: form.year ? Number(form.year) : undefined,
      venue: form.venue.trim() || undefined,
    });
    const paper = res.data?.result?.paper;
    if (!res.data?.ok || !paper) {
      setSaveError(res.data?.error || 'Could not save this paper');
      setSaving(false);
      return;
    }
    setForm({ title: '', authors: '', year: '', venue: '' });
    await refresh();
    setSaving(false);
  }
  async function update(id: string, patch: Record<string, unknown>) {
    const r = await lensRun('paper', 'paper-update', { id, ...patch });
    if (r.data?.ok && active?.id === id) setActive(r.data.result?.paper as Paper);
    await refresh();
  }
  async function del(id: string) {
    await lensRun('paper', 'paper-delete', { id });
    if (active?.id === id) setActive(null);
    await refresh();
  }
  async function addCollection() {
    if (!newCollection.trim()) return;
    await lensRun('paper', 'collection-create', { name: newCollection.trim() });
    setNewCollection('');
    await refresh();
  }
  const [armedCollection, setArmedCollection] = useState<string | null>(null);
  async function deleteCollection(id: string) {
    await lensRun('paper', 'collection-delete', { id });
    setArmedCollection(null);
    await refresh();
  }
  async function toggleCollection(paperId: string, collectionId: string, remove: boolean) {
    const r = await lensRun('paper', 'collection-assign', { paperId, collectionId, remove });
    if (r.data?.ok && active?.id === paperId) {
      setActive(prev => prev ? { ...prev, collectionIds: (r.data.result?.collectionIds as string[]) || prev.collectionIds } : prev);
    }
    await refresh();
  }

  if (loading) return <div className="flex items-center justify-center py-6 text-zinc-400"><Loader2 className="w-4 h-4 animate-spin" /></div>;

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4">
      <div className="flex items-center gap-2 mb-3">
        <Library className="w-4 h-4 text-cyan-400" />
        <h3 className="text-sm font-bold text-zinc-100">Paper Library</h3>
      </div>

      {dash && (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2 mb-3">
          {([['Papers', papers.length], ['To read', dash.toRead], ['Reading', dash.reading], ['Read', dash.read]] as const).map(([l, v]) => (
            <div key={l} className="bg-zinc-900/60 border border-zinc-800 rounded-lg px-2 py-1.5 text-center">
              <p className="text-sm font-bold text-zinc-100">{v}</p>
              <p className="text-[9px] text-zinc-400 uppercase tracking-wide">{l}</p>
            </div>
          ))}
        </div>
      )}

      {/* Add paper */}
      <div className="bg-zinc-900/60 border border-zinc-800 rounded-lg p-2.5 mb-3 flex flex-wrap gap-1.5">
        <label htmlFor={`${fid}-title`} className="sr-only">Paper title</label>
        <input id={`${fid}-title`} ref={titleRef} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="Paper title"
          className="flex-1 min-w-[160px] bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        <label htmlFor={`${fid}-authors`} className="sr-only">Authors (comma separated)</label>
        <input id={`${fid}-authors`} value={form.authors} onChange={e => setForm({ ...form, authors: e.target.value })} placeholder="authors (comma sep)"
          className="w-36 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        <label htmlFor={`${fid}-year`} className="sr-only">Year</label>
        <input id={`${fid}-year`} value={form.year} onChange={e => setForm({ ...form, year: e.target.value })} placeholder="year" inputMode="numeric"
          className="w-16 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        <button type="button" onClick={save} disabled={!form.title.trim() || saving}
          className="px-2.5 py-1 text-xs rounded bg-cyan-700 hover:bg-cyan-500 text-white font-semibold disabled:opacity-40 inline-flex items-center gap-1">
          <Plus className="w-3 h-3" />{saving ? 'Saving…' : 'Save'}
        </button>
        {saveError && <p className="w-full text-[11px] text-rose-300">{saveError}</p>}
      </div>

      {/* Status filter */}
      <div className="flex gap-1 mb-2">
        <button onClick={() => setFilter('')} className={cn('min-h-11 px-2 py-0.5 text-[11px] rounded', !filter ? 'bg-cyan-700 text-white' : 'text-zinc-400')}>All</button>
        {STATUS.map(s => (
          <button key={s.id} onClick={() => setFilter(s.id)} className={cn('min-h-11 px-2 py-0.5 text-[11px] rounded', filter === s.id ? 'bg-cyan-700 text-white' : 'text-zinc-400')}>{s.label}</button>
        ))}
        <div className="ml-auto flex gap-1">
          <label htmlFor={`${fid}-collection`} className="sr-only">New collection name</label>
          <input id={`${fid}-collection`} value={newCollection} onChange={e => setNewCollection(e.target.value)} placeholder="+ collection"
            className="w-28 bg-zinc-950 border border-zinc-800 rounded px-2 py-0.5 text-[11px] text-zinc-200" />
          <button aria-label="Add collection" onClick={addCollection} className="inline-flex min-h-11 min-w-11 items-center justify-center text-zinc-400 hover:text-cyan-300"><Plus className="w-3.5 h-3.5" /></button>
        </div>
      </div>

      <ul className="space-y-1">
        {papers.length === 0 && <li className="text-xs text-zinc-400 italic py-4 text-center">No papers — save one above or from arXiv search.</li>}
        {papers.map(p => (
          <li key={p.id} className="group bg-zinc-900/60 border border-zinc-800 rounded-lg px-3 py-2">
            <div className="flex items-center gap-2">
              <button onClick={() => setActive(active?.id === p.id ? null : p)} className="text-left min-w-0 flex-1">
                <p className="text-xs font-semibold text-zinc-100 truncate">{p.title}</p>
                <p className="text-[10px] text-zinc-400 truncate">{(p.authors || []).join(', ') || 'Unknown'}{p.year ? ` · ${p.year}` : ''}{p.venue ? ` · ${p.venue}` : ''}</p>
              </button>
              <select aria-label={`Status for ${p.title}`} value={p.status} onChange={e => update(p.id, { status: e.target.value })}
                className={cn('min-h-11 text-[10px] rounded px-1.5 py-0.5 border-0', STATUS.find(s => s.id === p.status)?.cls)}>
                {STATUS.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
              <div className="flex">
                {[1, 2, 3, 4, 5].map(n => (
                  <button key={n} aria-label={`Rate ${n} of 5`} className="inline-flex min-h-11 min-w-11 items-center justify-center" onClick={() => update(p.id, { rating: n })}>
                    <Star className={cn('w-3 h-3', (p.rating || 0) >= n ? 'text-amber-400' : 'text-zinc-700')} fill={(p.rating || 0) >= n ? 'currentColor' : 'none'} />
                  </button>
                ))}
              </div>
              <button aria-label="Delete" onClick={() => del(p.id)} className="inline-flex min-h-11 min-w-11 items-center justify-center opacity-0 group-hover:opacity-100 text-rose-400"><Trash2 className="w-3 h-3" /></button>
            </div>
            {active?.id === p.id && (
              <PaperDetail
                paper={p}
                collections={collections}
                onSaveNotes={notes => void update(p.id, { notes })}
                onToggleCollection={(collectionId, remove) => void toggleCollection(p.id, collectionId, remove)}
                onUpdateTags={tags => void update(p.id, { tags })}
              />
            )}
          </li>
        ))}
      </ul>
      {collections.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {collections.map((c) => (
            <StickyDeleteConfirm
              key={c.id}
              armed={armedCollection === c.id}
              onArm={() => setArmedCollection(c.id)}
              onCancel={() => setArmedCollection(null)}
              onConfirm={() => void deleteCollection(c.id)}
              armLabel={`${c.name} (${c.paperCount})`}
              confirmLabel={`Delete collection “${c.name}”?`}
              armAriaLabel={`Delete collection ${c.name}`}
              className="text-[10px] text-zinc-400 underline"
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PaperDetail — the expanded per-paper view: abstract, notes editor (with a
// real version-history + compare panel underneath), collections. Notes are
// tracked as local controlled state so "Save version snapshot" always
// snapshots exactly what's in the textarea, whether or not it has been
// blurred/persisted via paper-update yet.
// ---------------------------------------------------------------------------

function PaperDetail({ paper, collections, onSaveNotes, onToggleCollection, onUpdateTags }: {
  paper: Paper;
  collections: CollectionMeta[];
  onSaveNotes: (notes: string) => void;
  onToggleCollection: (collectionId: string, remove: boolean) => void;
  onUpdateTags: (tags: string[]) => void;
}) {
  const [notes, setNotes] = useState(paper.notes);
  const [tagDraft, setTagDraft] = useState('');
  const [bibAdded, setBibAdded] = useState(false);
  // S1 bridge: this paper becomes a Bibliography citation artifact.
  const { create: createCitation } = useLensData('paper', 'citation', { noSeed: true });
  async function addToBibliography() {
    await createCitation({
      title: paper.title,
      data: { doi: paper.doi || '', authors: (paper.authors || []).join(', '), year: paper.year || undefined, journal: paper.venue || '', citedByCount: 0 },
      meta: { tags: [] },
    });
    setBibAdded(true);
  }
  function openInManuscript() {
    // S1 bridge: seed the Manuscript from this library paper, then ask
    // the page to switch views; EditorPanel consumes the seed on mount.
    requestManuscriptSeed({ title: paper.title, abstract: paper.abstract, authors: paper.authors, year: paper.year, doi: paper.doi });
    window.dispatchEvent(new CustomEvent('paper:view', { detail: 'editor' }));
  }

  const kept = paperItemKeepRecord(paper);
  return (
    <div className="mt-2 pt-2 border-t border-zinc-800 space-y-1.5">
      <KeepRecordActions saveLabel="Save as DTU" key={kept?.body} record={kept} />
      {paper.abstract && <p className="text-[11px] text-zinc-400 mb-1">{paper.abstract}</p>}
      <textarea value={notes} rows={2} placeholder="Your notes…"
        onChange={e => setNotes(e.target.value)}
        onBlur={() => { if (notes !== paper.notes) onSaveNotes(notes); }}
        className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-[11px] text-zinc-200" />

      <PaperVersionHistory paperId={paper.id} currentContent={notes} />

      {/* F11: the promised tag control — tags already live on the
          record server-side; this is their surface. */}
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-[9px] text-zinc-400 uppercase tracking-wide mr-1">Tags</span>
        {(paper.tags || []).map(t => (
          <span key={t} className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full border border-zinc-700 text-zinc-300">
            {t}
            <button aria-label={`Remove tag ${t}`} onClick={() => onUpdateTags((paper.tags || []).filter(x => x !== t))} className="inline-flex min-h-11 min-w-11 items-center justify-center text-zinc-400 hover:text-rose-300">×</button>
          </span>
        ))}
        <input
          value={tagDraft}
          onChange={e => setTagDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && tagDraft.trim()) {
              const t = tagDraft.trim().toLowerCase();
              if (!(paper.tags || []).includes(t)) onUpdateTags([...(paper.tags || []), t]);
              setTagDraft('');
            }
          }}
          placeholder="Add tag + Enter"
          className="bg-zinc-950 border border-zinc-800 rounded-full px-2 py-0.5 text-[10px] text-zinc-200 w-28"
        />
      </div>

      {/* S1 bridges: the three stores connect here. */}
      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        <span className="text-[9px] text-zinc-400 uppercase tracking-wide mr-1">Open in</span>
        <button onClick={openInManuscript} className="inline-flex min-h-11 items-center text-[10px] px-2 py-0.5 rounded-full border border-zinc-700 text-zinc-300 hover:text-white">
          Manuscript →
        </button>
        <button onClick={() => void addToBibliography()} disabled={bibAdded} className="inline-flex min-h-11 items-center text-[10px] px-2 py-0.5 rounded-full border border-zinc-700 text-zinc-300 hover:text-white disabled:opacity-60">
          {bibAdded ? 'In Bibliography ✓' : 'Add to Bibliography'}
        </button>
      </div>

      {collections.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[9px] text-zinc-400 uppercase tracking-wide mr-1">Collections</span>
          {collections.map(c => {
            const inColl = (paper.collectionIds || []).includes(c.id);
            return (
              <button key={c.id} onClick={() => onToggleCollection(c.id, inColl)}
                className={cn('inline-flex min-h-11 items-center text-[10px] px-2 py-0.5 rounded-full border transition-colors',
                  inColl ? 'bg-cyan-600/20 border-cyan-600/50 text-cyan-300' : 'border-zinc-700 text-zinc-400 hover:text-zinc-200')}>
                {c.name}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
