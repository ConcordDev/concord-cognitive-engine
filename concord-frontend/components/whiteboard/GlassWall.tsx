'use client';

/**
 * Whiteboard — The Glass Wall (approved look 2026-12-22 09:20 ET).
 * Frosted-glass canvas, sketch lane converting to clean flow across a
 * dashed boundary, teal-green sole primary. Dots appear only when a
 * vote is recorded; one vote per person, winner is the unique tally
 * maximum and is circled from that one source. Edits save on their own
 * after a short pause. Presence is real 30-second pings, aggregate only.
 * Grouping is deterministic shared-word overlap, not AI. Existing
 * boards/shared boards/grants read through glass-* macros. The earlier
 * tools are in the Toolkit room (WhiteboardTools.tsx).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import { WhiteboardTools } from './WhiteboardTools';
import './glasswall.css';

type Room = 'boards' | 'canvas' | 'workshop' | 'shared' | 'templates' | 'tools';
const ROOMS: { id: Room; label: string }[] = [
  { id: 'boards', label: 'Boards' }, { id: 'canvas', label: 'Canvas' },
  { id: 'workshop', label: 'Workshop' }, { id: 'shared', label: 'Shared' },
  { id: 'templates', label: 'Templates' },
  { id: 'tools', label: 'Toolkit' },
];
// Teal, the one primary colour, from the Glass Wall tokens (glasswall.css).
const TEAL = 'var(--gw-teal)';
const KINDS = ['sticky', 'shape', 'rectangle', 'ellipse', 'diamond', 'text', 'frame'];
// Pen ink colours (names match the server's GLASS_INK_COLORS).
const INK: Record<string, string> = { graphite: 'var(--gw-ink-graphite)', teal: 'var(--gw-ink-teal)', coral: 'var(--gw-ink-coral)', blue: 'var(--gw-ink-blue)' };
// Swatch colours for the pen buttons (the same inks, as daylight hex for the swatch fill).
const INK_SWATCH: Record<string, string> = { graphite: '#2f3b40', teal: '#0e7c66', coral: '#d0573f', blue: '#2f6fb3' };
type Pt = [number, number];
/** A smooth path through the points (quadratic curves between midpoints). */
function inkPath(points: Pt[]): string {
  if (points.length < 2) return '';
  let d = `M${points[0][0]} ${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const [x, y] = points[i]; const [nx, ny] = points[i + 1];
    d += ` Q${x} ${y} ${(x + nx) / 2} ${(y + ny) / 2}`;
  }
  const last = points[points.length - 1];
  return `${d} L${last[0]} ${last[1]}`;
}
/** Absolute canvas points to a stroke element: a padded box and points relative to it. */
export function strokeElement(abs: Pt[], color: string, id: string) {
  const pad = 3;
  const xs = abs.map((p) => p[0]); const ys = abs.map((p) => p[1]);
  const x = Math.floor(Math.min(...xs) - pad); const y = Math.floor(Math.min(...ys) - pad);
  const w = Math.max(1, Math.ceil(Math.max(...xs) + pad) - x); const h = Math.max(1, Math.ceil(Math.max(...ys) + pad) - y);
  const points = abs.map(([px, py]) => [Math.round((px - x) * 10) / 10, Math.round((py - y) * 10) / 10] as Pt);
  return { id, kind: 'ink', lane: x + w / 2 < 600 ? 'sketch' : 'clean', text: '', x, y, w, h, color, points };
}
const COLORS: Record<string, string> = {
  yellow: '#fdf0b3', blue: '#cfe4f7', pink: '#f9d7c4', green: '#d3ecd9', white: '#ffffff', grey: '#e8ecec',
};

// Every call is an inlineError spec — refusals render in words on
// the glass, the shell never toasts a raw error code.
function glassWords(raw: unknown): string {
  const msg = String(raw || '');
  if (/STATE unavailable/i.test(msg)) return 'The Whiteboard store is unavailable right now — nothing was changed. Try again in a moment.';
  if (/board not found|not found|version not found|comment not found|element not found/i.test(msg)) return 'That board or item could not be found — it may have been moved to trash or access changed. Nothing was changed.';
  if (/^[a-z][a-z0-9_]+$/.test(msg.trim())) return 'That did not save. Nothing was changed.';
  return msg || 'That did not save. Nothing was changed.';
}
async function run(name: string, params: Record<string, unknown> = {}) {
  const r: any = await lensRun({ domain: 'whiteboard', action: name, input: params, inlineError: true });
  const data = r?.data ?? r;
  if (data?.ok === false) throw new Error(glassWords(data.error));
  return data?.result ?? data;
}

const glass: React.CSSProperties = {
  backgroundColor: 'var(--gw-base)',
  backgroundImage: 'var(--gw-sheen)',
};
const panel = 'rounded-xl border border-[color:var(--gw-glass-edge)] bg-[color:var(--gw-glass)] shadow-[var(--gw-shadow)] backdrop-blur';
const inputCls = 'w-full rounded-lg border border-[color:var(--gw-rule)] bg-[color:var(--gw-card)] px-2.5 py-2 text-sm text-[color:var(--gw-ink)] placeholder:text-[color:var(--gw-faint)] focus:outline-none focus:ring-2 focus:ring-[color:color-mix(in_srgb,var(--gw-teal)_35%,transparent)]';
const labelCls = 'block text-[11px] font-bold uppercase tracking-[0.13em] text-[color:var(--gw-muted)]';
const btnMain = 'min-h-11 rounded-lg px-4 py-2 text-sm font-bold text-[color:var(--gw-on-teal)] disabled:opacity-50';
const btnQuiet = 'min-h-10 rounded-lg border border-[color:var(--gw-muted)] bg-[color:var(--gw-glass-strong)] px-3 py-1.5 text-sm font-medium text-[color:var(--gw-ink)] hover:bg-[color:var(--gw-card)] disabled:opacity-50';
const btnLink = 'inline-flex min-h-10 items-center px-1 text-xs font-medium text-[color:var(--gw-muted)] underline-offset-2 hover:underline disabled:opacity-50';
const chip = 'rounded-full border border-[color:var(--gw-rule)] bg-[color:var(--gw-glass-strong)] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[color:var(--gw-muted)]';

export default function GlassWall() {
  const [room, setRoom] = useState<Room>('canvas');
  const [board, setBoard] = useState<any>(null);
  const [detail, setDetail] = useState<any>(null);
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftEls, setDraftEls] = useState<any[]>([]);
  const [selectedElId, setSelectedElId] = useState('');
  const [zoom, setZoom] = useState(0.75);
  const [newElText, setNewElText] = useState('');
  const [createForm, setCreateForm] = useState({ title: '', templateId: '' });
  const [templateTitle, setTemplateTitle] = useState('');
  const [versionLabel, setVersionLabel] = useState('');
  const [commentForm, setCommentForm] = useState({ body: '', elementId: '' });
  const [projectName, setProjectName] = useState('');
  const [calendarForm, setCalendarForm] = useState({ date: '', title: '', time: '09:00' });
  const [timerForm, setTimerForm] = useState({ minutes: '10', label: 'Vote' });
  const [cluster, setCluster] = useState<any>(null);
  const [shareIds, setShareIds] = useState('');
  const [grantForm, setGrantForm] = useState({ granteeId: '', level: 'view' });
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[] | null>(null);
  const [importText, setImportText] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [nowMs, setNowMs] = useState(Date.now());
  const dragRef = useRef<any>(null);
  // Pen: while on, pointer strokes on the glass become ink elements.
  const [pendingSwitch, setPendingSwitch] = useState<{ id: string; goRoom: Room } | null>(null);
  const [askRestore, setAskRestore] = useState<string | null>(null);
  const [penOn, setPenOn] = useState(false);
  const [inkColor, setInkColor] = useState('graphite');
  const strokeRef = useRef<Pt[] | null>(null);
  const [liveStroke, setLiveStroke] = useState<Pt[] | null>(null);

  const [purgeId, setPurgeId] = useState('');
  const dirtyRef = useRef(false);
  const loadDetail = useCallback(async (id: string, preserveDraft = false) => {
    if (!id) { setDetail(null); return null; }
    const d = await run('glass-detail', { id });
    setDetail(d);
    if (!preserveDraft) {
      setDraftTitle(d.board.title);
      setDraftEls(JSON.parse(JSON.stringify(d.board.elements || [])));
    }
    setSelectedElId((prev) => (d.board.elements.some((e: any) => e.id === prev) ? prev : d.board.elements[0]?.id || ''));
    return d;
  }, []);

  const load = useCallback(async (keepId?: string, preserveDraft = false) => {
    const raw = await run('glass-board', {});
    const b = { boards: [], trash: [], sharedBoards: [], sharedWithMe: [], templates: [], aggregate: null, note: '', ...(raw || {}) };
    setBoard(b);
    const all = [...b.boards, ...b.sharedBoards, ...b.sharedWithMe];
    const id = keepId && all.some((x: any) => x.id === keepId) ? keepId
      : selectedId && all.some((x: any) => x.id === selectedId) ? selectedId
      : all[0]?.id || '';
    setSelectedId(id);
    if (id) await loadDetail(id, preserveDraft && (!keepId || id === keepId)); else setDetail(null);
    return b;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadDetail]);

  useEffect(() => {
    load().catch((e) => setError(String(e.message || e))).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!detail?.timer) return undefined;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [detail?.timer]);

  const act = useCallback(async (name: string, params: Record<string, unknown> = {}, keepId?: string) => {
    setBusy(true); setError('');
    try {
      const r = await run(name, params);
      const replacesDraft = ['glass-save', 'glass-version-restore', 'glass-delete'].includes(name);
      await load(keepId || selectedId, dirtyRef.current && !replacesDraft);
      setNotice(typeof r?.note === 'string' ? r.note : 'Saved — recorded on the server.');
      return r;
    } catch (e: any) {
      setError(String(e.message || e));
      return null;
    } finally { setBusy(false); }
  }, [load, selectedId]);

  const dirty = useMemo(() => {
    if (!detail) return false;
    return draftTitle !== detail.board.title
      || JSON.stringify(draftEls) !== JSON.stringify(detail.board.elements || []);
  }, [detail, draftTitle, draftEls]);

  useEffect(() => { dirtyRef.current = dirty; }, [dirty]);
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  // Autosave: three quiet seconds after the last edit, the board saves
  // itself. The draft on the glass stays as drawn; only the saved record
  // is refreshed. A view-only board never saves.
  const openBoard = useRef(selectedId);
  openBoard.current = selectedId;
  useEffect(() => {
    if (!dirty || busy || !selectedId || detail?.board?.level === 'view' || !draftTitle.trim()) return undefined;
    // A note still being written (empty text) waits; the server refuses blank notes.
    if (draftEls.some((e: any) => (e.kind === 'sticky' || e.kind === 'shape') && !String(e.text || '').trim())) return undefined;
    const id = selectedId, title = draftTitle, elements = draftEls;
    const t = setTimeout(() => {
      void (async () => {
        try {
          await run('glass-save', { id, title, elements });
          if (openBoard.current === id) await loadDetail(id, true);
        } catch (e: any) { setError(`Autosave did not go through. Press Save board to try again. ${String(e.message || e)}`); }
      })();
    }, 3000);
    return () => clearTimeout(t);
  }, [dirty, busy, selectedId, detail?.board?.level, draftTitle, draftEls, loadDetail]);
  const selectedEl = draftEls.find((e) => e.id === selectedElId) || null;
  const viewOnly = detail?.board?.level === 'view';
  const tally = detail?.tally;
  const winnerId = tally?.winner?.elementId || '';

  if (loading) return <div className="gw min-h-full p-6 text-sm" style={glass} role="status">Opening your boards…</div>;
  if (!board) return (
    <div className="gw min-h-full p-6 text-sm" style={glass}>
      <p role="alert">{error || 'The glass wall could not load.'}</p>
      <button type="button" className={`${btnMain} mt-3`} style={{ backgroundColor: TEAL }}
        onClick={() => { setLoading(true); load().catch((e) => setError(String(e.message || e))).finally(() => setLoading(false)); }}>
        Retry
      </button>
    </div>
  );

  const agg = board.aggregate;
  const allBoards = [...board.boards, ...board.sharedBoards, ...board.sharedWithMe];
  const selectBoard = async (id: string, goRoom: Room = 'canvas', discardOk = false) => {
    // Unsaved glass is never dropped silently: ask in place, not with a browser dialog.
    if (!discardOk && dirty && id !== selectedId) { setPendingSwitch({ id, goRoom }); return; }
    setPendingSwitch(null);
    setSelectedId(id); setRoom(goRoom); setCluster(null);
    try { await loadDetail(id); } catch (e: any) { setError(String(e.message || e)); }
  };
  const updateEl = (id: string, patch: any) => setDraftEls((els) => els.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  const addElement = (kind: string) => {
    const text = newElText.trim();
    if (!text) { setError('Write the words first — blank stickies and shapes are refused.'); return; }
    setError('');
    const lane = kind === 'sticky' ? 'sketch' : 'clean';
    const count = draftEls.filter((e) => e.lane === lane).length;
    const el = {
      id: `el_${Date.now().toString(36)}_${draftEls.length}`, kind, lane, text,
      x: lane === 'sketch' ? 40 + (count % 2) * 230 : 660 + (count % 2) * 240,
      y: 40 + Math.floor(count / 2) * 150, w: 200, h: 110,
      color: kind === 'sticky' ? ['yellow', 'blue', 'pink', 'green'][count % 4] : 'white',
    };
    setDraftEls((els) => [...els, el]);
    setSelectedElId(el.id);
    setNewElText('');
    setNotice('On the board. It saves on its own in a few seconds.');
  };
  const saveBoard = () => act('glass-save', { id: selectedId, title: draftTitle, elements: draftEls }, selectedId);
  const download = async () => {
    if (!selectedId) return;
    const r = await act('glass-export', { id: selectedId }, selectedId);
    if (!r?.content) return;
    const blob = new Blob([r.content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = r.filename || 'whiteboard.json'; a.click();
    URL.revokeObjectURL(url);
  };
  const doImport = async () => {
    let rows: any[] = [];
    try {
      const parsed = JSON.parse(importText);
      rows = Array.isArray(parsed) ? parsed : [parsed?.board ? { title: parsed.board.title, elements: parsed.board.elements } : parsed];
    } catch { setError('Import text is not valid board JSON.'); return; }
    const r = await act('glass-import', { rows });
    if (r) setNotice(`${r.imported} imported, ${r.deduped} already present, ${r.rejected.length} rejected${r.rejected.length ? `: ${r.rejected.map((x: any) => `row ${x.row} — ${x.reason}`).join('; ')}. ` : '. '}${r.note || ''}`);
  };
  const timerRemaining = detail?.timer
    ? Math.max(0, Math.round((new Date(detail.timer.endsAt).getTime() - nowMs) / 1000)) : null;

  const tallyPanel = (big = false) => (
    <div className={`${panel} p-4`}>
      <h3 className="text-lg font-extrabold text-[color:var(--gw-ink)]">Workshop vote</h3>
      {!tally || tally.options.length === 0 ? (
        <p className="mt-2 text-sm text-[color:var(--gw-muted)]">No stickies to vote on yet. Dots appear only when a vote is recorded.</p>
      ) : (
        <>
          <p className="mt-1 text-sm text-[color:var(--gw-muted)]">{tally.totalVotes} voted of {Math.max(tally.participantCount, tally.totalVotes)} who can open this board</p>
          <div className="mt-3 space-y-3">
            {tally.options.map((o: any) => (
              <div key={o.elementId} className={o.elementId === winnerId ? 'rounded-lg border-2 p-2' : 'p-2'} style={o.elementId === winnerId ? { borderColor: TEAL, backgroundColor: 'rgba(14,124,102,0.08)' } : undefined}>
                <p className="flex items-baseline gap-2 text-sm">
                  <strong className="flex-1">{o.text}</strong>
                  <span className="font-mono font-bold">{o.votes}</span>
                  {o.elementId === winnerId && <span className="rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[color:var(--gw-on-teal)]" style={{ backgroundColor: TEAL }}>Winner</span>}
                  {detail.myVote === o.elementId && <span className={chip}>your dot</span>}
                </p>
                <div className="mt-1 h-2.5 rounded-full bg-[color:var(--gw-track)]" role="img" aria-label={`${o.text}: ${o.votes} votes`}>
                  <div className="h-2.5 rounded-full" style={{ width: tally.totalVotes ? `${(o.votes / tally.totalVotes) * 100}%` : '0%', backgroundColor: o.elementId === winnerId ? TEAL : 'var(--gw-boundary)' }} />
                </div>
                {big && (
                  <button type="button" disabled={busy || viewOnly} className={`${btnQuiet} mt-2`}
                    onClick={() => act('glass-vote', { id: selectedId, elementId: o.elementId }, selectedId)}>
                    Vote for {o.text}
                  </button>
                )}
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-[color:var(--gw-muted)]">{tally.basis}</p>
          {tally.tied?.length > 1 && <p className="mt-1 text-sm font-semibold text-[color:var(--gw-warn)]">Tied — no winner is claimed until the tally breaks.</p>}
        </>
      )}
    </div>
  );

  const versionsPanel = (
    <div className={`${panel} p-4`}>
      <h3 className="text-lg font-extrabold text-[color:var(--gw-ink)]">Versions</h3>
      {detail && (
        <>
          <p className="mt-2 flex items-center gap-2 text-sm"><span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: TEAL }} /> Now — current canvas{dirty ? ' (unsaved edits)' : ''}</p>
          {detail.versions.length === 0 && <p className="mt-2 text-sm text-[color:var(--gw-muted)]">No saved versions yet. The current canvas is not a version until you save one.</p>}
          {detail.versions.map((v: any) => (
            <p key={v.id} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <span className={chip}>{v.version}</span> <strong>{v.label}</strong>
              <span className="text-xs text-[color:var(--gw-muted)]">{String(v.createdAt).slice(0, 10)} · {v.elementCount} elements</span>
              {askRestore === v.id ? (
                <span role="group" aria-label={`Restore ${v.version}?`} className="ml-auto inline-flex flex-wrap items-center gap-1.5 rounded-lg bg-[color:var(--gw-glass-strong)] px-2 py-1 text-xs">
                  <span>Restore {v.version}? The current canvas is kept as Before restore.</span>
                  <button type="button" disabled={busy} className="min-h-9 rounded-md px-2.5 font-semibold text-[color:var(--gw-on-teal)]" style={{ backgroundColor: TEAL }}
                    onClick={() => { setAskRestore(null); act('glass-version-restore', { id: selectedId, versionId: v.id }, selectedId); }}>Restore</button>
                  <button type="button" autoFocus className="min-h-9 rounded-md px-2.5 font-medium" onClick={() => setAskRestore(null)}>Cancel</button>
                </span>
              ) : (
                <button type="button" disabled={busy || viewOnly || dirty} className={`${btnLink} ml-auto`} onClick={() => setAskRestore(v.id)}>
                  Restore {v.version}
                </button>
              )}
            </p>
          ))}
          {dirty && <p className="mt-1 text-xs text-[color:var(--gw-warn)]">Restore is held while edits are unsaved — save the board first so nothing on the glass is lost.</p>}
          <form className="mt-3" onSubmit={(e) => {
            e.preventDefault();
            act('glass-version-save', { id: selectedId, label: versionLabel || undefined }, selectedId)
              .then((r) => r && setVersionLabel(''));
          }}>
            <label className={labelCls} htmlFor="version-label">Version label</label>
            <input id="version-label" className={inputCls} disabled={viewOnly} value={versionLabel} onChange={(e) => setVersionLabel(e.target.value)} placeholder="e.g. Before vote" />
            <button type="submit" disabled={busy || dirty || viewOnly} className={`${btnQuiet} mt-2`}>Save version</button>
            {dirty && <p className="mt-1 text-xs text-[color:var(--gw-warn)]">Save the board first — a version keeps the saved canvas, not unsaved edits.</p>}
          </form>
        </>
      )}
    </div>
  );

  const commentsPanel = (
    <div className={`${panel} p-4`}>
      <h3 className="text-lg font-extrabold text-[color:var(--gw-ink)]">Comments <span className={chip}>{detail?.openComments ?? 0} open</span> <span className={chip}>{detail?.resolvedComments ?? 0} resolved</span></h3>
      {detail?.comments.length === 0 && <p className="mt-2 text-sm text-[color:var(--gw-muted)]">No comments yet.</p>}
      {detail?.comments.map((c: any) => (
        <div key={c.id} className="mt-2 border-b border-[color:var(--gw-track)] pb-2 text-sm">
          <p className={c.resolved ? 'text-[color:var(--gw-faint)] line-through' : ''}>{c.body}</p>
          <p className="mt-0.5 flex items-center gap-2 text-xs text-[color:var(--gw-muted)]">
            {String(c.createdAt).slice(0, 10)}{c.elementId ? ` · on ${draftEls.find((e) => e.id === c.elementId)?.text || 'an element'}` : ' · whole board'}
            <button type="button" disabled={busy || viewOnly} className={`${btnLink} ml-auto`}
              onClick={() => act('glass-comment-resolve', { id: selectedId, commentId: c.id, resolved: !c.resolved }, selectedId)}>
              {c.resolved ? 'Reopen' : 'Resolve'}
            </button>
          </p>
        </div>
      ))}
      <form className="mt-3 space-y-2" onSubmit={(e) => {
        e.preventDefault();
        act('glass-comment-add', { id: selectedId, body: commentForm.body, elementId: commentForm.elementId || undefined }, selectedId)
          .then((r) => r && setCommentForm({ body: '', elementId: '' }));
      }}>
        <span>
          <label className={labelCls} htmlFor="comment-body">Comment</label>
          <input id="comment-body" className={inputCls} disabled={viewOnly} value={commentForm.body} required
            onChange={(e) => setCommentForm({ ...commentForm, body: e.target.value })} placeholder="Check timing on this" />
        </span>
        <span>
          <label className={labelCls} htmlFor="comment-element">Pin to element</label>
          <select id="comment-element" aria-label="Pin comment to element" disabled={viewOnly} className={`${inputCls} min-h-11`} value={commentForm.elementId}
            onChange={(e) => setCommentForm({ ...commentForm, elementId: e.target.value })}>
            <option value="">Whole board</option>
            {draftEls.map((el) => <option key={el.id} value={el.id}>{el.text || `Legacy ${el.legacyKind || el.kind} (kept as-is)`}</option>)}
          </select>
        </span>
        <button type="submit" disabled={busy || viewOnly || !selectedId} className={btnQuiet}>Add comment</button>
        <p className="text-xs text-[color:var(--gw-muted)]">Comments notify nobody from here.</p>
      </form>
    </div>
  );

  const makeCardsForm = (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
      e.preventDefault();
      act('glass-make-cards', { id: selectedId, projectName }, selectedId);
    }}>
      <span className="min-w-[200px] flex-1">
        <label className={labelCls} htmlFor="project-name">Projects project for the card</label>
        <input id="project-name" className={inputCls} disabled={viewOnly} value={projectName} required
          onChange={(e) => setProjectName(e.target.value)} placeholder="e.g. Onboarding cards" />
      </span>
      <button type="submit" disabled={busy || viewOnly || !tally?.winner} className={btnMain} style={{ backgroundColor: TEAL }}>Make cards</button>
    </form>
  );

  return (
    <div className="gw relative min-h-full" style={glass}>
      <div className="relative mx-auto max-w-[1500px] px-3 pb-10 pt-3 sm:px-5">
        <nav aria-label="Whiteboard rooms" className="flex flex-wrap items-center gap-1.5">
          {allBoards.length > 0 && (
            <span className="mr-2">
              <label className="sr-only" htmlFor="board-picker">Board</label>
              <select id="board-picker" aria-label="Board" className="min-h-11 max-w-[240px] rounded-lg border border-[color:var(--gw-rule)] bg-[color:var(--gw-glass-strong)] px-2 py-1.5 text-base font-bold"
                value={selectedId} onChange={(e) => selectBoard(e.target.value, room === 'boards' ? 'canvas' : room)}>
                {allBoards.map((b: any) => <option key={b.id} value={b.id}>{b.title}</option>)}
              </select>
            </span>
          )}
          <span className="flex max-w-full overflow-x-auto no-scrollbar">
          {ROOMS.map((r) => (
            <button key={r.id} type="button" onClick={() => setRoom(r.id)}
              aria-current={room === r.id ? 'page' : undefined}
              className={`relative inline-flex shrink-0 items-center gap-2 whitespace-nowrap min-h-11 rounded-full px-4 py-2 text-base transition-colors ${room === r.id ? 'font-bold text-[color:var(--gw-teal-deep)]' : 'text-[color:var(--gw-muted)] hover:text-[color:var(--gw-ink)]'}`}>
              {/* A pane of teal glass slides to the chosen room. */}
              {room === r.id && (
                <motion.span layoutId="gw-room-pill" aria-hidden className="absolute inset-0 rounded-full bg-[color:var(--gw-teal-soft)]"
                  transition={{ type: 'spring', stiffness: 520, damping: 38 }} />
              )}
              <span className="relative">{r.label}</span>
            </button>
          ))}
          </span>
          <span className="ml-auto flex items-center gap-3 text-sm text-[color:var(--gw-muted)]">
            <span>{detail ? `${detail.presentCount} here` : '0 here'}</span>
            <button type="button" disabled={busy || !selectedId} className={btnQuiet}
              onClick={() => act('glass-presence', { id: selectedId }, selectedId)}>Ping presence</button>
          </span>
        </nav>

        {error && <p role="alert" className="mt-3 rounded-lg border border-[color:var(--gw-danger)] bg-[color:var(--gw-danger-soft)] px-3 py-2 text-sm font-medium text-[color:var(--gw-danger-ink)]">{error}</p>}
        {pendingSwitch && (
          <div role="alertdialog" aria-label="Unsaved edits" aria-describedby="glass-switch-text"
            className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-[color:color-mix(in_srgb,var(--gw-warn)_40%,transparent)] bg-[color:var(--gw-warn-soft)] px-3 py-2 text-sm">
            <span id="glass-switch-text" className="min-w-[220px] flex-1">This board has unsaved edits on the glass. Switching boards would discard them.</span>
            <button type="button" autoFocus className="min-h-10 rounded-lg border border-[color:var(--gw-ink-2)] bg-[color:var(--gw-glass-strong)] px-3 font-medium"
              onClick={() => { setPendingSwitch(null); setNotice('Kept your unsaved edits. Save board to store them.'); }}>Keep editing</button>
            <button type="button" className="min-h-10 rounded-lg px-3 font-semibold text-[color:var(--gw-danger)] underline-offset-2 hover:underline"
              onClick={() => { const next = pendingSwitch; void selectBoard(next.id, next.goRoom, true); }}>Discard edits</button>
          </div>
        )}
        {notice && !error && <p role="status" className="mt-3 rounded-lg border border-[color:color-mix(in_srgb,var(--gw-teal)_50%,transparent)] bg-[color:var(--gw-glass-strong)] px-3 py-2 text-sm font-medium text-[color:var(--gw-teal-deep)]">{notice}</p>}
        <p className="mt-3 text-sm font-medium text-[color:var(--gw-ink-2)]">{board.note}</p>
        <p className="mt-1 text-sm font-semibold">
          {agg.boards} boards · {agg.elements} elements · {agg.stickies} stickies · {agg.openComments} open comments · {agg.votes} recorded votes · {agg.sharedBoards} shared · {agg.trash} in trash
        </p>
        <p className="mt-0.5 text-xs text-[color:var(--gw-muted)]">
          {agg.basis} Shared: {agg.sharedElements ?? 0} elements · {agg.sharedVotes ?? 0} votes. Shared with you: {agg.sharedWithMeElements ?? 0} elements · {agg.sharedWithMeVotes ?? 0} votes.
        </p>
        {viewOnly && <p className="mt-2 rounded-lg border border-[color:var(--gw-warn)] bg-[color:var(--gw-warn-soft)] px-3 py-2 text-sm font-medium">This board is shared with you view-only — editing, voting and commenting need an edit grant from the owner.</p>}

        <AnimatePresence mode="wait" initial={false}>
        <motion.div key={room} initial={{ opacity: 0, scale: 0.995 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
        {room === 'canvas' && (
          <section aria-label="Canvas" className="mt-4">
            {!detail ? (
              <div className={`${panel} p-6`}>
                <h2 className="text-2xl font-extrabold">A clean glass wall</h2>
                <p className="mt-2 max-w-xl text-sm text-[color:var(--gw-muted)]">No boards yet — nothing is pre-written for you. Create a board, put stickies on the sketch side, convert the keepers to clean flow, then let the workshop vote. Dots appear only when a vote is recorded.</p>
                <button type="button" className={`${btnMain} mt-4`} style={{ backgroundColor: TEAL }} onClick={() => setRoom('boards')}>Create your first board</button>
              </div>
            ) : (
              <div className="grid min-w-0 gap-4 xl:grid-cols-[64px_minmax(0,1fr)_340px]">
                <div className={`${panel} order-2 flex min-w-0 flex-row flex-wrap items-start gap-1 p-2 xl:order-none xl:flex-col`} aria-label="Canvas tools">
                  {([['sticky', 'Sticky'], ['shape', 'Shape'], ['text', 'Text'], ['frame', 'Frame']] as const).map(([kind, label]) => (
                    <button key={kind} type="button" disabled={viewOnly} className="min-h-11 min-w-[64px] flex-1 rounded-lg px-1 py-2 text-xs font-semibold text-[color:var(--gw-ink-2)] hover:bg-[color:var(--gw-teal-soft)] disabled:opacity-50 xl:w-full xl:flex-none"
                      onClick={() => addElement(kind)}>
                      {label}
                    </button>
                  ))}
                  <button type="button" disabled={viewOnly} aria-pressed={penOn}
                    className={`min-h-11 min-w-[64px] flex-1 rounded-lg px-1 py-2 text-xs font-semibold disabled:opacity-50 xl:w-full xl:flex-none ${penOn ? 'bg-[color:var(--gw-teal)] text-[color:var(--gw-on-teal)]' : 'text-[color:var(--gw-ink-2)] hover:bg-[color:var(--gw-teal-soft)]'}`}
                    onClick={() => { setPenOn((v) => !v); setSelectedElId(''); }}>
                    Pen
                  </button>
                  {penOn && (
                    <span role="group" aria-label="Ink colour" className="flex flex-wrap justify-center gap-1 px-1 xl:w-full">
                      {Object.entries(INK_SWATCH).map(([name, hex]) => (
                        <button key={name} type="button" aria-label={`${name} ink`} aria-pressed={inkColor === name} onClick={() => setInkColor(name)}
                          className={`h-7 w-7 rounded-full border-2 ${inkColor === name ? 'border-[color:var(--gw-ink-2)] ring-2 ring-white' : 'border-[color:var(--gw-glass-edge)]'}`}
                          style={{ backgroundColor: hex }} />
                      ))}
                    </span>
                  )}
                  <span className="min-w-[84px] flex-1 px-1 pt-2 xl:w-full xl:flex-none">
                    <label className={labelCls} htmlFor="zoom">Zoom</label>
                    <select id="zoom" aria-label="Canvas zoom" className="min-h-11 w-full rounded-lg border border-[color:var(--gw-rule)] bg-[color:var(--gw-card)] px-0.5 py-1.5 text-xs"
                      value={String(zoom)} onChange={(e) => setZoom(Number(e.target.value))}>
                      <option value="0.5">50%</option><option value="0.75">75%</option>
                      <option value="1">100%</option><option value="1.25">125%</option>
                    </select>
                  </span>
                </div>

                <div className="order-1 min-w-0 xl:order-none">
                  <div className="flex flex-wrap items-end gap-2">
                    <span className="min-w-[220px] flex-1">
                      <label className={labelCls} htmlFor="board-title">Board title</label>
                      <input id="board-title" className={`${inputCls} text-lg font-bold`} disabled={viewOnly} value={draftTitle}
                        onChange={(e) => setDraftTitle(e.target.value)} />
                    </span>
                    <span className="min-w-[220px] flex-[2]">
                      <label className={labelCls} htmlFor="new-element-text">Words for the next element</label>
                      <input id="new-element-text" className={inputCls} disabled={viewOnly} value={newElText}
                        onChange={(e) => setNewElText(e.target.value)} placeholder="e.g. Guided first board — then tap Sticky" />
                    </span>
                  </div>
                  <p className="mt-2 text-sm">
                    {dirty
                      ? <span className="font-bold text-[color:var(--gw-warn)]">Unsaved edits. They save on their own in a few seconds, or press Save board.</span>
                      : <span className="text-[color:var(--gw-muted)]">All changes saved. Drag elements to move them.</span>}
                  </p>

                  <div className="mt-3 overflow-auto rounded-2xl border border-[color:var(--gw-glass-edge)] bg-[color:var(--gw-glass-soft)] shadow-inner" style={{ height: 640 * zoom + 24 }}>
                    <div className="relative" aria-label={penOn ? 'Glass canvas — pen is on, draw with a finger, pen or mouse' : 'Glass canvas'}
                      style={{ width: 1200, height: 640, transform: `scale(${zoom})`, transformOrigin: 'top left', touchAction: penOn ? 'none' : undefined, cursor: penOn ? 'crosshair' : undefined }}
                      onPointerDown={(e) => {
                        if (!penOn || viewOnly) return;
                        const r = e.currentTarget.getBoundingClientRect();
                        const pt: Pt = [(e.clientX - r.left) / zoom, (e.clientY - r.top) / zoom];
                        strokeRef.current = [pt];
                        setLiveStroke([pt]);
                        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not all pointers capture */ }
                      }}
                      onPointerMove={(e) => {
                        if (penOn && strokeRef.current) {
                          const r = e.currentTarget.getBoundingClientRect();
                          const pt: Pt = [(e.clientX - r.left) / zoom, (e.clientY - r.top) / zoom];
                          const last = strokeRef.current[strokeRef.current.length - 1];
                          if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) >= 2 && strokeRef.current.length < 2000) {
                            strokeRef.current = [...strokeRef.current, pt];
                            setLiveStroke(strokeRef.current);
                          }
                          return;
                        }
                        const drag = dragRef.current;
                        if (!drag) return;
                        updateEl(drag.id, {
                          x: Math.round(drag.startX + (e.clientX - drag.clientX) / zoom),
                          y: Math.round(drag.startY + (e.clientY - drag.clientY) / zoom),
                        });
                      }}
                      onPointerUp={() => {
                        dragRef.current = null;
                        const pts = strokeRef.current;
                        strokeRef.current = null;
                        setLiveStroke(null);
                        if (!pts || pts.length < 2) return;
                        const el = strokeElement(pts, inkColor, `ink_${Date.now().toString(36)}_${draftEls.length}`);
                        setDraftEls((els) => [...els, el]);
                        setNotice('Pen stroke on the board. It saves on its own in a few seconds.');
                      }}>
                      <div className="absolute bottom-0 top-0 border-l-2 border-dashed border-[color:var(--gw-boundary)]" style={{ left: 600 }} aria-hidden="true" />
                      <span className="absolute top-3 rounded-full border border-[color:var(--gw-rule)] bg-[color:var(--gw-glass-strong)] px-3 py-1 text-xs font-semibold text-[color:var(--gw-muted)]" style={{ left: 500 }}>Sketch → clean flow</span>
                      <span className="absolute left-4 top-2 font-serif text-lg italic text-[color:var(--gw-ink-2)]">Sketch</span>
                      <span className="absolute font-serif text-lg italic text-[color:var(--gw-ink-2)]" style={{ left: 640, top: 8 }}>Clean flow</span>
                      {draftEls.length === 0 && (
                        <p className="absolute left-6 top-24 max-w-sm text-sm text-[color:var(--gw-muted)]">Empty glass. Write words above, tap Sticky for the sketch side or Shape for clean flow. Nothing is pre-written for you.</p>
                      )}
                      {liveStroke && liveStroke.length > 1 && (
                        <svg className="pointer-events-none absolute inset-0" width="1200" height="640" aria-hidden="true">
                          <path d={inkPath(liveStroke)} fill="none" stroke={INK[inkColor]} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      )}
                      {draftEls.map((el) => {
                        if (el.kind === 'ink' && !el.legacy) {
                          const selected = el.id === selectedElId;
                          return (
                            <svg key={el.id} role="button" tabIndex={penOn ? -1 : 0} aria-label={`Pen stroke, ${el.color} ink`}
                              className={`absolute overflow-visible ${penOn ? 'pointer-events-none' : 'cursor-grab'}`}
                              style={{ left: el.x, top: el.y, width: el.w, height: el.h }} width={el.w} height={el.h}
                              onClick={() => setSelectedElId(el.id)}
                              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedElId(el.id); } }}
                              onPointerDown={(e) => {
                                if (viewOnly || penOn) return;
                                setSelectedElId(el.id);
                                dragRef.current = { id: el.id, clientX: e.clientX, clientY: e.clientY, startX: el.x, startY: el.y };
                              }}>
                              {selected && <rect x={0} y={0} width={el.w} height={el.h} rx={6} fill="none" stroke="var(--gw-ink-2)" strokeDasharray="4 3" />}
                              <path d={inkPath(el.points || [])} fill="none" stroke="transparent" strokeWidth={14} strokeLinecap="round" />
                              <path d={inkPath(el.points || [])} fill="none" stroke={INK[el.color] || INK.graphite} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          );
                        }
                        const isWinner = el.id === winnerId;
                        const isSelected = el.id === selectedElId;
                        const openPins = detail.comments.filter((c: any) => c.elementId === el.id && !c.resolved).length;
                        return (
                          <div key={el.id} role="button" tabIndex={0} aria-label={`Element ${el.text || `legacy ${el.legacyKind || el.kind} kept as-is`}`}
                            className="absolute cursor-grab select-none p-3 text-sm active:cursor-grabbing"
                            style={{
                              left: el.x, top: el.y, width: el.w, minHeight: el.h,
                              backgroundColor: el.kind === 'sticky' ? COLORS[el.color] || COLORS.yellow : 'var(--gw-el)',
                              // Stickies are paper: dark ink on them in both themes.
                              color: el.kind === 'sticky' ? '#17323a' : undefined,
                              border: isWinner ? `3px solid ${TEAL}` : isSelected ? '2px solid var(--gw-ink-2)' : el.lane === 'sketch' ? '1.5px dashed var(--gw-muted)' : '1px solid var(--gw-rule)',
                              borderRadius: el.kind === 'ellipse' ? '50%' : el.kind === 'sticky' ? 4 : 12,
                              transform: el.lane === 'sketch' && el.kind === 'sticky' ? 'rotate(-1.2deg)' : undefined,
                              boxShadow: 'var(--gw-el-shadow)',
                              fontFamily: el.lane === 'sketch' ? 'Georgia, serif' : undefined,
                              fontStyle: el.lane === 'sketch' ? 'italic' : undefined,
                            }}
                            onClick={() => setSelectedElId(el.id)}
                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedElId(el.id); } }}
                            onPointerDown={(e) => {
                              if (viewOnly || el.legacy) return;
                              setSelectedElId(el.id);
                              dragRef.current = { id: el.id, clientX: e.clientX, clientY: e.clientY, startX: el.x, startY: el.y };
                            }}>
                            <span className="block font-semibold leading-snug">{el.text || (el.legacy ? `Legacy ${el.legacyKind || el.kind}` : '')}</span>
                            <span className="mt-1 flex flex-wrap gap-1">
                              {el.legacy && <span className={chip}>kept as-is from old canvas</span>}
                              {isWinner && <span className="rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[color:var(--gw-on-teal)]" style={{ backgroundColor: TEAL }}>Winner · {tally.winner.votes}</span>}
                              {openPins > 0 && <span className={chip}>{openPins} open pin{openPins === 1 ? '' : 's'}</span>}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    <svg width="180" height="96" viewBox="0 0 1200 640" role="img" aria-label={`Minimap of ${draftEls.length} elements`} className="rounded-md border border-[color:var(--gw-rule)] bg-[color:var(--gw-glass)]">
                      <line x1="600" y1="0" x2="600" y2="640" stroke="var(--gw-boundary)" strokeDasharray="12 10" strokeWidth="4" />
                      {draftEls.map((el) => (
                        <rect key={el.id} x={Math.max(0, Math.min(1160, el.x))} y={Math.max(0, Math.min(600, el.y))}
                          width={Math.max(24, el.w)} height={Math.max(18, el.h)} rx="10"
                          fill={el.id === winnerId ? TEAL : el.legacy ? 'var(--gw-rule)' : el.lane === 'clean' ? 'var(--gw-boundary)' : 'var(--gw-mini-sticky)'} opacity="0.85" />
                      ))}
                    </svg>
                    <p className="text-xs text-[color:var(--gw-muted)]">Minimap: {draftEls.length} elements on a 1200×640 glass at {Math.round(zoom * 100)}% — positions are the saved coordinates, scaled for display only.</p>
                  </div>

                  {selectedEl && selectedEl.legacy && (
                    <div className={`${panel} mt-3 p-4`} aria-label="Element editor">
                      <h3 className="font-extrabold">Legacy element — kept as-is</h3>
                      <p className="mt-1 text-sm text-[color:var(--gw-muted)]">
                        This {selectedEl.legacyKind || selectedEl.kind} came from the old canvas{selectedEl.text ? `: "${selectedEl.text}"` : ' with no words'}.
                        The Glass Wall cannot edit it without losing its original geometry, so it is preserved untouched through every save, version and export. Rename and save the board freely around it.
                      </p>
                    </div>
                  )}
                  {selectedEl && !selectedEl.legacy && selectedEl.kind === 'ink' && (
                    <div className={`${panel} mt-3 flex flex-wrap items-end gap-3 p-4`} aria-label="Element editor">
                      <h3 className="basis-full font-extrabold">Pen stroke</h3>
                      <span>
                        <label className={labelCls} htmlFor="ink-color">Ink</label>
                        <select id="ink-color" aria-label="Ink colour of this stroke" disabled={viewOnly} className={`${inputCls} min-h-11`} value={selectedEl.color}
                          onChange={(e) => updateEl(selectedEl.id, { color: e.target.value })}>
                          {Object.keys(INK).map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>
                      </span>
                      <button type="button" disabled={viewOnly} className={btnQuiet} onClick={() => {
                        setDraftEls((els) => els.filter((e) => e.id !== selectedEl.id)); setSelectedElId('');
                      }}>Delete stroke</button>
                      <span className="self-center text-xs text-[color:var(--gw-muted)]">Drag the stroke to move it. Edits save on their own.</span>
                    </div>
                  )}
                  {selectedEl && !selectedEl.legacy && selectedEl.kind !== 'ink' && (
                    <div className={`${panel} mt-3 p-4`} aria-label="Element editor">
                      <h3 className="font-extrabold">Selected element</h3>
                      <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <span className="sm:col-span-2">
                          <label className={labelCls} htmlFor="el-text">Words</label>
                          <input id="el-text" className={inputCls} disabled={viewOnly} value={selectedEl.text} onChange={(e) => updateEl(selectedEl.id, { text: e.target.value })} />
                        </span>
                        <span>
                          <label className={labelCls} htmlFor="el-kind">Kind</label>
                          <select id="el-kind" aria-label="Element kind" disabled={viewOnly} className={`${inputCls} min-h-11`} value={selectedEl.kind} onChange={(e) => updateEl(selectedEl.id, { kind: e.target.value })}>
                            {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                          </select>
                        </span>
                        <span>
                          <label className={labelCls} htmlFor="el-lane">Lane</label>
                          <select id="el-lane" aria-label="Element lane" disabled={viewOnly} className={`${inputCls} min-h-11`} value={selectedEl.lane}
                            onChange={(e) => updateEl(selectedEl.id, { lane: e.target.value, x: e.target.value === 'clean' && selectedEl.x < 620 ? 660 : e.target.value === 'sketch' && selectedEl.x >= 620 ? 60 : selectedEl.x })}>
                            <option value="sketch">sketch</option><option value="clean">clean</option>
                          </select>
                        </span>
                        <span>
                          <label className={labelCls} htmlFor="el-color">Colour</label>
                          <select id="el-color" aria-label="Element colour" disabled={viewOnly} className={`${inputCls} min-h-11`} value={selectedEl.color} onChange={(e) => updateEl(selectedEl.id, { color: e.target.value })}>
                            {Object.keys(COLORS).map((c) => <option key={c} value={c}>{c}</option>)}
                          </select>
                        </span>
                        {(['x', 'y', 'w', 'h'] as const).map((field) => (
                          <span key={field}>
                            <label className={labelCls} htmlFor={`el-${field}`}>{field === 'w' ? 'Width' : field === 'h' ? 'Height' : field.toUpperCase()}</label>
                            <input id={`el-${field}`} type="number" disabled={viewOnly} className={inputCls} value={selectedEl[field]}
                              onChange={(e) => updateEl(selectedEl.id, { [field]: Number(e.target.value) })} />
                          </span>
                        ))}
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button type="button" disabled={viewOnly} className={btnQuiet} onClick={() => {
                          const copy = { ...selectedEl, id: `el_${Date.now().toString(36)}_copy`, x: selectedEl.x + 24, y: selectedEl.y + 24 };
                          setDraftEls((els) => [...els, copy]); setSelectedElId(copy.id);
                        }}>Duplicate element</button>
                        <button type="button" disabled={viewOnly} className={btnQuiet} onClick={() => {
                          setDraftEls((els) => els.filter((e) => e.id !== selectedEl.id)); setSelectedElId('');
                        }}>Delete element</button>
                        <span className="self-center text-xs text-[color:var(--gw-muted)]">Edits save on their own.</span>
                      </div>
                    </div>
                  )}

                  <div className={`${panel} mt-3 flex flex-wrap items-center gap-3 p-4`}>
                    <p className="min-w-[240px] flex-1 text-sm font-medium">
                      → {dirty ? 'Saving your edits. They save on their own a few seconds after you stop.'
                        : tally?.winner ? `Next: turn the winning idea into cards — "${tally.winner.text}" (${tally.winner.votes} of ${tally.totalVotes}).`
                        : tally?.totalVotes ? 'Next: break the tie in Workshop — no winner is claimed while votes are level.'
                        : 'Next: add stickies, save, then vote in Workshop. Dots appear only when a vote is recorded.'}
                    </p>
                    {dirty || !tally?.winner ? (
                      <button type="button" disabled={busy || !dirty || viewOnly} className={btnMain} style={{ backgroundColor: TEAL }} onClick={saveBoard}>Save board</button>
                    ) : makeCardsForm}
                  </div>
                </div>

                <div className="order-3 min-w-0 space-y-4 xl:order-none">
                  {tallyPanel(false)}
                  {versionsPanel}
                  {commentsPanel}
                </div>
              </div>
            )}
          </section>
        )}

        {room === 'boards' && (
          <section aria-label="Boards" className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className="space-y-4">
              <form className={`${panel} flex flex-wrap items-end gap-2 p-4`} onSubmit={async (e) => {
                e.preventDefault(); setBusy(true); setError('');
                try {
                  const r = await run('glass-search', { query: searchQuery });
                  setSearchResults(r.results || []); setNotice(r.note);
                } catch (err: any) { setError(String(err.message || err)); } finally { setBusy(false); }
              }}>
                <span className="min-w-[220px] flex-1">
                  <label className={labelCls} htmlFor="glass-search">Search boards and elements</label>
                  <input id="glass-search" className={inputCls} value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="guided, buddy, onboarding…" />
                </span>
                <button type="submit" disabled={busy || !searchQuery.trim()} className={btnQuiet}>Search</button>
                {searchResults && <button type="button" className={btnLink} onClick={() => setSearchResults(null)}>Clear search</button>}
              </form>
              {searchResults && (
                <div className={`${panel} p-4`}>
                  <h3 className="font-extrabold">Search — showing {searchResults.length} matches</h3>
                  {searchResults.map((r: any, i: number) => (
                    <p key={i} className="mt-2 text-sm">
                      <span className={chip}>{r.kind}</span>{' '}
                      <button type="button" className="font-semibold underline-offset-2 hover:underline" onClick={() => selectBoard(r.boardId)}>{r.text}</button>
                      <span className="text-[color:var(--gw-muted)]"> · {r.boardTitle} · matched in {r.matchedIn}</span>
                    </p>
                  ))}
                  {searchResults.length === 0 && <p className="mt-2 text-sm text-[color:var(--gw-muted)]">No matches on your boards, shared boards, or boards shared with you.</p>}
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                {allBoards.map((b: any) => (
                  <article key={b.id} className={`${panel} p-4`}>
                    <h3 className="text-lg font-extrabold">{b.title}</h3>
                    <p className="mt-1 flex flex-wrap gap-1">
                      <span className={chip}>{b.scope}</span>
                      <span className={chip}>{b.elementCount} elements</span>
                      <span className={chip}>{b.stickyCount} stickies</span>
                      <span className={chip}>{b.totalVotes} votes</span>
                      <span className={chip}>{b.openComments} open</span>
                    </p>
                    <p className="mt-2 text-xs text-[color:var(--gw-muted)]">Edited {String(b.updatedAt || '').slice(0, 10)} · sketch {b.sketchCount} · clean {b.cleanCount} · {b.versionCount} versions · {b.participantCount} can open</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" className={btnQuiet} onClick={() => selectBoard(b.id)}>Open board</button>
                      {b.scope === 'own' && <button type="button" disabled={busy} className={btnQuiet} onClick={() => act('glass-duplicate', { id: b.id }, selectedId)}>Duplicate</button>}
                    </div>
                  </article>
                ))}
                {allBoards.length === 0 && <p className={`${panel} p-4 text-sm text-[color:var(--gw-muted)]`}>No boards yet — create the first one. Nothing is pre-written for you.</p>}
              </div>
              {board.trash.length > 0 && (
                <div className={`${panel} p-4`}>
                  <h3 className="font-extrabold">Trash · {board.trash.length}</h3>
                  {board.trash.map((b: any) => (
                    <p key={b.id} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                      <strong>{b.title}</strong> <span className="text-xs text-[color:var(--gw-muted)]">{b.elementCount} elements · trashed {String(b.deletedAt || '').slice(0, 10)}</span>
                      <button type="button" disabled={busy} className={`${btnQuiet} ml-auto`} onClick={() => act('glass-restore', { id: b.id }, selectedId)}>Restore board</button>
                      {purgeId === b.id ? (
                        <>
                          <span className="text-xs">Delete “{b.title}” for good? This cannot be undone.</span>
                          <button type="button" disabled={busy} className={btnQuiet} onClick={() => { setPurgeId(''); void act('glass-purge', { id: b.id, confirmTitle: b.title }, selectedId); }}>Delete forever</button>
                          <button type="button" className={btnQuiet} onClick={() => setPurgeId('')}>Keep it</button>
                        </>
                      ) : (
                        <button type="button" disabled={busy} className={btnQuiet} aria-label={`Delete ${b.title} for good`} onClick={() => setPurgeId(b.id)}>Delete for good</button>
                      )}
                    </p>
                  ))}
                </div>
              )}
            </div>
            <div className="space-y-4">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act('glass-create', { title: createForm.title, templateId: createForm.templateId || undefined })
                  .then((r) => { if (r?.board?.id) { setCreateForm({ title: '', templateId: '' }); selectBoard(r.board.id); } });
              }}>
                <h3 className="text-lg font-extrabold">New board</h3>
                <label className={`${labelCls} mt-3`} htmlFor="new-board-title">Board title</label>
                <input id="new-board-title" className={inputCls} value={createForm.title} required
                  onChange={(e) => setCreateForm({ ...createForm, title: e.target.value })} placeholder="e.g. Onboarding ideas" />
                <label className={`${labelCls} mt-3`} htmlFor="new-board-template">Start from template</label>
                <select id="new-board-template" aria-label="Start from template" className={`${inputCls} min-h-11`} value={createForm.templateId}
                  onChange={(e) => setCreateForm({ ...createForm, templateId: e.target.value })}>
                  <option value="">Blank glass</option>
                  {board.templates.map((t: any) => <option key={t.id} value={t.id}>{t.name} ({t.elementCount} scaffold frames)</option>)}
                </select>
                <button type="submit" disabled={busy} className={`${btnMain} mt-3`} style={{ backgroundColor: TEAL }}>Create board</button>
                <p className="mt-2 text-xs text-[color:var(--gw-muted)]">Templates are scaffold labels only — no ideas are written for you.</p>
              </form>
              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Export / import</h3>
                <button type="button" disabled={busy || !selectedId} className={`${btnQuiet} mt-2`} onClick={download}>Download board export</button>
                <p className="mt-2 text-xs text-[color:var(--gw-muted)]">Provenance included; participant and voter identities excluded, votes as aggregates.</p>
                <label className={`${labelCls} mt-3`} htmlFor="glass-import">Import board JSON</label>
                <textarea id="glass-import" className={inputCls} rows={5} value={importText} onChange={(e) => setImportText(e.target.value)}
                  placeholder='[{"title":"Imported board","elements":[{"kind":"sticky","text":"Hello glass","x":0,"y":0,"w":180,"h":110}]}]' />
                <button type="button" disabled={busy || !importText.trim()} className={`${btnQuiet} mt-2`} onClick={doImport}>Import boards</button>
                <p className="mt-2 text-xs text-[color:var(--gw-muted)]">Duplicate titles dedupe; rejected rows are named. Imported boards carry no votes, comments or versions.</p>
              </div>
              {detail?.board?.scope === 'own' && (
                <form className={`${panel} p-4`} onSubmit={(e) => {
                  e.preventDefault();
                  act('glass-delete', { id: selectedId, confirmTitle: deleteConfirm }).then((r) => r && setDeleteConfirm(''));
                }}>
                  <h3 className="text-lg font-extrabold">Move board to trash</h3>
                  <p className="mt-1 text-sm text-[color:var(--gw-muted)]">Soft delete: elements, votes and versions restore whole. Shared copies are separate.</p>
                  <label className={`${labelCls} mt-3`} htmlFor="delete-confirm">Type exact board title</label>
                  <input id="delete-confirm" className={inputCls} value={deleteConfirm} onChange={(e) => setDeleteConfirm(e.target.value)} placeholder={detail.board.title} />
                  <button type="submit" disabled={busy || deleteConfirm !== detail.board.title} className={`${btnQuiet} mt-2`}>Move to trash</button>
                </form>
              )}
            </div>
          </section>
        )}

        {room === 'workshop' && (
          <section aria-label="Workshop" className="mt-4 grid gap-4 lg:grid-cols-2">
            {detail ? (
              <>
                {tallyPanel(true)}
                <div className="space-y-4">
                  <div className={`${panel} p-4`}>
                    <h3 className="text-lg font-extrabold">Winner into Projects cards</h3>
                    <p className="mt-1 text-sm text-[color:var(--gw-muted)]">
                      {tally?.winner ? `"${tally.winner.text}" leads with ${tally.winner.votes} of ${tally.totalVotes} recorded votes. Making cards creates the named project if needed and one task with board provenance; sending again dedupes.`
                        : 'Cards follow a unique winner. Tie or no votes means no card and no invented winner.'}
                    </p>
                    <div className="mt-3">{makeCardsForm}</div>
                    {detail.cardsReceipts.map((r: any) => (
                      <p key={r.elementId} className="mt-2 text-sm"><span className={chip}>{r.task.ref}</span> {r.text} → {r.project.name}</p>
                    ))}
                  </div>
                  <form className={`${panel} p-4`} onSubmit={(e) => {
                    e.preventDefault();
                    act('glass-timer-start', { id: selectedId, minutes: Number(timerForm.minutes), label: timerForm.label }, selectedId);
                  }}>
                    <h3 className="text-lg font-extrabold">Workshop timer</h3>
                    {detail.timer ? (
                      <p className="mt-2 text-sm"><strong>{detail.timer.label}</strong> — {timerRemaining !== null ? `${Math.floor(timerRemaining / 60)}:${String(timerRemaining % 60).padStart(2, '0')}` : ''} left, derived from the server end time {String(detail.timer.endsAt).slice(11, 16)} UTC.</p>
                    ) : <p className="mt-2 text-sm text-[color:var(--gw-muted)]">No timer running.</p>}
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <span>
                        <label className={labelCls} htmlFor="timer-minutes">Minutes</label>
                        <input id="timer-minutes" type="number" min={1} max={240} disabled={viewOnly} className={inputCls} value={timerForm.minutes}
                          onChange={(e) => setTimerForm({ ...timerForm, minutes: e.target.value })} />
                      </span>
                      <span>
                        <label className={labelCls} htmlFor="timer-label">Timer label</label>
                        <input id="timer-label" className={inputCls} disabled={viewOnly} value={timerForm.label}
                          onChange={(e) => setTimerForm({ ...timerForm, label: e.target.value })} />
                      </span>
                    </div>
                    <div className="mt-3 flex gap-2">
                      <button type="submit" disabled={busy || viewOnly} className={btnQuiet}>Start timer</button>
                      <button type="button" disabled={busy || viewOnly || !detail.timer} className={btnQuiet}
                        onClick={() => act('glass-timer-stop', { id: selectedId }, selectedId)}>Stop timer</button>
                    </div>
                  </form>
                  <div className={`${panel} p-4`}>
                    <h3 className="text-lg font-extrabold">Group stickies</h3>
                    <p className="mt-1 text-sm text-[color:var(--gw-muted)]">Deterministic shared-word grouping on this server — not AI, and nothing moves until you edit and save. Summary is a draft quoting your stickies and recorded votes.</p>
                    <button type="button" disabled={busy} className={`${btnQuiet} mt-2`} onClick={async () => {
                      setBusy(true); setError('');
                      try { const r = await run('glass-cluster', { id: selectedId }); setCluster(r); setNotice(r.note); }
                      catch (err: any) { setError(String(err.message || err)); } finally { setBusy(false); }
                    }}>Group by shared words</button>
                    {cluster && (
                      <div className="mt-3 space-y-2 text-sm">
                        {cluster.groups.map((g: any, i: number) => (
                          <p key={i}><span className={chip}>{g.sharedWords.join(' · ') || 'no shared words'}</span> {g.members.map((m: any) => `"${m.text}"`).join(', ')}</p>
                        ))}
                        <p className="rounded-lg border border-[color:var(--gw-rule)] bg-[color:var(--gw-glass-strong)] p-3"><strong>Summary — draft, check before using:</strong> {cluster.summaryDraft}</p>
                        <button type="button" disabled={viewOnly} className={btnQuiet} onClick={() => {
                          if (cluster.summaryDraft.length > 500) { setError('That summary draft is over 500 characters — it was not truncated or placed. Shorten the board stickies first.'); return; }
                          const el = { id: `el_${Date.now().toString(36)}_summary`, kind: 'text', lane: 'clean', text: cluster.summaryDraft, x: 660, y: 420, w: 300, h: 140, color: 'white' };
                          setDraftEls((els) => [...els, el]); setSelectedElId(el.id); setRoom('canvas');
                          setNotice('Summary draft placed on the board. It saves on its own in a few seconds.');
                        }}>Add summary draft to board</button>
                      </div>
                    )}
                  </div>
                  <form className={`${panel} p-4`} onSubmit={(e) => {
                    e.preventDefault();
                    act('glass-calendar', { id: selectedId, date: calendarForm.date, time: calendarForm.time || undefined, tzOffsetMinutes: new Date().getTimezoneOffset(), title: calendarForm.title || undefined }, selectedId);
                  }}>
                    <h3 className="text-lg font-extrabold">Session in Calendar</h3>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <span>
                        <label className={labelCls} htmlFor="calendar-date">Session date</label>
                        <input id="calendar-date" type="date" required disabled={viewOnly} className={inputCls} value={calendarForm.date}
                          onChange={(e) => setCalendarForm({ ...calendarForm, date: e.target.value })} />
                      </span>
                      <span>
                        <label className={labelCls} htmlFor="calendar-time">Session time (your local time)</label>
                        <input id="calendar-time" type="time" disabled={viewOnly} className={inputCls} value={calendarForm.time}
                          onChange={(e) => setCalendarForm({ ...calendarForm, time: e.target.value })} />
                      </span>
                      <span>
                        <label className={labelCls} htmlFor="calendar-title">Session title</label>
                        <input id="calendar-title" className={inputCls} disabled={viewOnly} value={calendarForm.title}
                          onChange={(e) => setCalendarForm({ ...calendarForm, title: e.target.value })} placeholder={`Workshop: ${detail.board.title}`} />
                      </span>
                    </div>
                    <button type="submit" disabled={busy || viewOnly} className={`${btnQuiet} mt-3`}>Add session to Calendar</button>
                    <p className="mt-2 text-xs text-[color:var(--gw-muted)]">Server-confirmed at your local time and deduped by date + time + title. No push reminder is claimed.</p>
                  </form>
                </div>
              </>
            ) : <p className={`${panel} p-4 text-sm text-[color:var(--gw-muted)]`}>Create or open a board first — the workshop votes on its stickies.</p>}
          </section>
        )}

        {room === 'shared' && (
          <section aria-label="Shared" className="mt-4 grid gap-4 lg:grid-cols-2">
            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Who can open this board</h3>
                {detail ? (
                  <>
                    <p className="mt-2 text-sm"><strong>{detail.board.participantCount}</strong> people can open {detail.board.scope === 'own' ? 'the shared copy once promoted; the private original is yours alone until then' : 'this board'}, including the owner. <strong>{detail.presentCount} here</strong> by real pings in the last 30 seconds.</p>
                    <p className="mt-1 text-xs text-[color:var(--gw-muted)]">Aggregates only — no per-person wall. Presence cursors are not drawn from invented positions.</p>
                    <button type="button" disabled={busy} className={`${btnQuiet} mt-3`} onClick={() => act('glass-presence', { id: selectedId }, selectedId)}>Ping presence</button>
                  </>
                ) : <p className="mt-2 text-sm text-[color:var(--gw-muted)]">Open a board first.</p>}
              </div>
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                const userIds = shareIds.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
                act('glass-share', { id: selectedId, userIds }, selectedId).then((r) => r && setShareIds(''));
              }}>
                <h3 className="text-lg font-extrabold">Share a copy for editing</h3>
                <p className="mt-1 text-sm text-[color:var(--gw-muted)]">Named participants must be real accounts (user id or username) — invented names are refused with nobody added. Real participants are added immediately and can open and edit the shared copy — a real grant, not a link. Nobody is notified from here. Your private original stays yours; re-sharing adds people only and never overwrites shared edits.</p>
                <label className={`${labelCls} mt-3`} htmlFor="share-ids">Participant user ids or usernames, one per line</label>
                <textarea id="share-ids" className={inputCls} rows={3} value={shareIds} onChange={(e) => setShareIds(e.target.value)} placeholder="teammate-username" />
                <button type="submit" disabled={busy || !selectedId || detail?.board?.scope !== 'own'} className={`${btnMain} mt-3`} style={{ backgroundColor: TEAL }}>Share board</button>
                {detail && detail.board.scope !== 'own' && <p className="mt-2 text-xs text-[color:var(--gw-muted)]">Only the owner promotes a private board. This board is {detail.board.scope}.</p>}
              </form>
              {detail?.grants && (
                <div className={`${panel} p-4`}>
                  <h3 className="text-lg font-extrabold">Named grants on the private board</h3>
                  {detail.grants.length === 0 && <p className="mt-2 text-sm text-[color:var(--gw-muted)]">No named grants. View grants are read-only and refused at every write; edit grants can save.</p>}
                  {detail.grants.map((g: any) => (
                    <p key={g.granteeId} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                      <strong>{g.username || g.granteeId}</strong> <span className={chip}>{g.level}</span>
                      <button type="button" disabled={busy} className={`${btnLink} ml-auto`}
                        onClick={() => act('board-revoke', { boardId: selectedId, granteeId: g.granteeId }, selectedId)}>Revoke</button>
                    </p>
                  ))}
                  <form className="mt-3 grid gap-3 sm:grid-cols-[1fr_140px_auto] sm:items-end" onSubmit={(e) => {
                    e.preventDefault();
                    act('board-grant', { boardId: selectedId, granteeId: grantForm.granteeId, level: grantForm.level }, selectedId)
                      .then((r) => r && setGrantForm({ granteeId: '', level: 'view' }));
                  }}>
                    <span>
                      <label className={labelCls} htmlFor="grant-id">Grantee user id or username</label>
                      <input id="grant-id" className={inputCls} value={grantForm.granteeId} required onChange={(e) => setGrantForm({ ...grantForm, granteeId: e.target.value })} />
                    </span>
                    <span>
                      <label className={labelCls} htmlFor="grant-level">Level</label>
                      <select id="grant-level" aria-label="Grant level" className={`${inputCls} min-h-11`} value={grantForm.level} onChange={(e) => setGrantForm({ ...grantForm, level: e.target.value })}>
                        <option value="view">view</option><option value="edit">edit</option>
                      </select>
                    </span>
                    <button type="submit" disabled={busy} className={btnQuiet}>Grant access</button>
                  </form>
                </div>
              )}
            </div>
            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Shared boards · {board.sharedBoards.length}</h3>
                {board.sharedBoards.map((b: any) => (
                  <p key={b.id} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                    <strong>{b.title}</strong> <span className={chip}>{b.scope}</span>
                    <span className="text-xs text-[color:var(--gw-muted)]">{b.participantCount} can open · {b.elementCount} elements · {b.totalVotes} votes</span>
                    <button type="button" className={`${btnQuiet} ml-auto`} onClick={() => selectBoard(b.id)}>Open</button>
                  </p>
                ))}
                {board.sharedBoards.length === 0 && <p className="mt-2 text-sm text-[color:var(--gw-muted)]">No shared copies yet.</p>}
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Shared with me · {board.sharedWithMe.length}</h3>
                {board.sharedWithMe.map((b: any) => (
                  <p key={b.id} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                    <strong>{b.title}</strong> <span className={chip}>{b.level}</span>
                    <span className="text-xs text-[color:var(--gw-muted)]">{b.elementCount} elements</span>
                    <button type="button" className={`${btnQuiet} ml-auto`} onClick={() => selectBoard(b.id)}>Open</button>
                  </p>
                ))}
                {board.sharedWithMe.length === 0 && <p className="mt-2 text-sm text-[color:var(--gw-muted)]">No named grants to you. Knowing a board id is not membership.</p>}
              </div>
              {commentsPanel}
            </div>
          </section>
        )}

        {room === 'tools' && <WhiteboardTools boardId={selectedId || undefined} />}
        {room === 'templates' && (
          <section aria-label="Templates" className="mt-4">
            <div className={`${panel} flex flex-wrap items-end gap-2 p-4`}>
              <span className="min-w-[240px] flex-1">
                <label className={labelCls} htmlFor="template-board-title">New board title</label>
                <input id="template-board-title" className={inputCls} value={templateTitle} onChange={(e) => setTemplateTitle(e.target.value)} placeholder="e.g. Sprint retro — week 12" />
              </span>
              <p className="text-sm text-[color:var(--gw-muted)]">Templates are scaffold frames with labels only — no ideas, votes or counts are written for you.</p>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {board.templates.map((t: any) => (
                <article key={t.id} className={`${panel} p-4`}>
                  <h3 className="text-lg font-extrabold">{t.name}</h3>
                  <p className="mt-1 text-sm text-[color:var(--gw-muted)]">{t.elementCount} scaffold frames: {t.labels.join(' · ')}</p>
                  <div className="mt-3 flex min-h-[72px] flex-wrap gap-1.5" aria-hidden="true">
                    {t.labels.map((label: string) => (
                      <span key={label} className="rounded-md border border-dashed border-[color:var(--gw-boundary)] bg-[color:var(--gw-glass)] px-2 py-3 text-xs font-semibold text-[color:var(--gw-muted)]">{label}</span>
                    ))}
                  </div>
                  <button type="button" disabled={busy || !templateTitle.trim()} className={`${btnQuiet} mt-3`} onClick={() => {
                    act('glass-create', { title: templateTitle, templateId: t.id })
                      .then((r) => { if (r?.board?.id) { setTemplateTitle(''); selectBoard(r.board.id); } });
                  }}>Use {t.name}</button>
                </article>
              ))}
            </div>
          </section>
        )}
        </motion.div>
        </AnimatePresence>

        <footer className="mt-8 border-t border-[color:var(--gw-rule)] pt-3 text-xs text-[color:var(--gw-ink-2)]">
          <p>
            Elsewhere: <Link className="underline" href="/lenses/projects">Cards in Projects</Link> (winner transfer in Workshop, deduped) ·{' '}
            <Link className="underline" href="/lenses/docs">Write-up in Docs</Link> (link only — nothing is copied automatically) ·{' '}
            <Link className="underline" href="/lenses/calendar">Session in Calendar</Link> (Workshop, server-confirmed and deduped) · Export to your computer (Boards).
          </p>
          <p className="mt-1">Grouping on this wall matches shared words. Drawing together live, summaries and frames are in Toolkit.</p>
        </footer>
      </div>
    </div>
  );
}
