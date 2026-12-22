'use client';

/**
 * Creative Writing — one page.
 *
 * project-list is the cabinet. Writing starts the moment the page is
 * empty — no button click needed — and stays writable through
 * "+ New page" for every page after the first. The body field is a
 * real textarea (project-create/project-update's `body` param); the
 * line gutter renumbers off its own content. Studio, word tools, and
 * Gutenberg are other macros. They are not on this screen.
 *
 * Keystroke safety: the single-letter "n" shortcut is disabled for the
 * whole time the composer is open (not just when a field happens to
 * have focus), and the body textarea is focused synchronously
 * (useLayoutEffect, before paint) the instant the composer mounts —
 * closing the race where early keystrokes land on no focused element
 * and get read as shortcut letters instead of prose.
 *
 * Narrative trail (F5): the host workspace groups this lens with
 * narrative-walk as a sibling tab, which can read as a feed relationship.
 * narrative-walk is a self-contained authored-narrative reader with no
 * backend call (lib/lenses/lens-status.ts) — nothing written here can
 * flow into it. The page says so plainly instead of leaving the tab
 * adjacency to imply a link that doesn't exist.
 *
 * Export JSON / Export CSV (F6): each saved page downloads a real file
 * built from project-get's own result (the project record plus any
 * chapters/scenes/characters/threads it owns) — not a fabricated
 * placeholder. A failed project-get surfaces its real error instead of
 * producing a silent, empty download.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { LensShell } from '@/components/lens/LensShell';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';
import { lensRun } from '@/lib/api/client';
import { WritingLocalSection } from '@/components/concord-local/LensLocalSections';
import { CreativeWritingSection, type OpenSceneRequest } from '@/components/creative-writing/CreativeWritingSection';
import { FocusOverlay, useFocusMode } from '@/components/creative-writing/galley/FocusOverlay';
import { galleyFontVars } from '@/components/creative-writing/galley/fonts';
import { PageRow } from '@/components/creative-writing/galley/PageRow';
import { countWords } from '@/components/creative-writing/galley/pageMeta';
import { WritingSearch, type SearchHit } from '@/components/creative-writing/galley/WritingSearch';
import '@/components/creative-writing/galley/galley.css';
import { SaveBar, statusText as statusLabel, type SaveStatus } from '@/components/writing/SaveBar';

interface PageRow {
  id: string;
  title: string;
  body: string;
  updatedAt?: string;
}

// Where the story walk's note went (P5): a tooltip, not a line at the top of the page.
const TRAIL_NOTE = 'Narrative trail (the sibling tab) is a separate, authored story walk — pages written here do not appear there.';

function csvCell(value: unknown): string {
  const s = value == null ? '' : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csvRow(cells: unknown[]): string {
  return cells.map(csvCell).join(',');
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function slug(title: string): string {
  return title.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'page';
}

interface ProjectGetResult {
  project?: Record<string, unknown>;
  chapters?: Array<Record<string, unknown>>;
  scenes?: Array<Record<string, unknown>>;
  characters?: Array<Record<string, unknown>>;
  threads?: Array<Record<string, unknown>>;
  wordCount?: number;
}

async function fetchFullPage(id: string): Promise<ProjectGetResult> {
  const res = await lensRun<ProjectGetResult>('creative-writing', 'project-get', { id });
  if (!res.data?.ok || !res.data.result?.project) {
    throw new Error(res.data?.error || 'Could not read that page for export.');
  }
  return res.data.result;
}

// FIX-creative-writing-007: the CSV export now carries the body in
// both shapes. The JSON export is project-get's result verbatim —
// project.body is the manuscript prose and scenes carry their own
// body — but the hand-rolled CSV dropped both, so a CSV of a page
// lost the writing itself. csvCell already quotes multiline prose.
export function buildPageCsv(full: ProjectGetResult): string {
  const scenes = Array.isArray(full.scenes) ? full.scenes : [];
  if (scenes.length > 0) {
    const header = csvRow(['id', 'title', 'chapterId', 'order', 'wordCount', 'status', 'body']);
    const rows = scenes.map((sc) => csvRow([sc.id, sc.title, sc.chapterId, sc.order, sc.wordCount, sc.status, sc.body]));
    return [header, ...rows].join('\n');
  }
  const p = full.project || {};
  const header = csvRow(['id', 'title', 'genre', 'targetWords', 'wordCount', 'createdAt', 'updatedAt', 'body']);
  const row = csvRow([p.id, p.title, p.genre, p.targetWords, full.wordCount ?? 0, p.createdAt, p.updatedAt, p.body]);
  return [header, row].join('\n');
}

type Phase = 'loading' | 'ready' | 'error';

interface RawPage {
  id?: string;
  title?: string;
  body?: string;
  updatedAt?: string;
}

function pagesFrom(rows: unknown): PageRow[] {
  if (!Array.isArray(rows)) return [];
  const out: PageRow[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = (row as RawPage).id;
    const title = (row as RawPage).title;
    if (typeof id !== 'string' || !id) continue;
    if (typeof title !== 'string' || !title.trim()) continue;
    const rawBody = (row as RawPage).body;
    const rawUpdated = (row as RawPage).updatedAt;
    out.push({ id, title: title.trim(), body: typeof rawBody === 'string' ? rawBody : '', updatedAt: typeof rawUpdated === 'string' && rawUpdated ? rawUpdated : undefined });
  }
  return out;
}

async function readPages(): Promise<PageRow[]> {
  const list = await lensRun<{ projects?: unknown }>('creative-writing', 'project-list', {});
  if (!list.data?.ok) throw new Error(list.data?.error || 'Could not read the page.');
  return pagesFrom(list.data.result?.projects);
}

type HomeTab = 'manuscripts' | 'quick';
const HOME_TABS: { id: HomeTab; label: string }[] = [
  { id: 'manuscripts', label: 'Manuscripts' },
  { id: 'quick', label: 'Quick pages' },
];

export default function CreativeWritingPage() {
  useLensNav('creative-writing');
  const [phase, setPhase] = useState<Phase>('loading');
  const [pages, setPages] = useState<PageRow[]>([]);
  const [pageQuery, setPageQuery] = useState('');
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [composing, setComposing] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>({ kind: 'idle' });
  const focus = useFocusMode();
  const bodyRef = focus.editorRef;
  const [openRequest, setOpenRequest] = useState<OpenSceneRequest | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [exportError, setExportError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [armedId, setArmedId] = useState<string | null>(null);
  const [homeTab, setHomeTab] = useState<HomeTab>('manuscripts');
  const tabRefs = useRef<Record<HomeTab, HTMLButtonElement | null>>({ manuscripts: null, quick: null });

  const pull = useCallback(async () => readPages(), []);

  useEffect(() => {
    let cancelled = false;
    pull().then((rows) => {
      if (cancelled) return;
      setPages(rows);
      setPhase('ready');
      // Writing starts immediately when the page is empty — nothing to
      // click before the first keystroke lands (F2/F3).
      if (rows.length === 0) setComposing(true);
    }).catch((err) => {
      if (cancelled) return;
      setPhase('error');
      setLoadError(err instanceof Error ? err.message : 'Could not load the page.');
    });
    return () => { cancelled = true; };
  }, [pull]);

  const load = useCallback(() => {
    setPhase('loading');
    setLoadError('');
    setActionError('');
    pull().then((rows) => {
      setPages(rows);
      setPhase('ready');
      if (rows.length === 0) setComposing(true);
    }).catch((err) => {
      setPhase('error');
      setLoadError(err instanceof Error ? err.message : 'Could not load the page.');
    });
  }, [pull]);

  // Focus the body textarea synchronously, before the browser paints —
  // the instant composing becomes true, so no keystroke can arrive
  // before a focused field exists to receive it.
  useLayoutEffect(() => {
    if (phase === 'ready' && composing && homeTab === 'quick') {
      bodyRef.current?.focus();
    }
  }, [phase, composing, homeTab, bodyRef]);

  const startCompose = useCallback(() => {
    if (busy || phase !== 'ready' || composing) return;
    setEditingId(null);
    setTitle('');
    setBody('');
    setComposing(true);
    setActionError('');
    setSaveStatus({ kind: 'idle' });
  }, [busy, phase, composing]);

  const beginEdit = useCallback((item: PageRow) => {
    if (busy || phase !== 'ready' || composing) return;
    setEditingId(item.id);
    setTitle(item.title);
    setBody(item.body);
    setComposing(true);
    setActionError('');
    setSaveStatus({ kind: 'idle' });
  }, [busy, phase, composing]);

  const cancelCompose = useCallback(() => {
    if (pages.length === 0 && !editingId) return; // nothing to go back to
    setComposing(false);
    setEditingId(null);
    setTitle('');
    setBody('');
    setActionError('');
  }, [pages.length, editingId]);

  const startNewFromEditor = useCallback(() => {
    if (busy) return;
    setEditingId(null);
    setTitle('');
    setBody('');
    setActionError('');
    setSaveStatus({ kind: 'idle' });
  }, [busy]);

  const savePage = useCallback(async () => {
    if (busy || phase !== 'ready') return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setActionError('A title is required.');
      setSaveStatus({ kind: 'error', message: 'A title is required.' });
      return;
    }
    setBusy(true);
    setActionError('');
    setSaveStatus({ kind: 'saving' });
    try {
      const created = editingId
        ? await lensRun<{ project?: { id?: string; title?: string; body?: string } }>(
          'creative-writing',
          'project-update',
          { id: editingId, title: trimmedTitle, body },
        )
        : await lensRun<{ project?: { id?: string; title?: string; body?: string } }>(
          'creative-writing',
          'project-create',
          { title: trimmedTitle, body },
        );
      const id = editingId || created.data?.result?.project?.id;
      if (!created.data?.ok || !id) {
        throw new Error(created.data?.error || 'Could not open that page.');
      }
      const rows = await readPages();
      const row = rows.find((item) => item.id === id);
      if (!row || row.title !== trimmedTitle || row.body !== body) {
        throw new Error('Opened, but the page did not read it back.');
      }
      // The editor stays open (S3): the writer keeps typing, and the
      // next save updates this same page instead of creating another.
      setPages(rows);
      setEditingId(id);
      setSaveStatus({ kind: 'saved', at: new Date() });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not open that page.';
      setActionError(message);
      setSaveStatus({ kind: 'error', message });
    } finally {
      setBusy(false);
    }
  }, [busy, phase, title, body, editingId]);

  const primaryAction = useCallback(() => {
    if (composing) { void savePage(); } else { startCompose(); }
  }, [composing, savePage, startCompose]);

  useLensCommand(
    [{
      id: 'creative-writing-new',
      keys: 'n',
      description: '+ New page',
      category: 'actions',
      action: () => { void primaryAction(); },
      // Disabled for the whole composing session, not just while a
      // field happens to have focus — a defense-in-depth second layer
      // on top of the form-field exemption every lens shortcut already
      // gets, closing the window a raw "n" keystroke in typed prose
      // (e.g. "went", "Nobody") could otherwise be read as this shortcut.
      enabled: !composing && homeTab === 'quick',
    }],
    { lensId: 'creative-writing' },
  );

  const wordCount = countWords(body);

  const exportPageJson = useCallback(async (id: string, itemTitle: string) => {
    if (exportingId) return;
    setExportingId(id);
    setExportError('');
    try {
      const full = await fetchFullPage(id);
      downloadFile(`${slug(itemTitle)}.json`, JSON.stringify(full, null, 2), 'application/json');
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Could not export that page as JSON.');
    } finally {
      setExportingId(null);
    }
  }, [exportingId]);

  const exportPageCsv = useCallback(async (id: string, itemTitle: string) => {
    if (exportingId) return;
    setExportingId(id);
    setExportError('');
    try {
      const full = await fetchFullPage(id);
      downloadFile(`${slug(itemTitle)}.csv`, buildPageCsv(full), 'text/csv');
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Could not export that page as CSV.');
    } finally {
      setExportingId(null);
    }
  }, [exportingId]);

  const visiblePages = pageQuery.trim()
    ? pages.filter((item) => item.title.toLowerCase().includes(pageQuery.trim().toLowerCase()))
    : pages;

  const onHomeTabKey = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const idx = HOME_TABS.findIndex((t) => t.id === homeTab);
    let next = idx;
    if (event.key === 'ArrowRight') next = (idx + 1) % HOME_TABS.length;
    else if (event.key === 'ArrowLeft') next = (idx - 1 + HOME_TABS.length) % HOME_TABS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = HOME_TABS.length - 1;
    else return;
    event.preventDefault();
    const id = HOME_TABS[next].id;
    setHomeTab(id);
    tabRefs.current[id]?.focus();
  };

  const openSearchHit = (hit: SearchHit) => {
    if (hit.kind === 'scene') {
      setHomeTab('manuscripts');
      setOpenRequest({ projectId: hit.projectId, sceneId: hit.id, nonce: Date.now() });
      return;
    }
    const page = pages.find((item) => item.id === hit.id);
    setHomeTab('quick');
    if (!page) return;
    setEditingId(page.id);
    setTitle(page.title);
    setBody(page.body);
    setComposing(true);
    setActionError('');
    setSaveStatus({ kind: 'idle' });
  };

  const focusButton = (
    <button
      type="button"
      className="gl-btn"
      data-testid="writing-focus-enter"
      onClick={focus.enter}
      title="Focus mode: only the page. Escape leaves."
    >
      Focus
    </button>
  );

  const bodyField = (
    <textarea
      ref={bodyRef}
      data-testid="creative-writing-body-input"
      value={body}
      onChange={(event) => { setBody(event.target.value); setSaveStatus({ kind: 'dirty' }); }}
      rows={focus.on ? undefined : Math.max(14, body.split('\n').length + 1)}
      className="gl-prose-input font-vault"
      placeholder="Start writing."
      aria-label={focus.on ? 'Body' : undefined}
    />
  );

  return (
    <LensShell lensId="creative-writing" asMain={false}>
      <div data-lens-theme="creative-writing" data-testid="galley-root" className={`gl relative min-h-full pb-12 ${galleyFontVars}`}>
        <header className="gl-top">
          <h1 className="gl-title">Creative Writing</h1>
          <span data-testid="creative-writing-trail-note" className="gl-tip" tabIndex={0} title={TRAIL_NOTE}>
            i<span className="gl-sr">{TRAIL_NOTE}</span>
          </span>
          <div role="tablist" aria-label="Writing home" className="gl-tabs">
            {HOME_TABS.map((t) => {
              const active = homeTab === t.id;
              return (
                <button
                  key={t.id}
                  ref={(el) => { tabRefs.current[t.id] = el; }}
                  type="button"
                  role="tab"
                  id={`cw-home-tab-${t.id}`}
                  aria-selected={active}
                  aria-controls={`cw-home-panel-${t.id}`}
                  tabIndex={active ? 0 : -1}
                  onClick={() => setHomeTab(t.id)}
                  onKeyDown={onHomeTabKey}
                  className="gl-tab"
                >
                  {t.label}
                </button>
              );
            })}
          </div>
          <WritingSearch onOpen={openSearchHit} />
        </header>

        {homeTab === 'manuscripts' && (
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} role="tabpanel" id="cw-home-panel-manuscripts" aria-labelledby="cw-home-tab-manuscripts" data-testid="creative-writing-studio" className="px-4 pt-4">
            <CreativeWritingSection openRequest={openRequest} />
            <p className="gl-mono mt-3">
              Writing a book? Start a manuscript above — chapters, scenes, characters and compile all live there.
              For a short piece, use Quick pages.
            </p>
          </motion.div>
        )}

        {homeTab === 'quick' && (
        <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} role="tabpanel" id="cw-home-panel-quick" aria-labelledby="cw-home-tab-quick">
        <SaveBar
          testId="creative-writing-savebar"
          variant="galley"
          composing={phase === 'ready' && composing}
          title={title}
          stats={`${wordCount} word${wordCount === 1 ? '' : 's'}`}
          status={saveStatus}
          saveLabel="Save page"
          newLabel="+ New page"
          busy={busy}
          disabled={phase !== 'ready' || busy}
          onPrimary={() => { void primaryAction(); }}
          onSave={() => { void savePage(); }}
          extra={phase === 'ready' && composing ? focusButton : undefined}
        />

        <section aria-label="Page" className="px-4 pt-6">
          <div className="gl-sheet">
              {phase === 'loading' && (
                <p data-testid="creative-writing-loading" role="status" aria-busy="true" className="gl-mono">
                  Opening the page.
                </p>
              )}
              {phase === 'error' && (
                <div data-testid="creative-writing-error" role="alert">
                  <p className="gl-prose">{loadError || 'Could not load the page.'}</p>
                  <button type="button" onClick={load} className="gl-btn mt-4">
                    Retry
                  </button>
                </div>
              )}
              {phase === 'ready' && !composing && pages.length > 0 && (
                <>
                <input
                  value={pageQuery}
                  onChange={(e) => setPageQuery(e.target.value)}
                  placeholder="Filter pages by title…"
                  aria-label="Filter pages by title"
                  className="gl-input mb-2"
                />
                {visiblePages.length === 0 ? (
                  <p className="gl-mono">No pages match &ldquo;{pageQuery.trim()}&rdquo;.</p>
                ) : (
                <ul data-testid="creative-writing-pages" className="gl-rows">
                  {visiblePages.map((item) => (
                    <PageRow
                      key={item.id}
                      item={item}
                      exporting={exportingId === item.id}
                      armed={armedId === item.id}
                      onOpen={() => beginEdit(item)}
                      onExportJson={() => { void exportPageJson(item.id, item.title); }}
                      onExportCsv={() => { void exportPageCsv(item.id, item.title); }}
                      onArm={() => setArmedId(item.id)}
                      onCancelArm={() => setArmedId(null)}
                      onDelete={async () => {
                        const res = await lensRun('creative-writing', 'project-delete', { id: item.id });
                        if (!res.data?.ok) {
                          setActionError(res.data?.error || 'Could not delete that page.');
                          return;
                        }
                        const rows = await readPages();
                        setPages(rows);
                        setArmedId(null);
                        if (rows.length === 0) {
                          setEditingId(null);
                          setTitle('');
                          setBody('');
                          setComposing(true);
                        }
                      }}
                    />
                  ))}
                </ul>
                )}
                </>
              )}
              {phase === 'ready' && composing && (
                <div className="flex flex-col gap-3">
                  <label className="gl-mono block">
                    Title
                    <input
                      data-testid="creative-writing-title"
                      value={title}
                      onChange={(event) => { setTitle(event.target.value); setSaveStatus({ kind: 'dirty' }); }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') { event.preventDefault(); bodyRef.current?.focus(); }
                      }}
                      className="gl-name-input mt-1"
                    />
                  </label>
                  {focus.on ? (
                    <p className="gl-mono">The page is open in focus mode. Press Escape to come back.</p>
                  ) : (
                    <label className="gl-mono block">
                      Body
                      {bodyField}
                    </label>
                  )}
                  {(pages.length > 0 || editingId) && (
                    <div className="flex gap-4 self-start text-[13px]">
                      <button type="button" onClick={cancelCompose} className="gl-link">
                        Back to pages
                      </button>
                      {editingId && (
                        <button type="button" onClick={startNewFromEditor} className="gl-link">
                          Start another page
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
              {actionError ? (
                <p role="alert" className="gl-prose mt-4" style={{ fontSize: 15 }}>{actionError}</p>
              ) : null}
              {exportError ? (
                <p role="alert" data-testid="creative-writing-export-error" className="gl-prose mt-4" style={{ fontSize: 15 }}>{exportError}</p>
              ) : null}
          </div>
        </section>
        {focus.on && phase === 'ready' && composing ? (
          <FocusOverlay
            title={title}
            words={`${wordCount} word${wordCount === 1 ? '' : 's'}`}
            status={statusLabel(saveStatus)}
            onExit={focus.exit}
          >
            {bodyField}
          </FocusOverlay>
        ) : null}
        </motion.div>
        )}

        {/* Concord Local: manuscript files in a granted folder, in place. */}
        <div className="mt-6 min-w-0">
          <WritingLocalSection />
        </div>
      </div>
    </LensShell>
  );
}
