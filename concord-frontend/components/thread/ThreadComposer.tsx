'use client';

/**
 * ThreadComposer — Typefully 2026-shape thread writing: a distraction-
 * free editor that auto-splits long text into numbered posts with a
 * live preview, a drafts list, a schedule queue and best-time hints.
 * Wires the thread.thread-draft, thread.draft-*, thread.split-preview,
 * thread.queue-list and thread.best-time macros.
 */

import { useCallback, useEffect, useState } from 'react';
import { PenSquare, Plus, Trash2, Copy, Calendar, Check, Loader2, Clock, AlertCircle } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { withContentLicense } from '@/components/dtu/ContentClassLicenseFields';
import {
  draftDtuCall,
  dtuReadBackCall,
  dtuReadBackMatches,
  dtuRecordId,
  manualPostSentence,
  sendDraftDtuOutcome,
  sendDraftDtuToTimelineCall,
} from '@/components/thread/manualPost';

interface Post { index: number; text: string; chars: number }
interface DraftMeta { id: string; title: string; platform: string; status: string; postCount: number; scheduledAt: string | null; citedDtuId?: string | null }
interface Draft { id: string; title: string; content: string; platform: string; status: string; posts: Post[]; postedManually?: boolean; scheduledAt?: string | null }
interface Slot { day: string; time: string; score: number }
interface Dash { drafts: number; scheduled: number; published: number; total: number }

import { platformLabel, platformLimit } from '@/lib/social-platforms';

const PLATFORMS = ['x', 'threads', 'linkedin', 'bluesky', 'mastodon'];

function toLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function ThreadComposer() {
  const [drafts, setDrafts] = useState<DraftMeta[]>([]);
  const [dash, setDash] = useState<Dash | null>(null);
  const [active, setActive] = useState<Draft | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [platform, setPlatform] = useState('x');
  const [preview, setPreview] = useState<Post[]>([]);
  const [bestSlots, setBestSlots] = useState<Slot[]>([]);
  const [bestBasis, setBestBasis] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [schedAt, setSchedAt] = useState('');
  const [listErr, setListErr] = useState('');
  const [markNote, setMarkNote] = useState('');
  const [savedDtuId, setSavedDtuId] = useState<string | null>(null);
  const [dtuBusy, setDtuBusy] = useState<'save' | 'send' | null>(null);

  const refresh = useCallback(async () => {
    const [dl, d, bt] = await Promise.all([
      lensRun('thread', 'draft-list', {}),
      lensRun('thread', 'thread-dashboard', {}),
      lensRun('thread', 'best-time', {}),
    ]);
    setDrafts((dl.data?.result?.drafts as DraftMeta[]) || []);
    setDash((d.data?.result as Dash) || null);
    setBestSlots((bt.data?.result?.slots as Slot[]) || []);
    setBestBasis(String(bt.data?.result?.basis || ''));
    setLoading(false);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  // Live split preview as the user types (debounced).
  useEffect(() => {
    if (!content.trim()) { setPreview([]); return; }
    const limit = platformLimit(platform);
    const h = setTimeout(() => {
      void lensRun('thread', 'split-preview', { content, limit }).then(r => setPreview((r.data?.result?.posts as Post[]) || []));
    }, 250);
    return () => clearTimeout(h);
  }, [content, platform]);

  async function open(id: string) {
    const r = await lensRun('thread', 'draft-detail', { id });
    if (r.data?.ok) {
      const d = r.data.result?.draft as Draft;
      setActive(d); setTitle(d.title); setContent(d.content); setPlatform(d.platform);
      setSchedAt(d.scheduledAt ? toLocalInput(d.scheduledAt) : '');
    }
  }
  function newDraft() { setActive(null); setTitle(''); setContent(''); setSchedAt(''); setConfirmDeleteId(null); }

  async function save() {
    if (!content.trim()) return;
    if (active) {
      await lensRun('thread', 'draft-update', { id: active.id, content, ...(title.trim() ? { title: title.trim() } : {}) });
    } else {
      const r = await lensRun('thread', 'thread-draft', { content, platform, ...(title.trim() ? { title: title.trim() } : {}) });
      if (r.data?.ok) setActive(r.data.result?.draft as Draft);
    }
    await refresh();
  }
  async function del(id: string) {
    if (confirmDeleteId !== id) { setConfirmDeleteId(id); return; }
    setConfirmDeleteId(null);
    await lensRun('thread', 'draft-delete', { id });
    if (active?.id === id) newDraft();
    await refresh();
  }
  // "Duplicate" — whole-thread clone (Wave-4 gap closure: the composer
  // previously had no way to copy an entire thread, only per-node forking
  // elsewhere in the lens). Mirrors del()'s refresh-after-mutation pattern
  // so the new clone appears in the list the same way a delete disappears
  // from it — but unlike del() (which fires-and-forgets), a clone failure
  // is surfaced honestly rather than swallowed, since silently doing
  // nothing on click would look like a broken button.
  async function duplicate(id: string) {
    setListErr('');
    const r = await lensRun('thread', 'thread-clone', { id });
    if (r.data?.ok) {
      await refresh();
    } else {
      setListErr(r.data?.error || 'duplicate failed');
    }
  }
  async function schedule() {
    if (!active || !schedAt) return;
    const r = await lensRun('thread', 'draft-schedule', { id: active.id, scheduledAt: new Date(schedAt).toISOString() });
    const d = r.data?.result?.draft as Draft | undefined;
    if (r.data?.ok && d) { setActive(d); setSchedAt(d.scheduledAt ? toLocalInput(d.scheduledAt) : ''); }
    await refresh();
  }
  async function unschedule() {
    if (!active) return;
    const r = await lensRun('thread', 'draft-unschedule', { id: active.id });
    const d = r.data?.result?.draft as Draft | undefined;
    if (r.data?.ok && d) { setActive(d); setSchedAt(''); }
    await refresh();
  }
  async function markPostedByMe() {
    if (!active) return;
    setMarkNote('');
    const r = await lensRun('thread', 'draft-publish', { id: active.id });
    const sentence = manualPostSentence(r.data);
    setMarkNote(sentence.text);
    if (sentence.claimed) {
      const detail = await lensRun('thread', 'draft-detail', { id: active.id });
      const draft = detail.data?.result?.draft as Draft | undefined;
      if (detail.data?.ok && draft?.postedManually === true && draft.status === 'published') {
        setActive(draft);
      }
    }
    await refresh();
  }

  async function saveDtu() {
    if (!active || dtuBusy) return;
    const call = draftDtuCall({ ...active, content });
    if (!call) {
      setMarkNote('Not saved. This draft has nothing to store.');
      return;
    }
    setDtuBusy('save');
    try {
      const response = await lensRun({
        domain: call.domain,
        name: call.action,
        input: withContentLicense(call.input, 'knowledge', ['private']),
      });
      const id = dtuRecordId(response.data);
      if (!id || response.data?.ok === false) {
        setSavedDtuId(null);
        setMarkNote(`Not saved. ${response.data?.error || 'No DTU id returned.'}`);
        return;
      }
      const read = await lensRun(dtuReadBackCall(id));
      if (!dtuReadBackMatches(id, read.data)) {
        setSavedDtuId(null);
        setMarkNote(`Not saved. DTU ${id} could not be read back.`);
        return;
      }
      setSavedDtuId(id);
      setMarkNote(`Saved as a card ${id}.`);
    } catch (err) {
      setMarkNote(`Not saved. ${err instanceof Error ? err.message : 'Request failed.'}`);
    } finally {
      setDtuBusy(null);
    }
  }

  async function sendDtu() {
    if (!active || !savedDtuId || dtuBusy) return;
    const call = sendDraftDtuToTimelineCall({ draft: { ...active, content }, dtuId: savedDtuId });
    if (!call) {
      setMarkNote('Not sent. This DTU has no draft to post.');
      return;
    }
    setDtuBusy('send');
    try {
      const response = await lensRun({ domain: call.domain, name: call.action, input: call.input });
      setMarkNote(sendDraftDtuOutcome(savedDtuId, response.data).text);
    } catch (err) {
      setMarkNote(`Not sent. ${err instanceof Error ? err.message : 'Request failed.'}`);
    } finally {
      setDtuBusy(null);
    }
  }

  if (loading) return <div className="flex items-center justify-center py-6 text-zinc-400"><Loader2 className="w-4 h-4 animate-spin" /></div>;

  return (
    <div>
      <div className="flex items-center gap-2 mb-3">
        <PenSquare className="w-4 h-4 text-sky-400" />
        <h3 className="text-sm font-bold text-zinc-100">Thread Composer</h3>
        {dash && <span className="ml-auto text-[10px] text-zinc-400">{dash.drafts} drafts · {dash.scheduled} queued · {dash.published} published</span>}
      </div>

      <div className="grid sm:grid-cols-[180px_1fr_1fr] gap-3">
        {/* Drafts list */}
        <div>
          <button onClick={newDraft} className="w-full mb-2 px-2 py-1.5 text-xs rounded bg-sky-600 hover:bg-sky-500 text-white inline-flex items-center justify-center gap-1">
            <Plus className="w-3 h-3" />New thread
          </button>
          <ul className="space-y-1">
            {drafts.map(d => (
              <li key={d.id} className="group flex items-center gap-1">
                <button onClick={() => open(d.id)}
                  className={cn('flex-1 text-left rounded-lg px-2 py-1.5 border', active?.id === d.id ? 'bg-sky-600/15 border-sky-700/50' : 'bg-zinc-900/60 border-zinc-800 hover:border-zinc-700')}>
                  <p className="text-[11px] font-semibold text-zinc-100 truncate">{d.title}</p>
                  <p className="text-[9px] text-zinc-400">{d.postCount} posts · {d.status}{d.scheduledAt ? ` · ${new Date(d.scheduledAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}</p>
                  {d.citedDtuId && (
                    <p className="text-[9px] text-sky-400/80 truncate" title="The report this draft cites">{d.citedDtuId}</p>
                  )}
                </button>
                <button aria-label="Duplicate" onClick={() => duplicate(d.id)} className="opacity-0 group-hover:opacity-100 text-sky-400"><Copy className="w-3 h-3" /></button>
                <button aria-label={confirmDeleteId === d.id ? 'Confirm delete' : 'Delete'} onClick={() => del(d.id)} className={confirmDeleteId === d.id ? 'text-rose-400 text-[10px] font-semibold whitespace-nowrap' : 'opacity-0 group-hover:opacity-100 text-rose-400'}>{confirmDeleteId === d.id ? 'Confirm?' : <Trash2 className="w-3 h-3" />}</button>
              </li>
            ))}
          </ul>
          {listErr && (
            <p className="flex items-center gap-1 text-[10px] text-rose-400 mt-1">
              <AlertCircle className="w-3 h-3" />{listErr}
            </p>
          )}
        </div>

        {/* Editor */}
        <div>
          <input value={title} onChange={e => setTitle(e.target.value)} aria-label="Thread title" maxLength={120}
            placeholder="Thread title (optional — defaults to the first line)"
            className="w-full mb-1.5 bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-xs font-semibold text-zinc-100 focus:outline-none focus:ring-2 focus:ring-sky-500" />
          <div className="flex gap-1.5 mb-1.5">
            <select value={platform} onChange={e => setPlatform(e.target.value)} aria-label="Platform"
              className="bg-zinc-950 border border-zinc-800 rounded px-1.5 py-1 text-xs text-zinc-200">
              {PLATFORMS.map(p => <option key={p} value={p}>{platformLabel(p)}</option>)}
            </select>
            <button onClick={save} disabled={!content.trim()}
              className="flex-1 px-2 py-1 text-xs rounded bg-sky-600 hover:bg-sky-500 text-white font-semibold disabled:opacity-40">
              {active ? 'Save' : 'Create draft'}
            </button>
          </div>
          <textarea value={content} onChange={e => setContent(e.target.value)} rows={11} aria-label="Thread text"
            placeholder="Write your thread — paragraphs and long text auto-split into numbered posts…"
            className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-sm text-zinc-100 focus:outline-none focus:ring-2 focus:ring-sky-500" />
          {active && (
            <div className="flex gap-1.5 mt-1.5">
              <input type="datetime-local" aria-label="Schedule time" value={schedAt} onChange={e => setSchedAt(e.target.value)}
                className="flex-1 bg-zinc-950 border border-zinc-800 rounded px-1.5 py-1 text-[11px] text-zinc-200" />
              <button onClick={schedule} disabled={!schedAt} className="px-2 py-1 text-[11px] rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 disabled:opacity-40 inline-flex items-center gap-1">
                <Calendar className="w-3 h-3" />Queue
              </button>
              {active.status === 'scheduled' && (
                <button onClick={unschedule} className="px-2 py-1 text-[11px] rounded bg-zinc-800 hover:bg-zinc-700 text-amber-300 inline-flex items-center gap-1">
                  Unschedule
                </button>
              )}
              <button onClick={markPostedByMe} className="px-2 py-1 text-[11px] rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-100 inline-flex items-center gap-1">
                <Check className="w-3 h-3" />I posted this
              </button>
              <button onClick={() => { void saveDtu(); }} disabled={dtuBusy !== null} className="px-2 py-1 text-[11px] rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-100 disabled:opacity-40">
                {dtuBusy === 'save' ? 'Saving DTU…' : 'Save as a card'}
              </button>
              {savedDtuId && (
                <button onClick={() => { void sendDtu(); }} disabled={dtuBusy !== null} className="px-2 py-1 text-[11px] rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-100 disabled:opacity-40">
                  {dtuBusy === 'send' ? 'Sending DTU…' : 'Send this DTU to Timeline'}
                </button>
              )}
            </div>
          )}
          {markNote && (
            <p className="text-[11px] text-zinc-300 mt-1" role="status">{markNote}</p>
          )}
          {bestSlots.length > 0 && (
            <p className="text-[10px] text-zinc-400 mt-1 inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />Best time: {bestSlots[0].day} {bestSlots[0].time}{bestBasis === 'generic_guideline' ? ' (generic guideline)' : bestBasis === 'your_history' ? ' (from your posting history)' : ''}
            </p>
          )}
        </div>

        {/* Live preview */}
        <div>
          <p className="text-[10px] uppercase tracking-wide text-zinc-400 mb-1">Preview · {preview.length} post{preview.length === 1 ? '' : 's'}</p>
          <div className="space-y-1.5 max-h-72 overflow-y-auto">
            {preview.length === 0 ? (
              <p className="text-[11px] text-zinc-400 italic">Start writing to see the split.</p>
            ) : preview.map(p => (
              <div key={p.index} className="bg-zinc-950 border border-zinc-800 rounded-lg p-2">
                <p className="text-xs text-zinc-200 whitespace-pre-wrap">{p.text}</p>
                <p className={cn('text-[9px] mt-1', p.chars > 280 ? 'text-rose-400' : 'text-zinc-600')}>{p.chars} chars</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
