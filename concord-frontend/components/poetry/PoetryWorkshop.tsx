'use client';

/**
 * PoetryWorkshop — share a poem to the shared workshop and collect
 * line-level peer critique. Wires the poetry.workshop-* macros.
 * No seed data — the workshop starts empty until users share poems.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Users, Share2, MessageSquarePlus, Loader2, ChevronLeft, Trash2,
  ThumbsUp, Lightbulb, HelpCircle,
} from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import {
  anchorLabel, commentTime, highlightSegments, liveRange, selectionWithin,
  type PassageAnchor, type PassageComment,
} from '@/lib/writing/passage-comments';

interface MyPoem { id: string; title: string; status: string }
interface ShareSummary {
  id: string; title: string; ownerName: string; form: string;
  lineCount: number; critiqueCount: number; note: string; updatedAt: string;
}
interface Critique {
  id: string; lineIndex: number; comment: string; kind: string;
  criticName: string; createdAt: string;
  anchor?: PassageAnchor | null; anchorState?: PassageComment['anchorState']; canDelete?: boolean;
}
interface ShareDetail {
  id: string; title: string; ownerName: string; form: string;
  body: string; note: string; critiques: Critique[]; createdAt: string;
}

const CRIT_KINDS: { id: string; label: string; icon: typeof ThumbsUp }[] = [
  { id: 'praise', label: 'Praise', icon: ThumbsUp },
  { id: 'suggestion', label: 'Suggestion', icon: Lightbulb },
  { id: 'question', label: 'Question', icon: HelpCircle },
];

export function PoetryWorkshop() {
  const [myPoems, setMyPoems] = useState<MyPoem[]>([]);
  const [shares, setShares] = useState<ShareSummary[]>([]);
  const [detail, setDetail] = useState<ShareDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Share form
  const [sharePoemId, setSharePoemId] = useState('');
  const [shareName, setShareName] = useState('');
  const [shareNote, setShareNote] = useState('');
  const [sharing, setSharing] = useState(false);

  // Critique form
  const poemRef = useRef<HTMLDivElement | null>(null);
  const [picked, setPicked] = useState<PassageAnchor | null>(null);
  const [activeCrit, setActiveCrit] = useState('');
  const [critKind, setCritKind] = useState('suggestion');
  const [critComment, setCritComment] = useState('');
  const [critName, setCritName] = useState('');

  const [poemsState, setPoemsState] = useState<'loading' | 'ready' | 'error'>('loading');
  const loadPoems = useCallback(async () => {
    try {
      const r = await lensRun('poetry', 'poem-list', {});
      if (r.data?.ok) {
        setMyPoems((r.data.result?.poems as MyPoem[]) || []);
        setPoemsState('ready');
      } else {
        setPoemsState('error');
      }
    } catch {
      setPoemsState('error');
    }
  }, []);
  const loadShares = useCallback(async () => {
    const r = await lensRun('poetry', 'workshop-list', { limit: 40 });
    if (r.data?.ok) setShares((r.data.result?.shares as ShareSummary[]) || []);
    setLoading(false);
  }, []);
  useEffect(() => { void loadPoems(); void loadShares(); }, [loadPoems, loadShares]);

  const openDetail = useCallback(async (id: string) => {
    setError(null);
    const r = await lensRun('poetry', 'workshop-detail', { id });
    if (r.data?.ok) { setDetail(r.data.result?.share as ShareDetail); setPicked(null); setActiveCrit(''); }
    else setError((r.data?.error as string) || 'could not load shared poem');
  }, []);

  const share = useCallback(async () => {
    if (!sharePoemId) return;
    setSharing(true); setError(null);
    const r = await lensRun('poetry', 'workshop-share', {
      poemId: sharePoemId, authorName: shareName.trim(), note: shareNote.trim(),
    });
    if (r.data?.ok) { setShareNote(''); await loadShares(); }
    else setError((r.data?.error as string) || 'share failed');
    setSharing(false);
  }, [sharePoemId, shareName, shareNote, loadShares]);

  const submitCritique = useCallback(async () => {
    if (!detail || !critComment.trim()) return;
    const r = await lensRun('poetry', 'workshop-critique', {
      id: detail.id, lineIndex: -1, comment: critComment.trim(),
      anchor: picked, kind: critKind, criticName: critName.trim(),
    });
    if (r.data?.ok) {
      setCritComment(''); setPicked(null);
      await openDetail(detail.id);
      await loadShares();
    } else {
      setError((r.data?.error as string) || 'critique failed');
    }
  }, [detail, critComment, picked, critKind, critName, openDetail, loadShares]);

  const unshare = useCallback(async (id: string) => {
    const r = await lensRun('poetry', 'workshop-unshare', { id });
    if (r.data?.ok) { setDetail(null); await loadShares(); }
    else setError((r.data?.error as string) || 'only the owner can unshare');
  }, [loadShares]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-6 text-zinc-400">
        <Loader2 className="w-4 h-4 animate-spin" />
      </div>
    );
  }

  const activeRange = detail
    ? liveRange((() => { const c = detail.critiques.find(x => x.id === activeCrit); return c ? { id: c.id, body: c.comment, anchor: c.anchor, anchorState: c.anchorState } : { id: '', body: '' }; })())
    : null;
  const removeCrit = async (id: string) => {
    const r = await lensRun('poetry', 'comment-delete', { id });
    if (r.data?.ok === false) { setError((r.data.error as string) || 'could not delete'); return; }
    if (detail) await openDetail(detail.id);
    await loadShares();
  };

  return (
    <section className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4 space-y-3">
      <div className="flex items-center gap-2">
        <Users className="w-4 h-4 text-violet-300" />
        <h3 className="text-sm font-bold text-zinc-100">Poetry Workshop</h3>
      </div>

      {error && <p className="text-xs text-rose-400">{error}</p>}

      {!detail && (
        <>
          {/* Share a poem */}
          <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3 space-y-2">
            <p className="text-xs font-semibold text-zinc-300">Share a poem for critique</p>
            {poemsState === 'error' ? (
              <p data-testid="workshop-poems-error" role="alert" className="text-[11px] text-zinc-400">
                Could not load your poems.{' '}
                <button type="button" onClick={() => { void loadPoems(); }} className="underline">Retry</button>
              </p>
            ) : poemsState === 'loading' ? (
              <p className="text-[11px] text-zinc-400">Loading your poems…</p>
            ) : myPoems.length === 0 ? (
              <p className="text-[11px] text-zinc-400 italic">
                You have no saved poems yet. Save one on the Write tab, then share it here.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                <select value={sharePoemId} onChange={e => setSharePoemId(e.target.value)}
                  className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200">
                  <option value="">Select a poem…</option>
                  {myPoems.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
                </select>
                <input value={shareName} onChange={e => setShareName(e.target.value)} placeholder="Your name (optional)"
                  className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200 w-40" />
                <input value={shareNote} onChange={e => setShareNote(e.target.value)} placeholder="Note for critics (optional)"
                  className="flex-1 min-w-[140px] bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200" />
                <button onClick={share} disabled={!sharePoemId || sharing}
                  className="px-3 py-1.5 text-xs rounded bg-violet-600 hover:bg-violet-500 text-white font-semibold disabled:opacity-40 inline-flex items-center gap-1">
                  <Share2 className="w-3 h-3" /> {sharing ? 'Sharing…' : 'Share'}
                </button>
              </div>
            )}
          </div>

          {/* Shared poems list */}
          <div className="space-y-1.5">
            {shares.length === 0 && (
              <p className="text-xs text-zinc-400 italic">No poems in the workshop yet.</p>
            )}
            {shares.map(sh => (
              <button key={sh.id} onClick={() => openDetail(sh.id)}
                className="w-full text-left rounded-lg border border-zinc-800 bg-zinc-900/60 p-3 hover:border-violet-700/50">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-semibold text-zinc-100 italic">{sh.title}</p>
                  <span className="text-[11px] text-violet-300">
                    {sh.critiqueCount} critique{sh.critiqueCount === 1 ? '' : 's'}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-400">
                  by {sh.ownerName} · {sh.form} · {sh.lineCount} lines
                </p>
                {sh.note && <p className="text-[11px] text-zinc-400 italic mt-1">&ldquo;{sh.note}&rdquo;</p>}
              </button>
            ))}
          </div>
        </>
      )}

      {/* Shared poem detail with line-level critique */}
      {detail && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <button onClick={() => setDetail(null)}
              className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200">
              <ChevronLeft className="w-3.5 h-3.5" /> Back
            </button>
            <button onClick={() => unshare(detail.id)}
              className="inline-flex items-center gap-1 text-xs text-rose-400 hover:text-rose-300">
              <Trash2 className="w-3 h-3" /> Unshare
            </button>
          </div>

          <div>
            <p className="text-sm font-semibold text-zinc-100 italic">{detail.title}</p>
            <p className="text-[11px] text-zinc-400">by {detail.ownerName} · {detail.form}</p>
            {detail.note && <p className="text-[11px] text-zinc-400 italic mt-0.5">&ldquo;{detail.note}&rdquo;</p>}
          </div>

          {/* The poem text — select a passage to comment on it. textContent === body. */}
          <div ref={poemRef} data-testid="workshop-poem"
            onMouseUp={() => setPicked(selectionWithin(poemRef.current))}
            onKeyUp={() => setPicked(selectionWithin(poemRef.current))}
            tabIndex={0} aria-label="Poem text. Select a passage to comment on it."
            className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-2 text-xs text-zinc-300 font-serif whitespace-pre-wrap">
            {highlightSegments(detail.body, activeRange).map((seg, i) => seg.mark
              ? <mark key={i} data-testid="workshop-highlight" className="bg-violet-500/30 text-zinc-100 rounded-sm">{seg.text}</mark>
              : <span key={i}>{seg.text}</span>)}
          </div>

          {/* Critiques: quote, author, local time */}
          <ul className="space-y-1.5" aria-label="Critiques">
            {detail.critiques.length === 0 && (
              <li className="text-[11px] text-zinc-400 italic">No critiques yet.</li>
            )}
            {detail.critiques.map(c => (
              <li key={c.id} data-testid="workshop-critique" data-anchor-state={c.anchorState || 'none'}
                className={cn('rounded-lg border bg-zinc-900/60 p-2 text-[11px]',
                  activeCrit === c.id ? 'border-violet-500/60' : 'border-zinc-800')}>
                <button type="button" onClick={() => setActiveCrit(c.id)} className="block w-full text-left"
                  aria-label={c.anchor?.quote ? `Show passage: ${c.anchor.quote}` : 'Critique of the whole poem'}>
                  {c.anchor?.quote
                    ? <q className="block italic text-zinc-400 truncate">{c.anchor.quote}</q>
                    : <span className="block text-zinc-400">On the whole poem</span>}
                  {c.anchor?.quote && c.anchorState === 'changed' && (
                    <span className="block text-amber-400">{anchorLabel({ id: c.id, body: c.comment, anchor: c.anchor, anchorState: c.anchorState })}</span>
                  )}
                  <span className="block text-zinc-300">{c.comment}</span>
                  <span className={cn('font-semibold',
                    c.kind === 'praise' ? 'text-emerald-400'
                      : c.kind === 'question' ? 'text-sky-400' : 'text-amber-400')}>{c.criticName}</span>
                  <span className="text-zinc-400">{c.createdAt ? ` · ${commentTime(c.createdAt)}` : ''}</span>
                </button>
                {c.canDelete && (
                  <button type="button" onClick={() => removeCrit(c.id)} aria-label="Delete critique"
                    className="text-rose-400 hover:text-rose-300">Delete</button>
                )}
              </li>
            ))}
          </ul>

          {/* Critique composer */}
          <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3 space-y-2">
            <p className="text-xs font-semibold text-zinc-300 inline-flex items-center gap-1">
              <MessageSquarePlus className="w-3.5 h-3.5" />
              Critique{' '}
              <span className="text-violet-300" data-testid="workshop-target">
                {picked ? `on “${picked.quote.slice(0, 60)}”` : 'whole poem — select a passage above to target it'}
              </span>
            </p>
            <div className="flex flex-wrap gap-1.5">
              <button onClick={() => setPicked(null)}
                className={cn('px-2 py-1 rounded text-[11px] border',
                  !picked ? 'bg-violet-600/20 text-violet-300 border-violet-600/40'
                    : 'bg-zinc-900 text-zinc-400 border-zinc-800')}>
                Whole poem
              </button>
              {CRIT_KINDS.map(k => (
                <button key={k.id} onClick={() => setCritKind(k.id)}
                  className={cn('px-2 py-1 rounded text-[11px] border inline-flex items-center gap-1',
                    critKind === k.id ? 'bg-violet-600/20 text-violet-300 border-violet-600/40'
                      : 'bg-zinc-900 text-zinc-400 border-zinc-800')}>
                  <k.icon className="w-3 h-3" /> {k.label}
                </button>
              ))}
            </div>
            <input value={critName} onChange={e => setCritName(e.target.value)} placeholder="Your name (optional)"
              className="w-40 bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200" />
            <textarea value={critComment} onChange={e => setCritComment(e.target.value)} rows={2}
              placeholder="Leave a constructive note…"
              className="w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200" />
            <button onClick={submitCritique} disabled={!critComment.trim()}
              className="px-3 py-1.5 text-xs rounded bg-violet-600 hover:bg-violet-500 text-white font-semibold disabled:opacity-40">
              {picked ? 'Comment on selection' : 'Post critique'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
