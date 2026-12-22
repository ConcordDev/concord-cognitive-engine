'use client';

/**
 * CwBinderPanel — the chapter/scene binder and the scene editor. Scene
 * prose persists through scene-write.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Loader2, Plus, FileText, Folder, ChevronUp, ChevronDown, Trash2, Save,
  Columns2, X, BookOpen, Pencil, Check, GitBranch, FolderInput,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import { snapshotLabel } from '@/lib/writing/snapshot-label';
import { cn } from '@/lib/utils';
import { ErrorState } from '@/components/ui';
import { FocusOverlay, useFocusMode } from './galley/FocusOverlay';
import { anchorLabel, commentTime, liveRange, type PassageComment } from '@/lib/writing/passage-comments';

interface Chapter { id: string; title: string; order: number }
interface Scene {
  id: string; projectId: string; chapterId: string | null; title: string;
  synopsis: string | null; status: string; content: string; wordCount: number;
  povCharacterId: string | null; order: number; threadIds?: string[];
}
const AUTOSAVE_MS = 1500;
const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;
const clockTime = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

interface Character { id: string; name: string }
interface RefNote { id: string; title: string; kind: string; body: string }
interface Thread { id: string; name: string; color: string }

const STATUS = ['outline', 'draft', 'revised', 'final'];
const THREAD_COLOR_BG: Record<string, string> = {
  indigo: 'bg-indigo-500', rose: 'bg-rose-500', emerald: 'bg-emerald-500',
  amber: 'bg-amber-500', sky: 'bg-sky-500', violet: 'bg-violet-500',
};

export function CwBinderPanel({ projectId, onChange, openSceneId }: { projectId: string; onChange: () => void; openSceneId?: string }) {
  const [binderQuery, setBinderQuery] = useState('');
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string>('');
  const [draft, setDraft] = useState<Scene | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  // Unsaved text lives here keyed by scene id, so a scene switch or a
  // scenes refresh can never discard it. An entry is removed only after the
  // server confirmed that exact draft object was written.
  const pendingRef = useRef<Map<string, Scene>>(new Map());
  const [unsavedCount, setUnsavedCount] = useState(0);
  const selectedRef = useRef('');
  const draftRef = useRef<Scene | null>(null);
  const dirtyRef = useRef(false);
  const saveChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const loadedProjectRef = useRef('');
  const [snapshots, setSnapshots] = useState<{ id: string; title: string; wordCount: number; takenAt?: string }[]>([]);
  const [compare, setCompare] = useState<{ id: string; label: string; added: number; removed: number; lines: { type: string; text: string }[] } | null>(null);
  const [comments, setComments] = useState<PassageComment[]>([]);
  const [selRange, setSelRange] = useState<{ start: number; end: number } | null>(null);
  const [activeComment, setActiveComment] = useState('');
  const [sceneExtrasError, setSceneExtrasError] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState('');
  // Split-screen reference pane.
  const [refOpen, setRefOpen] = useState(false);
  const [refMode, setRefMode] = useState<'scene' | 'note'>('scene');
  const [refSceneId, setRefSceneId] = useState('');
  const [refNotes, setRefNotes] = useState<RefNote[]>([]);
  const [refNoteId, setRefNoteId] = useState('');
  // Chapter rename (chapter-update).
  const [renamingChapter, setRenamingChapter] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  // Focus mode: a lens-owned full-viewport overlay (see galley/FocusOverlay) that
  // hides all site chrome. Escape leaves; caret and scroll carry across.
  const focus = useFocusMode();
  const focusMode = focus.on;
  // Below 1024px the binder is a bottom sheet, below 1280px so is the inspector.
  const [binderOpen, setBinderOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  // The proof strip: set only from a snapshot the server confirmed.
  const [proof, setProof] = useState<{ title: string; words: number; at: Date } | null>(null);

  useEffect(() => {
    if (!binderOpen && !inspectorOpen) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setBinderOpen(false); setInspectorOpen(false); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [binderOpen, inspectorOpen]);

  const refresh = useCallback(async () => {
    if (loadedProjectRef.current !== projectId) setLoading(true);
    const [r, th] = await Promise.all([
      lensRun('creative-writing', 'project-get', { id: projectId }),
      lensRun('creative-writing', 'thread-list', { projectId }),
    ]);
    setChapters((r.data?.result?.chapters as Chapter[]) || []);
    setScenes((r.data?.result?.scenes as Scene[]) || []);
    setCharacters((r.data?.result?.characters as Character[]) || []);
    setThreads((th.data?.result?.threads as Thread[]) || []);
    loadedProjectRef.current = projectId;
    setLoading(false);
    onChange();
  }, [projectId, onChange]);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => { selectedRef.current = selected; }, [selected]);
  useEffect(() => { draftRef.current = draft; }, [draft]);
  useEffect(() => { dirtyRef.current = dirty; }, [dirty]);

  // Load the selected scene into the editor. An unsaved draft of the selected
  // scene is never replaced by a scenes refresh.
  useEffect(() => {
    if (dirtyRef.current && draftRef.current && draftRef.current.id === selected) return;
    const pend = pendingRef.current.get(selected);
    if (pend) { setDraft(pend); draftRef.current = pend; setDirty(true); dirtyRef.current = true; return; }
    const sc = scenes.find((x) => x.id === selected);
    const next = sc ? { ...sc } : null;
    setDraft(next); draftRef.current = next;
    setDirty(false); dirtyRef.current = false;
    setSaveError(null);
  }, [selected, scenes]);

  const syncUnsaved = () => setUnsavedCount(pendingRef.current.size);

  // Persist one captured draft (own id + own text, never whatever is on
  // screen now). Serialised so two saves of a scene cannot land out of order.
  const persistDraft = useCallback((d: Scene): Promise<boolean> => {
    const run = async (): Promise<boolean> => {
      const current = () => selectedRef.current === d.id;
      if (current()) { setSaving(true); setSaveError(null); }
      let failure: string | null = null;
      try {
        const u = await lensRun('creative-writing', 'scene-update', {
          sceneId: d.id, title: d.title, synopsis: d.synopsis || '',
          status: d.status, povCharacterId: d.povCharacterId,
        });
        if (u.data?.ok === false) failure = u.data.error || 'Could not save the scene details.';
        if (!failure) {
          const w = await lensRun('creative-writing', 'scene-write', { sceneId: d.id, content: d.content });
          if (w.data?.ok === false) failure = w.data.error || 'Could not save the scene text.';
        }
      } catch (err) {
        failure = err instanceof Error ? err.message : 'Could not save the scene.';
      }
      if (failure) {
        if (current()) { setSaving(false); setSaveError(failure); }
        return false;
      }
      if (pendingRef.current.get(d.id) === d) pendingRef.current.delete(d.id);
      syncUnsaved();
      const wc = countWords(d.content);
      setScenes((prev) => prev.map((s) => (s.id === d.id
        ? { ...s, title: d.title, synopsis: d.synopsis, status: d.status,
            povCharacterId: d.povCharacterId, content: d.content, wordCount: wc }
        : s)));
      if (current()) {
        setSaving(false);
        setSavedAt(new Date());
        if (draftRef.current === d) { setDirty(false); dirtyRef.current = false; }
      }
      onChange();
      return true;
    };
    const p = saveChainRef.current.then(run, run);
    saveChainRef.current = p;
    return p;
  }, [onChange]);

  const editDraft = (patch: Partial<Scene>) => {
    if (!draft) return;
    const next = { ...draft, ...patch };
    pendingRef.current.set(next.id, next);
    syncUnsaved();
    draftRef.current = next;
    setDraft(next);
    setDirty(true); dirtyRef.current = true;
    setSaveError(null);
  };

  // Autosave: 1.5s after the last edit.
  useEffect(() => {
    if (!dirty || !draft) return;
    const t = setTimeout(() => { void persistDraft(draft); }, AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [dirty, draft, persistDraft]);

  // Switching scenes flushes the OLD scene's draft first, using the captured
  // old draft, then clears per-scene lists so nothing stale can be acted on.
  const selectScene = useCallback((id: string) => {
    if (id === selectedRef.current) return;
    const old = draftRef.current;
    if (old && dirtyRef.current) void persistDraft(old);
    setSnapshots([]); setCompare(null); setComments([]); setSceneExtrasError(null);
    selectedRef.current = id;
    setSaving(false); setSaveError(null);
    setSelected(id);
  }, [persistDraft]);

  // A search hit on a scene lands the writer on that scene once the binder has loaded.
  useEffect(() => {
    if (openSceneId && !loading && scenes.some((sc) => sc.id === openSceneId)) selectScene(openSceneId);
  }, [openSceneId, loading, scenes, selectScene]);

  // Warn before the tab closes with unsaved text.
  useEffect(() => {
    if (unsavedCount === 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [unsavedCount]);

  // Leaving the binder flushes whatever is still unsaved.
  useEffect(() => () => {
    const pending = pendingRef.current;
    // Queue behind any autosave still in flight, so an older write can't land last.
    pending.forEach((d) => {
      const flush = () => lensRun('creative-writing', 'scene-update', {
        sceneId: d.id, title: d.title, synopsis: d.synopsis || '',
        status: d.status, povCharacterId: d.povCharacterId,
      }).then(() => lensRun('creative-writing', 'scene-write', { sceneId: d.id, content: d.content })).then(() => true, () => false);
      saveChainRef.current = saveChainRef.current.then(flush, flush);
    });
  }, []);

  const loadSceneExtras = useCallback(async () => {
    if (!selected) { setSnapshots([]); setComments([]); setSceneExtrasError(null); return; }
    const asked = selected;
    const [snaps, cmts] = await Promise.all([
      lensRun('creative-writing', 'snapshot-list', { sceneId: selected }),
      lensRun('creative-writing', 'scene-comment-list', { sceneId: selected }),
    ]);
    if (selectedRef.current !== asked) return;
    if (snaps.data?.ok === false || cmts.data?.ok === false) {
      setSceneExtrasError(snaps.data?.error || cmts.data?.error || 'Could not load snapshots/comments.');
      return;
    }
    setSceneExtrasError(null);
    setSnapshots(snaps.data?.result?.snapshots || []);
    setComments(cmts.data?.result?.comments || []);
  }, [selected]);

  useEffect(() => { void loadSceneExtras(); }, [loadSceneExtras]);
  useEffect(() => { setSelRange(null); setActiveComment(''); }, [selected]);

  // Load notes for the reference pane on first open.
  const loadRefNotes = useCallback(async () => {
    const r = await lensRun('creative-writing', 'note-list', { projectId });
    setRefNotes((r.data?.result?.notes as RefNote[]) || []);
  }, [projectId]);

  useEffect(() => { if (refOpen) void loadRefNotes(); }, [refOpen, loadRefNotes]);

  const takeSnapshot = async () => {
    if (!selected) return;
    // The server snapshots the saved text, so write any unsaved words first.
    if (draft && dirty) { const ok = await persistDraft(draft); if (!ok) return; }
    const r = await lensRun<{ snapshot?: { title?: string; wordCount?: number } }>('creative-writing', 'snapshot-take', { sceneId: selected });
    if (r.data?.ok !== false && r.data?.result?.snapshot) {
      const sn = r.data.result.snapshot;
      setProof({ title: sn.title || 'Snapshot', words: Number(sn.wordCount) || 0, at: new Date() });
    }
    await loadSceneExtras();
  };
  const restoreSnapshot = async (id: string) => {
    // Keep what is on screen safe first, then let the restore replace it.
    // If that save fails, stop: restoring would throw the unsaved words away.
    if (draft && dirty) { const ok = await persistDraft(draft); if (!ok) return; }
    const r = await lensRun('creative-writing', 'snapshot-restore', { id });
    if (r.data?.ok === false) { setSceneExtrasError(r.data.error || 'Could not restore that snapshot.'); return; }
    pendingRef.current.delete(selected); syncUnsaved();
    setDirty(false); dirtyRef.current = false;
    await refresh();
  };
  const addComment = async () => {
    if (!selected || !commentDraft.trim()) return;
    const text = draft?.content || '';
    const anchored = selRange && selRange.end > selRange.start && selRange.end <= text.length;
    // The server anchors against the saved text, so save unsaved words first.
    if (anchored && draft && dirty) { const ok = await persistDraft(draft); if (!ok) return; }
    const r = await lensRun('creative-writing', 'scene-comment-add', {
      sceneId: selected, body: commentDraft.trim(),
      anchor: anchored ? { start: selRange.start, end: selRange.end, quote: text.slice(selRange.start, selRange.end) } : null,
    });
    if (r.data?.ok === false) { setSceneExtrasError(r.data.error || 'Could not add the comment.'); return; }
    setCommentDraft('');
    await loadSceneExtras();
  };
  const showComment = (c: PassageComment) => {
    setActiveComment(c.id);
    const r = liveRange(c);
    const el = focus.editorRef.current as HTMLTextAreaElement | null;
    if (!r || !el) return;
    el.focus();
    el.setSelectionRange(r.start, r.end);
  };

  const addChapter = async () => {
    await lensRun('creative-writing', 'chapter-add', { projectId });
    await refresh();
  };
  const addScene = async (chapterId: string | null) => {
    const r = await lensRun('creative-writing', 'scene-add', { projectId, chapterId: chapterId || undefined });
    await refresh();
    if (r.data?.result?.scene?.id) selectScene(r.data.result.scene.id);
  };
  const delScene = async (id: string) => {
    await lensRun('creative-writing', 'scene-delete', { sceneId: id });
    pendingRef.current.delete(id); syncUnsaved();
    if (selected === id) { setDirty(false); dirtyRef.current = false; setSelected(''); }
    await refresh();
  };
  const delChapter = async (id: string) => {
    await lensRun('creative-writing', 'chapter-delete', { projectId, chapterId: id });
    await refresh();
  };
  const moveChapter = async (id: string, direction: 'up' | 'down') => {
    await lensRun('creative-writing', 'chapter-reorder', { chapterId: id, direction });
    await refresh();
  };
  const moveScene = async (id: string, direction: 'up' | 'down') => {
    await lensRun('creative-writing', 'scene-reorder', { sceneId: id, direction });
    await refresh();
  };
  const startRenameChapter = (ch: Chapter) => { setRenamingChapter(ch.id); setRenameDraft(ch.title); };
  const commitRenameChapter = async () => {
    if (!renamingChapter) return;
    const title = renameDraft.trim();
    if (title) await lensRun('creative-writing', 'chapter-update', { chapterId: renamingChapter, title });
    setRenamingChapter(null);
    await refresh();
  };
  const moveSceneToChapter = async (sceneId: string, chapterId: string) => {
    await lensRun('creative-writing', 'scene-move', { sceneId, chapterId: chapterId || undefined });
    await refresh();
  };
  const toggleThreadTag = async (threadId: string, attached: boolean) => {
    if (!draft) return;
    await lensRun('creative-writing', 'scene-thread-tag', { sceneId: draft.id, threadId, attached });
    await refresh();
  };
  const compareSnapshot = async (id: string) => {
    if (compare?.id === id) { setCompare(null); return; }
    const asked = selectedRef.current;
    const r = await lensRun<{ diff: { type: string; text: string }[]; addedLines: number; removedLines: number; fromLabel: string }>('creative-writing', 'snapshot-diff', { fromId: id });
    if (selectedRef.current !== asked) return;
    if (r.data?.ok === false || !r.data?.result) { setSceneExtrasError(r.data?.error || 'Could not compare that snapshot.'); return; }
    const d = r.data.result;
    setCompare({ id, label: d.fromLabel, added: d.addedLines, removed: d.removedLines, lines: d.diff });
  };

  const deleteSnapshot = async (id: string) => {
    await lensRun('creative-writing', 'snapshot-delete', { id });
    await loadSceneExtras();
  };

  const saveScene = async () => {
    if (!draft) return;
    await persistDraft(draft);
  };

  const saveStatus = !draft ? '' : saving ? 'Saving…'
    : saveError ? `Not saved: ${saveError}`
      : dirty ? 'Unsaved changes'
        : savedAt ? `Saved ${clockTime(savedAt)}` : '';

  const liveWords = useMemo(() => (draft ? countWords(draft.content) : 0), [draft]);

  if (loading) {
    return <div className="flex items-center justify-center py-10 text-zinc-400"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  }

  const renderSceneRow = (sc: Scene) => (
    <motion.li layout="position" transition={{ type: 'spring', stiffness: 400, damping: 35 }} key={sc.id} className="group flex items-center gap-1">
      <button type="button" onClick={() => { selectScene(sc.id); setBinderOpen(false); }}
        aria-current={selected === sc.id ? 'true' : undefined}
        className="gl-scene">
        <FileText className="w-3 h-3 shrink-0" aria-hidden="true" />
        <span className="truncate flex-1">{sc.title}</span>
        <span className="gl-mono">{draft && draft.id === sc.id ? liveWords : sc.wordCount}</span>
        <span className="w-1.5 h-1.5 rounded-full" title={sc.status}
          style={{ background: sc.status === 'final' ? 'var(--gl-green)' : sc.status === 'outline' ? 'var(--gl-rule-2)' : sc.status === 'draft' ? 'var(--gl-amber)' : 'var(--gl-lead)' }} />
      </button>
      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100">
        <span className="relative flex items-center" title="Move to chapter">
          <FolderInput className="w-3 h-3 pointer-events-none absolute -left-0.5" style={{ color: 'var(--gl-lead)' }} />
          <select
            aria-label="Move to chapter"
            value={sc.chapterId || ''}
            onChange={(e) => { e.stopPropagation(); void moveSceneToChapter(sc.id, e.target.value); }}
            onClick={(e) => e.stopPropagation()}
            className="max-w-[64px] pl-3.5 bg-transparent text-[10px] border-none focus:outline-none cursor-pointer"
            style={{ color: 'var(--gl-lead)' }}
          >
            <option value="">Unfiled</option>
            {chapters.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </span>
        <button aria-label="Move up" type="button" onClick={() => moveScene(sc.id, 'up')} className="gl-link">
          <ChevronUp className="w-3 h-3" />
        </button>
        <button aria-label="Move down" type="button" onClick={() => moveScene(sc.id, 'down')} className="gl-link">
          <ChevronDown className="w-3 h-3" />
        </button>
        <button aria-label="Delete" type="button" onClick={() => delScene(sc.id)} className="gl-link">
          <Trash2 className="w-3 h-3" />
        </button>
      </div>
    </motion.li>
  );

  const bq = binderQuery.trim().toLowerCase();
  const sceneMatches = (sc: Scene) => !bq || sc.title.toLowerCase().includes(bq);
  const chapterMatches = (ch: Chapter) => !bq || ch.title.toLowerCase().includes(bq)
    || scenes.some((sc) => sc.chapterId === ch.id && sceneMatches(sc));
  const visibleChapters = chapters.filter(chapterMatches);
  const visibleScenesFor = (ch: Chapter) => scenes.filter((sc) => sc.chapterId === ch.id && (ch.title.toLowerCase().includes(bq) || sceneMatches(sc)));
  const unfiled = scenes.filter((sc) => !sc.chapterId && sceneMatches(sc));
  const refScene = scenes.find((sc) => sc.id === refSceneId) || null;
  const refNote = refNotes.find((n) => n.id === refNoteId) || null;

  const statusKind = !draft ? 'idle' : saving ? 'saving' : saveError ? 'error' : dirty ? 'dirty' : savedAt ? 'saved' : 'idle';
  const wordsLabel = `${liveWords} words`;

  const editor = draft ? (
    <textarea
      ref={focus.editorRef}
      value={draft.content}
      placeholder="Write your scene…"
      aria-label="Scene text"
      onChange={(e) => editDraft({ content: e.target.value })}
      onSelect={(e) => {
        const t = e.currentTarget;
        setSelRange(t.selectionEnd > t.selectionStart ? { start: t.selectionStart, end: t.selectionEnd } : null);
      }}
      rows={focusMode ? undefined : 18}
      className="gl-prose-input"
    />
  ) : null;

  return (
    <div
      className="gl-studio"
      data-testid="gl-studio"
      data-binder={binderOpen ? 'open' : 'closed'}
      data-inspector={inspectorOpen ? 'open' : 'closed'}
      data-collapsed={inspectorCollapsed ? 'true' : 'false'}
      data-ref={refOpen ? 'open' : 'closed'}
    >
      {/* Binder: 260px left column; a bottom sheet below 1024px. */}
      <aside className="gl-binder space-y-1.5" aria-label="Binder" data-testid="gl-binder">
        <div className="gl-panel-head">
          <h3>Binder</h3>
          <span className="flex items-center gap-2">
            <button type="button" onClick={addChapter} className="gl-link" title="Add chapter" aria-label="Add chapter">
              <Plus className="w-4 h-4" />
            </button>
            <button type="button" onClick={() => setBinderOpen(false)} className="gl-link lg:hidden" aria-label="Close the binder">
              <X className="w-4 h-4" />
            </button>
          </span>
        </div>
        {(chapters.length > 0 || scenes.length > 0) && (
          <input value={binderQuery} onChange={(e) => setBinderQuery(e.target.value)}
            placeholder="Filter binder by title" aria-label="Filter binder by title"
            className="gl-input" />
        )}
        {bq && visibleChapters.length === 0 && unfiled.length === 0 && (
          <p className="gl-mono">No chapters or scenes match &ldquo;{binderQuery}&rdquo;.</p>
        )}
        {chapters.length === 0 && unfiled.length === 0 && !bq && (
          <p className="gl-mono">Add a chapter to start your binder.</p>
        )}
        {visibleChapters.map((ch) => (
          <motion.div layout="position" transition={{ type: 'spring', stiffness: 400, damping: 35 }} key={ch.id} className="gl-card">
            <div className="group flex items-center gap-1 px-1">
              <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--gl-lead)' }} aria-hidden="true" />
              {renamingChapter === ch.id ? (
                <input
                  autoFocus
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onBlur={commitRenameChapter}
                  onKeyDown={(e) => { if (e.key === 'Enter') void commitRenameChapter(); if (e.key === 'Escape') setRenamingChapter(null); }}
                  className="gl-input flex-1"
                />
              ) : (
                <span className="text-[13px] font-semibold flex-1 truncate">{ch.title}</span>
              )}
              <div className="flex opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
                {renamingChapter === ch.id ? (
                  <button aria-label="Confirm rename" type="button" onClick={commitRenameChapter} className="gl-link">
                    <Check className="w-3 h-3" />
                  </button>
                ) : (
                  <button aria-label="Rename chapter" type="button" onClick={() => startRenameChapter(ch)} className="gl-link">
                    <Pencil className="w-3 h-3" />
                  </button>
                )}
                <button aria-label="Move up" type="button" onClick={() => moveChapter(ch.id, 'up')} className="gl-link">
                  <ChevronUp className="w-3 h-3" />
                </button>
                <button aria-label="Move down" type="button" onClick={() => moveChapter(ch.id, 'down')} className="gl-link">
                  <ChevronDown className="w-3 h-3" />
                </button>
                <button aria-label="Delete" type="button" onClick={() => delChapter(ch.id)} className="gl-link">
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
            <ul className="mt-1 space-y-0.5">
              {visibleScenesFor(ch).map(renderSceneRow)}
            </ul>
            <button type="button" onClick={() => addScene(ch.id)} className="gl-link mt-1 flex items-center gap-1 px-1 text-[12px]">
              <Plus className="w-3 h-3" /> Scene
            </button>
          </motion.div>
        ))}
        {unfiled.length > 0 && (
          <div className="gl-card">
            <span className="gl-mono px-1 uppercase">Unfiled</span>
            <ul className="mt-1 space-y-0.5">{unfiled.map(renderSceneRow)}</ul>
          </div>
        )}
        <button type="button" onClick={() => addScene(null)} className="gl-link flex items-center gap-1 px-1 text-[13px]">
          <Plus className="w-3 h-3" /> Unfiled scene
        </button>
      </aside>

      {/* Manuscript: the page on a paper sheet. */}
      <section className="min-w-0" aria-label="Manuscript" data-testid="gl-manuscript">
        {!draft ? (
          <div className="gl-sheet" style={{ textAlign: 'center' }}>
            <p className="gl-prose" style={{ fontSize: 17, color: 'var(--gl-lead)' }}>
              Select a scene to write, or add one from the binder.
            </p>
            <div className="gl-sheetbar mt-3" style={{ justifyContent: 'center' }}>
              <button type="button" className="gl-btn gl-open-binder" onClick={() => setBinderOpen(true)}>Open the binder</button>
            </div>
          </div>
        ) : (
          <div>
            <div className="gl-savebar" data-testid="gl-binder-bar">
              <span className="gl-savebar-name min-w-0 flex-1" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{draft.title || 'Untitled scene'}</span>
              <span className="gl-mono" data-testid="gl-word-count">{wordsLabel}</span>
              <span role="status" aria-live="polite" data-testid="cw-save-status" data-kind={statusKind} className="gl-save-state">{saveStatus}</span>
              <span className="flex items-center gap-2">
                <button type="button" onClick={saveScene} disabled={!dirty || saving} className="gl-btn gl-btn-primary">
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin inline mr-1" /> : <Save className="w-3.5 h-3.5 inline mr-1" />}
                  {dirty ? 'Save scene' : 'Saved'}
                </button>
                <button type="button" onClick={() => { setRefOpen(false); focus.enter(); }}
                  title="Focus mode: only the page. Escape leaves." className="gl-btn" data-testid="writing-focus-enter">
                  Focus
                </button>
              </span>
            </div>
            <div className="gl-sheetbar my-2 px-1">
              <button type="button" className="gl-btn gl-open-binder" onClick={() => setBinderOpen(true)}>Binder</button>
              <button type="button" className="gl-btn gl-open-inspector" onClick={() => setInspectorOpen(true)}>Inspector</button>
              <button type="button" className="gl-btn" onClick={() => setRefOpen((v) => !v)} aria-pressed={refOpen}>
                <Columns2 className="w-3.5 h-3.5 inline mr-1" aria-hidden="true" />Reference
              </button>
            </div>
            <div className="gl-sheet" key={draft.id} data-testid="gl-sheet">
              <input value={draft.title} aria-label="Scene title"
                onChange={(e) => editDraft({ title: e.target.value })}
                className="gl-name-input" />
              {focusMode ? (
                <p className="gl-mono">The scene is open in focus mode. Press Escape to come back.</p>
              ) : editor}
            </div>
            {refOpen && (
              <aside className="gl-card mt-3 space-y-2" aria-label="Reference" data-testid="gl-reference">
                <div className="flex items-center gap-2">
                  <BookOpen className="w-3.5 h-3.5" style={{ color: 'var(--gl-lead)' }} aria-hidden="true" />
                  <span className="text-[13px] font-semibold flex-1">Reference</span>
                  <button aria-label="Close" type="button" onClick={() => setRefOpen(false)} className="gl-link">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex gap-1">
                  <button type="button" onClick={() => setRefMode('scene')} aria-pressed={refMode === 'scene'}
                    className={cn('gl-btn flex-1', refMode === 'scene' && 'gl-btn-primary')}>Scene</button>
                  <button type="button" onClick={() => setRefMode('note')} aria-pressed={refMode === 'note'}
                    className={cn('gl-btn flex-1', refMode === 'note' && 'gl-btn-primary')}>Note</button>
                </div>
                {refMode === 'scene' ? (
                  <>
                    <select value={refSceneId} onChange={(e) => setRefSceneId(e.target.value)} className="gl-select">
                      <option value="">Pick a scene to view…</option>
                      {scenes.filter((sc) => sc.id !== selected).map((sc) => (
                        <option key={sc.id} value={sc.id}>{sc.title}</option>
                      ))}
                    </select>
                    {refScene ? (
                      <article className="gl-prose whitespace-pre-wrap" style={{ fontSize: 16 }}>
                        <p className="gl-mono italic mb-1">{refScene.synopsis || 'No synopsis'}</p>
                        {refScene.content || <span className="gl-mono italic">Empty scene.</span>}
                      </article>
                    ) : (
                      <p className="gl-mono">Select a scene to read it beside the page while you write.</p>
                    )}
                  </>
                ) : (
                  <>
                    <select value={refNoteId} onChange={(e) => setRefNoteId(e.target.value)} className="gl-select">
                      <option value="">Pick a research note…</option>
                      {refNotes.map((n) => <option key={n.id} value={n.id}>{n.title}</option>)}
                    </select>
                    {refNote ? (
                      <article className="gl-prose whitespace-pre-wrap" style={{ fontSize: 16 }}>
                        <p className="gl-mono uppercase mb-1">{refNote.kind}</p>
                        {refNote.body || <span className="gl-mono italic">No content.</span>}
                      </article>
                    ) : (
                      <p className="gl-mono">
                        {refNotes.length ? 'Select a note to view it.' : 'No research notes yet — add them in the Research tab.'}
                      </p>
                    )}
                  </>
                )}
              </aside>
            )}
          </div>
        )}
      </section>

      {/* Inspector: 320px right column, collapsible; a bottom sheet below 1280px. */}
      <aside className="gl-inspector space-y-3" aria-label="Inspector" data-testid="gl-inspector">
        <div className="gl-panel-head">
          <h3>Inspector</h3>
          <span className="flex items-center gap-2">
            <button type="button" className="gl-link hidden xl:inline" onClick={() => setInspectorCollapsed(true)} aria-label="Hide the inspector">Hide</button>
            <button type="button" className="gl-link xl:hidden" onClick={() => setInspectorOpen(false)} aria-label="Close the inspector">
              <X className="w-4 h-4" />
            </button>
          </span>
        </div>
        {!draft ? (
          <p className="gl-mono">Select a scene to see its synopsis, status, point of view, snapshots and comments.</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2">
              <select value={draft.status} aria-label="Scene status"
                onChange={(e) => editDraft({ status: e.target.value })}
                className="gl-select capitalize">
                {STATUS.map((st) => <option key={st} value={st}>{st}</option>)}
              </select>
              <select value={draft.povCharacterId || ''} aria-label="Scene point of view"
                onChange={(e) => editDraft({ povCharacterId: e.target.value || null })}
                className="gl-select">
                <option value="">POV: none</option>
                {characters.map((c) => <option key={c.id} value={c.id}>POV: {c.name}</option>)}
              </select>
            </div>
            <input placeholder="Synopsis (one-line card)" aria-label="Scene synopsis" value={draft.synopsis || ''}
              onChange={(e) => editDraft({ synopsis: e.target.value })}
              className="gl-input" />

            {sceneExtrasError && (
              <ErrorState variant="inline" message={sceneExtrasError} onRetry={() => void loadSceneExtras()} />
            )}

            {threads.length > 0 && (
              <div>
                <p className="gl-mono uppercase mb-1"><GitBranch className="w-3 h-3 inline mr-1" aria-hidden="true" />Plot threads</p>
                <div className="flex flex-wrap gap-1.5">
                  {threads.map((t) => {
                    const attached = (scenes.find((x) => x.id === draft.id)?.threadIds || []).includes(t.id);
                    return (
                      <button key={t.id} type="button" onClick={() => toggleThreadTag(t.id, !attached)}
                        aria-pressed={attached}
                        className={cn('gl-btn flex items-center gap-1 !py-0.5 !text-[12px]', attached && 'gl-btn-primary')}
                      >
                        <span className={cn('w-1.5 h-1.5 rounded-full', THREAD_COLOR_BG[t.color] || 'bg-zinc-500', !attached && 'opacity-40')} />
                        {t.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-1">
                <p className="gl-mono uppercase">Snapshots</p>
                <button type="button" onClick={takeSnapshot} className="gl-btn !py-0.5 !text-[12px]">Snapshot</button>
              </div>
              {snapshots.length > 0 && (
                <ul className="space-y-0.5">
                  {snapshots.map((sn) => (
                    <li key={sn.id} className="flex items-center gap-2 text-[13px]">
                      <span className="flex-1 truncate">{snapshotLabel(sn)}</span>
                      <span className="gl-mono">{sn.wordCount}w</span>
                      <button type="button" onClick={() => compareSnapshot(sn.id)} className="gl-link" aria-pressed={compare?.id === sn.id}>compare</button>
                      <button type="button" onClick={() => restoreSnapshot(sn.id)} className="gl-link">restore</button>
                      <button aria-label="Delete snapshot" type="button" onClick={() => deleteSnapshot(sn.id)}
                        className="gl-link"><Trash2 className="w-3 h-3" /></button>
                    </li>
                  ))}
                </ul>
              )}
              {compare && snapshots.some((sn) => sn.id === compare.id) && (
                <div className="mt-1.5 border border-current/20 rounded p-1.5 text-[12px]" data-testid="snapshot-compare">
                  <p className="gl-mono mb-1">Snapshot → current draft · +{compare.added} / −{compare.removed} lines</p>
                  <div className="max-h-40 overflow-auto whitespace-pre-wrap">
                    {compare.lines.filter((l) => l.type !== 'equal').length === 0
                      ? <p>No difference from the current draft.</p>
                      : compare.lines.map((l, i) => l.type === 'equal' ? null : (
                        <p key={i} className={l.type === 'added' ? 'text-emerald-700' : 'text-rose-700 line-through'}>{l.type === 'added' ? '+ ' : '− '}{l.text}</p>
                      ))}
                  </div>
                </div>
              )}
            </div>

            <div>
              <p className="gl-mono uppercase mb-1">Comments</p>
              <ul className="space-y-1 mb-1.5" aria-label="Comments">
                {comments.map((c) => (
                  <li key={c.id} className={cn('gl-card text-[13px]', activeComment === c.id && 'ring-1 ring-current')}
                    data-testid="gl-comment" data-anchor-state={c.anchorState || 'none'}>
                    <button type="button" onClick={() => showComment(c)} className="block w-full text-left"
                      aria-label={c.anchor?.quote ? `Show passage: ${c.anchor.quote}` : 'Comment on the whole scene'}>
                      {c.anchor?.quote && (
                        <q className="block gl-mono italic truncate">{c.anchor.quote}</q>
                      )}
                      <span className="block">{c.body}</span>
                      <span className="block gl-mono">
                        {c.authorName || 'Writer'}{c.createdAt ? ` · ${commentTime(c.createdAt)}` : ''}
                        {c.anchor?.quote && c.anchorState === 'changed' ? ` · ${anchorLabel(c)}` : ''}
                      </span>
                    </button>
                    {c.canDelete !== false && (
                      <button type="button" aria-label="Delete comment"
                        onClick={() => lensRun('creative-writing', 'scene-comment-delete', { id: c.id }).then(loadSceneExtras)}
                        className="gl-link">×</button>
                    )}
                  </li>
                ))}
              </ul>
              <p className="gl-mono mb-1" data-testid="gl-comment-target">
                {selRange ? `On selection: “${(draft?.content || '').slice(selRange.start, selRange.end).slice(0, 60)}”` : 'Select text in the scene to comment on a passage.'}
              </p>
              <div className="flex items-center gap-2">
                <input placeholder={selRange ? 'Comment on selection' : 'Comment on the scene'} value={commentDraft}
                  onChange={(e) => setCommentDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void addComment(); }}
                  className="gl-input flex-1" />
                <button type="button" onClick={addComment} className="gl-btn">{selRange ? 'Comment on selection' : 'Add'}</button>
              </div>
            </div>
          </>
        )}
      </aside>

      {inspectorCollapsed && (
        <button type="button" className="gl-btn hidden xl:block" onClick={() => setInspectorCollapsed(false)}
          style={{ position: 'fixed', right: 12, top: '6rem', zIndex: 20 }}>
          Show inspector
        </button>
      )}

      {proof && (
        <div className="gl-proof" role="status" data-testid="gl-proof-strip">
          <span>Snapshot kept · {proof.words} words · {clockTime(proof.at)}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setProof(null)}>×</button>
        </div>
      )}

      {focusMode && draft && (
        <FocusOverlay title={draft.title} words={wordsLabel} status={saveStatus} onExit={focus.exit}>
          {editor}
        </FocusOverlay>
      )}
    </div>
  );
}
