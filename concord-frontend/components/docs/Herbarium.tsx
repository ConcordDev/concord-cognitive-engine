'use client';

/**
 * Docs — The Herbarium (approved look 2026-12-22). Archival white /
 * cabinet grey, petrol sole primary action. Signature: a version slip
 * pastes only on a server-confirmed snapshot; a loan tag appears only
 * from real share state. Edits save on their own after a short pause. Share
 * links are read-only even when the recorded role says edit; invites
 * are a list that grants and notifies nothing. The earlier tools are
 * in the Library room (DocsTools.tsx).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import { DocsTools } from './DocsTools';
import './herbarium.css';

type Room = 'spaces' | 'pages' | 'databases' | 'captures' | 'shared' | 'tools';
const ROOMS: { id: Room; label: string }[] = [
  { id: 'spaces', label: 'Spaces' }, { id: 'pages', label: 'Pages' },
  { id: 'databases', label: 'Databases' }, { id: 'captures', label: 'Captures' },
  { id: 'shared', label: 'Shared' },
  { id: 'tools', label: 'Library' },
];
// Petrol, the one primary colour, from the Herbarium tokens (herbarium.css).
const PETROL = 'var(--hb-accent)';
const BLOCK_TYPES = ['paragraph', 'heading1', 'heading2', 'heading3', 'bulleted_list', 'numbered_list', 'todo', 'code', 'quote', 'callout', 'divider', 'toggle', 'table', 'embed'];
export const BLOCK_WORDS: Record<string, string> = {
  paragraph: 'Text', heading1: 'Heading 1', heading2: 'Heading 2', heading3: 'Heading 3', bulleted_list: 'Bulleted list',
  numbered_list: 'Numbered list', todo: 'To-do', code: 'Code', quote: 'Quote', callout: 'Callout', divider: 'Divider',
  toggle: 'Toggle', table: 'Table', embed: 'Embed',
};

// Every call is an inlineError spec — refusals render in words on the
// page, the shell never toasts a raw error code.
function herbWords(raw: unknown): string {
  const msg = String(raw || '');
  if (/STATE unavailable/i.test(msg)) return 'The Docs store is unavailable right now — nothing was changed. Try again in a moment.';
  if (/^[a-z][a-z0-9_]+$/.test(msg.trim())) return 'That did not save. Nothing was changed.';
  return msg || 'That did not save. Nothing was changed.';
}
async function run(name: string, params: Record<string, unknown> = {}) {
  const r: any = await lensRun({ domain: 'docs', action: name, input: params, inlineError: true });
  const data = r?.data ?? r;
  if (data?.ok === false) throw new Error(herbWords(data.error));
  return data?.result ?? data;
}

const cabinet: React.CSSProperties = {
  backgroundColor: 'var(--hb-cabinet)',
  backgroundImage: 'repeating-linear-gradient(0deg, transparent 0 31px, var(--hb-cabinet-line) 31px 32px)',
};
const panel = 'rounded-md border border-[color:var(--hb-rule)] bg-[color:var(--hb-sheet)] shadow-[var(--hb-shadow)]';
const inputCls = 'w-full rounded border border-[color:var(--hb-rule-strong)] bg-[color:var(--hb-card)] px-2.5 py-2 text-sm text-[color:var(--hb-ink)] placeholder:text-[color:var(--hb-faint)] focus:outline-none focus:ring-2 focus:ring-[color:color-mix(in_srgb,var(--hb-accent)_35%,transparent)]';
const labelCls = 'block text-[11px] font-bold uppercase tracking-[0.13em] text-[color:var(--hb-muted)]';
const btnMain = 'min-h-11 rounded px-4 py-2 text-sm font-bold text-[color:var(--hb-on-accent)] disabled:opacity-50';
const btnQuiet = 'min-h-10 rounded border border-[color:var(--hb-ink)] bg-[color:var(--hb-sheet)] px-3 py-1.5 text-sm font-medium text-[color:var(--hb-ink)] hover:bg-[color:var(--hb-cabinet)] disabled:opacity-50';
const btnLink = 'inline-flex min-h-10 items-center px-1 text-xs font-medium text-[color:var(--hb-muted)] underline-offset-2 hover:underline disabled:opacity-50';
const chip = 'rounded-sm border border-[color:var(--hb-rule)] bg-[color:var(--hb-cabinet)] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[color:var(--hb-muted)]';

/** A delete that asks in place; only the second press deletes. */
function ConfirmDelete({ label, question, busy, onConfirm }: { label: string; question: string; busy?: boolean; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" disabled={busy} className={btnLink} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <span role="group" aria-label={question} className="inline-flex flex-wrap items-center gap-1.5 rounded bg-[color:var(--hb-danger-soft)] px-2 py-1 text-xs text-[color:var(--hb-danger-ink)]">
      <span>{question}</span>
      <button type="button" disabled={busy} onClick={() => { setAsking(false); onConfirm(); }}
        className="min-h-9 rounded bg-[color:var(--hb-danger)] px-2.5 font-semibold text-[color:var(--hb-sheet)] disabled:opacity-50">Delete</button>
      <button type="button" autoFocus onClick={() => setAsking(false)} className="min-h-9 rounded px-2.5 font-medium text-[color:var(--hb-ink)]">Keep</button>
    </span>
  );
}

