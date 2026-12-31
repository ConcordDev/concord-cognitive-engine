'use client';

/**
 * App Maker — Lively Studio (v2 approved look 2026-12-22 17:47 ET).
 * Warm off-white, chunky rounded cards, coral sole primary, category
 * colours on numbered snap-together part tiles. Rooms once:
 * Apps · Editor · Data · Workflows · Connectors · Components · Ask ·
 * Code · Preview · Publish · History.
 *
 * Honesty: a part snaps in only when its page is saved (unsaved parts
 * are labelled unsaved, preview shows saved state); publish = a
 * confirmed snapshot in History, never a hosted link (Copy link stays
 * disabled, no URL is invented); saved state only from server
 * responses; counts reconcile from kit-board; preview rows are
 * session TEST data; connector credentials are never stored (hint
 * only server-side, never exported); Ask is a deterministic checklist
 * from real state, labelled not a chat/AI. Old Studio/Compute/Apps/
 * Packages panels are unmounted, records preserved.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import './lively.css';

const TABS = ['Apps', 'Editor', 'Data', 'Workflows', 'Connectors', 'Components', 'Ask', 'Code', 'Preview', 'Publish', 'History'] as const;
type Tab = (typeof TABS)[number];
const CORAL = 'var(--lv-coral)';
const STARTER_COLORS: Record<string, string> = {
  inventory: 'var(--lv-coral)', booking: '#38BDF8', habit: '#2DD4BF',
  rsvp: '#A78BFA', recipe: '#FACC15', club: '#4ADE80',
};
const CAT_COLORS: Record<string, string> = {
  input: 'var(--lv-coral)', display: '#38BDF8', data: '#A78BFA', container: '#FACC15',
};

const HUMAN: Record<string, string> = {
  project_not_found: 'That app no longer exists in your studio — pick another app.',
  page_not_found: 'That page no longer exists — reload the studio.',
  table_not_found: 'That table no longer exists in this app.',
  table_name_exists: 'A table with that name already exists in this app.',
  workflow_not_found: 'That workflow no longer exists in this app.',
  connector_not_found: 'That connector no longer exists in this app.',
  component_not_found: 'That component no longer exists in this app.',
  listing_not_found: 'That marketplace listing is no longer available.',
  not_publisher: 'Only the builder who published that listing can unpublish it.',
  version_not_found: 'That snapshot no longer exists.',
  unknown_starter: 'Pick one of the starters shown, or start blank.',
  unknown_connector_kind: 'Pick one of the connector kinds shown.',
  cannot_delete_last_page: 'An app keeps at least one page.',
  name_required: 'Give the app a name first.',
  invalid_date: 'Give a real date for the reminder.',
  invalid_time: 'Give a real time (HH:MM) for the reminder.',
  invalid_import: 'That file could not be imported — nothing was imported.',
  invalid_input: 'Check the highlighted details — nothing was saved.',
};
export function humaniseKitError(raw: unknown): string {
  const msg = String((raw as any)?.message || raw || 'That did not work.');
  if (HUMAN[msg]) return HUMAN[msg];
  // Server messages are already human; raw snake_case codes never surface.
  if (/^[a-z][a-z0-9_]*$/.test(msg)) return 'That did not work — nothing was saved. Try again.';
  return msg;
}
async function run(action: string, input: Record<string, unknown> = {}) {
  const r: any = await lensRun({ domain: 'app-maker', action, input, inlineError: true });
  const d = r?.data;
  if (!d || d.ok === false) throw new Error(humaniseKitError(d?.message || d?.error));
  const payload = d.result ?? d;
  if (payload?.ok === false) throw new Error(humaniseKitError(payload.message || payload.error));
  return payload;
}

export function LivelyStudio() {
  const [board, setBoard] = useState<any>(null);
  const [loadError, setLoadError] = useState('');
  const [tab, setTab] = useState<Tab>('Apps');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [newName, setNewName] = useState('');
  const [pageId, setPageId] = useState('');
  const [elements, setElements] = useState<any[]>([]);
  const [dirty, setDirty] = useState(false);
  // One on-page ask for anything that deletes, restores, unpublishes or
  // discards unsaved work. It replaces the browser's confirm box.
  const [ask, setAsk] = useState<{ q: string; yes: string; go: () => unknown } | null>(null);
  const askFirst = (q: string, yes: string, go: () => unknown) => setAsk({ q, yes, go });
  const [selectedEl, setSelectedEl] = useState('');
  const [partSearch, setPartSearch] = useState('');
  const [tableName, setTableName] = useState('');
  const [fieldForm, setFieldForm] = useState({ tableId: '', name: '', type: 'text' });
  const [wfForm, setWfForm] = useState({ name: '', trigger: 'button_click', action: 'show_toast', target: '' });
  const [connForm, setConnForm] = useState({ name: '', kind: 'rest', endpoint: '', method: 'GET', authMode: 'none', credential: '' });
  const [connTest, setConnTest] = useState('');
  const [libraryName, setLibraryName] = useState('');
  const [market, setMarket] = useState<any[]>([]);
  const [previewHtml, setPreviewHtml] = useState('');
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [calDate, setCalDate] = useState('');
  const [calTime, setCalTime] = useState('09:00');
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async (projectId?: string) => {
    try {
      const b = await run('kit-board', projectId ? { projectId } : {});
      setBoard(b);
      return b;
    } catch (e: any) { setLoadError(humaniseKitError(e)); return null; }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // Bare N focuses the new-app input (F7 regression contract), never while typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'n' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const el = document.getElementById('new-app-name');
      if (el) { e.preventDefault(); el.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const sel = board?.selected || null;
  const page = useMemo(() => sel?.pages?.find((p: any) => p.id === pageId) || sel?.pages?.[0] || null, [sel, pageId]);
  useEffect(() => {
    if (page && !dirty) { setElements(page.elements || []); setPageId(page.id); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page?.id, sel?.id, sel?.updatedAt]);

  const act = async (fn: () => Promise<any>, reloadProjectId?: string) => {
    setBusy(true); setError('');
    try {
      const r = await fn();
      if (r?.note) setNotice(r.note);
      if (r?.board) setBoard(r.board);
      else await load(reloadProjectId === '' ? undefined : reloadProjectId || sel?.id);
      return r;
    } catch (e: any) { setError(humaniseKitError(e)); return null; }
    finally { setBusy(false); }
  };

  if (!board) return (
    <section aria-label="App Maker Lively Studio" className="lv-root rounded-[28px] bg-[color:var(--lv-bg)] p-5 text-[color:var(--lv-ink)]">
      <p role={loadError ? 'alert' : 'status'} className="text-[17px] font-extrabold">{loadError ? 'The studio could not be opened just now.' : 'Opening the studio…'}</p>
      {loadError && (
        <>
          <p className="mt-1 text-sm opacity-75">{loadError}</p>
          <button type="button" className="mt-3 min-h-11 rounded-full px-5 py-2.5 text-[15px] font-extrabold text-white" style={{ backgroundColor: CORAL }}
            onClick={() => { setLoadError(''); void load(); }}>Retry</button>
        </>
      )}
    </section>
  );

  const card = 'rounded-3xl border-2 border-[color:color-mix(in_srgb,var(--lv-ink)_10%,transparent)] bg-[color:var(--lv-card)] p-4 shadow-[0_2px_0_var(--lv-lift)]';
  const input = 'w-full min-h-11 rounded-2xl border-2 border-[color:color-mix(in_srgb,var(--lv-ink)_15%,transparent)] bg-[color:var(--lv-bg)] px-3 py-2 text-sm text-[color:var(--lv-ink)] placeholder:text-[color:color-mix(in_srgb,var(--lv-ink)_40%,transparent)]';
  const primary = 'min-h-11 rounded-full px-5 py-2.5 text-[15px] font-extrabold text-white disabled:opacity-50';
  const ghost = 'min-h-11 rounded-full border-2 border-[color:color-mix(in_srgb,var(--lv-ink)_20%,transparent)] bg-[color:var(--lv-card)] px-4 py-2 text-sm font-bold text-[color:var(--lv-ink)] disabled:opacity-50';
  const shownApps = board.projects.filter((p: any) => p.name.toLowerCase().includes(search.toLowerCase()));
  const stepsBar = (
    <div className={`${card} mt-4`}>
      <p className="text-[17px] font-extrabold">Build it like a kit — snap parts together, ship for real</p>
      <ol className="mt-3 grid gap-2 sm:grid-cols-5">
        {board.steps.map((s: any) => (
          <li key={s.n} className={`rounded-2xl border-2 p-3 ${s.done ? 'border-[color:color-mix(in_srgb,var(--lv-ink)_15%,transparent)] bg-[color:var(--lv-wash)]' : 'border-dashed border-[color:color-mix(in_srgb,var(--lv-ink)_25%,transparent)] bg-[color:var(--lv-card)]'}`}>
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[13px] font-extrabold text-white"
              style={{ backgroundColor: s.done ? CORAL : '#B8A99A' }}>{s.n}</span>
            <span className="mt-1.5 block text-[14px] font-extrabold">{s.label}{s.done ? ' ✓' : ''}</span>
            <span className="block text-[12px] leading-snug opacity-70">{s.basis}</span>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-[12.5px] opacity-65">A new step is drawn only when the real record exists — step 5 only when a snapshot is confirmed. Snapshot diffs are counted from the two stored snapshots.</p>
    </div>
  );
  const needApp = !sel && (
    <div className={`${card} mt-4`}>
      <p className="font-extrabold">No app yet — start something first.</p>
      <p className="text-sm opacity-75">Pick a starter or start blank in Apps; every other room works on that real app.</p>
      <button type="button" className={`${primary} mt-3`} style={{ backgroundColor: CORAL }} onClick={() => setTab('Apps')}>Go to Apps</button>
    </div>
  );

  return (
    <section aria-label="App Maker Lively Studio" className="lv-root rounded-[28px] bg-[color:var(--lv-bg)] p-3 text-[color:var(--lv-ink)] sm:p-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <nav aria-label="App Maker rooms" className="no-scrollbar flex max-w-full flex-nowrap gap-1 overflow-x-auto pb-1">
          {TABS.map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} aria-current={tab === t ? 'page' : undefined}
              className="relative inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full px-3.5 py-2 text-[14.5px] font-bold transition-colors"
              style={tab === t ? { color: 'var(--lv-bg)' } : { color: 'var(--lv-ink)', opacity: 0.72 }}>
              {/* A lively blob bounces over to the open room. */}
              {tab === t && (
                <motion.span layoutId="lv-room-blob" aria-hidden className="absolute inset-0 rounded-full bg-[color:var(--lv-ink)]"
                  transition={{ type: 'spring', stiffness: 460, damping: 30 }} />
              )}
              <span className="relative">{t}</span>
            </button>
          ))}
        </nav>
        <span className="ml-auto text-[13px] font-bold opacity-80">
          {board.total} app{board.total === 1 ? '' : 's'} · {board.draftCount} draft · {board.snapshottedCount} snapshot confirmed
          {sel ? ` · open: ${sel.name} (${sel.state})` : ''}
        </span>
      </div>
      {notice && !error && <p role="status" className="mt-3 rounded-2xl border-2 border-[color:color-mix(in_srgb,var(--lv-ink)_10%,transparent)] bg-[color:var(--lv-card)] px-4 py-2.5 text-sm font-semibold">{notice}</p>}
      {error && <p role="alert" className="mt-3 rounded-2xl border-2 border-[color:color-mix(in_srgb,var(--lv-ink)_25%,transparent)] bg-[color:var(--lv-card)] px-4 py-2.5 text-sm font-semibold">{error}</p>}
      {ask && (
        <div role="alertdialog" aria-label={ask.q} className="sticky top-2 z-20 mt-3 flex flex-wrap items-center gap-2 rounded-2xl border-2 border-[color:var(--lv-coral)] bg-[color:var(--lv-card)] px-4 py-2.5 text-sm font-bold shadow-[0_8px_24px_rgba(43,33,24,0.18)]">
          <span className="flex-1">{ask.q}</span>
          <button type="button" autoFocus disabled={busy} className="min-h-11 rounded-full px-4 py-2 text-sm font-extrabold text-white disabled:opacity-50" style={{ backgroundColor: CORAL }}
            onClick={() => { const go = ask.go; setAsk(null); void go(); }}>{ask.yes}</button>
          <button type="button" className="min-h-11 rounded-full px-3 py-2 text-sm font-extrabold underline" onClick={() => setAsk(null)}>Keep</button>
        </div>
      )}

      <AnimatePresence mode="wait" initial={false}>
      <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
        transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
      {tab === 'Apps' && (
        <div className="mt-4">
          <h2 className="text-[26px] font-black tracking-tight">Start something</h2>
          <p className="text-sm opacity-75">A starter creates a real saved app — pages, a data table and a workflow you can change. It starts as a draft; nothing is published.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {board.starters.map((s: any) => (
              <div key={s.id} className={card}>
                <span className="inline-block rounded-full px-3 py-1 text-[12px] font-extrabold text-[color:var(--lv-ink)]" style={{ backgroundColor: STARTER_COLORS[s.id] || '#FACC15' }}>{s.label}</span>
                <p className="mt-2 min-h-[40px] text-[14px] opacity-80">{s.blurb}</p>
                <button type="button" disabled={busy} className={ghost}
                  onClick={() => { const go = async () => { const r = await act(() => run('kit-starter', { template: s.id })); if (r) { setDirty(false); setTab('Editor'); } }; if (dirty) askFirst('Discard unsaved parts in the open app?', 'Discard and start', go); else void go(); }}>
                  Start {s.label}
                </button>
              </div>
            ))}
          </div>
          <form className={`${card} mt-4 flex flex-wrap items-end gap-3`} onSubmit={async (e) => {
            e.preventDefault();
            const r = await act(() => run('projectCreate', { name: newName || 'Untitled App' }));
            if (r) { setNewName(''); await load(r.project.id); setTab('Editor'); }
          }}>
            <label className="min-w-[220px] flex-1 text-sm font-bold">Or start blank
              <input id="new-app-name" aria-label="New app name" className={`${input} mt-1`} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New app name" />
            </label>
            <button type="submit" disabled={busy} className={primary} style={{ backgroundColor: CORAL }}>Create blank app</button>
          </form>
          <div className={`${card} mt-4`}>
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="text-[19px] font-black">Your apps</h3>
              <span className="text-[13px] font-bold opacity-70">{board.total} total · {shownApps.length} shown{search ? ` for “${search}”` : ''}{board.total > shownApps.length ? ` · +${board.total - shownApps.length} more — search to narrow` : ''}</span>
              <input aria-label="Search your apps" className={`${input} ml-auto max-w-[260px]`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search your apps" />
            </div>
            {board.total === 0 && <p className="mt-3 text-sm opacity-75">No apps yet. The starters above are real starting points, not samples — pick one and it is yours to change.</p>}
            <ul className="mt-3 space-y-2">
              {shownApps.slice(0, 12).map((p: any) => (
                <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-2xl border-2 border-[color:color-mix(in_srgb,var(--lv-ink)_10%,transparent)] bg-[color:var(--lv-bg)] px-3 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-extrabold">{p.name}</span>
                    <span className="block text-[12.5px] opacity-70">{p.state} · {p.pageCount} pages · {p.partCount} saved parts · {p.tableCount} tables · {p.workflowCount} workflows · {p.versionCount} snapshots</span>
                  </span>
                  <button type="button" disabled={busy} className={sel?.id === p.id ? primary : ghost} style={sel?.id === p.id ? { backgroundColor: CORAL } : undefined}
                    onClick={() => { const go = async () => { setDirty(false); await load(p.id); setTab('Editor'); }; if (dirty && sel?.id !== p.id) askFirst('Discard unsaved parts in the open app?', 'Discard and open', go); else void go(); }}>
                    {sel?.id === p.id ? 'Open in Editor' : 'Open'}
                  </button>
                  <button type="button" disabled={busy} className={ghost}
                    onClick={() => void act(async () => { const r = await run('projectDuplicate', { projectId: p.id }); return { ...r, note: `Duplicated as “${r.project.name}” — a draft copy; snapshot history does not travel.` }; }, p.id)}>
                    Duplicate
                  </button>
                  <button type="button" disabled={busy} className={ghost}
                    onClick={() => { const name = window.prompt('Rename app', p.name); if (name) void act(() => run('projectRename', { projectId: p.id, name }), p.id); }}>
                    Rename
                  </button>
                  <button type="button" disabled={busy} className={ghost}
                    onClick={() => askFirst(`Delete “${p.name}” and its snapshots?`, 'Delete app', () => void act(async () => { const r = await run('projectDelete', { projectId: p.id }); setDirty(false); return { ...r, note: `Deleted “${p.name}”.` }; }, ''))}>
                    Delete
                  </button>
                </li>
              ))}
            </ul>
            {shownApps.length > 12 && <p className="mt-2 text-[12.5px] opacity-65">Showing 12 of {shownApps.length} — search to narrow.</p>}
          </div>
          {stepsBar}
        </div>
      )}

      {tab !== 'Apps' && needApp}

      {tab === 'Editor' && sel && page && (
        <div className="mt-4 grid gap-4 xl:grid-cols-[300px_minmax(0,1fr)_320px]">
          <div className={`${card} order-2 xl:order-1`}>
            <h3 className="text-[18px] font-black">Parts</h3>
            <input aria-label="Search parts" className={`${input} mt-2`} value={partSearch} onChange={(e) => setPartSearch(e.target.value)} placeholder="Search parts" />
            <div className="mt-3 grid grid-cols-2 gap-2">
              {board.palette.filter((p: any) => p.label.toLowerCase().includes(partSearch.toLowerCase())).map((p: any) => (
                <button key={p.type} type="button" disabled={busy}
                  className="min-h-[76px] rounded-2xl border-2 border-[color:color-mix(in_srgb,var(--lv-ink)_10%,transparent)] bg-[color:var(--lv-bg)] p-2 text-left"
                  onClick={() => {
                    const el = { id: `el_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`, type: p.type, x: 24, y: 24 + elements.length * 76, w: p.w, h: p.h, props: { label: p.label } };
                    setElements([...elements, el]); setSelectedEl(el.id); setDirty(true);
                    setNotice(`${p.label} part placed — not snapped in yet. It snaps in when you save the page.`);
                  }}>
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-black text-white" style={{ backgroundColor: CAT_COLORS[p.category] || CORAL }}>{p.part}</span>
                  <span className="mt-1 block text-[13.5px] font-extrabold leading-tight">{p.label}</span>
                  <span className="block text-[11px] capitalize opacity-60">{p.category}</span>
                </button>
              ))}
            </div>
            <p className="mt-3 text-[12.5px] opacity-70">A part snaps in when the page is saved. Unsaved parts are labelled unsaved and do not appear in Preview.</p>
          </div>
          <div className={`${card} order-1 xl:order-2`}>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[18px] font-black">{sel.name}</h3>
              <span className="rounded-full bg-[color:var(--lv-wash)] px-3 py-1 text-[12px] font-extrabold">{sel.state}</span>
              {dirty && <span className="rounded-full border-2 border-dashed border-[color:color-mix(in_srgb,var(--lv-ink)_30%,transparent)] px-3 py-1 text-[12px] font-extrabold">Unsaved changes</span>}
              <span className="ml-auto flex flex-wrap gap-1.5">
                {sel.pages.map((pg: any) => (
                  <button key={pg.id} type="button" className={ghost} style={pg.id === page.id ? { borderColor: CORAL } : undefined}
                    onClick={() => { const go = () => { setDirty(false); setPageId(pg.id); setElements(pg.elements || []); }; if (dirty) askFirst('Discard unsaved parts on this page?', 'Discard and switch', go); else go(); }}>
                    {pg.name}
                  </button>
                ))}
                <button type="button" disabled={busy} className={ghost}
                  onClick={async () => { const name = window.prompt('New page name', `Page ${sel.pages.length + 1}`); if (name) { const r = await act(() => run('editorAddPage', { projectId: sel.id, name })); if (r?.page) { setPageId(r.page.id); setElements([]); setDirty(false); } } }}>
                  + Page
                </button>
                <button type="button" disabled={busy || sel.pages.length <= 1} className={ghost}
                  title={sel.pages.length <= 1 ? 'An app keeps at least one page' : `Delete page ${page.name}`}
                  onClick={() => askFirst(`Delete page “${page.name}” and its saved parts?`, 'Delete page', async () => {
                    const r = await act(async () => { const res = await run('editorDeletePage', { projectId: sel.id, pageId: page.id }); return { ...res, note: `Deleted page “${page.name}”. ${res.pages.length} page${res.pages.length === 1 ? '' : 's'} left.` }; });
                    if (r) { setDirty(false); setPageId(r.pages[0]?.id || ''); setElements(r.pages[0]?.elements || []); setSelectedEl(''); }
                  })}>
                  Delete page
                </button>
              </span>
            </div>
            <div aria-label={`Editor canvas for ${page.name}`} className="mt-3 min-h-[420px] rounded-3xl border-2 border-dashed border-[color:color-mix(in_srgb,var(--lv-ink)_20%,transparent)] bg-[color:var(--lv-bg)] p-3"
              style={{ backgroundImage: 'radial-gradient(rgba(43,33,24,0.12) 1px, transparent 1px)', backgroundSize: '22px 22px' }}>
              {elements.length === 0 && <p className="p-6 text-center text-sm opacity-70">This page is empty. Tap a part in Parts to place it, then save the page to snap it in.</p>}
              <ul className="space-y-2">
                {elements.map((el: any, i: number) => {
                  const pal = board.palette.find((p: any) => p.type === el.type);
                  const saved = (page.elements || []).some((e: any) => e.id === el.id);
                  return (
                    <li key={el.id}>
                      <button type="button" onClick={() => setSelectedEl(el.id)}
                        className="flex w-full items-center gap-3 rounded-2xl border-2 bg-[color:var(--lv-card)] px-3 py-3 text-left"
                        style={{ borderColor: selectedEl === el.id ? CORAL : 'rgba(43,33,24,0.12)' }}>
                        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-black text-white" style={{ backgroundColor: CAT_COLORS[pal?.category] || CORAL }}>{pal?.part ?? '•'}</span>
                        <span className="min-w-0 flex-1">
                          {el.type === 'heading' && <span className="block truncate text-[22px] font-black tracking-tight">{el.props?.label || el.type}</span>}
                          {el.type === 'button' && <span className="inline-block rounded-full px-4 py-1.5 text-[14px] font-extrabold text-white" style={{ backgroundColor: CORAL }}>{el.props?.label || el.type}</span>}
                          {el.type === 'input' && <span className="block max-w-[320px] truncate rounded-full border-2 border-[color:color-mix(in_srgb,var(--lv-ink)_20%,transparent)] bg-[color:var(--lv-bg)] px-4 py-1.5 text-[13.5px] opacity-70">{el.props?.label || 'Text input'}…</span>}
                          {(el.type === 'table' || el.type === 'list') && (
                            <span className="block">
                              <span className="block truncate text-[15px] font-extrabold">{el.props?.label || el.type}</span>
                              <span className="mt-1 flex flex-wrap gap-1">{(sel.tables.find((t: any) => t.id === el.binding?.refId)?.fields || []).map((f: any) => (
                                <span key={f.id} className="rounded-full bg-[color:var(--lv-wash)] px-2 py-0.5 text-[11px] font-bold">{f.name}</span>))}
                                {!el.binding && <span className="text-[11.5px] opacity-60">not bound to a table yet</span>}</span>
                            </span>)}
                          {el.type === 'chart' && <span className="block text-[15px] font-extrabold">{el.props?.label || 'Chart'} <span className="text-[12px] font-semibold opacity-60">— {el.binding ? `bound to ${el.binding.label}` : 'bind to a table; nothing is plotted from invented data'}</span></span>}
                          {!['heading','button','input','table','list','chart'].includes(el.type) && <span className="block truncate text-[15px] font-extrabold">{el.props?.label || el.type}</span>}
                          <span className="mt-0.5 block text-[12px] opacity-65">{pal?.label || el.type} · {saved && !dirty ? 'snapped in (saved)' : saved ? 'saved, page has unsaved changes' : 'unsaved — save the page to snap in'}{el.binding ? ` · data: ${el.binding.label}` : ''}</span>
                        </span>
                        <span className="text-[12px] font-bold opacity-50">#{i + 1}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" disabled={busy || !dirty} className={primary} style={{ backgroundColor: CORAL }}
                onClick={async () => {
                  const r = await act(async () => {
                    const res = await run('editorSavePage', { projectId: sel.id, pageId: page.id, elements });
                    return { ...res, note: `Page saved — ${res.elementCount} part${res.elementCount === 1 ? '' : 's'} snapped in on “${page.name}”. Preview now shows exactly this.` };
                  });
                  if (r) setDirty(false);
                }}>
                Save page — snap parts in
              </button>
              <span className="text-[12.5px] opacity-65">{dirty ? 'Preview still shows the last saved page.' : 'Canvas and Preview agree — both show the saved page.'}</span>
            </div>
          </div>
          <div className={`${card} order-3`}>
            <h3 className="text-[18px] font-black">Inspector</h3>
            {(() => {
              const el = elements.find((e: any) => e.id === selectedEl);
              if (!el) return <p className="mt-2 text-sm opacity-75">Select a part on the canvas to rename it, bind it to a table, save it as a component, or remove it.</p>;
              const pal = board.palette.find((p: any) => p.type === el.type);
              return (
                <div className="mt-2 space-y-3">
                  <p className="text-sm"><strong>Part {pal?.part ?? '—'} · {pal?.label || el.type}</strong>
                    <span className="block text-[12.5px] opacity-70">{el.binding ? `source: ${el.binding.label} table` : 'no data source bound'}</span></p>
                  <label className="block text-sm font-bold">Label
                    <input aria-label="Part label" className={`${input} mt-1`} value={el.props?.label || ''}
                      onChange={(e) => { setElements(elements.map((x: any) => x.id === el.id ? { ...x, props: { ...x.props, label: e.target.value } } : x)); setDirty(true); }} />
                  </label>
                  <label className="block text-sm font-bold">Bind to table (saved parts only)
                    <select aria-label="Bind to table" className={`${input} mt-1`} value={el.binding?.refId || ''}
                      onChange={async (e) => {
                        const tableId = e.target.value;
                        if (!tableId) { const r = await act(() => run('dataUnbindElement', { projectId: sel.id, pageId: page.id, elementId: el.id })); if (r) setDirty(false); return; }
                        const r = await act(async () => { const res = await run('dataBindElement', { projectId: sel.id, pageId: page.id, elementId: el.id, source: { kind: 'table', refId: tableId } }); return { ...res, note: `Bound to ${res.binding.label}. Preview captions it from the live table.` }; });
                        if (r) setDirty(false);
                      }}>
                      <option value="">No binding</option>
                      {sel.tables.map((t: any) => <option key={t.id} value={t.id}>{t.name} ({t.fields.length} fields)</option>)}
                    </select>
                  </label>
                  {dirty && <p className="text-[12.5px] opacity-70">Save the page before binding — bindings attach to saved parts.</p>}
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busy} className={ghost}
                      onClick={() => void act(async () => { const r = await run('librarySave', { projectId: sel.id, component: { name: el.props?.label || el.type, baseType: el.type, props: el.props || {} } }); return { ...r, note: `Saved “${r.component.name}” to Components — reuse it or publish it free.` }; })}>
                      Save as component
                    </button>
                    <button type="button" disabled={busy} className={ghost}
                      onClick={() => { setElements(elements.filter((x: any) => x.id !== el.id)); setSelectedEl(''); setDirty(true); }}>
                      Remove part
                    </button>
                  </div>
                </div>
              );
            })()}
            <div className="mt-4 border-t-2 border-[color:color-mix(in_srgb,var(--lv-ink)_10%,transparent)] pt-3">
              <p className="text-sm font-extrabold">Data tables</p>
              {sel.tables.length === 0 && <p className="text-[13px] opacity-70">No tables yet — add one in Data.</p>}
              {sel.tables.map((t: any) => (
                <p key={t.id} className="mt-1.5 text-[13.5px]"><strong>{t.name}</strong> <span className="opacity-65">schema · {t.fields.map((f: any) => `${f.name}:${f.type}`).join(', ')}</span></p>
              ))}
              <p className="mt-1 text-[12px] opacity-60">Tables are schema here; rows are created in Preview sessions and marked TEST.</p>
            </div>
          </div>
        </div>
      )}

      {tab === 'Data' && sel && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className={card}>
            <h3 className="text-[19px] font-black">Tables</h3>
            <p className="text-[13px] opacity-70">{sel.tables.length} table{sel.tables.length === 1 ? '' : 's'} · schema only — no row counts are invented; preview rows are session TEST data.</p>
            {sel.tables.map((t: any) => (
              <div key={t.id} className="mt-3 rounded-2xl border-2 border-[color:color-mix(in_srgb,var(--lv-ink)_10%,transparent)] bg-[color:var(--lv-bg)] p-3">
                <p className="flex flex-wrap items-center gap-2"><strong>{t.name}</strong>
                  <span className="text-[12px] opacity-60">{t.fields.length} fields</span>
                  <button type="button" disabled={busy} className={`${ghost} ml-auto`}
                    onClick={() => askFirst(`Delete table “${t.name}”? Bindings to it will name it removed.`, 'Delete table', () => void act(async () => { const r = await run('dataDeleteTable', { projectId: sel.id, tableId: t.id }); return { ...r, note: `Deleted table “${t.name}”.` }; }))}>
                    Delete table
                  </button></p>
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {t.fields.map((f: any) => (
                    <li key={f.id} className="rounded-full bg-[color:var(--lv-card)] px-3 py-1 text-[12.5px] font-bold">{f.name} <span className="opacity-55">{f.type}{f.required ? ' · required' : ''}</span></li>
                  ))}
                </ul>
              </div>
            ))}
            {sel.tables.length === 0 && <p className="mt-2 text-sm opacity-75">No tables yet. Add your first table below.</p>}
            <form className="mt-4 flex flex-wrap gap-2" onSubmit={async (e) => {
              e.preventDefault();
              const r = await act(async () => { const res = await run('dataAddTable', { projectId: sel.id, name: tableName }); return { ...res, note: `Table “${res.table.name}” added with an id field — add fields on the right.` }; });
              if (r) setTableName('');
            }}>
              <input aria-label="New table name" required className={`${input} max-w-[280px]`} value={tableName} onChange={(e) => setTableName(e.target.value)} placeholder="New table name" />
              <button type="submit" disabled={busy} className={primary} style={{ backgroundColor: CORAL }}>Add table</button>
            </form>
          </div>
          <div className={card}>
            <h3 className="text-[19px] font-black">Add a field</h3>
            <form className="mt-3 space-y-2" onSubmit={async (e) => {
              e.preventDefault();
              const table = sel.tables.find((t: any) => t.id === (fieldForm.tableId || sel.tables[0]?.id));
              if (!table) { setError('Add a table first.'); return; }
              const r = await act(async () => {
                const res = await run('dataSaveTable', { projectId: sel.id, tableId: table.id, fields: [...table.fields, { name: fieldForm.name, type: fieldForm.type, required: false }] });
                return { ...res, note: `Field “${fieldForm.name}” (${fieldForm.type}) added to ${table.name} — ${res.table.fields.length} fields now.` };
              });
              if (r) setFieldForm({ ...fieldForm, name: '' });
            }}>
              <select aria-label="Field table" className={input} value={fieldForm.tableId || sel.tables[0]?.id || ''} onChange={(e) => setFieldForm({ ...fieldForm, tableId: e.target.value })}>
                {sel.tables.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <input aria-label="Field name" required className={input} value={fieldForm.name} onChange={(e) => setFieldForm({ ...fieldForm, name: e.target.value })} placeholder="Field name, e.g. location" />
              <select aria-label="Field type" className={input} value={fieldForm.type} onChange={(e) => setFieldForm({ ...fieldForm, type: e.target.value })}>
                {board.fieldTypes.map((t: string) => <option key={t} value={t}>{t}</option>)}
              </select>
              <button type="submit" disabled={busy || sel.tables.length === 0} className={primary} style={{ backgroundColor: CORAL }}>Add field</button>
            </form>
            <h3 className="mt-5 text-[17px] font-black">Relations</h3>
            {sel.relations.length === 0 && <p className="text-[13px] opacity-70">No relations yet. Link two tables when one references the other.</p>}
            {sel.relations.map((r: any) => (
              <p key={r.id} className="mt-1.5 flex items-center gap-2 text-sm"><span className="flex-1">{r.label} <span className="opacity-60">({r.kind})</span></span>
                <button type="button" disabled={busy} className={ghost} onClick={() => askFirst(`Remove the relation ${r.label}?`, 'Remove', () => void act(() => run('dataDeleteRelation', { projectId: sel.id, relationId: r.id })))}>Remove</button></p>
            ))}
            {sel.tables.length >= 2 && (
              <button type="button" disabled={busy} className={`${ghost} mt-3`}
                onClick={() => void act(async () => { const r = await run('dataAddRelation', { projectId: sel.id, fromTable: sel.tables[0].id, toTable: sel.tables[1].id, kind: 'one-to-many' }); return { ...r, note: `Relation ${r.relation.label} added.` }; })}>
                Link {sel.tables[0].name} → {sel.tables[1].name}
              </button>
            )}
          </div>
        </div>
      )}

      {tab === 'Workflows' && sel && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className={card}>
            <h3 className="text-[19px] font-black">Workflows in plain words</h3>
            <p className="text-[13px] opacity-70">Rules run inside Preview. On/Off is saved state; a workflow never sends email or calls an API from this studio — those actions are recorded rules for the published app definition.</p>
            {sel.workflows.length === 0 && <p className="mt-2 text-sm opacity-75">No workflows yet. Add one on the right.</p>}
            {sel.workflows.map((w: any) => (
              <div key={w.id} className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border-2 border-[color:color-mix(in_srgb,var(--lv-ink)_10%,transparent)] bg-[color:var(--lv-bg)] p-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-extrabold">{w.name}</span>
                  <span className="block text-[12.5px] opacity-70">When {w.trigger.replace(/_/g, ' ')} → {w.steps.map((s: any) => `${s.action.replace(/_/g, ' ')}${s.target ? ` (${s.target})` : ''}`).join(', ') || 'no steps'}</span>
                </span>
                <button type="button" disabled={busy} aria-pressed={w.enabled !== false} className={ghost}
                  onClick={() => void act(async () => { const r = await run('workflowSave', { projectId: sel.id, workflow: { ...w, enabled: w.enabled === false } }); return { ...r, note: `“${w.name}” is now ${w.enabled === false ? 'On' : 'Off'} — saved.` }; })}>
                  {w.enabled === false ? 'Off — turn On' : 'On — turn Off'}
                </button>
                <button type="button" disabled={busy} className={ghost}
                  onClick={() => askFirst(`Delete the workflow “${w.name}”?`, 'Delete workflow', () => void act(async () => { const r = await run('workflowDelete', { projectId: sel.id, workflowId: w.id }); return { ...r, note: `Deleted workflow “${w.name}”.` }; }))}>
                  Delete
                </button>
              </div>
            ))}
          </div>
          <form className={card} onSubmit={async (e) => {
            e.preventDefault();
            const r = await act(async () => {
              const res = await run('workflowSave', { projectId: sel.id, workflow: { name: wfForm.name, trigger: wfForm.trigger, enabled: true, steps: [{ action: wfForm.action, target: wfForm.target }] } });
              return { ...res, note: `Workflow “${res.workflow.name}” saved and On.` };
            });
            if (r) setWfForm({ name: '', trigger: 'button_click', action: 'show_toast', target: '' });
          }}>
            <h3 className="text-[19px] font-black">Add a workflow</h3>
            <div className="mt-3 space-y-2">
              <input aria-label="Workflow name" required className={input} value={wfForm.name} onChange={(e) => setWfForm({ ...wfForm, name: e.target.value })} placeholder="Workflow name" />
              <label className="block text-sm font-bold">When
                <select aria-label="Workflow trigger" className={`${input} mt-1`} value={wfForm.trigger} onChange={(e) => setWfForm({ ...wfForm, trigger: e.target.value })}>
                  {board.workflowTriggers.map((t: string) => <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}
                </select></label>
              <label className="block text-sm font-bold">Then
                <select aria-label="Workflow action" className={`${input} mt-1`} value={wfForm.action} onChange={(e) => setWfForm({ ...wfForm, action: e.target.value })}>
                  {board.workflowActions.map((t: string) => <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}
                </select></label>
              <input aria-label="Workflow target" className={input} value={wfForm.target} onChange={(e) => setWfForm({ ...wfForm, target: e.target.value })} placeholder="Target (table, page or message)" />
              <button type="submit" disabled={busy} className={primary} style={{ backgroundColor: CORAL }}>Save workflow</button>
            </div>
          </form>
        </div>
      )}

      {tab === 'Connectors' && sel && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className={card}>
            <h3 className="text-[19px] font-black">Connectors</h3>
            <p className="text-[13px] opacity-70">Endpoints must be public URLs — private/loopback addresses are refused by the server. Credentials are never stored: only a masked hint server-side, and exports strip even that.</p>
            {sel.connectors.length === 0 && <p className="mt-2 text-sm opacity-75">No connectors yet.</p>}
            {sel.connectors.map((c: any) => (
              <div key={c.id} className="mt-3 rounded-2xl border-2 border-[color:color-mix(in_srgb,var(--lv-ink)_10%,transparent)] bg-[color:var(--lv-bg)] p-3">
                <p className="font-extrabold">{c.name} <span className="text-[12px] font-bold opacity-60">{c.kind} · {c.method} · {c.status}{c.lastTestedAt ? ` · tested ${c.lastTestedAt.slice(0, 10)}` : ''}</span></p>
                <p className="break-all text-[12.5px] opacity-70">{c.endpoint}</p>
                <div className="mt-2 flex gap-2">
                  <button type="button" disabled={busy} className={ghost}
                    onClick={async () => {
                      const r = await act(() => run('connectorTest', { projectId: sel.id, connectorId: c.id }), sel.id);
                      if (r) setConnTest(r.reachable === null ? r.message : r.reachable ? `Reachable — HTTP ${r.httpStatus} in ${r.latencyMs}ms.` : `Not reachable${r.httpStatus ? ` — HTTP ${r.httpStatus}` : ''}. ${r.error || ''} Recorded as error; nothing was faked.`);
                    }}>
                    Test connection
                  </button>
                  <button type="button" disabled={busy} className={ghost}
                    onClick={() => askFirst(`Delete the connector “${c.name}”?`, 'Delete connector', () => void act(async () => { const r = await run('connectorDelete', { projectId: sel.id, connectorId: c.id }); return { ...r, note: `Deleted connector “${c.name}”.` }; }))}>
                    Delete
                  </button>
                </div>
              </div>
            ))}
            {connTest && <p role="status" className="mt-3 rounded-2xl bg-[color:var(--lv-wash)] px-3 py-2 text-sm font-semibold">{connTest}</p>}
          </div>
          <form className={card} onSubmit={async (e) => {
            e.preventDefault();
            const r = await act(async () => {
              const res = await run('connectorSave', { projectId: sel.id, connector: connForm });
              return { ...res, note: `Connector “${res.connector.name}” configured. Status is “configured” until a test actually reaches it.` };
            });
            if (r) setConnForm({ name: '', kind: 'rest', endpoint: '', method: 'GET', authMode: 'none', credential: '' });
          }}>
            <h3 className="text-[19px] font-black">Add a connector</h3>
            <div className="mt-3 space-y-2">
              <input aria-label="Connector name" required className={input} value={connForm.name} onChange={(e) => setConnForm({ ...connForm, name: e.target.value })} placeholder="Connector name" />
              <select aria-label="Connector kind" className={input} value={connForm.kind} onChange={(e) => setConnForm({ ...connForm, kind: e.target.value })}>
                {board.connectorKinds.map((k: any) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
              </select>
              <input aria-label="Connector endpoint" required className={input} value={connForm.endpoint} onChange={(e) => setConnForm({ ...connForm, endpoint: e.target.value })} placeholder="https://api.example.com/items" />
              <div className="flex gap-2">
                <select aria-label="Connector method" className={input} value={connForm.method} onChange={(e) => setConnForm({ ...connForm, method: e.target.value })}>
                  {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
                <select aria-label="Connector auth" className={input} value={connForm.authMode} onChange={(e) => setConnForm({ ...connForm, authMode: e.target.value })}>
                  {['none', 'api_key', 'bearer'].map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
              <input aria-label="Connector credential" type="password" className={input} value={connForm.credential} onChange={(e) => setConnForm({ ...connForm, credential: e.target.value })} placeholder="Credential (never stored — masked hint only)" />
              <button type="submit" disabled={busy} className={primary} style={{ backgroundColor: CORAL }}>Save connector</button>
            </div>
          </form>
        </div>
      )}

      {tab === 'Components' && sel && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className={card}>
            <h3 className="text-[19px] font-black">Your components</h3>
            {sel.library.length === 0 && <p className="mt-2 text-sm opacity-75">None saved yet. Select a part in Editor and “Save as component”, or add one here.</p>}
            {sel.library.map((c: any) => (
              <div key={c.id} className="mt-2.5 flex flex-wrap items-center gap-2 rounded-2xl border-2 border-[color:color-mix(in_srgb,var(--lv-ink)_10%,transparent)] bg-[color:var(--lv-bg)] px-3 py-2.5">
                <span className="min-w-0 flex-1"><strong>{c.name}</strong> <span className="text-[12.5px] opacity-65">from {c.baseType}{c.fromMarketplace ? ' · installed from marketplace' : ''}</span></span>
                <button type="button" disabled={busy} className={ghost}
                  onClick={() => void act(async () => { const r = await run('marketPublish', { projectId: sel.id, componentId: c.id }); return { ...r, note: `Published “${r.listing.name}” to the component marketplace — free, no price, installs counted from real installs.` }; })}>
                  Publish free
                </button>
                <button type="button" disabled={busy} className={ghost}
                  onClick={() => askFirst(`Remove the component “${c.name}” from this app?`, 'Remove component', () => void act(async () => { const r = await run('libraryDelete', { projectId: sel.id, componentId: c.id }); return { ...r, note: `Removed component “${c.name}” from this app.` }; }))}>
                  Remove
                </button>
              </div>
            ))}
            <form className="mt-4 flex flex-wrap gap-2" onSubmit={async (e) => {
              e.preventDefault();
              const r = await act(async () => { const res = await run('librarySave', { projectId: sel.id, component: { name: libraryName, baseType: 'card', props: { label: libraryName } } }); return { ...res, note: `Component “${res.component.name}” saved.` }; });
              if (r) setLibraryName('');
            }}>
              <input aria-label="Component name" required className={`${input} max-w-[280px]`} value={libraryName} onChange={(e) => setLibraryName(e.target.value)} placeholder="Component name" />
              <button type="submit" disabled={busy} className={primary} style={{ backgroundColor: CORAL }}>Save component</button>
            </form>
          </div>
          <div className={card}>
            <h3 className="text-[19px] font-black">Component marketplace</h3>
            <p className="text-[13px] opacity-70">Free components other builders published. Installing copies it into this app; install counts are real install records. Nothing is for sale.</p>
            <button type="button" disabled={busy} className={`${ghost} mt-3`}
              onClick={async () => { const r = await act(() => run('marketBrowse', {}), sel.id); if (r) { setMarket(r.listings); setNotice(`${r.count} component${r.count === 1 ? '' : 's'} in the marketplace.`); } }}>
              Browse marketplace
            </button>
            {market.map((l: any) => (
              <div key={l.id} className="mt-2.5 flex flex-wrap items-center gap-2 rounded-2xl border-2 border-[color:color-mix(in_srgb,var(--lv-ink)_10%,transparent)] bg-[color:var(--lv-bg)] px-3 py-2.5">
                <span className="min-w-0 flex-1"><strong>{l.name}</strong> <span className="text-[12.5px] opacity-65">{l.category} · {l.baseType} · {l.installs} installs</span>
                  {l.description && <span className="block text-[12.5px] opacity-70">{l.description}</span>}</span>
                <button type="button" disabled={busy} className={ghost}
                  onClick={() => void act(async () => { const r = await run('marketInstall', { projectId: sel.id, listingId: l.id }); return { ...r, note: `Installed “${r.component.name}” into ${sel.name}.` }; })}>
                  Install free
                </button>
                {l.mine && (
                  <button type="button" disabled={busy} className={ghost}
                    onClick={() => askFirst(`Unpublish “${l.name}” from the marketplace? Copies already installed stay installed.`, 'Unpublish', async () => {
                      const r = await act(async () => { const res = await run('marketUnpublish', { listingId: l.id }); return { ...res, note: `Unpublished “${l.name}” — it no longer appears in the marketplace.` }; }, sel.id);
                      if (r) { const b = await run('marketBrowse', {}).catch(() => null); if (b) setMarket(b.listings); }
                    })}>
                    Unpublish
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'Ask' && sel && (
        <div className={`${card} mt-4 max-w-3xl`}>
          <h3 className="text-[19px] font-black">Ask — what next?</h3>
          <p className="text-[13.5px] opacity-75">This is a checklist read from your real app state, not a chat and not an AI guess. It only points at records that exist or are missing.</p>
          {(() => {
            const next = board.steps.find((s: any) => !s.done);
            return next
              ? <p className="mt-3 rounded-2xl bg-[color:var(--lv-wash)] px-4 py-3 text-[15px]"><strong>Next: step {next.n} — {next.label}.</strong> <span className="opacity-75">{next.basis}</span></p>
              : <p className="mt-3 rounded-2xl bg-[color:var(--lv-wash)] px-4 py-3 text-[15px]"><strong>All five steps are drawn.</strong> <span className="opacity-75">Your latest snapshot is in History; export the code from Code anytime.</span></p>;
          })()}
          <ul className="mt-3 space-y-1.5 text-[14px]">
            <li>{sel.tables.length ? `✓ Data: ${sel.tables.map((t: any) => t.name).join(', ')}` : '○ Data: no tables yet — Data room adds one.'}</li>
            <li>{sel.partCount ? `✓ Parts: ${sel.partCount} saved across ${sel.pageCount} pages` : '○ Parts: none saved yet — Editor, then Save page.'}</li>
            <li>{sel.workflows.length ? `✓ Workflows: ${sel.workflows.filter((w: any) => w.enabled !== false).length} on, ${sel.workflows.filter((w: any) => w.enabled === false).length} off` : '○ Workflows: none yet.'}</li>
            <li>{sel.connectors.length ? `✓ Connectors: ${sel.connectors.map((c: any) => `${c.name} (${c.status})`).join(', ')}` : '○ Connectors: none configured.'}</li>
            <li>{sel.versionCount ? `✓ Snapshots: ${sel.versionCount} confirmed` : '○ Snapshots: none — Publish saves the first.'}</li>
          </ul>
          {stepsBar}
        </div>
      )}

      {tab === 'Code' && sel && (
        <div className={`${card} mt-4`}>
          <h3 className="text-[19px] font-black">Take the code with you — export anytime</h3>
          <p className="text-[13.5px] opacity-75">Export is your full app definition as JSON: pages and saved parts, tables, workflows, components and connector endpoints. No credential material is ever in it. Importing the same file twice dedupes.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy} className={primary} style={{ backgroundColor: CORAL }}
              onClick={async () => {
                const r = await act(() => run('kit-export', { projectId: sel.id }), sel.id);
                if (r) {
                  const blob = new Blob([r.content], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a'); a.href = url; a.download = r.filename; a.click();
                  URL.revokeObjectURL(url);
                }
              }}>
              Export app JSON
            </button>
            <button type="button" disabled={busy} className={ghost} onClick={() => fileRef.current?.click()}>Import app JSON</button>
            <input ref={fileRef} type="file" accept="application/json" aria-label="Import app JSON file" className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const content = await file.text();
                await act(() => run('kit-import', { content }));
                e.target.value = '';
              }} />
          </div>
          <details className="mt-4">
            <summary className="min-h-11 cursor-pointer py-2 text-sm font-extrabold">App definition (saved state)</summary>
            <pre className="max-h-[420px] overflow-auto rounded-2xl bg-[rgb(43,33,24)] p-4 text-[12px] leading-relaxed text-[rgb(255,241,230)]">
              {JSON.stringify({ name: sel.name, state: sel.state, pages: sel.pages, tables: sel.tables, workflows: sel.workflows }, null, 2)}
            </pre>
          </details>
        </div>
      )}

      {tab === 'Preview' && sel && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className={card}>
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="text-[19px] font-black">Preview — {page?.name}</h3>
              <span className="text-[12.5px] font-bold opacity-70">Runs your saved pages and tables. Rows created here are session TEST data, never project records.</span>
              <button type="button" disabled={busy} className={`${primary} ml-auto`} style={{ backgroundColor: CORAL }}
                onClick={async () => {
                  const r = await act(() => run('previewRender', { projectId: sel.id, pageId: page?.id }), sel.id);
                  if (r) { setPreviewHtml(r.html); setNotice(`Preview rendered from saved state — ${r.page.elementCount} parts on “${r.page.name}”. Editor and Preview agree.`); }
                }}>
                Render preview
              </button>
            </div>
            {dirty && <p role="alert" className="mt-2 rounded-2xl border-2 border-dashed border-[color:color-mix(in_srgb,var(--lv-ink)_30%,transparent)] px-3 py-2 text-sm font-semibold">You have unsaved parts in Editor — Preview shows the last saved page until you save.</p>}
            {previewHtml
              ? <iframe title={`Preview of ${sel.name}`} srcDoc={previewHtml} sandbox="allow-scripts" className="mt-3 h-[560px] w-full rounded-3xl border-2 border-[color:color-mix(in_srgb,var(--lv-ink)_15%,transparent)] bg-[#020617]" />
              : <p className="mt-3 rounded-3xl border-2 border-dashed border-[color:color-mix(in_srgb,var(--lv-ink)_20%,transparent)] p-8 text-center text-sm opacity-70">Press Render preview — it builds from your saved pages only, so what you see is what is snapped in.</p>}
          </div>
          <div className={card}>
            <h3 className="text-[17px] font-black">What preview runs</h3>
            <ul className="mt-2 space-y-1.5 text-[13.5px]">
              <li>{sel.pageCount} saved page{sel.pageCount === 1 ? '' : 's'} · {sel.partCount} saved parts</li>
              <li>{sel.tables.length} tables: {sel.tables.map((t: any) => `${t.name} (${t.fields.map((f: any) => f.name).join(', ')})`).join(' · ') || 'none'}</li>
              <li>{sel.workflows.filter((w: any) => w.enabled !== false).length} workflows On</li>
              <li>Bound parts caption their live table; a removed source names itself removed.</li>
              <li>Connector endpoints and credentials never enter the preview document.</li>
            </ul>
            {stepsBar}
          </div>
        </div>
      )}

      {tab === 'Publish' && sel && (
        <div className={`${card} mt-4 max-w-3xl`}>
          <h3 className="text-[22px] font-black">{sel.state === 'Snapshot confirmed' ? 'Snapshot confirmed' : 'Draft — not published yet'}</h3>
          <p className="mt-1 text-[14.5px] opacity-80">{sel.publishWording}</p>
          <p className="mt-1 text-[13px] opacity-65">{sel.pageCount} pages · {sel.partCount} saved parts · {sel.tables.length} tables · {sel.workflows.length} workflows · {sel.versionCount} snapshots in History.</p>
          <div className="mt-4 flex flex-wrap items-end gap-2">
            <label className="min-w-[220px] flex-1 text-sm font-bold">Snapshot label
              <input aria-label="Snapshot label" className={`${input} mt-1`} value={snapshotLabel} onChange={(e) => setSnapshotLabel(e.target.value)} placeholder={`Snapshot ${sel.versionCount + 1}`} />
            </label>
            <button type="button" disabled={busy} className={primary} style={{ backgroundColor: CORAL }}
              onClick={async () => {
                const r = await act(async () => {
                  const res = await run('deployPublish', { projectId: sel.id, label: snapshotLabel || undefined });
                  return { ...res, note: `Snapshot “${res.version.label}” confirmed and saved in History. No hosted link was created — there is no public URL to copy yet.` };
                });
                if (r) setSnapshotLabel('');
              }}>
              Publish snapshot
            </button>
            <button type="button" disabled className={ghost} title="No hosted link exists until hosting is wired">Copy link</button>
          </div>
          <p className="mt-1.5 text-[12.5px] opacity-65">Copy link stays disabled until real hosting exists — a link is never invented. Share the export from Code instead.</p>
          <div className="mt-5 flex flex-wrap items-end gap-2 border-t-2 border-[color:color-mix(in_srgb,var(--lv-ink)_10%,transparent)] pt-4">
            <label className="text-sm font-bold">Calendar reminder to publish
              <input aria-label="Publish reminder date" type="date" className={`${input} mt-1`} value={calDate} onChange={(e) => setCalDate(e.target.value)} />
            </label>
            <label className="text-sm font-bold">Time
              <input aria-label="Publish reminder time" type="time" className={`${input} mt-1`} value={calTime} onChange={(e) => setCalTime(e.target.value)} />
            </label>
            <button type="button" disabled={busy || !calDate} className={ghost}
              onClick={() => void act(() => run('kit-calendar', { projectId: sel.id, date: calDate, time: calTime }), sel.id)}>
              Add Calendar reminder
            </button>
          </div>
          {stepsBar}
        </div>
      )}

      {tab === 'History' && sel && (
        <div className={`${card} mt-4`}>
          <h3 className="text-[19px] font-black">History — confirmed snapshots</h3>
          <p className="text-[13px] opacity-70">A step appears only when a snapshot is confirmed. +/− parts are counted from the two stored snapshots. Restoring first auto-saves current state, so restore is reversible.</p>
          {board.versionsDiff.length === 0 && <p className="mt-2 text-sm opacity-75">No snapshots yet — Publish saves the first one.</p>}
          <ul className="mt-3 space-y-2">
            {board.versionsDiff.map((v: any) => (
              <li key={v.id} className="flex flex-wrap items-center gap-2 rounded-2xl border-2 border-[color:color-mix(in_srgb,var(--lv-ink)_10%,transparent)] bg-[color:var(--lv-bg)] px-3 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block font-extrabold">{v.label}</span>
                  <span className="block text-[12.5px] opacity-70">{String(v.createdAt).slice(0, 10)} · {v.pages} pages · {v.parts} parts · {v.tables} tables · {v.workflows} workflows
                    {v.added !== null ? ` · Last snapshot: +${v.added} parts, −${v.removed} parts vs the one before` : ' · first snapshot'}</span>
                </span>
                <button type="button" disabled={busy} className={ghost}
                  onClick={() => askFirst(`Restore “${v.label}”? Current state is auto-saved first.`, 'Restore', () => void act(async () => { const r = await run('versionRestore', { projectId: sel.id, versionId: v.id }); setDirty(false); return { ...r, note: `Restored “${v.label}”. Your pre-restore state was auto-saved in History.` }; }))}>
                  Restore
                </button>
              </li>
            ))}
          </ul>
          <button type="button" disabled={busy} className={`${primary} mt-4`} style={{ backgroundColor: CORAL }}
            onClick={() => void act(async () => { const r = await run('versionSnapshot', { projectId: sel.id }); return { ...r, note: `Snapshot “${r.version.label}” confirmed.` }; })}>
            Snapshot now
          </button>
          {stepsBar}
        </div>
      )}
      </motion.div>
      </AnimatePresence>

      <footer className="mt-4 flex flex-wrap justify-between gap-2 border-t-2 border-[color:color-mix(in_srgb,var(--lv-ink)_10%,transparent)] pt-3 text-[12.5px] font-semibold opacity-75">
        <span>Database tables live in Data · Agents workflows are the rules in Workflows · Files on your computer via Code export · Messages team link held — no hosted link exists yet</span>
        <span>{board.note}</span>
      </footer>
      <p className="mt-1 text-[12px] opacity-55">
        Not here, named: hosted URL/team link (no hosting wired), quest-graph authoring and NPM packages
        (old panels unmounted, records preserved), scaffold/complexity calculators, manifest label held for
        the Home pass. Marketplace components are free — nothing is sold.
      </p>
    </section>
  );
}
