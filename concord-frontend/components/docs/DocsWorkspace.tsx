'use client';

/**
 * DocsWorkspace — Notion/Confluence-shape collaborative docs surface.
 * Wires the full docs domain: nested page tree, rich block editor
 * (tables, callouts, toggles, embeds, syntax-highlighted code),
 * templates gallery, version history + restore, inline comments &
 * suggestions, live multi-cursor presence, backlinks/mentions graph,
 * database (table) views and per-page share/permission controls.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  FileText, Plus, Loader2, Search,
  History, MessageSquare, Share2, Table2, Sparkles, Link2, Users,
} from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { lensRun } from '@/lib/api/client';
import { WorkThread } from '@/components/threads/WorkThread';
import { useLensStatePersistence } from '@/lib/lens-state-persistence';
import { cn } from '@/lib/utils';
import { setDocsWorkspaceSnapshot } from './docsSession';
import { downloadPageExport } from './exportPages';
import {
  requestDelete, registerDeleteReplayExecutor, DeleteReplayRefused,
  type DeleteReplayIntent,
} from './delete-safety-store';
import { ConfirmDeleteButton, DeleteReceiptToast, useDeleteSafety } from './DeleteSafety';
import { BlockEditorRow, blockDeleteLabel } from './BlockEditorRow';
import { TemplatePicker } from './TemplatePicker';
import { VersionHistoryPanel } from './VersionHistoryPanel';
import { CommentsPanel } from './CommentsPanel';
import { BacklinksPanel } from './BacklinksPanel';
import { SharePanel } from './SharePanel';
import { DatabaseViews } from './DatabaseViews';
import { usePagePresence } from './usePagePresence';
import type { Block, Page, PageMeta } from './types';

const BLOCK_TYPES: { id: string; label: string }[] = [
  { id: 'paragraph', label: 'Text' },
  { id: 'heading1', label: 'Heading 1' },
  { id: 'heading2', label: 'Heading 2' },
  { id: 'heading3', label: 'Heading 3' },
  { id: 'bulleted_list', label: 'Bulleted list' },
  { id: 'numbered_list', label: 'Numbered list' },
  { id: 'todo', label: 'To-do' },
  { id: 'code', label: 'Code' },
  { id: 'quote', label: 'Quote' },
  { id: 'callout', label: 'Callout' },
  { id: 'toggle', label: 'Toggle' },
  { id: 'table', label: 'Table' },
  { id: 'embed', label: 'Embed' },
  { id: 'divider', label: 'Divider' },
];

type Tab = 'editor' | 'database';
type SidePanel = 'none' | 'versions' | 'comments' | 'backlinks' | 'share';

export const DOCS_NEW_EVENT = 'docs:new';
let docsNewPending = false;
export function requestNewDoc() {
  docsNewPending = true;
  window.dispatchEvent(new Event(DOCS_NEW_EVENT));
}

/**
 * The page title field (S-DOCS-3 / F13). Edits are local and commit on
 * blur/Enter — the previous form fired page-update per keystroke. An
 * empty title is refused visibly (the server keeps the stored title,
 * so accepting the keystrokes would desync editor and list silently),
 * and a server refusal (a duplicate title — [[title]] links resolve
 * by title) reverts the field and names the reason.
 */
