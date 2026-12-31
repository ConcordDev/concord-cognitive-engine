'use client';

/**
 * Inheritance — The Estate Box (approved look 2026-12-22, Tier 2).
 * Record only: no values, prices, payment, transfer or advice. Your
 * own record — not legal advice, not a will; recording wishes or
 * executors here appoints nobody and transfers nothing. One document,
 * one lane state; missing items are separate from lane totals; assets
 * are counts only; executor contacts stay masked; wishes text is
 * owner-only and never in the overview or export. Figma-refined
 * 2026-12-26 (Records & Readiness archetype): one sole Add document,
 * rooms one scrollable row, brass-plaque lanes, circular wishes stamp,
 * contextual next step. The earlier tools are in the Records room
 * (InheritanceTools.tsx). Paid heir slots and locks stay out while
 * money is off.
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import Link from 'next/link';
import { lensRun } from '@/lib/api/client';
import { InheritanceTools } from './InheritanceTools';
import './estatebox.css';

type Lane = 'gathered' | 'needs_check' | 'signed' | 'stored';
type Room = 'estate' | 'wishes' | 'executors' | 'assets' | 'timeline' | 'tools';

interface Doc { id: string; name: string; state: Lane; source: string; signedDate: string | null; storageLocation: string | null; notes: string; addedAt: number }
interface Missing { id: string; name: string }
interface Asset { id: string; label: string; category: string; location: string; notes: string }
interface Executor { id: string; name: string; role: string; status: string; contactMasked: string | null; hasContact: boolean }
interface Beneficiary { id: string; name: string; relationship: string; acceptanceStatus: string | null }
interface Overview {
  honestyNote: string; documents: Doc[]; documentTotal: number;
  laneCounts: Record<Lane, number>; missing: Missing[]; missingCountsInLanes: boolean;
  assets: Asset[]; assetTotal: number; assetsByCategory: Record<string, { count: number }>;
  assetsAggregateBasis: string; executors: Executor[];
  executorCounts: { total: number; confirmed: number; needsCheck: number };
  beneficiaries: Beneficiary[]; beneficiaryTotal: number;
  wishes: { versions: { version: number; title: string; status: string; recordedAt: number }[]; latestVersion: number | null; legacyVersions: { version: number; title: string; kind: string; status: string; recordedAt: number }[]; stampBasis: string };
  review: { date: string | null; calendarEventId: string | null; reminderStatus: string };
  timeline: { id: string; kind: string; label: string; time: number }[];
  sealedEnvelopeSummary: Record<string, unknown> | null;
}
interface Notice { id: string; kind: string; message: string; status: string; acceptance?: string }

const LANES: { id: Lane; label: string; hint: string; chip: string }[] = [
  { id: 'gathered', label: 'Gathered', hint: 'Added to your box', chip: 'In box' },
  { id: 'needs_check', label: 'Needs a check', hint: 'Review or complete', chip: 'Check details' },
  { id: 'signed', label: 'Signed and recorded', hint: 'Ready to keep', chip: 'Signed — your record' },
  { id: 'stored', label: 'Stored safely', hint: 'Where you keep it', chip: 'Stored — your words' },
];
const ROOMS: { id: Room; label: string }[] = [
  { id: 'estate', label: 'Estate' }, { id: 'wishes', label: 'Wishes' },
  { id: 'executors', label: 'Executors' }, { id: 'assets', label: 'Assets' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'tools', label: 'Records' },
];
const SOURCES = ['On your computer', 'Scanned copy', 'Original at home', 'Recorded by you'];
const CATEGORIES = ['Home and property', 'Accounts and letters', 'Vehicles', 'Keepsakes', 'Other'];

async function run(name: string, params: Record<string, unknown> = {}) {
  // inlineError: this screen shows every refusal in words next to the
  // control, so the shell must not also toast the raw error code
  // (AUDIT-1: "missing record detail" beside the human message).
  const r = await lensRun({ domain: 'inheritance', action: name, input: params, inlineError: true });
  return r.data as { ok: boolean; result?: any; error?: string; message?: string };
}
const fmtDate = (t: number) => new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

// Asks on the page, in place, before a record is removed. No browser dialog.
function ConfirmButton({ question, onConfirm, children, className, disabled }:
  { question: string; onConfirm: () => unknown; children: ReactNode; className?: string; disabled?: boolean }) {
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <span role="alertdialog" aria-label={question} className="inline-flex flex-wrap items-center gap-2 text-sm font-semibold text-[color:var(--eb-ink)]">
        {question}
        <button type="button" disabled={disabled} className={className} onClick={() => { setAsking(false); void onConfirm(); }}>{children}</button>
        <button type="button" className="min-h-[40px] px-2 font-semibold text-[color:var(--eb-teal)] underline" onClick={() => setAsking(false)}>Keep</button>
      </span>
    );
  }
  return <button type="button" className={className} disabled={disabled} onClick={() => setAsking(true)}>{children}</button>;
}

export default function EstateBox() {
  const [room, setRoom] = useState<Room>('estate');
  const [ov, setOv] = useState<Overview | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [docForm, setDocForm] = useState({ name: '', source: SOURCES[0], state: 'gathered' as Lane, signedDate: '', storageLocation: '', missingId: '' });
  const [showDocForm, setShowDocForm] = useState(false);
  const [missingName, setMissingName] = useState('');
  const [moveTo, setMoveTo] = useState<Lane>('needs_check');
  const [moveSignedDate, setMoveSignedDate] = useState('');
  const [moveStorage, setMoveStorage] = useState('');

  const [wishTitle, setWishTitle] = useState('');
  const [wishBody, setWishBody] = useState('');
  const [openWish, setOpenWish] = useState<{ version: number; title: string; body: string } | null>(null);

  const [execForm, setExecForm] = useState({ name: '', role: 'executor', contact: '', status: 'needs_check' });
  const [benForm, setBenForm] = useState({ name: '', relationship: '' });

  const [assetForm, setAssetForm] = useState({ label: '', category: CATEGORIES[0], location: '' });
  const [assetSearch, setAssetSearch] = useState('');

  const [reviewDate, setReviewDate] = useState('');
  const [intestacyStates, setIntestacyStates] = useState<{ state: string; stateCode: string }[]>([]);
  const [intestacyPick, setIntestacyPick] = useState('');
  const [intestacy, setIntestacy] = useState<{ covered: boolean; state?: string; citation?: string; summary?: string; source?: string; message?: string; disclaimer: string; scenarios?: { survivedBy: string; share: string }[] } | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const [o, n, s] = await Promise.all([run('box_overview'), run('list_notices'), run('intestacy-states-list')]);
      if (o?.ok) setOv(o.result); else setError(o?.message || 'Could not load your estate box.');
      if (n?.ok) setNotices(n.result.notices || []);
      if (s?.ok) setIntestacyStates(s.result.statesCovered || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your estate box.');
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const act = async (name: string, params: Record<string, unknown>, done: string) => {
    setBusy(true); setNotice(null);
    try {
      const r = await run(name, params);
      if (r?.ok) {
        if (r.result?.overview) setOv(r.result.overview); else await load();
        setNotice(done);
        return r;
      }
      setNotice(r?.message || 'That did not save. Nothing was changed.');
      return r;
    } catch {
      setNotice('That did not save. Nothing was changed.');
      return null;
    } finally { setBusy(false); }
  };

  const filteredDocs = useMemo(() => {
    if (!ov) return [];
    const q = search.trim().toLowerCase();
    return q ? ov.documents.filter((d) => `${d.name} ${d.source}`.toLowerCase().includes(q)) : ov.documents;
  }, [ov, search]);
  const selected = ov?.documents.find((d) => d.id === selectedId) || null;

  const download = async (kind: 'json' | 'csv') => {
    const r = await run('box_export');
    if (!r?.ok) { setNotice('Export did not prepare. Nothing was downloaded.'); return; }
    const blob = new Blob([kind === 'json' ? r.result.json : r.result.csv], { type: kind === 'json' ? 'application/json' : 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `${r.result.filenameBase}.${kind}`; a.click();
    URL.revokeObjectURL(url);
    setNotice(`Export downloaded (${kind.toUpperCase()}) — no values, no private contacts, no wishes text.`);
  };

  if (loading) return <div role="status" className="eb-root min-h-[50vh] bg-[color:var(--eb-bg)] p-10 font-serif text-[color:var(--eb-muted)]">Opening your estate box…</div>;
  if (error || !ov) return (
    <div className="eb-root min-h-[50vh] bg-[color:var(--eb-bg)] p-6">
    <div role="alert" className="rounded-xl border border-[color:var(--eb-line2)] bg-[color:var(--eb-card)] p-6 text-[color:var(--eb-ink)]">
      <p className="font-serif text-lg">Couldn&apos;t load your estate box.</p><p className="text-sm text-[color:var(--eb-muted)]">{error}</p>
      <button type="button" onClick={() => void load()} className="mt-3 rounded bg-[color:var(--eb-teal)] min-h-[44px] px-4 py-2 text-[color:var(--eb-on-teal)]">Retry</button>
    </div>
    </div>
  );

  const nextStep = ov.missing[0]
    ? `add the missing ${ov.missing[0].name}`
    : ov.laneCounts.needs_check > 0
      ? 'check the documents that need a check'
      : !ov.wishes.latestVersion
        ? 'record your wishes in your words'
        : !ov.review.date
          ? 'choose a gentle review date'
          : 'your box is in order for now';

  const inputCls = 'min-h-[44px] w-full rounded-lg border border-[color:var(--eb-line2)] bg-[color:var(--eb-wash)] px-3 py-2 text-sm text-[color:var(--eb-ink)] outline-none focus:border-[color:var(--eb-teal)] focus:ring-2 focus:ring-[color:color-mix(in_srgb,var(--eb-teal)_30%,transparent)]';
  const labelCls = 'block text-xs font-semibold uppercase tracking-wide text-[color:var(--eb-muted)]';
  const primaryCls = 'min-h-[44px] rounded-lg bg-[color:var(--eb-teal)] px-4 py-2 text-sm font-semibold text-[color:var(--eb-on-teal)] hover:bg-[color:var(--eb-teal2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--eb-brass)] disabled:opacity-50';
  const ghostCls = 'min-h-[40px] rounded-lg border border-[color:color-mix(in_srgb,var(--eb-ink)_40%,transparent)] px-3 py-1.5 text-sm text-[color:var(--eb-ink)] hover:bg-[color:var(--eb-wash)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--eb-brass)] disabled:opacity-50';
  const cardCls = 'rounded-xl border border-[color:var(--eb-line)] bg-[color:var(--eb-card)] p-4 shadow-sm';

  const rail = (
    <aside className="space-y-4">
      <section className={cardCls} aria-label="Assets at a glance">
        <h3 className="font-serif text-lg text-[color:var(--eb-ink)]">Assets at a glance</h3>
        <p className="text-xs text-[color:var(--eb-muted)]">Counts only — no values shown. A different aggregate from documents.</p>
        {Object.keys(ov.assetsByCategory).length === 0
          ? <p className="mt-2 text-sm text-[color:var(--eb-muted)]">No assets recorded yet.</p>
          : <ul className="mt-2 space-y-1 text-sm text-[color:var(--eb-ink)]">{Object.entries(ov.assetsByCategory).map(([c, v]) => (
              <li key={c} className="flex justify-between"><span>{c}</span><strong>{v.count}</strong></li>))}</ul>}
        <button type="button" className="mt-2 text-sm font-semibold text-[color:var(--eb-teal)] underline" onClick={() => setRoom('assets')}>View all in Assets →</button>
      </section>
      <section className={cardCls} aria-label="Executors summary">
        <h3 className="font-serif text-lg text-[color:var(--eb-ink)]">Executors</h3>
        <p className="text-xs text-[color:var(--eb-muted)]">Names stay private — aggregate here.</p>
        {ov.executors.length === 0
          ? <p className="mt-2 text-sm text-[color:var(--eb-muted)]">No executor recorded yet.</p>
          : <ul className="mt-2 space-y-1 text-sm text-[color:var(--eb-ink)]">{ov.executors.map((x, i) => (
              <li key={x.id} className="flex justify-between gap-2">
                <span>{x.role === 'backup' ? 'Backup executor' : `Executor ${i + 1}`}</span>
                <span className={x.status === 'confirmed' ? 'text-[color:var(--eb-teal)] font-semibold' : 'text-amber-800 font-semibold'}>{x.status === 'confirmed' ? 'Confirmed' : 'Needs a check'}</span>
              </li>))}</ul>}
        <button type="button" className="mt-2 text-sm font-semibold text-[color:var(--eb-teal)] underline" onClick={() => setRoom('executors')}>Manage in Executors →</button>
      </section>
      <section className={cardCls} aria-label="Wishes summary">
        <h3 className="font-serif text-lg text-[color:var(--eb-ink)]">Wishes</h3>
        <div className="flex items-center gap-3">
          <div>
            <p className="text-sm text-[color:var(--eb-ink)]">Your wishes, in your words.</p>
            <p className="mt-1 text-xs font-semibold text-[color:var(--eb-ink)]">Not a will. No legal effect.</p>
          </div>
          <p aria-label={ov.wishes.latestVersion ? `Version ${ov.wishes.latestVersion} — recorded` : 'No version recorded yet'}
            className="ml-auto flex h-24 w-24 shrink-0 -rotate-3 items-center justify-center rounded-full border-2 border-[color:var(--eb-teal)] p-2 text-center text-sm font-semibold text-[color:var(--eb-teal2)]">
            {ov.wishes.latestVersion ? `Version ${ov.wishes.latestVersion} — recorded` : 'No version recorded yet'}
          </p>
        </div>
        <p className="mt-1 text-xs text-[color:var(--eb-muted)]">{ov.wishes.stampBasis}</p>
        <button type="button" className="mt-2 text-sm font-semibold text-[color:var(--eb-teal)] underline" onClick={() => setRoom('wishes')}>Open Wishes →</button>
      </section>
      <section className={cardCls} aria-label="Timeline summary">
        <h3 className="font-serif text-lg text-[color:var(--eb-ink)]">Timeline</h3>
        {ov.timeline.length === 0
          ? <p className="mt-2 text-sm text-[color:var(--eb-muted)]">Nothing recorded yet. What you add appears here.</p>
          : <ul className="mt-2 space-y-2 text-sm text-[color:var(--eb-ink)]">{ov.timeline.slice(-3).map((e) => (
              <li key={e.id}>{e.label}<span className="block text-xs text-[color:var(--eb-muted)]">{fmtDate(e.time)}</span></li>))}</ul>}
        <p className="mt-2 text-sm text-[color:var(--eb-ink)]">{ov.review.date
          ? `Next review ${ov.review.date}${ov.review.reminderStatus === 'calendar-confirmed' ? ' — in Calendar' : ' — record only'}`
          : 'Next review in Calendar — when you’re ready'}</p>
      </section>
      <p className="rounded-xl border border-[color:var(--eb-line)] bg-[color:var(--eb-lane)] p-4 text-sm text-[color:var(--eb-ink)]">{ov.honestyNote}</p>
    </aside>
  );

  return (
    <div className="eb-root min-h-full bg-[color:var(--eb-bg)] text-[color:var(--eb-ink)]">
      <div className="mx-auto max-w-[1500px] px-3 py-4 sm:px-5">
        <nav aria-label="Estate box rooms" className="no-scrollbar flex flex-nowrap items-center gap-1 overflow-x-auto border-b border-[color:var(--eb-line)]">
          {ROOMS.map((r) => (
            <button key={r.id} type="button" aria-current={room === r.id ? 'page' : undefined}
              onClick={() => setRoom(r.id)}
              className={`relative inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap px-3 py-2.5 font-serif text-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--eb-brass)] sm:px-4 ${room === r.id ? 'font-bold text-[color:var(--eb-ink)]' : 'text-[color:var(--eb-muted)] hover:text-[color:var(--eb-ink)]'}`}>
              {r.label}
              {/* A teal ribbon slides under the open room, like a file tab. */}
              {room === r.id && (
                <motion.span layoutId="eb-room-ribbon" aria-hidden className="absolute inset-x-2 -bottom-px h-[3px] rounded-full bg-[color:var(--eb-teal)]"
                  transition={{ type: 'spring', stiffness: 500, damping: 40 }} />
              )}
            </button>
          ))}
          <span className="ml-auto shrink-0 whitespace-nowrap pl-4 text-sm text-[color:var(--eb-muted)]">4 stages · {ov.documentTotal} documents{ov.missing.length ? ` · ${ov.missing.length} missing (separate)` : ''}</span>
        </nav>

        {notice && <p role="status" aria-live="polite" className="mt-3 rounded-lg border border-[color:color-mix(in_srgb,var(--eb-teal)_40%,transparent)] bg-[color:var(--eb-wash)] px-4 py-2 text-sm">{notice}</p>}

        <AnimatePresence mode="wait" initial={false}>
        <motion.div key={room} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
        {room === 'estate' && (
          <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_310px]">
            <div>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <label className="sr-only" htmlFor="box-search">Search documents</label>
                <input id="box-search" className={`${inputCls} max-w-sm`} placeholder="Search documents…" value={search} onChange={(e) => { setSearch(e.target.value); setSelectedId(null); }} />
                <span className="text-sm text-[color:var(--eb-muted)]">Showing {filteredDocs.length} of {ov.documentTotal} documents. Missing items are separate and never counted in lanes.</span>
                <button type="button" className={`${primaryCls} ml-auto`} onClick={() => setShowDocForm((s) => !s)}>+ Add document</button>
              </div>

              {showDocForm && (
                <form className={`${cardCls} mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3`} onSubmit={async (e) => {
                  e.preventDefault();
                  const r = await act('box_add_document', { ...docForm, missingId: docForm.missingId || undefined }, 'Document added to your box.');
                  if (r?.ok) { setDocForm({ name: '', source: SOURCES[0], state: 'gathered', signedDate: '', storageLocation: '', missingId: '' }); setShowDocForm(false); }
                }}>
                  <div><label className={labelCls} htmlFor="doc-name">Document name</label>
                    <input id="doc-name" className={inputCls} value={docForm.name} onChange={(e) => setDocForm({ ...docForm, name: e.target.value })} placeholder="e.g. House deed" required /></div>
                  <div><label className={labelCls} htmlFor="doc-source">Source</label>
                    <select id="doc-source" className={inputCls} value={docForm.source} onChange={(e) => setDocForm({ ...docForm, source: e.target.value })}>
                      {SOURCES.map((s) => <option key={s}>{s}</option>)}</select></div>
                  <div><label className={labelCls} htmlFor="doc-state">Lane</label>
                    <select id="doc-state" className={inputCls} value={docForm.state} onChange={(e) => setDocForm({ ...docForm, state: e.target.value as Lane })}>
                      {LANES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</select></div>
                  {docForm.state === 'signed' && <div><label className={labelCls} htmlFor="doc-signed">Date you recorded it signed</label>
                    <input id="doc-signed" type="date" className={inputCls} value={docForm.signedDate} onChange={(e) => setDocForm({ ...docForm, signedDate: e.target.value })} required />
                    <p className="text-xs text-[color:var(--eb-muted)]">Your record — Concord does not verify signatures.</p></div>}
                  {docForm.state === 'stored' && <div><label className={labelCls} htmlFor="doc-stored">Where you keep it</label>
                    <input id="doc-stored" className={inputCls} value={docForm.storageLocation} onChange={(e) => setDocForm({ ...docForm, storageLocation: e.target.value })} placeholder="In your words" required />
                    <p className="text-xs text-[color:var(--eb-muted)]">A place you state — Concord does not hold it.</p></div>}
                  {ov.missing.length > 0 && <div><label className={labelCls} htmlFor="doc-missing">Fulfils missing item (optional)</label>
                    <select id="doc-missing" className={inputCls} value={docForm.missingId} onChange={(e) => setDocForm({ ...docForm, missingId: e.target.value })}>
                      <option value="">None</option>{ov.missing.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>}
                  <div className="flex items-end"><button type="submit" disabled={busy} className={primaryCls}>Add to box</button></div>
                </form>
              )}

              <div className="rounded-2xl border-[10px] border-[#4a2e1a] bg-[#6d452a] p-2 shadow-[inset_0_2px_18px_rgba(0,0,0,0.55),0_10px_28px_rgba(74,46,26,0.25)] sm:p-3" style={{ backgroundImage: 'repeating-linear-gradient(93deg,rgba(255,214,160,0.05) 0 2px,transparent 2px 9px),linear-gradient(160deg,#7a4b2a,#54331e 55%,#432818)' }}>
                <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
                  {LANES.map((lane) => {
                    const docs = filteredDocs.filter((d) => d.state === lane.id);
                    const shown = expanded[lane.id] ? docs : docs.slice(0, 3);
                    const more = docs.length - shown.length;
                    return (
                      <section key={lane.id} aria-label={lane.label} className="flex min-h-[220px] flex-col rounded-xl bg-[color:var(--eb-lane)] p-3 shadow-[inset_0_1px_0_var(--eb-wash)]">
                        <div aria-hidden="true" className="mb-2 h-[3px] rounded bg-gradient-to-r from-[#8a6a24] via-[#d9b45f] to-[#8a6a24]" />
                        <header className="flex items-start justify-between gap-2">
                          <div><h2 className="font-serif text-xl font-bold">{lane.label}</h2><p className="text-xs text-[color:var(--eb-muted)]">{lane.hint}</p></div>
                          <span className="shrink-0 rounded-full border border-[color:color-mix(in_srgb,var(--eb-brass)_60%,transparent)] bg-[color:var(--eb-chip)] px-2.5 py-0.5 text-sm font-bold" aria-label={`${ov.laneCounts[lane.id]} documents`}>{ov.laneCounts[lane.id]}</span>
                        </header>
                        <div className="mt-3 flex-1 space-y-2">
                          {shown.map((d) => (
                            <button key={d.id} type="button" onClick={() => { setSelectedId(d.id); setMoveSignedDate(d.signedDate || ''); setMoveStorage(d.storageLocation || ''); }}
                              aria-pressed={selectedId === d.id}
                              className={`relative block min-h-[44px] w-full rounded-lg border bg-[color:var(--eb-card)] p-3 text-left shadow-sm transition hover:-translate-y-px hover:shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--eb-brass)] motion-reduce:transition-none motion-reduce:hover:translate-y-0 ${selectedId === d.id ? 'border-[color:var(--eb-brass)] ring-2 ring-[color:color-mix(in_srgb,var(--eb-brass)_50%,transparent)]' : 'border-[color:var(--eb-line)]'}`}>
                              {selectedId === d.id && <span aria-hidden="true" className="absolute -top-2.5 right-4 h-5 w-8 rotate-3 rounded-sm border border-[#8a6a24] bg-gradient-to-b from-[#d9b45f] to-[#a67c2e] shadow" />}
                              <span className="font-serif text-lg font-bold">{d.name}</span>
                              <span className="block text-sm text-[color:var(--eb-muted)]">{d.source}</span>
                              <span className={`mt-2 inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${lane.id === 'needs_check' ? 'bg-amber-100 text-amber-900' : 'bg-[color:var(--eb-okbg)] text-[color:var(--eb-teal2)]'}`}>{lane.chip}</span>
                              {d.signedDate && <span className="block text-xs text-[color:var(--eb-muted)]">Signed date you recorded: {d.signedDate}</span>}
                              {d.storageLocation && <span className="block text-xs text-[color:var(--eb-muted)]">Kept: {d.storageLocation}</span>}
                            </button>
                          ))}
                          {docs.length === 0 && <p className="rounded-lg border border-dashed border-[color:var(--eb-line2)] p-3 text-sm text-[color:var(--eb-muted)]">{search ? 'No documents here match your search.' : 'Nothing in this lane yet.'}</p>}
                          {lane.id === 'needs_check' && ov.missing.map((m) => (
                            <div key={m.id} className="rounded-lg border border-dashed border-[color:var(--eb-brass)] bg-[color:var(--eb-wash)] p-3 text-center">
                              <p className="text-sm font-semibold">Missing: {m.name}</p>
                              <p className="text-xs text-[color:var(--eb-muted)]">Not yet added — not counted in lane totals</p>
                              <button type="button" className={`${ghostCls} mt-2`} onClick={() => { setDocForm({ ...docForm, name: m.name, missingId: m.id }); setShowDocForm(true); }}>Add this document</button>
                              <button type="button" className="ml-2 text-xs underline text-[color:var(--eb-muted)]" onClick={() => void act('box_remove_missing', { missingId: m.id }, 'Missing item removed from your list.')}>Remove from missing list</button>
                            </div>
                          ))}
                        </div>
                        <footer className="pt-3 text-sm">
                          {more > 0
                            ? <button type="button" className="font-semibold text-[color:var(--eb-teal2)] underline" onClick={() => setExpanded({ ...expanded, [lane.id]: true })}>+{more} more — search to narrow</button>
                            : expanded[lane.id] && docs.length > 3
                              ? <button type="button" className="font-semibold text-[color:var(--eb-teal2)] underline" onClick={() => setExpanded({ ...expanded, [lane.id]: false })}>Show fewer</button>
                              : <span className="text-[color:var(--eb-muted)]">{docs.length} shown</span>}
                        </footer>
                      </section>
                    );
                  })}
                </div>
              </div>

              <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={async (e) => {
                e.preventDefault();
                const r = await act('box_add_missing', { name: missingName }, 'Missing item noted — separate from lane totals.');
                if (r?.ok) setMissingName('');
              }}>
                <div className="min-w-[240px] flex-1"><label className={labelCls} htmlFor="missing-name">Note a missing document</label>
                  <input id="missing-name" className={inputCls} value={missingName} onChange={(e) => setMissingName(e.target.value)} placeholder="e.g. executor contact sheet" /></div>
                <button type="submit" disabled={busy || !missingName.trim()} className={ghostCls}>Note missing</button>
              </form>

              {selected && (
                <section className={`${cardCls} mt-4`} aria-label={`Selected document ${selected.name}`}>
                  <div className="flex items-start gap-2">
                    <h3 className="font-serif text-xl font-bold">{selected.name}</h3>
                    <button type="button" className={`${ghostCls} ml-auto`} onClick={() => setSelectedId(null)}>Close</button>
                  </div>
                  <p className="text-sm text-[color:var(--eb-muted)]">{selected.source} · {LANES.find((l) => l.id === selected.state)?.label} · added {fmtDate(selected.addedAt)}</p>
                  {selected.notes && <p className="mt-1 text-sm">{selected.notes}</p>}
                  <div className="mt-3 flex flex-wrap items-end gap-2">
                    <div><label className={labelCls} htmlFor="move-to">Move to lane</label>
                      <select id="move-to" className={inputCls} value={moveTo} onChange={(e) => setMoveTo(e.target.value as Lane)}>
                        {LANES.filter((l) => l.id !== selected.state).map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</select></div>
                    {moveTo === 'signed' && <div><label className={labelCls} htmlFor="move-signed">Date you recorded it signed</label>
                      <input id="move-signed" type="date" className={inputCls} value={moveSignedDate} onChange={(e) => setMoveSignedDate(e.target.value)} /></div>}
                    {moveTo === 'stored' && <div><label className={labelCls} htmlFor="move-stored">Where you keep it</label>
                      <input id="move-stored" className={inputCls} value={moveStorage} onChange={(e) => setMoveStorage(e.target.value)} placeholder="In your words" /></div>}
                    <button type="button" disabled={busy} className={primaryCls}
                      onClick={() => void act('box_move_document', { documentId: selected.id, toState: moveTo, signedDate: moveSignedDate || undefined, storageLocation: moveStorage || undefined }, 'Document moved — one document, one state.')}>Move document</button>
                    <ConfirmButton question={`Remove ${selected.name} from your box record?`} disabled={busy} className={ghostCls}
                      onConfirm={async () => { const r = await act('box_remove_document', { documentId: selected.id }, 'Document record removed.'); if (r?.ok) setSelectedId(null); }}>Remove record</ConfirmButton>
                  </div>
                </section>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-[color:var(--eb-line)] bg-[color:var(--eb-wash)] px-4 py-3">
                <p className="text-sm">Next, when you&apos;re ready: <strong>{nextStep}</strong>.</p>
                <button type="button" className={`${ghostCls} ml-auto`} onClick={() => {
                  if (ov.missing[0]) { setDocForm({ ...docForm, name: ov.missing[0].name, missingId: ov.missing[0].id }); setShowDocForm(true); }
                  else if (ov.laneCounts.needs_check > 0) setSearch('');
                  else if (!ov.wishes.latestVersion) setRoom('wishes');
                  else if (!ov.review.date) setRoom('timeline');
                }}>Do this next</button>
              </div>
            </div>
            {rail}
          </div>
        )}

        {room === 'wishes' && (
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_310px]">
            <div className="space-y-4">
              <section className={cardCls}>
                <h2 className="font-serif text-2xl font-bold">Your wishes, in your words</h2>
                <p className="mt-1 text-sm text-[color:var(--eb-muted)]">A new version is stamped only when you record it. This is your own record — not a will, and recording it here gives it no legal effect.</p>
                <p data-testid="will-validity-note" className="mt-2 rounded-lg border border-[color:var(--eb-line)] bg-[color:var(--eb-wash)] p-3 text-sm text-[color:var(--eb-ink)]">
                  Wishes written here are a draft, not a legal will. What generally makes a will valid is signing and witnessing it as your state requires — commonly two witnesses — and keeping the signed original where it can be found (some states accept a notary or a handwritten will; a power of attorney usually needs a notary). This is general information, not legal advice; for advice, see Legal help in Chambers.
                </p>
                <p className="mt-3 inline-block rounded-full border-2 border-[color:var(--eb-teal)] px-4 py-1.5 font-semibold text-[color:var(--eb-teal2)]">
                  {ov.wishes.latestVersion ? `Version ${ov.wishes.latestVersion} — recorded` : 'No version recorded yet'}
                </p>
                <form className="mt-4 grid gap-3" onSubmit={async (e) => {
                  e.preventDefault();
                  const r = await act('box_record_wishes', { title: wishTitle, body: wishBody }, 'Wishes recorded — new version stamped.');
                  if (r?.ok) { setWishBody(''); setOpenWish(null); }
                }}>
                  <div><label className={labelCls} htmlFor="wish-title">Title</label>
                    <input id="wish-title" className={inputCls} value={wishTitle} onChange={(e) => setWishTitle(e.target.value)} placeholder="My wishes" /></div>
                  <div><label className={labelCls} htmlFor="wish-body">Wishes</label>
                    <textarea id="wish-body" className={inputCls} rows={8} value={wishBody} onChange={(e) => setWishBody(e.target.value)} placeholder="Write in your own words. Only you can open this record here." required /></div>
                  <div><button type="submit" disabled={busy || !wishBody.trim()} className={primaryCls}>Record wishes</button></div>
                </form>
              </section>
              <section className={cardCls} aria-label="Wishes versions">
                <h3 className="font-serif text-xl font-bold">Versions</h3>
                {ov.wishes.versions.length === 0 && ov.wishes.legacyVersions.length === 0
                  ? <p className="mt-2 text-sm text-[color:var(--eb-muted)]">No wishes recorded yet.</p>
                  : <ul className="mt-2 space-y-2">{[...ov.wishes.versions].reverse().map((w) => (
                      <li key={w.version} className="flex flex-wrap items-center gap-2 rounded-lg border border-[color:var(--eb-line)] bg-[color:var(--eb-wash)] p-3">
                        <span><strong>Version {w.version}</strong> — {w.title} <span className="text-xs text-[color:var(--eb-muted)]">{w.status} · {fmtDate(w.recordedAt)}</span></span>
                        <button type="button" className={`${ghostCls} ml-auto`} onClick={async () => {
                          const r = await run('box_get_wishes', { version: w.version });
                          if (r?.ok) setOpenWish(r.result.wishes); else setNotice('That version could not be opened.');
                        }}>Open my record</button>
                      </li>))}
                    {ov.wishes.legacyVersions.map((w) => (
                      <li key={`legacy-${w.version}`} className="rounded-lg border border-[color:var(--eb-line)] bg-[color:var(--eb-wash)] p-3 text-sm">
                        Earlier record: {w.title} ({w.kind}) — version {w.version}, {w.status}, {fmtDate(w.recordedAt)}. Kept as recorded; text stays in the earlier record.
                      </li>))}
                    </ul>}
                {openWish && <div className="mt-3 rounded-lg border border-[color:color-mix(in_srgb,var(--eb-teal)_40%,transparent)] bg-[color:var(--eb-wash)] p-4">
                  <h4 className="font-serif font-bold">{openWish.title} — Version {openWish.version}</h4>
                  <p className="mt-2 whitespace-pre-wrap text-sm">{openWish.body}</p>
                  <button type="button" className={`${ghostCls} mt-3`} onClick={() => setOpenWish(null)}>Close</button>
                </div>}
              </section>
            </div>
            {rail}
          </div>
        )}

        {room === 'executors' && (
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_310px]">
            <div className="space-y-4">
              <section className={cardCls}>
                <h2 className="font-serif text-2xl font-bold">Executors</h2>
                <p className="mt-1 text-sm text-[color:var(--eb-muted)]">Recording a person here appoints nobody — it is your own note of who you have in mind and whether you have checked with them. Contacts stay masked and out of exports. {ov.executorCounts.confirmed} confirmed · {ov.executorCounts.needsCheck} needs a check · {ov.executorCounts.total} total.</p>
                <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={async (e) => {
                  e.preventDefault();
                  const r = await act('box_add_executor', execForm, 'Executor recorded in your box.');
                  if (r?.ok) setExecForm({ name: '', role: 'executor', contact: '', status: 'needs_check' });
                }}>
                  <div><label className={labelCls} htmlFor="exec-name">Name (private)</label>
                    <input id="exec-name" className={inputCls} value={execForm.name} onChange={(e) => setExecForm({ ...execForm, name: e.target.value })} required /></div>
                  <div><label className={labelCls} htmlFor="exec-role">Role</label>
                    <select id="exec-role" className={inputCls} value={execForm.role} onChange={(e) => setExecForm({ ...execForm, role: e.target.value })}>
                      <option value="executor">Executor</option><option value="backup">Backup executor</option>
                      <option value="co_executor">Co-executor</option><option value="trustee">Trustee</option><option value="witness">Witness</option>
                    </select></div>
                  <div><label className={labelCls} htmlFor="exec-contact">Contact (private, shown masked)</label>
                    <input id="exec-contact" className={inputCls} value={execForm.contact} onChange={(e) => setExecForm({ ...execForm, contact: e.target.value })} /></div>
                  <div><label className={labelCls} htmlFor="exec-status">Checked with them?</label>
                    <select id="exec-status" className={inputCls} value={execForm.status} onChange={(e) => setExecForm({ ...execForm, status: e.target.value })}>
                      <option value="needs_check">Needs a check</option><option value="confirmed">Confirmed in my record</option>
                    </select></div>
                  <div><button type="submit" disabled={busy} className={primaryCls}>Record executor</button></div>
                </form>
                {ov.executors.length === 0
                  ? <p className="mt-4 text-sm text-[color:var(--eb-muted)]">No executor recorded yet.</p>
                  : <ul className="mt-4 space-y-2">{ov.executors.map((x) => (
                      <li key={x.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[color:var(--eb-line)] bg-[color:var(--eb-wash)] p-3">
                        <span><strong>{x.name}</strong> <span className="text-sm text-[color:var(--eb-muted)]">{x.role}{x.contactMasked ? ` · ${x.contactMasked}` : ''}</span></span>
                        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${x.status === 'confirmed' ? 'bg-[color:var(--eb-okbg)] text-[color:var(--eb-teal2)]' : 'bg-amber-100 text-amber-900'}`}>{x.status === 'confirmed' ? 'Confirmed' : 'Needs a check'}</span>
                        <button type="button" className={`${ghostCls} ml-auto`} disabled={busy}
                          onClick={() => void act('box_update_executor', { executorId: x.id, status: x.status === 'confirmed' ? 'needs_check' : 'confirmed' }, 'Executor record updated.')}>
                          {x.status === 'confirmed' ? 'Mark needs a check' : 'Mark confirmed'}</button>
                        <ConfirmButton question={`Remove ${x.name} from your executor record?`} disabled={busy} className={ghostCls}
                          onConfirm={async () => { await act('box_remove_executor', { executorId: x.id }, 'Executor record removed.'); }}>Remove</ConfirmButton>
                      </li>))}</ul>}
              </section>

              <section className={cardCls} aria-label="People named">
                <h3 className="font-serif text-xl font-bold">People named</h3>
                <p className="text-sm text-[color:var(--eb-muted)]">Beneficiary names from your earlier record, kept here. No shares or amounts are shown in the box, and naming someone here designates nothing.</p>
                <form className="mt-3 grid gap-3 sm:grid-cols-3" onSubmit={async (e) => {
                  e.preventDefault();
                  const r = await act('add_beneficiary', { name: benForm.name, relationship: benForm.relationship, sharePct: 0 }, 'Person named in your record.');
                  if (r?.ok) { setBenForm({ name: '', relationship: '' }); await load(); }
                }}>
                  <div><label className={labelCls} htmlFor="ben-name">Name</label>
                    <input id="ben-name" className={inputCls} maxLength={200} value={benForm.name} onChange={(e) => setBenForm({ ...benForm, name: e.target.value })} required />
                    <span className="text-xs text-[color:var(--eb-muted)]">{benForm.name.length}/200</span></div>
                  <div><label className={labelCls} htmlFor="ben-rel">Relationship</label>
                    <input id="ben-rel" className={inputCls} value={benForm.relationship} onChange={(e) => setBenForm({ ...benForm, relationship: e.target.value })} /></div>
                  <div className="flex items-end"><button type="submit" disabled={busy} className={ghostCls}>Name person</button></div>
                </form>
                {ov.beneficiaries.length === 0
                  ? <p className="mt-3 text-sm text-[color:var(--eb-muted)]">Nobody named yet.</p>
                  : <ul className="mt-3 space-y-2">{ov.beneficiaries.map((b) => (
                      <li key={b.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[color:var(--eb-line)] bg-[color:var(--eb-wash)] p-3">
                        <span><strong>{b.name}</strong> <span className="text-sm text-[color:var(--eb-muted)]">{b.relationship}{b.acceptanceStatus ? ` · notice ${b.acceptanceStatus}` : ''}</span></span>
                        <ConfirmButton question={`Remove ${b.name}?`} disabled={busy} className={`${ghostCls} ml-auto`}
                          onConfirm={async () => { const r = await act('remove_beneficiary', { beneficiaryId: b.id }, 'Person removed from your record.'); if (r?.ok) await load(); }}>Remove</ConfirmButton>
                      </li>))}</ul>}
              </section>

              <section className={cardCls} aria-label="Notices to you">
                <h3 className="font-serif text-xl font-bold">Notices to you</h3>
                {notices.length === 0
                  ? <p className="mt-2 text-sm text-[color:var(--eb-muted)]">No designation notices. Nothing is sent from this box.</p>
                  : <ul className="mt-2 space-y-2">{notices.map((n) => (
                      <li key={n.id} className="rounded-lg border border-[color:var(--eb-line)] bg-[color:var(--eb-wash)] p-3 text-sm">
                        <p>{n.message}</p>
                        <p className="text-xs text-[color:var(--eb-muted)]">{n.status}{n.acceptance ? ` · ${n.acceptance}` : ''}</p>
                        {n.acceptance === 'pending' && <span className="mt-2 flex gap-2">
                          <button type="button" className={ghostCls} onClick={async () => { await act('respond_notice', { noticeId: n.id, decision: 'accepted' }, 'Notice accepted in your record.'); await load(); }}>Accept</button>
                          <button type="button" className={ghostCls} onClick={async () => { await act('respond_notice', { noticeId: n.id, decision: 'declined' }, 'Notice declined in your record.'); await load(); }}>Decline</button>
                        </span>}
                      </li>))}</ul>}
              </section>
            </div>
            {rail}
          </div>
        )}

        {room === 'assets' && (
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_310px]">
            <div className="space-y-4">
              <section className={cardCls}>
                <h2 className="font-serif text-2xl font-bold">Assets at a glance</h2>
                <p className="mt-1 text-sm text-[color:var(--eb-muted)]">{ov.assetsAggregateBasis} {ov.assetTotal} asset records in total.</p>
                <div className="mt-3 space-y-2">
                  {Object.entries(ov.assetsByCategory).map(([c, v]) => (
                    <div key={c}>
                      <div className="flex justify-between text-sm"><span>{c}</span><strong>{v.count}</strong></div>
                      <div className="h-2 rounded bg-[color:var(--eb-chip)]"><div className="h-2 rounded bg-[color:var(--eb-teal)]" style={{ width: `${ov.assetTotal ? Math.round((v.count / ov.assetTotal) * 100) : 0}%` }} /></div>
                    </div>
                  ))}
                  {ov.assetTotal === 0 && <p className="text-sm text-[color:var(--eb-muted)]">No assets recorded yet — counts only, never values.</p>}
                </div>
                <form className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" onSubmit={async (e) => {
                  e.preventDefault();
                  const r = await act('box_add_asset_record', assetForm, 'Asset recorded — count only, no value.');
                  if (r?.ok) setAssetForm({ label: '', category: CATEGORIES[0], location: '' });
                }}>
                  <div><label className={labelCls} htmlFor="asset-label">Asset</label>
                    <input id="asset-label" className={inputCls} value={assetForm.label} onChange={(e) => setAssetForm({ ...assetForm, label: e.target.value })} placeholder="e.g. Family home" required /></div>
                  <div><label className={labelCls} htmlFor="asset-cat">Category</label>
                    <select id="asset-cat" className={inputCls} value={assetForm.category} onChange={(e) => setAssetForm({ ...assetForm, category: e.target.value })}>
                      {CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></div>
                  <div><label className={labelCls} htmlFor="asset-loc">Where papers are</label>
                    <input id="asset-loc" className={inputCls} value={assetForm.location} onChange={(e) => setAssetForm({ ...assetForm, location: e.target.value })} placeholder="In your words" /></div>
                  <div className="flex items-end"><button type="submit" disabled={busy} className={primaryCls}>Record asset</button></div>
                </form>
              </section>
              <section className={cardCls} aria-label="Asset records">
                <label className={labelCls} htmlFor="asset-search">Search assets</label>
                <input id="asset-search" className={`${inputCls} max-w-sm`} value={assetSearch} onChange={(e) => setAssetSearch(e.target.value)} placeholder="Search assets…" />
                <ul className="mt-3 space-y-2">
                  {ov.assets.filter((a) => `${a.label} ${a.category}`.toLowerCase().includes(assetSearch.trim().toLowerCase())).map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[color:var(--eb-line)] bg-[color:var(--eb-wash)] p-3">
                      <span><strong>{a.label}</strong> <span className="text-sm text-[color:var(--eb-muted)]">{a.category}{a.location ? ` · ${a.location}` : ''}</span></span>
                      <ConfirmButton question={`Remove ${a.label} from your asset record?`} disabled={busy} className={`${ghostCls} ml-auto`}
                        onConfirm={async () => { await act('box_remove_asset_record', { assetId: a.id }, 'Asset record removed.'); }}>Remove</ConfirmButton>
                    </li>
                  ))}
                </ul>
                {ov.assets.length > 0 && ov.assets.filter((a) => `${a.label} ${a.category}`.toLowerCase().includes(assetSearch.trim().toLowerCase())).length === 0
                  && <p className="mt-2 text-sm text-[color:var(--eb-muted)]">No assets match your search.</p>}
              </section>
            </div>
            {rail}
          </div>
        )}

        {room === 'tools' && <InheritanceTools />}
        {room === 'timeline' && (
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_310px]">
            <div className="space-y-4">
              <section className={cardCls}>
                <h2 className="font-serif text-2xl font-bold">Timeline</h2>
                <p className="text-sm text-[color:var(--eb-muted)]">Real recorded events only — documents, wishes, executors, assets and your review date.</p>
                {ov.timeline.length === 0
                  ? <p className="mt-3 text-sm text-[color:var(--eb-muted)]">Nothing recorded yet.</p>
                  : <ol className="mt-3 space-y-3 border-l-2 border-[color:var(--eb-line2)] pl-4">{ov.timeline.map((e) => (
                      <li key={e.id} className="relative">
                        <span aria-hidden="true" className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full bg-[color:var(--eb-teal)]" />
                        <p className="text-sm font-semibold">{e.label}</p>
                        <p className="text-xs text-[color:var(--eb-muted)]">{fmtDate(e.time)}</p>
                      </li>))}</ol>}
              </section>
              <section className={cardCls} aria-label="Review reminder">
                <h3 className="font-serif text-xl font-bold">Next review</h3>
                <p className="text-sm text-[color:var(--eb-muted)]">{ov.review.date
                  ? `Review date ${ov.review.date} — ${ov.review.reminderStatus === 'calendar-confirmed' ? 'reminder confirmed in Calendar' : 'record only; no Calendar reminder confirmed'}.`
                  : 'No review date yet. When you’re ready, choose one — no countdown, no pressure.'}</p>
                <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={async (e) => {
                  e.preventDefault();
                  await act('box_schedule_review', { date: reviewDate }, 'Review date saved. Calendar state is shown exactly as confirmed.');
                }}>
                  <div><label className={labelCls} htmlFor="review-date">Review date</label>
                    <input id="review-date" type="date" className={inputCls} value={reviewDate} onChange={(e) => setReviewDate(e.target.value)} required /></div>
                  <button type="submit" disabled={busy || !reviewDate} className={primaryCls}>Remind me in Calendar</button>
                </form>
              </section>
              <section className={cardCls} aria-label="Export your record">
                <h3 className="font-serif text-xl font-bold">Export your record</h3>
                <p className="text-sm text-[color:var(--eb-muted)]">Documents, missing items, asset counts, executor roles/status, wishes version metadata and timeline — with provenance. No values, no private contacts, no wishes text.</p>
                <div className="mt-3 flex gap-2">
                  <button type="button" className={ghostCls} onClick={() => void download('json')}>Download JSON</button>
                  <button type="button" className={ghostCls} onClick={() => void download('csv')}>Download CSV</button>
                </div>
              </section>
              <section className={cardCls} aria-label="Intestacy reference">
                <h3 className="font-serif text-xl font-bold">If there is no will — reference</h3>
                <p className="text-sm text-[color:var(--eb-muted)]">A cited summary for a representative subset of US states, not full 50-state coverage. Educational reference only — not legal advice.</p>
                {intestacyStates.length === 0 && <p className="mt-2 text-sm text-amber-900">The reference set could not be loaded here, so no states are shown rather than invented.</p>}
                <div className="mt-3 flex flex-wrap items-end gap-2">
                  <div><label className={labelCls} htmlFor="intestacy-state">State</label>
                    <select id="intestacy-state" className={inputCls} value={intestacyPick} onChange={(e) => setIntestacyPick(e.target.value)}>
                      <option value="">Choose a covered state</option>
                      {intestacyStates.map((s) => <option key={s.stateCode} value={s.stateCode}>{s.state}</option>)}
                    </select></div>
                  <button type="button" className={ghostCls} disabled={!intestacyPick} onClick={async () => {
                    const r = await run('intestacy-lookup', { state: intestacyPick });
                    if (r?.ok) setIntestacy(r.result); else setNotice('Reference lookup did not return.');
                  }}>Look up</button>
                </div>
                {intestacy && <div className="mt-3 rounded-lg border border-[color:var(--eb-line)] bg-[color:var(--eb-wash)] p-3 text-sm">
                  {intestacy.covered ? <>
                    <p><strong>{intestacy.state}</strong> — {intestacy.citation}</p>
                    <p className="mt-1">{intestacy.summary}</p>
                    {Array.isArray(intestacy.scenarios) && <ul className="mt-2 list-disc pl-5">{intestacy.scenarios.map((s, i: number) => <li key={i}>{s.survivedBy}: {s.share}</li>)}</ul>}
                    <p className="mt-2 text-xs text-[color:var(--eb-muted)]">Source: {intestacy.source}</p>
                  </> : <p>{intestacy.message}</p>}
                  <p className="mt-2 text-xs text-[color:var(--eb-muted)]">{intestacy.disclaimer}</p>
                </div>}
              </section>
            </div>
            {rail}
          </div>
        )}
        </motion.div>
        </AnimatePresence>

        <footer className="mt-6 border-t border-[color:var(--eb-line)] pt-3 text-sm text-[color:var(--eb-muted)]">
          <nav aria-label="Related places" className="flex flex-wrap gap-x-4 gap-y-1">
            <Link className="underline" href="/lenses/legal">Legal help in Chambers</Link>
            <Link className="underline" href="/lenses/death-insurance">Sealed wishes in Death Insurance</Link>
            <Link className="underline" href="/lenses/docs">Files on your computer</Link>
            <Link className="underline" href="/lenses/calendar">Review date in Calendar</Link>
          </nav>
          <p className="mt-2">{ov.sealedEnvelopeSummary
            ? 'A sealed-envelope summary (metadata only) has been sent to this box from Death Insurance. Sealed wishes text never transfers here.'
            : 'Sealed wishes in Death Insurance is a link only here — no sealed summary has been sent to this box, and sealed text never transfers.'}</p>
          <p className="mt-1">Paid heir slots and locks are off, because Concord does not take payments.</p>
        </footer>
      </div>
    </div>
  );
}
