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
import { LensShell } from '@/components/lens/LensShell';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';
import { lensRun } from '@/lib/api/client';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { CreativeWritingSection } from '@/components/creative-writing/CreativeWritingSection';
import { SaveBar, type SaveStatus } from '@/components/writing/SaveBar';

interface PageRow {
  id: string;
  title: string;
  body: string;
}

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
    out.push({ id, title: title.trim(), body: typeof rawBody === 'string' ? rawBody : '' });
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
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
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
  }, [phase, composing, homeTab]);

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

  const wordCount = body.split(/\s+/).filter((word) => word.trim()).length;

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

  return (
    <LensShell lensId="creative-writing" asMain={false}>
      <div data-lens-theme="creative-writing" className="relative min-h-full bg-black px-8 pb-12 pt-6">
        <h1 className="mb-5 mt-1 font-vault text-[2.25rem] leading-tight text-zinc-100 sm:text-5xl">Creative Writing</h1>
        <p data-testid="creative-writing-trail-note" className="mb-5 -mt-3 font-mono text-[12px] text-lattice-muted">
          Narrative trail (above) is a separate, authored story walk — pages written here do not appear there.
        </p>

        <div role="tablist" aria-label="Writing home" className="mb-5 flex gap-2">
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
                className={`rounded-full border px-4 py-1.5 text-[14px] transition-colors focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                  active ? 'border-amber-500 bg-amber-600/20 text-amber-200' : 'border-white/10 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {homeTab === 'manuscripts' && (
          <div role="tabpanel" id="cw-home-panel-manuscripts" aria-labelledby="cw-home-tab-manuscripts" data-testid="creative-writing-studio">
            <CreativeWritingSection />
            <p className="mt-3 font-mono text-[12px] text-lattice-muted">
              Writing a book? Start a manuscript above — chapters, scenes, characters and compile all live there.
              For a short piece, use Quick pages.
            </p>
          </div>
        )}

        {homeTab === 'quick' && (
        <div role="tabpanel" id="cw-home-panel-quick" aria-labelledby="cw-home-tab-quick">
        <SaveBar
          testId="creative-writing-savebar"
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
        />

        <section
          aria-label="Page"
          className="min-h-[22rem] overflow-hidden rounded-2xl border border-white/10 bg-zinc-950"
        >
          <div className="flex min-h-[22rem]">
            <div className="min-w-0 flex-1 py-4 pl-6 pr-6">
              {phase === 'loading' && (
                <p data-testid="creative-writing-loading" role="status" aria-busy="true" className="font-mono text-[14px] leading-7 text-lattice-muted">
                  Opening the page.
                </p>
              )}
              {phase === 'error' && (
                <div data-testid="creative-writing-error" role="alert">
                  <p className="font-mono text-[14px] leading-7 text-zinc-300">{loadError || 'Could not load the page.'}</p>
                  <button type="button" onClick={load} className="mt-4 text-[14px] text-zinc-100 underline">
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
                  className="mb-4 w-full rounded border border-white/10 bg-zinc-900 px-3 py-2 font-mono text-[13px] text-zinc-200"
                />
                {visiblePages.length === 0 ? (
                  <p className="font-mono text-[13px] text-lattice-muted">No pages match &ldquo;{pageQuery.trim()}&rdquo;.</p>
                ) : (
                <ul data-testid="creative-writing-pages" className="space-y-6">
                  {visiblePages.map((item) => (
                    <li key={item.id} className="flex items-baseline justify-between gap-4">
                      <h2 className="font-vault text-[1.5rem] leading-8 text-zinc-100">{item.title}</h2>
                      {item.body ? (
                        <div className="mt-2 flex">
                          <p
                            data-testid={`creative-writing-body-${item.id}`}
                            className="min-w-0 max-w-[66ch] flex-1 whitespace-pre-wrap font-vault text-[1.0625rem] leading-8 text-zinc-300"
                          >
                            {item.body}
                          </p>
                        </div>
                      ) : (
                        <p className="mt-1 font-mono text-[13px] text-lattice-muted">No text yet — press Edit to write.</p>
                      )}
                      <span className="flex shrink-0 gap-3 font-mono text-[12px] text-lattice-muted">
                        <button
                          type="button"
                          data-testid={`export-json-${item.id}`}
                          disabled={exportingId === item.id}
                          onClick={() => { void exportPageJson(item.id, item.title); }}
                          className="underline decoration-dotted hover:text-zinc-200 disabled:opacity-50"
                        >
                          Export JSON
                        </button>
                        <button
                          type="button"
                          data-testid={`export-csv-${item.id}`}
                          disabled={exportingId === item.id}
                          onClick={() => { void exportPageCsv(item.id, item.title); }}
                          className="underline decoration-dotted hover:text-zinc-200 disabled:opacity-50"
                        >
                          Export CSV
                        </button>
                        <button
                          type="button"
                          data-testid={`edit-page-${item.id}`}
                          onClick={() => beginEdit(item)}
                          className="underline decoration-dotted hover:text-zinc-200"
                        >
                          Edit
                        </button>
                        <StickyDeleteConfirm
                          armed={armedId === item.id}
                          onArm={() => setArmedId(item.id)}
                          onCancel={() => setArmedId(null)}
                          onConfirm={async () => {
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
                          armLabel="Delete"
                          confirmLabel={`Delete “${item.title}”?`}
                          className="underline decoration-dotted hover:text-zinc-200"
                        />
                      </span>
                    </li>
                  ))}
                </ul>
                )}
                </>
              )}
              {phase === 'ready' && composing && (
                <div className="flex flex-col gap-3">
                  <label className="block font-mono text-[13px] text-zinc-400">
                    Title
                    <input
                      data-testid="creative-writing-title"
                      value={title}
                      onChange={(event) => { setTitle(event.target.value); setSaveStatus({ kind: 'dirty' }); }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') { event.preventDefault(); bodyRef.current?.focus(); }
                      }}
                      className="mt-1 w-full max-w-[66ch] border-b border-white/15 bg-transparent pb-2 font-vault text-[1.25rem] text-zinc-100 outline-none"
                    />
                  </label>
                  <label className="block font-mono text-[13px] text-zinc-400">
                    Body
                    <textarea
                      ref={bodyRef}
                      data-testid="creative-writing-body-input"
                      value={body}
                      onChange={(event) => { setBody(event.target.value); setSaveStatus({ kind: 'dirty' }); }}
                      rows={Math.max(10, body.split('\n').length + 1)}
                      className="mt-1 block w-full max-w-[66ch] resize-y border border-white/10 bg-transparent p-3 font-vault text-[1.0625rem] leading-8 text-zinc-100 outline-none focus:border-amber-500/60"
                      placeholder="Start writing."
                    />
                  </label>
                  {(pages.length > 0 || editingId) && (
                    <div className="flex gap-4 self-start text-[13px]">
                      <button type="button" onClick={cancelCompose} className="text-lattice-muted underline">
                        Back to pages
                      </button>
                      {editingId && (
                        <button type="button" onClick={startNewFromEditor} className="text-lattice-muted underline">
                          Start another page
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
              {actionError ? (
                <p role="alert" className="mt-4 font-mono text-[14px] text-zinc-300">{actionError}</p>
              ) : null}
              {exportError ? (
                <p role="alert" data-testid="creative-writing-export-error" className="mt-4 font-mono text-[14px] text-zinc-300">{exportError}</p>
              ) : null}
            </div>
          </div>
        </section>
        </div>
        )}

      </div>
    </LensShell>
  );
}