function PageTitleField({ title, pageId, onCommit, onNotice, focusOnMount }: {
  title: string;
  pageId: string;
  onCommit: (t: string) => Promise<boolean>;
  onNotice: (msg: string | null) => void;
  focusOnMount?: boolean;
}) {
  const [draft, setDraft] = useState(title);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const focusedFor = useRef<string | null>(null);
  useEffect(() => { setDraft(title); }, [title, pageId]);
  // FIX-docs-002: a freshly created page takes keyboard focus in its title
  // (the Notion/Docs create flow). Without this, focus stayed on the
  // still-focused "New page" button, so the user's next Enter re-clicked
  // it and minted a second page.
  useEffect(() => {
    if (focusOnMount && focusedFor.current !== pageId) {
      focusedFor.current = pageId;
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [focusOnMount, pageId]);
  const commit = async () => {
    const t = draft.trim();
    if (t === title) return;
    if (!t) {
      setDraft(title);
      onNotice('A page needs a title — the rename was reverted.');
      return;
    }
    const ok = await onCommit(t);
    if (!ok) setDraft(title);
  };
  return (
    <input ref={inputRef} value={draft} onChange={e => setDraft(e.target.value)} onBlur={() => void commit()}
      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      aria-label="Page title"
      className="flex-1 bg-transparent text-lg font-bold text-zinc-100 focus:outline-none border-b border-transparent focus:border-zinc-700" />
  );
}

export function DocsWorkspace() {
  const [pages, setPages] = useState<PageMeta[]>([]);
  const [active, setActive] = useState<Page | null>(null);
  const { restore, persist } = useLensStatePersistence('docs');
  const didRestore = useRef(false);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<{ id: string; kind?: string; title: string; icon: string; snippet?: string }[] | null>(null);
  const [tab, setTab] = useState<Tab>('editor');
  const [side, setSide] = useState<SidePanel>('none');
  const [showTemplates, setShowTemplates] = useState(false);
  const [openCommentCount, setOpenCommentCount] = useState(0);
  const [titleNotice, setTitleNotice] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<{ text: string; ok: boolean } | null>(null);

  const refreshTree = useCallback(async () => {
    const r = await lensRun('docs', 'page-list', {});
    setPages((r.data?.result?.pages as PageMeta[]) || []);
    setLoading(false);
  }, []);
  useEffect(() => { void refreshTree(); }, [refreshTree]);

  // Before paint, so Publish never sees a page behind the one on screen.
  useLayoutEffect(() => {
    setDocsWorkspaceSnapshot({ pages, active });
  }, [pages, active]);

  const openPage = useCallback(async (id: string) => {
    const r = await lensRun('docs', 'page-detail', { id });
    if (r.data?.ok && r.data.result?.page) {
      setActive(r.data.result.page as Page);
      persist({ pageId: id });
    }
  }, [persist]);

  // A link to one page wins over the page that was open last time.
  const linked = useSearchParams()?.get('page') || '';
  const followed = useRef('');
  useEffect(() => {
    if (loading || !linked || followed.current === linked) return;
    followed.current = linked; didRestore.current = true;
    if (pages.some((p) => p.id === linked)) void openPage(linked);
  }, [loading, linked, pages, openPage]);
  useEffect(() => {
    if (loading || didRestore.current) return;
    didRestore.current = true;
    const saved = restore();
    const id = typeof saved?.pageId === 'string' ? saved.pageId : '';
    if (id && pages.some((p) => p.id === id)) void openPage(id);
  }, [loading, pages, restore, openPage]);
  const reloadActive = useCallback(async () => {
    if (active) {
      const r = await lensRun('docs', 'page-detail', { id: active.id });
      if (r.data?.ok) setActive(r.data.result?.page as Page);
    }
  }, [active]);

  // Reload-survival replay: a delete confirmed before a hard reload
  // left its intent persisted; replay it now so the item stays gone.
  // "Not found" means the original commit landed before the page
  // died — that is done, not a refusal.
  useEffect(() => {
    const runReplay = async (intent: DeleteReplayIntent) => {
      const r = await lensRun('docs', intent.action, intent.params);
      if (r.data && r.data.ok === false) {
        const message = String(r.data.error || `${intent.action} failed`);
        if (!/not found/i.test(message)) throw new DeleteReplayRefused(message);
      }
      await refreshTree();
      if (intent.action === 'block-delete') await reloadActive();
    };
    const offPage = registerDeleteReplayExecutor('page-delete', runReplay);
    const offBlock = registerDeleteReplayExecutor('block-delete', runReplay);
    return () => { offPage(); offBlock(); };
  }, [refreshTree, reloadActive]);

  // ── Live presence (multi-cursor) ──────────────────────────────────────
  const presence = usePagePresence(active?.id ?? null);

  // ── Open-comment badge ────────────────────────────────────────────────
  useEffect(() => {
    if (!active) { setOpenCommentCount(0); return; }
    let alive = true;
    void lensRun('docs', 'comment-list', { pageId: active.id, openOnly: true })
      .then((r) => { if (alive) setOpenCommentCount(Number(r.data?.result?.count ?? 0)); });
    return () => { alive = false; };
  }, [active]);

  const [freshPageId, setFreshPageId] = useState<string | null>(null);
  // One create at a time (FIX-docs-002). Until the new page opens and its title
  // field takes focus, focus is still on "New doc": an Enter or a second click in
  // that window used to create a second page.
  const creatingRef = useRef(false);
  async function createPage(parentId: string | null) {
    if (creatingRef.current) return;
    creatingRef.current = true;
    try {
      const r = await lensRun('docs', 'page-create', parentId ? { parentId } : {});
      await refreshTree();
      if (r.data?.ok) {
        const id = r.data.result?.page.id as string;
        await openPage(id);
        setFreshPageId(id);
      }
    } finally {
      creatingRef.current = false;
    }
  }
  const createRootRef = useRef<() => void>(() => {});
  useEffect(() => {
    createRootRef.current = () => { void createPage(null); };
  });
  useEffect(() => {
    const run = () => {
      docsNewPending = false;
      createRootRef.current();
    };
    if (docsNewPending) run();
    window.addEventListener(DOCS_NEW_EVENT, run);
    return () => window.removeEventListener(DOCS_NEW_EVENT, run);
  }, []);

  // Delete safety (S1 / F1): a confirmed delete registers with the
  // undo-window registry instead of executing instantly. The page
  // leaves the tree at once (the pending filter below) and the
  // page-delete macro runs only when the window lapses; Undo inside
  // the window cancels it outright. Both delete surfaces — the
  // editor's Delete page and the tree rows — funnel through here.
  function deletePage(id: string) {
    const label = pages.find((p) => p.id === id)?.title || active?.title || 'Untitled page';
    if (active?.id === id) {
      setActive(null);
      persist({ pageId: '' });
    }
    requestDelete({
      key: `page:${id}`,
      label,
      replay: { action: 'page-delete', params: { id } },
      commit: async () => {
        const r = await lensRun('docs', 'page-delete', { id });
        await refreshTree();
        if (r.data && r.data.ok === false) {
          throw new Error(String(r.data.error || 'page-delete failed'));
        }
      },
    });
  }
  async function renamePage(title: string): Promise<{ ok: boolean; error?: string }> {
    if (!active) return { ok: false };
    const r = await lensRun('docs', 'page-update', { id: active.id, title });
    if (!r.data?.ok) {
      return { ok: false, error: r.data?.error || 'Rename failed.' };
    }
    setActive({ ...active, title });
    await refreshTree();
    return { ok: true };
  }
  async function setIcon(icon: string) {
    if (!active || !icon.trim()) return;
    await lensRun('docs', 'page-update', { id: active.id, icon: icon.trim() });
    setActive({ ...active, icon: icon.trim() });
    await refreshTree();
  }
  async function movePage(id: string, parentId: string | null) {
    await lensRun('docs', 'page-move', { id, parentId });
    await refreshTree();
  }

  async function addBlock(type: string, afterId?: string) {
    if (!active) return;
    await lensRun('docs', 'block-add', { pageId: active.id, type, text: '', afterId });
    await reloadActive();
  }
  async function updateBlock(blockId: string, patch: Partial<Block>) {
    if (!active) return;
    await lensRun('docs', 'block-update', { pageId: active.id, blockId, ...patch });
    await reloadActive();
  }
  // Block delete rides the same safeguard as page/database deletes
  // (S1 follow-up; the Lead's ruling that S1's confirmation policy
  // extends to block-level delete — uniform coverage for
  // user-authored content, the deferred-commit Undo window as the
  // proportionate form). A confirmed block delete registers with the
  // registry: the block leaves the editor at once (the pending
  // filter at render) and the block-delete macro runs only when the
  // window lapses; Undo cancels it outright.
  function deleteBlock(blockId: string) {
    if (!active) return;
    const pageId = active.id;
    const block = active.blocks.find((b) => b.id === blockId);
    requestDelete({
      key: `block:${pageId}:${blockId}`,
      label: block ? blockDeleteLabel(block) : 'block',
      replay: { action: 'block-delete', params: { pageId, blockId } },
      commit: async () => {
        const r = await lensRun('docs', 'block-delete', { pageId, blockId });
        await reloadActive();
        if (r.data && r.data.ok === false) {
          throw new Error(String(r.data.error || 'block-delete failed'));
        }
      },
    });
  }
  async function reorderBlock(blockId: string, direction: 'up' | 'down') {
    if (!active) return;
    await lensRun('docs', 'block-reorder', { pageId: active.id, blockId, direction });
    await reloadActive();
  }

  const searchRunRef = useRef(0);
  const runSearch = useCallback(async (raw: string) => {
    const q = raw.trim();
    if (!q) { setResults(null); return; }
    const run = ++searchRunRef.current;
    const r = await lensRun('docs', 'docs-search', { query: q });
    if (run !== searchRunRef.current) return; // a newer keystroke superseded this run
    setResults((r.data?.result?.results as { id: string; kind?: string; title: string; icon: string; snippet?: string }[]) || []);
  }, []);

  // Search runs as the user types (S3 / F2). The control previously
  // searched only on Enter, so typing accepted input and changed
  // nothing — the tree below kept listing every page. Debounced;
  // Enter still runs the search immediately.
  useEffect(() => {
    if (!search.trim()) { setResults(null); return; }
    const t = setTimeout(() => { void runSearch(search); }, 250);
    return () => clearTimeout(t);
  }, [search, runSearch]);

  async function snapshotNow() {
    if (!active) return;
    await lensRun('docs', 'version-snapshot', { pageId: active.id });
    setSide('versions');
  }

  // Pages inside their delete undo window are hidden from the tree
  // (they still exist server-side until the window lapses).
  const { pendingKeys } = useDeleteSafety();
  const pendingPageIds = useMemo(
    () => new Set(pendingKeys.filter((k) => k.startsWith('page:')).map((k) => k.slice('page:'.length))),
    [pendingKeys],
  );
  const topLevel = useMemo(
    () => pages.filter((p) => !p.parentId && !pendingPageIds.has(p.id)),
    [pages, pendingPageIds],
  );
  const childrenOf = useCallback(
    (id: string) => pages.filter((p) => p.parentId === id && !pendingPageIds.has(p.id)),
    [pages, pendingPageIds],
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center py-6 text-zinc-400">
        <Loader2 className="w-4 h-4 animate-spin" />
      </div>
    );
  }

  return (
    <div>
      <DeleteReceiptToast />
      <WorkThread on={active ? `docs.page:${active.id}` : null} within="docs" stamp={active ? `${active.title}${active.blocks.length}` : undefined} />
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <FileText className="w-4 h-4 text-zinc-300" />
        <h3 className="text-sm font-bold text-zinc-100">Docs Workspace</h3>
        <div className="ml-auto flex items-center gap-1 rounded-lg border border-zinc-800 p-0.5">
          <button onClick={() => setTab('editor')}
            className={cn('px-2 py-0.5 rounded text-[11px]', tab === 'editor' ? 'bg-zinc-700 text-zinc-100' : 'text-zinc-400')}>
            Pages
          </button>
          <button onClick={() => setTab('database')}
            className={cn('px-2 py-0.5 rounded text-[11px] flex items-center gap-1', tab === 'database' ? 'bg-zinc-700 text-zinc-100' : 'text-zinc-400')}>
            <Table2 className="w-3 h-3" /> Databases
          </button>
        </div>
      </div>

      {tab === 'database' ? (
        <DatabaseViews />
      ) : (
        <div className="grid lg:grid-cols-[230px_1fr_300px] sm:grid-cols-[230px_1fr] gap-3">
          {/* Page tree */}
          <div>
            <div className="flex gap-1 mb-2">
              <div className="relative flex-1">
                <Search className="w-3 h-3 text-zinc-400 absolute left-2 top-1/2 -translate-y-1/2" />
                <input value={search} onChange={e => setSearch(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') void runSearch(search); }}
                  placeholder="Search" className="w-full bg-zinc-950 border border-zinc-800 rounded pl-6 pr-2 py-1 text-xs text-zinc-200" />
              </div>
              <button onClick={() => createPage(null)} title="New page"
                className="px-1.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200"><Plus className="w-3.5 h-3.5" /></button>
              <button onClick={() => setShowTemplates(true)} title="New from template"
                className="px-1.5 py-1 rounded bg-indigo-900/50 hover:bg-indigo-800/60 text-indigo-200"><Sparkles className="w-3.5 h-3.5" /></button>
            </div>
            {results ? (
              <div>
                <p className="text-[10px] text-zinc-400 mb-1">
                  {results.length} results{' '}
                  <button onClick={() => { setResults(null); setSearch(''); }} className="text-zinc-400 underline">clear</button>
                </p>
                {results.length === 0 && (
                  <p className="text-[11px] text-zinc-400 italic px-2">
                    No pages match &ldquo;{search.trim()}&rdquo;.
                  </p>
                )}
                {results.map(r => (
                  <button key={r.id} onClick={() => { if (r.kind === 'database') { setTab('database'); } else { void openPage(r.id); } setResults(null); }}
                    className="block w-full text-left px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 rounded">
                    <span className="truncate block">{r.icon} {r.title}{r.kind === 'database' && <span className="ml-1 text-[9px] uppercase tracking-wide text-zinc-400">Database</span>}</span>
                    {r.snippet && <span className="block text-[10px] text-zinc-400 truncate">{r.snippet}</span>}
                  </button>
                ))}
              </div>
            ) : (
              <ul className="space-y-0.5">
                {topLevel.length === 0 && <li className="text-[11px] text-zinc-400 italic">No pages — create one.</li>}
                {topLevel.map(p => (
                  <PageTreeNode key={p.id} page={p} depth={0} activeId={active?.id} childrenOf={childrenOf}
                    onOpen={openPage} onAddChild={(id) => createPage(id)} onDelete={deletePage}
                    onMoveToRoot={(id) => movePage(id, null)} />
                ))}
              </ul>
            )}
          </div>

          {/* Editor */}
          {active ? (
            <div className="bg-zinc-900/40 border border-zinc-800 rounded-lg p-3">
              <div className="flex items-center gap-2 mb-2">
                <input value={active.icon} onChange={e => setIcon(e.target.value)} maxLength={4}
                  className="w-9 text-center text-xl bg-transparent" />
                <PageTitleField title={active.title} pageId={active.id} focusOnMount={active.id === freshPageId}
                  onCommit={async (t) => { const r = await renamePage(t); if (!r.ok) setTitleNotice(r.error ?? 'Rename failed.'); else setTitleNotice(null); return r.ok; }}
                  onNotice={setTitleNotice} />
                <ConfirmDeleteButton itemLabel={active.title || 'Untitled page'} deleteTitle="Delete page"
                  onConfirm={() => deletePage(active.id)} iconClassName="w-4 h-4"
                  className="p-1 text-rose-400 hover:bg-rose-500/10 rounded" />
              </div>
              {titleNotice && (
                <p className="text-[11px] text-amber-300 mb-1">{titleNotice}</p>
              )}
              {exportNotice && (
                <p className={`text-[11px] mb-1 ${exportNotice.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{exportNotice.text}</p>
              )}

              {/* page toolbar */}
              <div className="flex flex-wrap items-center gap-1 mb-3 pb-2 border-b border-zinc-800">
                <button onClick={snapshotNow}
                  className="px-1.5 py-0.5 text-[10px] rounded border border-zinc-800 text-zinc-400 hover:text-zinc-100 hover:border-zinc-600">
                  Save version
                </button>
                <button onClick={() => { try { const filename = downloadPageExport(active); setExportNotice({ text: `Exported ${filename} — check your downloads.`, ok: true }); } catch { setExportNotice({ text: 'Export failed — the page could not be downloaded.', ok: false }); } }} data-testid="docs-export-page"
                  className="px-1.5 py-0.5 text-[10px] rounded border border-zinc-800 text-zinc-400 hover:text-zinc-100 hover:border-zinc-600">
                  Export page
                </button>
                <PanelTab icon={<History className="w-3 h-3" />} label="History" active={side === 'versions'}
                  onClick={() => setSide(side === 'versions' ? 'none' : 'versions')} />
                <PanelTab icon={<MessageSquare className="w-3 h-3" />} label="Comments" active={side === 'comments'}
                  badge={openCommentCount} onClick={() => setSide(side === 'comments' ? 'none' : 'comments')} />
                <PanelTab icon={<Link2 className="w-3 h-3" />} label="Backlinks" active={side === 'backlinks'}
                  onClick={() => setSide(side === 'backlinks' ? 'none' : 'backlinks')} />
                <PanelTab icon={<Share2 className="w-3 h-3" />} label="Share" active={side === 'share'}
                  onClick={() => setSide(side === 'share' ? 'none' : 'share')} />
                {presence.cursors.length > 0 && (
                  <span className="ml-auto flex items-center gap-1 text-[10px] text-zinc-400">
                    <Users className="w-3 h-3" />
                    {presence.cursors.map(c => (
                      <span key={c.sessionId} title={c.name}
                        className="w-2 h-2 rounded-full inline-block" style={{ background: c.color }} />
                    ))}
                    {presence.cursors.length} editing
                  </span>
                )}
              </div>

              <div className="space-y-1">
                {active.blocks
                  .filter(b => !pendingKeys.includes(`block:${active.id}:${b.id}`))
                  .map(b => (
                    <BlockEditorRow key={b.id} block={b}
                      cursors={presence.cursors.filter(c => c.blockId === b.id)}
                      onChange={(patch) => updateBlock(b.id, patch)}
                      onDelete={() => deleteBlock(b.id)}
                      onUp={() => reorderBlock(b.id, 'up')}
                      onDown={() => reorderBlock(b.id, 'down')}
                      onFocus={() => presence.ping(b.id)} />
                  ))}
                {active.blocks.length === 0 && (
                  <p className="text-[11px] text-zinc-400 italic py-2">Empty page — add a block below.</p>
                )}
              </div>

              <div className="mt-3 flex items-center gap-1 flex-wrap">
                <span className="text-[10px] text-zinc-400">Add block:</span>
                {BLOCK_TYPES.map(t => (
                  <button key={t.id} onClick={() => addBlock(t.id)}
                    className="px-1.5 py-0.5 text-[10px] rounded border border-zinc-800 text-zinc-400 hover:text-zinc-100 hover:border-zinc-600">
                    {t.label}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[10px] text-zinc-400">
                Tip: write <code className="text-zinc-400">[[Page title]]</code> in any block to link pages — they appear in Backlinks.
              </p>
            </div>
          ) : (
            <div className="bg-zinc-900/20 border border-dashed border-zinc-800 rounded-lg flex items-center justify-center text-xs text-zinc-400 min-h-[160px]">
              Select or create a page.
            </div>
          )}

          {/* Side panel */}
          {active && side !== 'none' && (
            <div className="bg-zinc-950/60 border border-zinc-800 rounded-lg p-3 lg:block">
              {side === 'versions' && (
                <VersionHistoryPanel pageId={active.id} onRestored={reloadActive} />
              )}
              {side === 'comments' && (
                <CommentsPanel page={active} onChanged={() => {
                  void reloadActive();
                  void lensRun('docs', 'comment-list', { pageId: active.id, openOnly: true })
                    .then((r) => setOpenCommentCount(Number(r.data?.result?.count ?? 0)));
                }} />
              )}
              {side === 'backlinks' && (
                <BacklinksPanel pageId={active.id} onOpenPage={openPage} />
              )}
              {side === 'share' && (
                <SharePanel pageId={active.id} />
              )}
            </div>
          )}
        </div>
      )}

      {showTemplates && (
        <TemplatePicker
          onClose={() => setShowTemplates(false)}
          onApplied={async (pageId) => {
            setShowTemplates(false);
            await refreshTree();
            await openPage(pageId);
          }} />
      )}
    </div>
  );
}

function PanelTab({ icon, label, active, badge, onClick }: {
  icon: React.ReactNode; label: string; active: boolean; badge?: number; onClick: () => void;
}) {
  return (
    <button onClick={onClick}
      className={cn('px-1.5 py-0.5 text-[10px] rounded border flex items-center gap-1',
        active ? 'border-indigo-600 bg-indigo-900/40 text-indigo-200' : 'border-zinc-800 text-zinc-400 hover:text-zinc-100 hover:border-zinc-600')}>
      {icon} {label}
      {badge ? <span className="bg-rose-600 text-white rounded-full px-1 text-[9px]">{badge}</span> : null}
    </button>
  );
}

function PageTreeNode({ page, depth, activeId, childrenOf, onOpen, onAddChild, onDelete, onMoveToRoot }: {
  page: PageMeta; depth: number; activeId?: string;
  childrenOf: (id: string) => PageMeta[];
  onOpen: (id: string) => void; onAddChild: (id: string) => void;
  onDelete: (id: string) => void; onMoveToRoot: (id: string) => void;
}) {
  const kids = childrenOf(page.id);
  const dragRef = useRef(false);
  return (
    <li>
      <div
        draggable
        onDragStart={() => { dragRef.current = true; }}
        onDragEnd={() => { dragRef.current = false; }}
        className={cn('group flex items-center gap-1 rounded px-1.5 py-1 hover:bg-zinc-800', activeId === page.id && 'bg-zinc-800')}
        style={{ paddingLeft: `${6 + depth * 12}px` }}>
        <button onClick={() => onOpen(page.id)} className="flex-1 min-w-0 text-left text-xs text-zinc-300 truncate">
          {page.icon} {page.title}
        </button>
        {page.parentId && (
          <button onClick={() => onMoveToRoot(page.id)} title="Move to top level"
            className="opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-zinc-200 text-[9px]">↑root</button>
        )}
        <button onClick={() => onAddChild(page.id)} title="Add sub-page"
          className="opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-zinc-200"><Plus className="w-3 h-3" /></button>
        <ConfirmDeleteButton itemLabel={page.title || 'Untitled page'} deleteTitle="Delete"
          onConfirm={() => onDelete(page.id)} iconClassName="w-3 h-3"
          className="opacity-0 group-hover:opacity-100 text-rose-400" />
      </div>
      {kids.length > 0 && (
        <ul>
          {kids.map(k => (
            <PageTreeNode key={k.id} page={k} depth={depth + 1} activeId={activeId} childrenOf={childrenOf}
              onOpen={onOpen} onAddChild={onAddChild} onDelete={onDelete} onMoveToRoot={onMoveToRoot} />
          ))}
        </ul>
      )}
    </li>
  );
}