export default function Herbarium() {
  const [room, setRoom] = useState<Room>('pages');
  const [board, setBoard] = useState<any>(null);
  const [detail, setDetail] = useState<any>(null);
  const [selectedPageId, setSelectedPageId] = useState('');
  const [selectedDbId, setSelectedDbId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[] | null>(null);

  const [draftTitle, setDraftTitle] = useState('');
  const [draftBlocks, setDraftBlocks] = useState<any[]>([]);
  const [newBlockType, setNewBlockType] = useState('paragraph');
  const [spaceForm, setSpaceForm] = useState({ name: '', description: '' });
  const [pageForm, setPageForm] = useState({ title: '', spaceId: '', parentId: '', templateId: '' });
  const [versionLabel, setVersionLabel] = useState('');
  const [commentForm, setCommentForm] = useState({ text: '', blockId: '', suggestedText: '' });
  const [dbForm, setDbForm] = useState({ name: '', columns: 'Specimen | text\nStatus | select | Catalogued, Pressed, Collected\nCount | number\nPressed | checkbox\nDate | date' });
  const [columnForm, setColumnForm] = useState({ name: '', type: 'text', options: '' });
  const [rowCells, setRowCells] = useState<Record<string, any>>({});
  const [editRowId, setEditRowId] = useState('');
  const [captureForm, setCaptureForm] = useState({ kind: 'note', title: '', body: '', url: '' });
  const [capturePage, setCapturePage] = useState<Record<string, string>>({});
  const [shareForm, setShareForm] = useState({ pageId: '', visibility: 'private', role: 'view' });
  const [inviteForm, setInviteForm] = useState({ invitee: '', role: 'view' });
  const [calendarForm, setCalendarForm] = useState({ date: '', title: 'Docs page review' });
  const [importText, setImportText] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [dbDeleteConfirm, setDbDeleteConfirm] = useState('');
  const [assignForm, setAssignForm] = useState({ pageId: '', spaceId: '' });

  const loadDetail = useCallback(async (pageId: string, preserveDraft = false) => {
    if (!pageId) { setDetail(null); return null; }
    const d = await run('herb-page', { id: pageId });
    setDetail(d);
    // AUDIT-1 P1: a reload after an unrelated action must not silently
    // overwrite unsaved edits. Only an explicit save, a confirmed
    // discard, or opening another page resets the draft.
    if (!preserveDraft) {
      setDraftTitle(d.page.title);
      setDraftBlocks(JSON.parse(JSON.stringify(d.page.blocks || [])));
    }
    setShareForm((prev) => ({ ...prev, pageId, visibility: d.share.visibility, role: d.share.role }));
    return d;
  }, []);

  const load = useCallback(async (keepPageId?: string, preserveDraft = false) => {
    const raw = await run('herb-board', {});
    const b = {
      spaces: [], pages: [], databases: [], captures: [], templates: [],
      aggregate: null, note: '', ...(raw || {}),
    };
    setBoard(b);
    const pageId = keepPageId && b.pages.some((p: any) => p.id === keepPageId)
      ? keepPageId
      : (selectedPageId && b.pages.some((p: any) => p.id === selectedPageId) ? selectedPageId : b.pages[0]?.id || '');
    setSelectedPageId(pageId);
    if (!selectedDbId && b.databases[0]) setSelectedDbId(b.databases[0].id);
    if (pageId) await loadDetail(pageId, preserveDraft && pageId === selectedPageId);
    else setDetail(null);
    return b;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadDetail, selectedPageId, selectedDbId]);

  useEffect(() => {
    load().catch((e) => setError(String(e.message || e))).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dirty = useMemo(() => {
    if (!detail) return false;
    return draftTitle !== detail.page.title
      || JSON.stringify(draftBlocks) !== JSON.stringify(detail.page.blocks || []);
  }, [detail, draftTitle, draftBlocks]);

  // Browser reload/close while dirty gets the same guard as in-app
  // transitions — unsaved wording is never dropped silently.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // Autosave: three quiet seconds after the last edit, the open page saves
  // itself. The draft stays as typed; only the saved record is refreshed.
  const openPage = useRef(selectedPageId);
  openPage.current = selectedPageId;
  const [autoSaved, setAutoSaved] = useState(false);
  useEffect(() => {
    if (!dirty || busy || !selectedPageId || !draftTitle.trim()) return;
    const id = selectedPageId, title = draftTitle, blocks = draftBlocks;
    const t = setTimeout(() => {
      void (async () => {
        try {
          await run('herb-page-save', { id, title, blocks });
          if (openPage.current === id) await loadDetail(id, true);
          setAutoSaved(true);
        } catch (e: any) { setError(`Autosave did not go through. Press Save page to try again. ${String(e.message || e)}`); }
      })();
    }, 3000);
    return () => clearTimeout(t);
  }, [dirty, busy, selectedPageId, draftTitle, draftBlocks, loadDetail]);
  useEffect(() => { if (dirty) setAutoSaved(false); }, [dirty]);

  // Unsaved wording is never dropped silently. Instead of a browser dialog,
  // the page asks in place: keep editing (the default), or discard and go on.
  const [sentTodos, setSentTodos] = useState<Record<string, boolean>>({});
  const [pendingDiscard, setPendingDiscard] = useState<{ what: string; proceed: () => void } | null>(null);
  const confirmDiscard = useCallback((what: string, proceed: () => void) => {
    if (!dirty) return true;
    setPendingDiscard({ what, proceed });
    return false;
  }, [dirty]);

  const act = useCallback(async (name: string, params: Record<string, unknown> = {}, keepPageId?: string, discardOk = false): Promise<any> => {
    // Actions that rewrite the open page's saved wording (restore,
    // accept, filing a capture into it, deleting it) act on the saved
    // record, not the draft — while dirty they need an explicit
    // discard. Every other action reloads around the draft, keeping it.
    const wordingChange = name === 'herb-version-restore' || name === 'herb-suggestion-accept'
      || (name === 'herb-capture-file' && params.pageId === selectedPageId)
      || (name === 'herb-page-delete' && params.id === selectedPageId);
    if (dirty && !discardOk && name !== 'herb-page-save' && wordingChange
        && !confirmDiscard('Running this action', () => { void act(name, params, keepPageId, true); })) {
      return null;
    }
    setBusy(true); setError('');
    try {
      const r = await run(name, params);
      if (dirty && name !== 'herb-page-save' && !wordingChange) {
        await load(selectedPageId, true);
      } else {
        await load(keepPageId || selectedPageId);
      }
      setNotice(typeof r?.note === 'string' ? r.note : 'Saved — recorded on the server.');
      return r;
    } catch (e: any) {
      setError(String(e.message || e));
      return null;
    } finally { setBusy(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, selectedPageId, dirty, confirmDiscard]);

  const selectedDb = useMemo(
    () => (board?.databases || []).find((d: any) => d.id === selectedDbId) || board?.databases?.[0] || null,
    [board, selectedDbId],
  );

  if (loading) return <div className="hb min-h-full p-6 text-sm" style={cabinet} role="status">Opening the herbarium cabinet…</div>;
  if (!board) return (
    <div className="hb min-h-full p-6 text-sm" style={cabinet}>
      <p role="alert">{error || 'The herbarium could not load.'}</p>
      <button type="button" className={`${btnMain} mt-3`} style={{ backgroundColor: PETROL }}
        onClick={() => { setLoading(true); load().catch((e) => setError(String(e.message || e))).finally(() => setLoading(false)); }}>
        Retry
      </button>
    </div>
  );

  const agg = board.aggregate;
  const inbox = board.captures.filter((c: any) => c.status === 'inbox');
  const filed = board.captures.filter((c: any) => c.status === 'filed');
  const nextStep = agg.pages === 0
    ? 'Next: create your first page — form-first, no silent Untitled pages.'
    : dirty
      ? 'Saving your edits. They save on their own a few seconds after you stop typing.'
      : inbox.length > 0
        ? `Next: file ${inbox.length} capture${inbox.length === 1 ? '' : 's'} from the inbox into a page.`
        : agg.openTodos > 0
          ? `Next: ${agg.openTodos} open checklist item${agg.openTodos === 1 ? '' : 's'} across your pages.`
          : 'Cabinet in order. Save a version slip when wording should be kept.';

  // A template makes a page this board has not listed yet, so reload with it open.
  const openFromTools = (pageId: string) => {
    const go = () => { setRoom('pages'); load(pageId).catch((e) => setError(String(e.message || e))); };
    if (confirmDiscard('Opening another page', go)) go();
  };

  const selectPage = async (pageId: string, discardOk = false): Promise<boolean> => {
    if (!discardOk && pageId !== selectedPageId && !confirmDiscard('Opening another page', () => { void selectPage(pageId, true); })) {
      return false;
    }
    setSelectedPageId(pageId);
    setRoom('pages');
    try { await loadDetail(pageId); } catch (e: any) { setError(String(e.message || e)); }
    return true;
  };
  // Hand-off: an open checklist item becomes a real to-do in the writer's own
  // Productivity list. Said only after the server confirms; the page is unchanged.
  const sendTodo = async (blockId: string, text: string) => {
    setError('');
    const r: any = await lensRun({
      domain: 'productivity', action: 'task-add', inlineError: true,
      input: { content: text.slice(0, 500), labels: ['from-docs'] },
    });
    const data = r?.data ?? r;
    if (!data?.ok) { setError('Could not send that to Productivity. The page is unchanged.'); return; }
    setSentTodos((m) => ({ ...m, [blockId]: true }));
    setNotice(`Sent to Productivity: “${text.slice(0, 80)}”. The checklist item stays on this page.`);
  };
  const savePage = () => act('herb-page-save', { id: selectedPageId, title: draftTitle, blocks: draftBlocks }, selectedPageId);
  const doSearch = async () => {
    setBusy(true); setError('');
    try {
      const r = await run('herb-search', { query: searchQuery });
      setSearchResults(r.results || []);
      setNotice(r.note || `${r.count} matches.`);
    } catch (e: any) { setError(String(e.message || e)); } finally { setBusy(false); }
  };
  const download = async () => {
    const r = await act('herb-export', {});
    if (!r?.content) return;
    const blob = new Blob([r.content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = r.filename || 'docs-herbarium.json'; a.click();
    URL.revokeObjectURL(url);
  };
  const doImport = async () => {
    let rows: any[] = [];
    const text = importText.trim();
    try {
      if (text.startsWith('[')) rows = JSON.parse(text);
      else {
        const [head, ...rest] = text.split('\n').filter(Boolean);
        const keys = head.split(',').map((k) => k.trim());
        rows = rest.map((line) => {
          const vals = line.split(',').map((v) => v.trim());
          const row: any = {};
          keys.forEach((k, i) => { row[k] = vals[i]; });
          return row;
        });
      }
    } catch { setError('Import text is not valid JSON or CSV with a header row.'); return; }
    const r = await act('herb-import', { rows });
    if (r) setNotice(`${r.imported} imported, ${r.deduped} already present, ${r.rejected.length} rejected${r.rejected.length ? `: ${r.rejected.map((x: any) => `row ${x.row} — ${x.reason}`).join('; ')} ` : '. '}${r.note || ''}`);
  };
  const parseColumns = (text: string) => text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const [name, type, options] = line.split('|').map((x) => x.trim());
    return { name, type: type || 'text', options: options ? options.split(',').map((o) => o.trim()).filter(Boolean) : [] };
  });
  const updateBlock = (i: number, patch: any) => setDraftBlocks((bs) => bs.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const moveBlock = (i: number, dir: number) => setDraftBlocks((bs) => {
    const next = [...bs];
    const j = i + dir;
    if (j < 0 || j >= next.length) return bs;
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });

  const pageCreateForm = (
    <form className={`${panel} p-4`} onSubmit={(e) => {
      e.preventDefault();
      act('herb-page-create', {
        title: pageForm.title,
        spaceId: pageForm.spaceId || undefined,
        parentId: pageForm.parentId || undefined,
        templateId: pageForm.templateId || undefined,
      }).then((r) => {
        if (r?.page?.id) {
          setPageForm({ title: '', spaceId: '', parentId: '', templateId: '' });
          selectPage(r.page.id);
        }
      });
    }}>
      <h3 className="font-serif text-lg font-extrabold">New page</h3>
      <label className={`${labelCls} mt-3`} htmlFor="new-page-title">Page title</label>
      <input id="new-page-title" className={inputCls} value={pageForm.title}
        onChange={(e) => setPageForm({ ...pageForm, title: e.target.value })} required placeholder="e.g. Soil survey" />
      <div className="mt-3 grid grid-cols-2 gap-3">
        <span><label className={labelCls} htmlFor="new-page-space">Space</label>
          <select id="new-page-space" aria-label="Space" className={`${inputCls} min-h-11`} value={pageForm.spaceId}
            onChange={(e) => setPageForm({ ...pageForm, spaceId: e.target.value })}>
            <option value="">Unassigned</option>
            {board.spaces.map((sp: any) => <option key={sp.id} value={sp.id}>{sp.name}</option>)}
          </select></span>
        <span><label className={labelCls} htmlFor="new-page-template">Template</label>
          <select id="new-page-template" aria-label="Template" className={`${inputCls} min-h-11`} value={pageForm.templateId}
            onChange={(e) => setPageForm({ ...pageForm, templateId: e.target.value })}>
            <option value="">Blank</option>
            {board.templates.filter((t: any) => t.id !== 'blank').map((t: any) => (
              <option key={t.id} value={t.id}>{t.name} ({t.blockCount} scaffold blocks)</option>
            ))}
          </select></span>
        <span className="col-span-2"><label className={labelCls} htmlFor="new-page-parent">Parent page</label>
          <select id="new-page-parent" aria-label="Parent page" className={`${inputCls} min-h-11`} value={pageForm.parentId}
            onChange={(e) => setPageForm({ ...pageForm, parentId: e.target.value })}>
            <option value="">Top level</option>
            {board.pages.map((p: any) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select></span>
      </div>
      <button type="submit" disabled={busy} className={`${btnQuiet} mt-3`}>Create page</button>
      <p className="mt-1 text-xs text-[color:var(--hb-muted)]">Templates are scaffolds with empty fields — no demo content is filed as yours.</p>
    </form>
  );

  const cabinetTree = (
    <aside className={`${panel} p-4`} aria-label="Cabinet tree">
      <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[color:var(--hb-muted)]">Cabinet drawers</p>
      {board.spaces.length === 0 && <p className="mt-2 text-sm text-[color:var(--hb-muted)]">No spaces yet. Create one in Spaces, or file pages unassigned.</p>}
      {board.spaces.map((sp: any) => (
        <div key={sp.id} className="mt-3">
          <p className="font-serif font-bold">{sp.name} <span className={chip}>{sp.pageCount} pages</span></p>
          <ul className="mt-1 space-y-1">
            {board.pages.filter((p: any) => p.spaceId === sp.id).map((p: any) => (
              <li key={p.id}>
                <button type="button" onClick={() => selectPage(p.id)}
                  className={`min-h-10 w-full rounded px-2 py-1.5 text-left text-sm ${p.id === selectedPageId ? 'bg-[color:var(--hb-accent-soft)] font-bold' : 'hover:bg-[color:var(--hb-cabinet)]'}`}
                  style={p.parentId ? { marginLeft: 14 } : undefined}>
                  {p.icon} {p.title} <span className={chip}>{p.versionCount} slips</span>
                  {p.loanTag && <span className={chip}>loaned</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <div className="mt-4 border-t border-[color:var(--hb-rule)] pt-3">
        <p className="font-serif font-bold">Unassigned <span className={chip}>{agg.unassignedPages} pages</span></p>
        <ul className="mt-1 space-y-1">
          {board.pages.filter((p: any) => !p.spaceId).map((p: any) => (
            <li key={p.id}>
              <button type="button" onClick={() => selectPage(p.id)}
                className={`min-h-10 w-full rounded px-2 py-1.5 text-left text-sm ${p.id === selectedPageId ? 'bg-[color:var(--hb-accent-soft)] font-bold' : 'hover:bg-[color:var(--hb-cabinet)]'}`}
                style={p.parentId ? { marginLeft: 14 } : undefined}>
                {p.icon} {p.title} <span className={chip}>{p.versionCount} slips</span>
              </button>
            </li>
          ))}
          {agg.pages === 0 && <li className="text-sm text-[color:var(--hb-muted)]">No pages yet — the cabinet is honestly empty.</li>}
        </ul>
      </div>
      <div className="mt-4 border-t border-[color:var(--hb-rule)] pt-3 text-sm">
        <p className="font-serif font-bold">Databases</p>
        {board.databases.map((d: any) => (
          <button key={d.id} type="button" className="block min-h-10 w-full rounded px-2 py-1.5 text-left hover:bg-[color:var(--hb-cabinet)]"
            onClick={() => { setSelectedDbId(d.id); setRoom('databases'); }}>
            {d.name} <span className="float-right font-mono text-xs">{d.rowCount} rows</span>
          </button>
        ))}
        {board.databases.length === 0 && <p className="text-[color:var(--hb-muted)]">No databases yet.</p>}
        <button type="button" className="mt-2 block min-h-10 w-full rounded px-2 py-1.5 text-left hover:bg-[color:var(--hb-cabinet)]" onClick={() => setRoom('captures')}>
          Captures inbox <span className="float-right rounded-full px-2 font-mono text-xs text-[color:var(--hb-on-accent)]" style={{ backgroundColor: PETROL }}>{agg.capturesInbox}</span>
        </button>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2 border-t border-[color:var(--hb-rule)] pt-3 text-center">
        <span><strong className="font-serif text-xl">{agg.pages}</strong><span className="block text-[10px] uppercase tracking-wider text-[color:var(--hb-muted)]">pages</span></span>
        <span><strong className="font-serif text-xl">{agg.databaseRows}</strong><span className="block text-[10px] uppercase tracking-wider text-[color:var(--hb-muted)]">db rows</span></span>
        <span><strong className="font-serif text-xl">{agg.capturesInbox}</strong><span className="block text-[10px] uppercase tracking-wider text-[color:var(--hb-muted)]">in inbox</span></span>
      </div>
    </aside>
  );

  const dbTable = (db: any, editable: boolean) => (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] border-collapse text-sm">
        <thead>
          <tr>{db.columns.map((c: any) => (
            <th key={c.id} className="border-b border-[color:var(--hb-rule)] px-2 py-2 text-left text-[11px] uppercase tracking-wider text-[color:var(--hb-muted)]">
              {c.name} <span className="normal-case">({c.type})</span>
            </th>
          ))}{editable && <th className="border-b border-[color:var(--hb-rule)] px-2 py-2 text-left text-[11px] uppercase tracking-wider text-[color:var(--hb-muted)]">Row</th>}</tr>
        </thead>
        <tbody>
          {db.rows.map((row: any) => (
            <tr key={row.id} className="border-b border-[color:var(--hb-chip)]">
              {db.columns.map((c: any) => (
                <td key={c.id} className="px-2 py-2">
                  {c.type === 'checkbox'
                    ? (row.cells[c.id] ? '✓ yes' : '— no')
                    : row.cells[c.id] == null || row.cells[c.id] === ''
                      ? <span className="text-[color:var(--hb-faint)]">— blank</span>
                      : c.type === 'select'
                        ? <span className={chip}>{String(row.cells[c.id])}</span>
                        : String(row.cells[c.id])}
                </td>
              ))}
              {editable && (
                <td className="whitespace-nowrap px-2 py-2">
                  <button type="button" className={btnLink} onClick={() => { setEditRowId(row.id); setRowCells({ ...row.cells }); }}>Edit row</button>{' '}
                  <ConfirmDelete label="Delete row" question="Delete this row for good?" busy={busy}
                    onConfirm={() => act('herb-db-row-delete', { id: db.id, rowId: row.id })} />
                </td>
              )}
            </tr>
          ))}
          {db.rows.length === 0 && (
            <tr><td colSpan={db.columns.length + (editable ? 1 : 0)} className="px-2 py-4 text-[color:var(--hb-muted)]">No rows yet — nothing was invented to fill this table.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="hb relative min-h-full" style={cabinet}>
      <div className="relative mx-auto max-w-[1500px] px-3 pb-10 pt-3 sm:px-5">
        <nav aria-label="Docs rooms" className="flex flex-wrap items-center gap-1.5">
          <div className="flex max-w-full overflow-x-auto no-scrollbar">
          {ROOMS.map((r) => (
            <button key={r.id} type="button" onClick={() => setRoom(r.id)}
              aria-current={room === r.id ? 'page' : undefined}
              className={`relative inline-flex shrink-0 items-center gap-2 whitespace-nowrap min-h-11 px-3 py-2 font-serif text-base transition-colors ${room === r.id ? 'font-bold text-[color:var(--hb-accent-ink)]' : 'text-[color:var(--hb-muted)] hover:text-[color:var(--hb-ink)]'}`}>
              {r.label}{r.id === 'captures' && agg.capturesInbox > 0 ? ` (${agg.capturesInbox})` : ''}
              {/* The petrol rule slides under the chosen drawer. */}
              {room === r.id && (
                <motion.span layoutId="hb-room-rule" aria-hidden className="absolute inset-x-2 bottom-0 h-[3px] rounded-full bg-[color:var(--hb-accent-ink)]"
                  transition={{ type: 'spring', stiffness: 520, damping: 40 }} />
              )}
            </button>
          ))}
          </div>
          <span className="ml-auto flex w-full max-w-md items-end gap-2">
            <span className="flex-1">
              <label className={labelCls} htmlFor="herb-search">Search pages, databases, captures</label>
              <input id="herb-search" className={inputCls} value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)} placeholder="loam, specimens, capture…" />
            </span>
            <button type="button" disabled={busy || !searchQuery.trim()} className={btnQuiet} onClick={doSearch}>Search</button>
          </span>
        </nav>

        {error && <p role="alert" className="mt-3 rounded border border-[color:var(--hb-danger)] bg-[color:var(--hb-danger-soft)] px-3 py-2 text-sm font-medium text-[color:var(--hb-danger-ink)]">{error}</p>}
        {pendingDiscard && (
          <div role="alertdialog" aria-label="Unsaved edits" aria-describedby="herb-discard-text"
            className="mt-3 flex flex-wrap items-center gap-2 rounded border border-[color:var(--hb-label-rule)] bg-[color:var(--hb-label)] px-3 py-2 text-sm text-[color:var(--hb-ink)]">
            <span id="herb-discard-text" className="min-w-[220px] flex-1">
              This page has unsaved edits. {pendingDiscard.what} would discard them.
            </span>
            <button type="button" autoFocus className={btnQuiet}
              onClick={() => { setPendingDiscard(null); setNotice('Kept your unsaved edits. Save the page to store them.'); }}>Keep editing</button>
            <button type="button" className="min-h-10 rounded px-3 py-1.5 text-sm font-semibold text-[color:var(--hb-danger)] underline-offset-2 hover:underline"
              onClick={() => { const go = pendingDiscard.proceed; setPendingDiscard(null); go(); }}>Discard edits</button>
          </div>
        )}
        {notice && !error && <p role="status" className="mt-3 rounded border border-[color:color-mix(in_srgb,var(--hb-accent)_50%,transparent)] bg-[color:var(--hb-sheet)] px-3 py-2 text-sm font-medium text-[color:var(--hb-accent-deep)]">{notice}</p>}
        <p className="mt-3 text-sm font-medium text-[color:var(--hb-ink-2)]">{board.note}</p>
        <p className="mt-1 text-sm font-semibold">
          {agg.spaces} spaces · {agg.pages} pages · {agg.databases} databases ({agg.databaseRows} rows) · {agg.capturesInbox} captures in inbox · {agg.openTodos} open checklist · {agg.openComments} open comments · {agg.sharedPages} shared pages
        </p>

        {searchResults && (
          <section aria-label="Search results" className={`${panel} mt-4 p-4`}>
            <h3 className="font-serif text-lg font-extrabold">Search — showing {searchResults.length} matches</h3>
            {searchResults.length === 0 && <p className="mt-2 text-sm text-[color:var(--hb-muted)]">No matches in your spaces, pages, databases or captures.</p>}
            <ul className="mt-2 space-y-1">
              {searchResults.map((r: any) => (
                <li key={`${r.kind}-${r.id}`}>
                  <button type="button" className="min-h-10 w-full rounded px-2 py-1.5 text-left text-sm hover:bg-[color:var(--hb-cabinet)]"
                    onClick={() => {
                      if (r.kind === 'page') selectPage(r.id);
                      else if (r.kind === 'database') { setSelectedDbId(r.id); setRoom('databases'); }
                      else if (r.kind === 'capture') setRoom('captures');
                      else setRoom('spaces');
                    }}>
                    <span className={chip}>{r.kind}</span> <strong>{r.title}</strong>
                    {r.snippet && <span className="text-[color:var(--hb-muted)]"> — {r.snippet}</span>}
                    <span className="text-xs text-[color:var(--hb-muted)]"> · matched in {r.matchedIn}</span>
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" className={`${btnLink} mt-2`} onClick={() => setSearchResults(null)}>Clear search</button>
          </section>
        )}

        <AnimatePresence mode="wait" initial={false}>
        <motion.div key={room} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
        {room === 'pages' && (
          <section aria-label="Pages" className="mt-4 grid items-start gap-4 xl:grid-cols-[280px_minmax(0,1fr)_320px]">
            <div className={`space-y-4 ${agg.pages === 0 ? 'order-1' : 'order-2'} xl:order-1`}>{cabinetTree}{pageCreateForm}</div>

            <article className={`${panel} relative order-1 overflow-hidden p-5 sm:p-7 xl:order-2`} aria-label="Open page">
              <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-24 opacity-[0.07]"
                style={{ backgroundImage: 'repeating-linear-gradient(115deg, var(--hb-accent) 0 2px, transparent 2px 14px)' }} />
              {!detail ? (
                <div>
                  <h2 className="font-serif text-3xl font-extrabold">An empty cabinet drawer</h2>
                  <p className="mt-2 max-w-xl text-sm text-[color:var(--hb-muted)]">
                    No page is open because none exists yet. Create the first page with a real title —
                    it will be stored on the server, and a version slip will paste only when you save a version.
                  </p>
                </div>
              ) : (
                <>
                  <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[color:var(--hb-muted)]">
                    {board.spaces.find((sp: any) => sp.id === detail.page.spaceId)?.name || 'Unassigned'} / {detail.page.title}
                    {' · '}last edited {String(detail.page.updatedAt || '').slice(0, 10)}
                    {' · '}{detail.page.blocks.length} blocks
                  </p>
                  <div className="float-right ml-4 mt-3 hidden w-48 rotate-[1.5deg] rounded-sm border border-[color:var(--hb-label-rule)] bg-[color:var(--hb-label)] p-3 shadow md:block" aria-label="Herbarium sheet label">
                    <p className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-[color:var(--hb-muted)]">Herbarium sheet</p>
                    <p className="mt-1 font-serif text-lg font-extrabold italic leading-tight">{detail.page.title}</p>
                    <p className="mt-1 text-xs text-[color:var(--hb-muted)]">{board.spaces.find((sp: any) => sp.id === detail.page.spaceId)?.name || 'Unassigned'} · edited {String(detail.page.updatedAt || '').slice(0, 10)}</p>
                    <p className="text-xs text-[color:var(--hb-muted)]">{detail.page.blocks.length} blocks · {detail.versions.length} version slips · {detail.openComments} open comments</p>
                    <p className="mt-2 border-t border-dashed border-[color:var(--hb-label-rule)] pt-1 font-mono text-[10px] uppercase tracking-wider text-[color:var(--hb-muted)]">{detail.share.loanTag ? 'Loaned — view only' : 'Private sheet'}</p>
                  </div>
                  <label className="sr-only" htmlFor="page-title">Page title</label>
                  <input id="page-title" className="w-full border-b border-[color:var(--hb-rule)] bg-transparent py-1 font-serif text-4xl font-extrabold focus:outline-none focus:ring-2 focus:ring-[color:color-mix(in_srgb,var(--hb-accent)_35%,transparent)]"
                    value={draftTitle} onChange={(e) => setDraftTitle(e.target.value)} />
                  <p className="mt-2 text-sm">
                    {dirty
                      ? <span className="font-bold text-[color:var(--hb-warn-ink)]">Unsaved edits. They save on their own in a few seconds, or press Save page.</span>
                      : <span className="text-[color:var(--hb-muted)]">{autoSaved ? 'Saved.' : 'All changes saved.'}</span>}
                  </p>

                  <div className="mt-5 space-y-3">
                    {draftBlocks.length === 0 && <p className="text-sm text-[color:var(--hb-muted)]">Empty page — add a block below. Nothing is pre-written for you.</p>}
                    {draftBlocks.map((b: any, i: number) => (
                      <div key={b.id || i} className="border-b border-[color:var(--hb-chip)] py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="sr-only" htmlFor={`block-type-${i}`}>Block {i + 1} type</label>
                          <select id={`block-type-${i}`} aria-label={`Block ${i + 1} type`} className="min-h-11 rounded border border-transparent bg-transparent px-1 py-1.5 font-mono text-xs uppercase tracking-wider text-[color:var(--hb-muted)] hover:border-[color:var(--hb-rule-strong)]"
                            value={b.type} onChange={(e) => updateBlock(i, { type: e.target.value, data: b.data || {} })}>
                            {BLOCK_TYPES.map((t) => <option key={t} value={t}>{BLOCK_WORDS[t] || t}</option>)}
                          </select>
                          {b.type === 'todo' && (
                            <label className="flex items-center gap-2 text-sm">
                              <input type="checkbox" checked={!!b.checked} onChange={(e) => updateBlock(i, { checked: e.target.checked })} />
                              Done
                            </label>
                          )}
                          {b.type === 'todo' && !b.checked && String(b.text || '').trim() && (
                            sentTodos[b.id]
                              ? <Link href="/lenses/productivity" className={btnLink}>In Productivity ↗</Link>
                              : <button type="button" disabled={busy} className={btnLink}
                                  onClick={() => void sendTodo(b.id, String(b.text).trim())}>Send to Productivity</button>
                          )}
                          <span className="ml-auto flex gap-2">
                            <button type="button" className={btnLink} onClick={() => moveBlock(i, -1)}>Move up</button>
                            <button type="button" className={btnLink} onClick={() => moveBlock(i, 1)}>Move down</button>
                            <button type="button" className={btnLink} onClick={() => setDraftBlocks((bs) => bs.filter((_, j) => j !== i))}>Delete block</button>
                          </span>
                        </div>
                        {b.type === 'divider'
                          ? <hr className="mt-3 border-[color:var(--hb-rule)]" />
                          : b.type === 'table'
                            ? (
                              <>
                                <label className={labelCls} htmlFor={`block-text-${i}`}>Table rows — one row per line, cells split by |</label>
                                <textarea id={`block-text-${i}`} className={`${inputCls} font-mono`} rows={4}
                                  value={(b.data?.rows || []).map((r: string[]) => r.join(' | ')).join('\n')}
                                  onChange={(e) => updateBlock(i, {
                                    text: b.text || '',
                                    data: { rows: e.target.value.split('\n').map((line) => line.split('|').map((c) => c.trim())) },
                                  })} />
                                <div className="mt-2 overflow-x-auto">
                                  <table className="w-full border-collapse text-sm">
                                    <tbody>{(b.data?.rows || []).map((r: string[], ri: number) => (
                                      <tr key={ri}>{r.map((c, ci) => (
                                        <td key={ci} className={`border border-[color:var(--hb-chip)] px-2 py-1.5 ${ri === 0 ? 'font-bold' : ''}`}>{c || '—'}</td>
                                      ))}</tr>
                                    ))}</tbody>
                                  </table>
                                </div>
                              </>
                            )
                            : (
                              <>
                                <label className="sr-only" htmlFor={`block-text-${i}`}>Block {i + 1} text</label>
                                <textarea id={`block-text-${i}`} aria-label={`Block ${i + 1} text`}
                                  className={`w-full rounded border border-transparent bg-transparent px-1 py-1.5 text-[15px] leading-relaxed text-[color:var(--hb-ink)] placeholder:text-[color:var(--hb-faint)] hover:border-[color:var(--hb-rule-soft)] focus:border-[color:var(--hb-rule-strong)] focus:bg-[color:var(--hb-card)] focus:outline-none focus:ring-2 focus:ring-[color:color-mix(in_srgb,var(--hb-accent)_30%,transparent)] ${b.type === 'paragraph' || b.type === 'quote' ? 'font-serif text-[17px]' : ''} ${b.type.startsWith('heading') ? 'font-serif text-2xl font-extrabold' : ''} ${b.type === 'quote' ? 'border-l-4 border-l-[color:var(--hb-accent)] pl-3 italic' : ''} ${b.type === 'callout' ? 'bg-[color:var(--hb-accent-soft-2)] px-3' : ''} ${b.type === 'code' ? 'bg-[color:var(--hb-ink)] px-3 font-mono text-sm text-[color:var(--hb-cabinet)]' : ''} ${b.type === 'todo' && b.checked ? 'text-[color:var(--hb-faint)] line-through' : ''}`}
                                  rows={b.type === 'paragraph' || b.type === 'quote' || b.type === 'callout' ? 3 : 2}
                                  value={b.text || ''} onChange={(e) => updateBlock(i, { text: e.target.value })}
                                  placeholder={b.type === 'todo' ? 'Checklist item…' : 'Write it as you observed it…'} />
                              </>
                            )}
                        {b.type === 'embed' && (
                          <span className="mt-2 block">
                            <label className={labelCls} htmlFor={`block-url-${i}`}>Embed / source URL (http/https)</label>
                            <input id={`block-url-${i}`} className={inputCls} value={b.data?.url || ''}
                              onChange={(e) => updateBlock(i, { data: { ...(b.data || {}), kind: 'link', url: e.target.value } })}
                              placeholder="https://…" />
                          </span>
                        )}
                        {b.type === 'code' && (
                          <span className="mt-2 block max-w-xs">
                            <label className={labelCls} htmlFor={`block-lang-${i}`}>Code language</label>
                            <input id={`block-lang-${i}`} className={inputCls} value={b.data?.language || 'plain'}
                              onChange={(e) => updateBlock(i, { data: { ...(b.data || {}), language: e.target.value } })} />
                          </span>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="mt-4 flex flex-wrap items-end gap-2 rounded bg-[color:var(--hb-ink)] p-3 text-[color:var(--hb-cabinet)]">
                    <span className="font-mono text-sm">/ add block</span>
                    <span>
                      <label className="sr-only" htmlFor="new-block-type">New block type</label>
                      <select id="new-block-type" aria-label="New block type" className="min-h-11 rounded border border-[color:var(--hb-muted)] bg-[color:var(--hb-ink-3)] px-2 py-1.5 text-sm text-[color:var(--hb-on-accent)]"
                        value={newBlockType} onChange={(e) => setNewBlockType(e.target.value)}>
                        {BLOCK_TYPES.map((t) => <option key={t} value={t}>{BLOCK_WORDS[t] || t}</option>)}
                      </select>
                    </span>
                    <button type="button" className="rounded border border-[color:var(--hb-cabinet)] px-3 py-2 text-sm font-bold"
                      onClick={() => setDraftBlocks((bs) => [...bs, {
                        id: `draft_${Date.now()}_${bs.length}`, type: newBlockType, text: '', checked: false,
                        data: newBlockType === 'table' ? { rows: [['Column', 'Value'], ['', '']] } : newBlockType === 'embed' ? { kind: 'link', url: '' } : {},
                      }])}>
                      Add block
                    </button>
                    <span className="text-xs text-[color:var(--hb-rule-strong)]">Blocks join the page only when you Save page.</span>
                  </div>

                  {board.databases[0] && (
                    <div className="mt-6 rounded border border-[color:var(--hb-rule)] bg-[color:var(--hb-sheet)] p-4">
                      <p className="text-[11px] font-bold uppercase tracking-[0.13em] text-[color:var(--hb-muted)]">First database in cabinet — not attached to this page</p>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <h3 className="font-serif text-lg font-extrabold">{board.databases[0].name}</h3>
                        <span className={chip}>{board.databases[0].rowCount} rows</span>
                        <button type="button" className={`${btnLink} ml-auto`}
                          onClick={() => { setSelectedDbId(board.databases[0].id); setRoom('databases'); }}>
                          Open database
                        </button>
                      </div>
                      <div className="mt-2">{dbTable(board.databases[0], false)}</div>
                    </div>
                  )}

                  <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-[color:var(--hb-rule)] pt-4">
                    <p className="min-w-[220px] flex-1 text-sm font-medium">→ {nextStep}</p>
                    <button type="button" disabled={busy || !dirty} className={btnMain} style={{ backgroundColor: PETROL }} onClick={savePage}>
                      Save page
                    </button>
                  </div>

                  <details className="mt-5 rounded border border-[color:var(--hb-danger-rule)] bg-[color:var(--hb-danger-soft-2)] p-3">
                    <summary className="cursor-pointer text-sm font-bold text-[color:var(--hb-danger-ink)]">Delete this page</summary>
                    <p className="mt-2 text-sm">Deletes this page and its sub-pages, version slips, comments and share state. Filed captures return to the inbox.</p>
                    <label className={labelCls} htmlFor="delete-confirm">Type exact page title to delete</label>
                    <input id="delete-confirm" className={inputCls} value={deleteConfirm} onChange={(e) => setDeleteConfirm(e.target.value)} />
                    <button type="button" disabled={busy} className={`${btnQuiet} mt-2`}
                      onClick={() => act('herb-page-delete', { id: selectedPageId, confirmTitle: deleteConfirm }, '').then((r) => r && setDeleteConfirm(''))}>
                      Delete page permanently
                    </button>
                  </details>
                </>
              )}
            </article>

            <aside className="order-3 space-y-4" aria-label="Version slips, sharing and comments">
              <div className={`${panel} p-4`}>
                <h3 className="font-serif text-lg font-extrabold">Version slips</h3>
                {!detail && <p className="mt-2 text-sm text-[color:var(--hb-muted)]">Open a page to see its slips.</p>}
                {detail && detail.versions.length === 0 && (
                  <p className="mt-2 text-sm text-[color:var(--hb-muted)]">No slips pasted yet. The current page is not a version until you save one.</p>
                )}
                <div className="mt-3 space-y-2">
                  {(detail?.versions || []).map((v: any, i: number) => (
                    <div key={v.id} className="relative rounded border border-[color:var(--hb-rule)] bg-[color:var(--hb-sheet)] p-3 pl-14 shadow-sm">
                      <span className="absolute left-0 top-3 rounded-r px-2 py-1 font-mono text-xs font-bold text-[color:var(--hb-on-accent)]"
                        style={{ backgroundColor: i === 0 ? PETROL : 'var(--hb-faint)' }}>{v.version}</span>
                      <p className="font-serif font-bold">{v.label} {i === 0 && <span className={chip}>latest slip</span>}</p>
                      <p className="text-xs text-[color:var(--hb-muted)]">{String(v.createdAt).slice(0, 10)} · {v.wordCount} words · {v.blockCount} blocks</p>
                      <button type="button" disabled={busy || dirty} className={btnLink}
                        onClick={() => act('herb-version-restore', { pageId: selectedPageId, snapshotId: v.id }, selectedPageId)}>
                        Restore {v.version}
                      </button>
                    </div>
                  ))}
                </div>
                {detail && (
                  <form className="mt-3" onSubmit={(e) => {
                    e.preventDefault();
                    act('herb-version-save', { pageId: selectedPageId, label: versionLabel || undefined }, selectedPageId)
                      .then((r) => r && setVersionLabel(''));
                  }}>
                    <label className={labelCls} htmlFor="version-label">Version label</label>
                    <input id="version-label" className={inputCls} value={versionLabel}
                      onChange={(e) => setVersionLabel(e.target.value)} placeholder="e.g. Before rain" />
                    <button type="submit" disabled={busy || dirty} className={`${btnQuiet} mt-2`}>Save version slip</button>
                    {dirty && <p className="mt-1 text-xs text-[color:var(--hb-warn-ink)]">Save the page first — a slip pastes the saved wording, not unsaved edits. Restore is held while edits are unsaved, so the Before-restore slip holds what you see.</p>}
                  </form>
                )}
              </div>

              <div className={`${panel} p-4`}>
                <h3 className="font-serif text-lg font-extrabold">Shared</h3>
                {detail ? (
                  <>
                    <p className="mt-1 text-sm">
                      <strong>{detail.share.inviteView}</strong> on the list as view · <strong>{detail.share.inviteEdit}</strong> as edit
                      <span className="text-[color:var(--hb-muted)]"> — list entries, not people with access.</span>
                    </p>
                    {detail.share.loanTag ? (
                      <div className="relative mx-auto mt-4 w-48 rotate-[-4deg] rounded border border-[color:var(--hb-label-rule)] bg-[color:var(--hb-label)] p-4 text-center shadow">
                        <span aria-hidden className="absolute left-1/2 top-2 h-3 w-3 -translate-x-1/2 rounded-full border border-[color:var(--hb-label-ink)] bg-[color:var(--hb-sheet)]" />
                        <p className="mt-3 font-serif italic">Loaned by link</p>
                        <p className="font-serif text-xl font-extrabold">{detail.page.title}</p>
                        <p className="text-xs">— view only · read-only link</p>
                      </div>
                    ) : (
                      <p className="mt-2 text-sm text-[color:var(--hb-muted)]">Private — no loan tag. Set link sharing in the Shared room to loan this page read-only.</p>
                    )}
                    {detail.share.shareUrl && <p className="mt-3 break-all rounded bg-[color:var(--hb-cabinet)] px-2 py-1.5 font-mono text-xs">{detail.share.shareUrl}</p>}
                    <button type="button" className={`${btnQuiet} mt-3`} onClick={() => setRoom('shared')}>Manage sharing</button>
                  </>
                ) : <p className="mt-2 text-sm text-[color:var(--hb-muted)]">Open a page to see its loan state.</p>}
              </div>

              <div className={`${panel} p-4`}>
                <h3 className="font-serif text-lg font-extrabold">Captures <span className={chip}>{agg.capturesInbox} in inbox</span></h3>
                {inbox.slice(0, 4).map((c: any) => (
                  <div key={c.id} className="mt-2 border-b border-[color:var(--hb-chip)] pb-2 text-sm">
                    <strong className="capitalize">{c.kind}</strong> · {c.title}
                    <span className="block text-xs text-[color:var(--hb-muted)]">{String(c.createdAt).slice(0, 10)}{c.url ? ` · ${c.url}` : ''}</span>
                    <button type="button" className={btnLink} onClick={() => setRoom('captures')}>File into page</button>
                  </div>
                ))}
                {inbox.length === 0 && <p className="mt-2 text-sm text-[color:var(--hb-muted)]">Inbox empty. Captures you add land here before filing.</p>}
              </div>

              <div className={`${panel} p-4`}>
                <h3 className="font-serif text-lg font-extrabold">Comments <span className={chip}>{detail?.openComments ?? 0} open</span></h3>
                {(detail?.comments || []).map((c: any) => (
                  <div key={c.id} className="mt-2 border-b border-[color:var(--hb-chip)] pb-2 text-sm">
                    <span className={chip}>{c.kind}</span> {c.text}
                    {c.kind === 'suggestion' && <span className="block italic text-[color:var(--hb-muted)]">Suggested: {c.suggestedText}</span>}
                    <span className="block text-xs text-[color:var(--hb-muted)]">{c.resolved ? 'Resolved' : 'Open'} · {String(c.createdAt).slice(0, 10)}</span>
                    {!c.resolved && c.kind === 'suggestion' && (
                      <button type="button" disabled={busy || dirty} className={btnLink}
                        onClick={() => act('herb-suggestion-accept', { pageId: selectedPageId, commentId: c.id }, selectedPageId)}>
                        Accept suggestion
                      </button>
                    )}
                    {!c.resolved && c.kind === 'suggestion' && dirty && (
                      <span className="block text-xs text-[color:var(--hb-warn-ink)]">Save the page first — accepting acts on the saved wording, not unsaved edits.</span>
                    )}
                    {!c.resolved && (
                      <button type="button" disabled={busy} className={`${btnLink} ml-2`}
                        onClick={() => act('herb-comment-resolve', { pageId: selectedPageId, commentId: c.id, resolved: true }, selectedPageId)}>
                        Resolve
                      </button>
                    )}
                  </div>
                ))}
                {detail && (
                  <form className="mt-3 space-y-2" onSubmit={(e) => {
                    e.preventDefault();
                    act('herb-comment-add', {
                      pageId: selectedPageId, text: commentForm.text,
                      kind: commentForm.suggestedText ? 'suggestion' : 'comment',
                      blockId: commentForm.blockId || undefined,
                      suggestedText: commentForm.suggestedText || undefined,
                    }, selectedPageId).then((r) => r && setCommentForm({ text: '', blockId: '', suggestedText: '' }));
                  }}>
                    <span><label className={labelCls} htmlFor="comment-text">Comment</label>
                      <textarea id="comment-text" className={inputCls} rows={2} value={commentForm.text}
                        onChange={(e) => setCommentForm({ ...commentForm, text: e.target.value })} required /></span>
                    <span><label className={labelCls} htmlFor="comment-block">Suggestion target block</label>
                      <select id="comment-block" aria-label="Suggestion target block" className={`${inputCls} min-h-11`} value={commentForm.blockId}
                        onChange={(e) => setCommentForm({ ...commentForm, blockId: e.target.value })}>
                        <option value="">No suggestion — comment only</option>
                        {(detail.page.blocks || []).map((b: any, i: number) => (
                          <option key={b.id} value={b.id}>Block {i + 1} ({b.type}): {String(b.text || '').slice(0, 40)}</option>
                        ))}
                      </select></span>
                    <span><label className={labelCls} htmlFor="suggested-text">Suggested replacement text</label>
                      <textarea id="suggested-text" className={inputCls} rows={2} value={commentForm.suggestedText}
                        onChange={(e) => setCommentForm({ ...commentForm, suggestedText: e.target.value })} /></span>
                    <button type="submit" disabled={busy} className={btnQuiet}>Add comment</button>
                    <p className="text-xs text-[color:var(--hb-muted)]">A suggestion changes nothing until accepted. Nobody is notified from here.</p>
                  </form>
                )}
                {detail && (detail.backlinks.length > 0 || detail.outgoingLinks.length > 0) && (
                  <div className="mt-4 border-t border-[color:var(--hb-rule)] pt-3 text-sm">
                    <p className="font-serif font-bold">Links [[Title]]</p>
                    {detail.backlinks.map((b: any) => (
                      <button key={b.id} type="button" className="flex min-h-10 items-center text-left hover:underline" onClick={() => selectPage(b.id)}>
                        ← {b.title} mentions this page
                      </button>
                    ))}
                    {detail.outgoingLinks.map((b: any) => (
                      <button key={b.id} type="button" className="flex min-h-10 items-center text-left hover:underline" onClick={() => selectPage(b.id)}>
                        → mentions {b.title}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </aside>
          </section>
        )}

        {room === 'spaces' && (
          <section aria-label="Spaces" className="mt-4 grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
            <div className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                {board.spaces.map((sp: any) => (
                  <article key={sp.id} className={`${panel} p-4`}>
                    <h3 className="font-serif text-xl font-extrabold">{sp.name}</h3>
                    <p className="text-sm text-[color:var(--hb-muted)]">{sp.description || 'No description recorded.'}</p>
                    <p className="mt-2 text-sm font-semibold">{sp.pageCount} pages in this drawer</p>
                    <ul className="mt-2 space-y-1">
                      {board.pages.filter((p: any) => p.spaceId === sp.id).map((p: any) => (
                        <li key={p.id}><button type="button" className="inline-flex min-h-10 items-center hover:underline" onClick={() => selectPage(p.id)}>{p.icon} {p.title}</button>
                          <span className="text-xs text-[color:var(--hb-muted)]"> · {p.wordCount} words · {p.versionCount} slips</span></li>
                      ))}
                      {sp.pageCount === 0 && <li className="text-sm text-[color:var(--hb-muted)]">Empty drawer — assign a page below.</li>}
                    </ul>
                  </article>
                ))}
                <article className={`${panel} p-4`}>
                  <h3 className="font-serif text-xl font-extrabold">Unassigned</h3>
                  <p className="mt-2 text-sm font-semibold">{agg.unassignedPages} pages not in a space</p>
                  <ul className="mt-2 space-y-1">
                    {board.pages.filter((p: any) => !p.spaceId).map((p: any) => (
                      <li key={p.id}><button type="button" className="inline-flex min-h-10 items-center hover:underline" onClick={() => selectPage(p.id)}>{p.icon} {p.title}</button></li>
                    ))}
                    {agg.unassignedPages === 0 && <li className="text-sm text-[color:var(--hb-muted)]">Every page is filed.</li>}
                  </ul>
                </article>
              </div>
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act('herb-page-move', { id: assignForm.pageId, spaceId: assignForm.spaceId || null }, assignForm.pageId);
              }}>
                <h3 className="font-serif text-lg font-extrabold">File a page into a space</h3>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <span><label className={labelCls} htmlFor="assign-page">Page to file</label>
                    <select id="assign-page" aria-label="Page to file" className={`${inputCls} min-h-11`} value={assignForm.pageId}
                      onChange={(e) => setAssignForm({ ...assignForm, pageId: e.target.value })} required>
                      <option value="">Choose page</option>
                      {board.pages.map((p: any) => <option key={p.id} value={p.id}>{p.title}</option>)}
                    </select></span>
                  <span><label className={labelCls} htmlFor="assign-space">Destination space</label>
                    <select id="assign-space" aria-label="Destination space" className={`${inputCls} min-h-11`} value={assignForm.spaceId}
                      onChange={(e) => setAssignForm({ ...assignForm, spaceId: e.target.value })}>
                      <option value="">Unassigned</option>
                      {board.spaces.map((sp: any) => <option key={sp.id} value={sp.id}>{sp.name}</option>)}
                    </select></span>
                </div>
                <button type="submit" disabled={busy || !assignForm.pageId} className={`${btnQuiet} mt-3`}>File page</button>
              </form>
              <div className={`${panel} p-4`}>
                <h3 className="font-serif text-lg font-extrabold">Carry the cabinet</h3>
                <button type="button" disabled={busy} className={`${btnMain} mt-2`} style={{ backgroundColor: PETROL }} onClick={download}>
                  Download herbarium export
                </button>
                <label className={`${labelCls} mt-4`} htmlFor="herb-import">Import pages — JSON list or CSV with header</label>
                <textarea id="herb-import" className={inputCls} rows={4} value={importText}
                  onChange={(e) => setImportText(e.target.value)} placeholder={'title,body\nNew page,First paragraph'} />
                <button type="button" disabled={busy} className={`${btnQuiet} mt-2`} onClick={doImport}>Import pages</button>
                <p className="mt-1 text-xs text-[color:var(--hb-muted)]">Imported pages carry no version slip until you save a version. Export excludes share links and invitee names.</p>
              </div>
            </div>
            <div className="space-y-4">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act('herb-space-create', spaceForm).then((r) => r && setSpaceForm({ name: '', description: '' }));
              }}>
                <h3 className="font-serif text-lg font-extrabold">New space</h3>
                <label className={`${labelCls} mt-3`} htmlFor="space-name">Space name</label>
                <input id="space-name" className={inputCls} value={spaceForm.name}
                  onChange={(e) => setSpaceForm({ ...spaceForm, name: e.target.value })} required placeholder="Field Notes" />
                <label className={`${labelCls} mt-3`} htmlFor="space-description">Space description</label>
                <textarea id="space-description" className={inputCls} rows={2} value={spaceForm.description}
                  onChange={(e) => setSpaceForm({ ...spaceForm, description: e.target.value })} />
                <button type="submit" disabled={busy} className={`${btnQuiet} mt-3`}>Create space</button>
              </form>
              {pageCreateForm}
              <form className={`${panel} p-4`} onSubmit={(e) => { e.preventDefault(); act('herb-calendar', calendarForm); }}>
                <h3 className="font-serif text-lg font-extrabold">Page review in Calendar</h3>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <span><label className={labelCls} htmlFor="calendar-date">Review date</label>
                    <input id="calendar-date" type="date" className={inputCls} value={calendarForm.date}
                      onChange={(e) => setCalendarForm({ ...calendarForm, date: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="calendar-title">Calendar title</label>
                    <input id="calendar-title" className={inputCls} value={calendarForm.title}
                      onChange={(e) => setCalendarForm({ ...calendarForm, title: e.target.value })} required /></span>
                </div>
                <button type="submit" disabled={busy} className={`${btnQuiet} mt-3`}>Add review to Calendar</button>
                <p className="mt-1 text-xs text-[color:var(--hb-muted)]">Server-confirmed and deduped by date + title. In-app only — no push reminder is claimed.</p>
              </form>
            </div>
          </section>
        )}

        {room === 'databases' && (
          <section aria-label="Databases" className="mt-4 grid items-start gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h3 className="font-serif text-lg font-extrabold">Databases · {agg.databases}</h3>
                {board.databases.map((d: any) => (
                  <button key={d.id} type="button" onClick={() => { setSelectedDbId(d.id); setEditRowId(''); setRowCells({}); }}
                    className={`mt-2 block w-full rounded px-3 py-2 text-left ${selectedDb?.id === d.id ? 'bg-[color:var(--hb-accent-soft)] font-bold' : 'hover:bg-[color:var(--hb-cabinet)]'}`}>
                    {d.name} <span className="float-right font-mono text-xs">{d.rowCount} rows</span>
                  </button>
                ))}
                {board.databases.length === 0 && <p className="mt-2 text-sm text-[color:var(--hb-muted)]">No databases yet.</p>}
              </div>
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act('herb-db-create', { name: dbForm.name, columns: parseColumns(dbForm.columns) })
                  .then((r) => { if (r?.database?.id) { setSelectedDbId(r.database.id); setDbForm({ ...dbForm, name: '' }); } });
              }}>
                <h3 className="font-serif text-lg font-extrabold">New database</h3>
                <label className={`${labelCls} mt-3`} htmlFor="db-name">Database name</label>
                <input id="db-name" className={inputCls} value={dbForm.name}
                  onChange={(e) => setDbForm({ ...dbForm, name: e.target.value })} required placeholder="Specimens" />
                <label className={`${labelCls} mt-3`} htmlFor="db-columns">Columns — Name | type | select options</label>
                <textarea id="db-columns" className={`${inputCls} font-mono`} rows={6} value={dbForm.columns}
                  onChange={(e) => setDbForm({ ...dbForm, columns: e.target.value })} />
                <button type="submit" disabled={busy} className={`${btnQuiet} mt-3`}>Create database</button>
                <p className="mt-1 text-xs text-[color:var(--hb-muted)]">Types: text, number, select, checkbox, date. Duplicate column names are refused.</p>
              </form>
            </div>

            <div className={`${panel} p-4`}>
              {!selectedDb ? (
                <p className="text-sm text-[color:var(--hb-muted)]">Create a database to catalogue rows with typed columns. No specimen rows are invented.</p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-serif text-2xl font-extrabold">{selectedDb.name}</h3>
                    <span className={chip}>{selectedDb.rowCount} rows</span>
                    <span className={chip}>{selectedDb.columns.length} columns</span>
                  </div>
                  <div className="mt-3">{dbTable(selectedDb, true)}</div>

                  <form className="mt-5 rounded border border-[color:var(--hb-rule)] bg-[color:var(--hb-sheet)] p-4" onSubmit={(e) => {
                    e.preventDefault();
                    const cells: Record<string, any> = {};
                    for (const c of selectedDb.columns) {
                      cells[c.id] = c.type === 'checkbox' ? rowCells[c.id] === true : (rowCells[c.id] ?? '');
                    }
                    const action = editRowId ? 'herb-db-row-update' : 'herb-db-row-add';
                    act(action, { id: selectedDb.id, rowId: editRowId || undefined, cells })
                      .then((r) => { if (r) { setRowCells({}); setEditRowId(''); } });
                  }}>
                    <h4 className="font-serif text-lg font-extrabold">{editRowId ? 'Edit row' : 'Add row'}</h4>
                    <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                      {selectedDb.columns.map((c: any) => (
                        <span key={c.id}>
                          <label className={labelCls} htmlFor={`cell-${c.id}`}>{c.name} ({c.type})</label>
                          {c.type === 'select' ? (
                            <select id={`cell-${c.id}`} aria-label={`${c.name} (${c.type})`} className={`${inputCls} min-h-11`}
                              value={rowCells[c.id] || ''} onChange={(e) => setRowCells({ ...rowCells, [c.id]: e.target.value })}>
                              <option value="">— blank</option>
                              {(c.options || []).map((o: string) => <option key={o} value={o}>{o}</option>)}
                            </select>
                          ) : c.type === 'checkbox' ? (
                            <label className="flex min-h-11 items-center gap-2 rounded border border-[color:var(--hb-rule-strong)] bg-[color:var(--hb-card)] px-2.5 text-sm">
                              <input type="checkbox" checked={rowCells[c.id] === true}
                                onChange={(e) => setRowCells({ ...rowCells, [c.id]: e.target.checked })} />
                              {c.name} yes
                            </label>
                          ) : (
                            <input id={`cell-${c.id}`} className={inputCls}
                              type={c.type === 'date' ? 'date' : c.type === 'number' ? 'number' : 'text'}
                              value={rowCells[c.id] ?? ''} onChange={(e) => setRowCells({ ...rowCells, [c.id]: e.target.value })} />
                          )}
                        </span>
                      ))}
                    </div>
                    <div className="mt-3 flex gap-2">
                      <button type="submit" disabled={busy} className={btnMain} style={{ backgroundColor: PETROL }}>
                        {editRowId ? 'Save row' : 'Add row'}
                      </button>
                      {editRowId && <button type="button" className={btnQuiet} onClick={() => { setEditRowId(''); setRowCells({}); }}>Cancel edit</button>}
                    </div>
                    <p className="mt-1 text-xs text-[color:var(--hb-muted)]">Select values must be your options; numbers 0–1,000,000; blank numbers stay blank, never zero.</p>
                  </form>

                  <form className="mt-4 rounded border border-[color:var(--hb-rule)] p-4" onSubmit={(e) => {
                    e.preventDefault();
                    act('herb-db-column-add', {
                      id: selectedDb.id,
                      column: { name: columnForm.name, type: columnForm.type, options: columnForm.options.split(',').map((o) => o.trim()).filter(Boolean) },
                    }).then((r) => r && setColumnForm({ name: '', type: 'text', options: '' }));
                  }}>
                    <h4 className="font-serif text-lg font-extrabold">Add column</h4>
                    <div className="mt-3 grid grid-cols-3 gap-3">
                      <span><label className={labelCls} htmlFor="column-name">Column name</label>
                        <input id="column-name" className={inputCls} value={columnForm.name}
                          onChange={(e) => setColumnForm({ ...columnForm, name: e.target.value })} required /></span>
                      <span><label className={labelCls} htmlFor="column-type">Column type</label>
                        <select id="column-type" aria-label="Column type" className={`${inputCls} min-h-11`} value={columnForm.type}
                          onChange={(e) => setColumnForm({ ...columnForm, type: e.target.value })}>
                          {['text', 'number', 'select', 'checkbox', 'date'].map((t) => <option key={t} value={t}>{t}</option>)}
                        </select></span>
                      <span><label className={labelCls} htmlFor="column-options">Select options</label>
                        <input id="column-options" className={inputCls} value={columnForm.options}
                          onChange={(e) => setColumnForm({ ...columnForm, options: e.target.value })} placeholder="A, B, C" /></span>
                    </div>
                    <button type="submit" disabled={busy} className={`${btnQuiet} mt-3`}>Add column</button>
                  </form>

                  <details className="mt-4 rounded border border-[color:var(--hb-danger-rule)] bg-[color:var(--hb-danger-soft-2)] p-3">
                    <summary className="cursor-pointer text-sm font-bold text-[color:var(--hb-danger-ink)]">Delete this database</summary>
                    <label className={labelCls} htmlFor="db-delete-confirm">Type exact database name to delete</label>
                    <input id="db-delete-confirm" className={inputCls} value={dbDeleteConfirm}
                      onChange={(e) => setDbDeleteConfirm(e.target.value)} />
                    <button type="button" disabled={busy} className={`${btnQuiet} mt-2`}
                      onClick={() => act('herb-db-delete', { id: selectedDb.id, confirmName: dbDeleteConfirm })
                        .then((r) => { if (r) { setDbDeleteConfirm(''); setSelectedDbId(''); } })}>
                      Delete database permanently
                    </button>
                  </details>
                </>
              )}
            </div>
          </section>
        )}

        {room === 'captures' && (
          <section aria-label="Captures" className="mt-4 grid items-start gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
            <form className={`${panel} p-4`} onSubmit={(e) => {
              e.preventDefault();
              act('herb-capture-add', captureForm).then((r) => r && setCaptureForm({ kind: 'note', title: '', body: '', url: '' }));
            }}>
              <h3 className="font-serif text-lg font-extrabold">New capture</h3>
              <label className={`${labelCls} mt-3`} htmlFor="capture-kind">Capture kind</label>
              <select id="capture-kind" aria-label="Capture kind" className={`${inputCls} min-h-11`} value={captureForm.kind}
                onChange={(e) => setCaptureForm({ ...captureForm, kind: e.target.value })}>
                {['note', 'photo', 'voice', 'webclip', 'scan'].map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
              <label className={`${labelCls} mt-3`} htmlFor="capture-title">Capture title</label>
              <input id="capture-title" className={inputCls} value={captureForm.title}
                onChange={(e) => setCaptureForm({ ...captureForm, title: e.target.value })} required placeholder="North ditch photo" />
              <label className={`${labelCls} mt-3`} htmlFor="capture-body">Capture note / text</label>
              <textarea id="capture-body" className={inputCls} rows={3} value={captureForm.body}
                onChange={(e) => setCaptureForm({ ...captureForm, body: e.target.value })} />
              <label className={`${labelCls} mt-3`} htmlFor="capture-url">Source URL</label>
              <input id="capture-url" className={inputCls} value={captureForm.url}
                onChange={(e) => setCaptureForm({ ...captureForm, url: e.target.value })} placeholder="https://…" />
              <button type="submit" disabled={busy} className={`${btnMain} mt-3`} style={{ backgroundColor: PETROL }}>Add capture to inbox</button>
              <p className="mt-2 text-xs text-[color:var(--hb-muted)]">
                Photo, voice and scan captures are records with a source note/link — the file itself is
                not uploaded or stored in Docs. A web clip needs its source URL so provenance travels.
              </p>
            </form>
            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h3 className="font-serif text-xl font-extrabold">Captures inbox · {inbox.length}</h3>
                {inbox.length === 0 && <p className="mt-2 text-sm text-[color:var(--hb-muted)]">Inbox empty — every capture is filed or none exist.</p>}
                {inbox.map((c: any) => (
                  <article key={c.id} className="mt-3 border-b border-[color:var(--hb-chip)] pb-3">
                    <p><span className={chip}>{c.kind}</span> <strong className="font-serif text-lg">{c.title}</strong></p>
                    {c.body && <p className="text-sm">{c.body}</p>}
                    <p className="text-xs text-[color:var(--hb-muted)]">{String(c.createdAt).slice(0, 10)}{c.url ? ` · source ${c.url}` : ''}</p>
                    <div className="mt-2 flex flex-wrap items-end gap-2">
                      <span className="min-w-[220px] flex-1">
                        <label className={labelCls} htmlFor={`capture-page-${c.id}`}>File into page</label>
                        <select id={`capture-page-${c.id}`} aria-label={`File ${c.title} into page`} className={`${inputCls} min-h-11`}
                          value={capturePage[c.id] || selectedPageId}
                          onChange={(e) => setCapturePage({ ...capturePage, [c.id]: e.target.value })}>
                          <option value="">Choose page</option>
                          {board.pages.map((p: any) => <option key={p.id} value={p.id}>{p.title}</option>)}
                        </select>
                      </span>
                      <button type="button" disabled={busy || !(capturePage[c.id] || selectedPageId)} className={btnQuiet}
                        onClick={() => act('herb-capture-file', { id: c.id, pageId: capturePage[c.id] || selectedPageId }, capturePage[c.id] || selectedPageId)}>
                        File into page
                      </button>
                      <ConfirmDelete label="Delete capture" question="Delete this capture for good?" busy={busy}
                        onConfirm={() => act('herb-capture-delete', { id: c.id })} />
                    </div>
                  </article>
                ))}
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="font-serif text-xl font-extrabold">Filed captures · {filed.length}</h3>
                {filed.map((c: any) => (
                  <p key={c.id} className="mt-2 text-sm">
                    <span className={chip}>{c.kind}</span> <strong>{c.title}</strong>
                    <span className="text-[color:var(--hb-muted)]"> → {board.pages.find((p: any) => p.id === c.filedPageId)?.title || 'page deleted — returned to inbox on delete'}</span>
                  </p>
                ))}
                {filed.length === 0 && <p className="mt-2 text-sm text-[color:var(--hb-muted)]">Nothing filed yet. Filing appends a provenance block to the page.</p>}
              </div>
            </div>
          </section>
        )}

        {room === 'tools' && <DocsTools pageId={selectedPageId} onOpenPage={openFromTools} />}
        {room === 'shared' && (
          <section aria-label="Shared" className="mt-4 grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
            <div className={`${panel} p-4`}>
              <h3 className="font-serif text-xl font-extrabold">Loaned pages · {agg.sharedPages}</h3>
              <p className="mt-1 text-sm text-[color:var(--hb-muted)]">
                A loan tag means a real read-only link exists. Invite counts are collaborator-list
                entries — those people are not notified and gain no access from the list.
              </p>
              {board.pages.map((p: any) => (
                <div key={p.id} className="mt-3 flex flex-wrap items-center gap-2 border-b border-[color:var(--hb-chip)] pb-3">
                  <button type="button" className="inline-flex min-h-10 items-center font-serif text-lg font-bold hover:underline" onClick={() => selectPage(p.id)}>{p.title}</button>
                  <span className={chip}>{p.visibility}</span>
                  {p.loanTag && <span className={chip}>loaned — view only</span>}
                  <span className="text-sm text-[color:var(--hb-muted)]">{p.inviteView} list-view · {p.inviteEdit} list-edit</span>
                  <button type="button" className={`${btnLink} ml-auto`}
                    onClick={() => { selectPage(p.id).then((opened) => { if (opened) { setShareForm({ pageId: p.id, visibility: p.visibility, role: 'view' }); setRoom('shared'); } }); }}>
                    Manage
                  </button>
                </div>
              ))}
              {agg.pages === 0 && <p className="mt-2 text-sm text-[color:var(--hb-muted)]">No pages to share yet.</p>}
            </div>
            <div className="space-y-4">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act('herb-share-set', shareForm, shareForm.pageId);
              }}>
                <h3 className="font-serif text-lg font-extrabold">Share settings</h3>
                <label className={`${labelCls} mt-3`} htmlFor="share-page">Page to share</label>
                <select id="share-page" aria-label="Page to share" className={`${inputCls} min-h-11`} value={shareForm.pageId}
                  onChange={(e) => { const next = e.target.value; selectPage(next).then((opened) => { if (opened) { setShareForm((prev) => ({ ...prev, pageId: next })); setRoom('shared'); } }); }} required>
                  <option value="">Choose page</option>
                  {board.pages.map((p: any) => <option key={p.id} value={p.id}>{p.title}</option>)}
                </select>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <span><label className={labelCls} htmlFor="share-visibility">Visibility</label>
                    <select id="share-visibility" aria-label="Visibility" className={`${inputCls} min-h-11`} value={shareForm.visibility}
                      onChange={(e) => setShareForm({ ...shareForm, visibility: e.target.value })}>
                      <option value="private">private</option>
                      <option value="link">link</option>
                      <option value="public">public</option>
                    </select></span>
                  <span><label className={labelCls} htmlFor="share-role">Recorded role</label>
                    <select id="share-role" aria-label="Recorded role" className={`${inputCls} min-h-11`} value={shareForm.role}
                      onChange={(e) => setShareForm({ ...shareForm, role: e.target.value })}>
                      <option value="view">view</option>
                      <option value="edit">edit (intent only)</option>
                    </select></span>
                </div>
                <button type="submit" disabled={busy || !shareForm.pageId} className={`${btnMain} mt-3`} style={{ backgroundColor: PETROL }}>
                  Apply sharing
                </button>
                <p className="mt-2 text-xs text-[color:var(--hb-muted)]">
                  Link and public pages can be read by anyone with the link. There is no public write
                  path, so the link never grants editing — even with the edit role recorded.
                </p>
                {detail && detail.page.id === shareForm.pageId && detail.share.shareUrl && (
                  <p className="mt-2 break-all rounded bg-[color:var(--hb-cabinet)] px-2 py-1.5 font-mono text-xs">{detail.share.shareUrl}</p>
                )}
                {detail && detail.page.id === shareForm.pageId && detail.share.loanTag && (
                  <div className="relative mx-auto mt-4 w-48 rotate-[-4deg] rounded border border-[color:var(--hb-label-rule)] bg-[color:var(--hb-label)] p-4 text-center shadow">
                    <span aria-hidden className="absolute left-1/2 top-2 h-3 w-3 -translate-x-1/2 rounded-full border border-[color:var(--hb-label-ink)] bg-[color:var(--hb-sheet)]" />
                    <p className="mt-3 font-serif italic">Loaned by link</p>
                    <p className="font-serif text-xl font-extrabold">{detail.page.title}</p>
                    <p className="text-xs">— view only · read-only link</p>
                  </div>
                )}
              </form>
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act('herb-share-invite', { pageId: shareForm.pageId, ...inviteForm }, shareForm.pageId)
                  .then((r) => r && setInviteForm({ invitee: '', role: 'view' }));
              }}>
                <h3 className="font-serif text-lg font-extrabold">Collaborator list</h3>
                <label className={`${labelCls} mt-3`} htmlFor="invitee">Invitee name or team</label>
                <input id="invitee" className={inputCls} value={inviteForm.invitee}
                  onChange={(e) => setInviteForm({ ...inviteForm, invitee: e.target.value })} required placeholder="Field team" />
                <label className={`${labelCls} mt-3`} htmlFor="invite-role">List role</label>
                <select id="invite-role" aria-label="List role" className={`${inputCls} min-h-11`} value={inviteForm.role}
                  onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value })}>
                  <option value="view">view</option>
                  <option value="edit">edit</option>
                </select>
                <button type="submit" disabled={busy || !shareForm.pageId} className={`${btnQuiet} mt-3`}>Add to list</button>
                <p className="mt-2 text-xs text-[color:var(--hb-muted)]">List only: invitees are not notified and gain no access. Share the read-only link for others to read.</p>
                {detail && detail.page.id === shareForm.pageId && detail.share.invites.map((iv: any) => (
                  <p key={iv.id} className="mt-2 flex items-center gap-2 text-sm">
                    <strong>{iv.invitee}</strong> <span className={chip}>{iv.role} · no access granted</span>
                    <button type="button" disabled={busy} className={`${btnLink} ml-auto`}
                      onClick={() => act('herb-share-revoke', { pageId: shareForm.pageId, inviteId: iv.id }, shareForm.pageId)}>
                      Remove
                    </button>
                  </p>
                ))}
              </form>
            </div>
          </section>
        )}
        </motion.div>
        </AnimatePresence>

        <footer className="mt-8 border-t border-[color:var(--hb-rule)] pt-3 text-xs text-[color:var(--hb-ink-2)]">
          <p>
            Elsewhere: <Link className="underline" href="/lenses/creative-writing">Draft in Writing</Link> (link only — nothing is copied automatically) ·{' '}
            <Link className="underline" href="/lenses/whiteboard">Sketch in Whiteboard</Link> (link only) ·{' '}
            <Link className="underline" href="/lenses/education">Read in Reading Room</Link> (link only) ·{' '}
            Files on your computer via the herbarium export in Spaces. Calendar page-review transfer is in Spaces and deduped.
          </p>
          <p className="mt-2">Not available yet: photo and scan uploads into captures, editing through a share link, and invite emails.</p>
        </footer>
      </div>
    </div>
  );
}
