'use client';

/**
 * Real Estate — The Estate Agent Window (approved look, Ramaj 2026-12-22).
 *
 * Money is OFF. Transactions are not open: no prices are shown, no offer
 * is sent, nothing is bought or paid here. Places, viewings, offer drafts
 * and documents are the user's own records with provenance. A viewing is
 * booked only after Calendar confirms; before that it is a request.
 * Valuation / comps / yield / mortgage-approval macros are deliberately
 * not surfaced in this window.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  MapPin, LayoutGrid, CalendarDays, FileText, FolderOpen, Search, Plus,
  Heart, Download, Upload, Trash2, Check, X, Globe2, Wrench, Wallet,
  Loader2, AlertTriangle, Pencil, Camera, StickyNote,
} from 'lucide-react';
import { lensRun } from '@/lib/api/client';

type Room = 'places' | 'listings' | 'viewings' | 'offers' | 'documents';
const ROOMS: { id: Room; label: string; icon: typeof MapPin }[] = [
  { id: 'places', label: 'Places', icon: MapPin },
  { id: 'listings', label: 'Listings', icon: LayoutGrid },
  { id: 'viewings', label: 'Viewings', icon: CalendarDays },
  { id: 'offers', label: 'Offers', icon: FileText },
  { id: 'documents', label: 'Documents', icon: FolderOpen },
];

const GREEN = '#123b2a';
const GREEN2 = '#1a4d36';
const CREAM = '#f6f0df';
const PAPER = '#fffaf0';
const SLATE = '#2e3a42';
const CORAL = '#e4572e';
const BRASS = '#b08a3c';
const MUTED = '#68737a';

type Rec = Record<string, any>;

async function run<T = any>(action: string, input: Rec = {}): Promise<T> {
  const res = await lensRun<T>('realestate', action, input);
  const d = res.data as any;
  if (!d?.ok) throw new Error(d?.message || d?.error || `${action} failed`);
  return d.result as T;
}

const fmtDate = (iso?: string | null) => {
  if (!iso) return 'not recorded';
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
};
const todayStr = () => new Date().toISOString().slice(0, 10);
const dayPlus = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

const inputCls = 'w-full min-w-0 rounded-lg border border-[#d8cdb2] bg-white px-3 py-2 text-sm text-[#2e3a42] outline-none transition-shadow focus:border-[#123b2a] focus:ring-2 focus:ring-[#123b2a]/20';
const btnCoral = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 active:scale-[0.99] disabled:opacity-50 motion-reduce:transition-none';
const btnGreen = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold text-[#f6f0df] shadow-sm transition hover:brightness-125 active:scale-[0.99] disabled:opacity-50 motion-reduce:transition-none';
const btnGhost = 'inline-flex min-h-11 items-center justify-center gap-1 rounded-lg border border-[#d8cdb2] bg-white px-2.5 py-1.5 text-xs font-medium text-[#2e3a42] transition hover:bg-[#f6f0df] active:scale-[0.99] disabled:opacity-50 motion-reduce:transition-none';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wide" style={{ color: MUTED }}>{label}</span>
      {children}
    </label>
  );
}
function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed border-[#d8cdb2] bg-[#f6f0df] px-3 py-4 text-sm" style={{ color: MUTED }}>{children}</p>;
}
function Chip({ tone, children }: { tone: 'green' | 'amber' | 'grey' | 'coral'; children: React.ReactNode }) {
  const styles = {
    green: 'bg-[#dcecdf] text-[#14532d]',
    amber: 'bg-[#f7e3b8] text-[#7a5410]',
    grey: 'bg-[#e5e7e4] text-[#4b5563]',
    coral: 'bg-[#fde3da] text-[#9a3412]',
  }[tone];
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${styles}`}>{children}</span>;
}
function placeChips(p: Rec) {
  const chips: { tone: 'green' | 'amber' | 'grey'; label: string }[] = [];
  if (p.viewingOpen) chips.push({ tone: 'green', label: 'Viewing open' });
  if (p.documentsMissing) chips.push({ tone: 'amber', label: 'Documents missing' });
  if (p.stale) chips.push({ tone: 'grey', label: 'Listing stale — check source' });
  if (!chips.length) chips.push({ tone: 'grey', label: 'Recorded' });
  return chips.slice(0, 2);
}
const placeName = (p: Rec) => p.title || p.address || 'Recorded place';
const factsLine = (p: Rec) => [
  p.beds != null ? `${p.beds} beds` : null,
  p.baths != null ? `${p.baths} baths` : null,
  p.kind || null,
  p.sqft != null ? `${Number(p.sqft).toLocaleString()} sq ft` : null,
].filter(Boolean).join(' · ') || 'Facts not recorded yet';

export default function AgentWindow() {
  const [room, setRoom] = useState<Room>('listings');
  const [data, setData] = useState<Rec | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [area, setArea] = useState('all');
  const [status, setStatus] = useState('all');
  const [source, setSource] = useState('all');
  const [sort, setSort] = useState('newest');
  const [shown, setShown] = useState(6);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Rec | null>(null);
  const [form, setForm] = useState<Rec>({});
  const [viewDate, setViewDate] = useState(dayPlus(3));
  const [viewTime, setViewTime] = useState('11:00');
  const [notesState, setNotesState] = useState<{ id: string; notes: Rec[] }>({ id: '', notes: [] });
  const [noteText, setNoteText] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [photoCaption, setPhotoCaption] = useState('');
  const [importName, setImportName] = useState('');
  const [importText, setImportText] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [offerForm, setOfferForm] = useState<Rec>({ listingId: '', checklist: '' });
  const [docForm, setDocForm] = useState<Rec>({ listingId: '', title: '', kind: 'survey', source: 'On your computer', url: '' });
  const [selectedDay, setSelectedDay] = useState(todayStr());

  const load = useCallback(async () => {
    try {
      const w = await run('window-list');
      setData(w);
      setSelectedId((prev) => (prev && w.places.some((p: Rec) => p.id === prev) ? prev : w.places[0]?.id || null));
    } catch (e: any) {
      setError(e?.message || 'Could not load your recorded places.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const places: Rec[] = data?.places || [];
  const viewings: Rec[] = data?.viewings || [];
  const offers: Rec[] = data?.offers || [];
  const documents: Rec[] = data?.documents || [];
  const favouriteIds: string[] = data?.favouriteIds || [];
  const selected = places.find((p) => p.id === selectedId) || null;

  useEffect(() => {
    if (!selectedId) return;
    run('notes-list', { listingId: selectedId }).then((r) => setNotesState({ id: selectedId, notes: r.notes || [] })).catch(() => setNotesState({ id: selectedId, notes: [] }));
  }, [selectedId, data]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = places.filter((p) => {
      if (q && !`${p.title} ${p.address} ${p.area} ${p.city} ${p.kind}`.toLowerCase().includes(q)) return false;
      if (area !== 'all' && (p.area || 'Area not recorded') !== area) return false;
      if (source !== 'all' && p.sourceType !== source) return false;
      if (status === 'viewing' && !p.viewingOpen) return false;
      if (status === 'documents' && !p.documentsMissing) return false;
      if (status === 'stale' && !p.stale) return false;
      if (status === 'favourites' && !favouriteIds.includes(p.id)) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      if (sort === 'area') return String(a.area).localeCompare(String(b.area)) || placeName(a).localeCompare(placeName(b));
      if (sort === 'beds') return (b.beds ?? -1) - (a.beds ?? -1);
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
  }, [places, query, area, source, status, sort, favouriteIds]);

  const act = async (key: string, fn: () => Promise<string>) => {
    setBusy(key); setError(''); setNotice('');
    try {
      const msg = await fn();
      await load();
      if (msg) setNotice(msg);
    } catch (e: any) {
      setError(e?.message || 'That did not save. Nothing was changed.');
    } finally { setBusy(''); }
  };

  const openAdd = () => { setEditing(null); setForm({ sourceType: 'recorded', viewingOpen: false }); setFormOpen(true); };
  const openEdit = (p: Rec) => {
    setEditing(p);
    setForm({
      title: p.title, address: p.address, area: p.area, city: p.city, region: p.region,
      postalCode: p.postalCode, beds: p.beds ?? '', baths: p.baths ?? '', sqft: p.sqft ?? '',
      kind: p.kind, description: p.description, photoUrl: p.photoUrl, floorPlanUrl: p.floorPlanUrl,
      viewingOpen: p.viewingOpen, sourceType: p.sourceType, sourceName: p.sourceName, sourceDate: p.sourceDate || '',
    });
    setFormOpen(true);
  };
  const savePlace = () => act('save-place', async () => {
    const num = (v: any) => (v === '' || v == null ? null : Number(v));
    const r = await run('place-record', {
      ...(editing ? { id: editing.id } : {}),
      title: form.title || '', address: form.address || '', area: form.area || '', city: form.city || '',
      region: form.region || '', postalCode: form.postalCode || '',
      beds: num(form.beds), baths: num(form.baths), sqft: num(form.sqft),
      kind: form.kind || '', description: form.description || '',
      photoUrl: form.photoUrl || '', floorPlanUrl: form.floorPlanUrl || '',
      viewingOpen: form.viewingOpen === true,
      sourceType: form.sourceType || 'recorded', sourceName: form.sourceName || '',
      sourceDate: form.sourceDate || null,
    });
    setSelectedId(r.place.id);
    setFormOpen(false);
    return `Place record saved for ${placeName(r.place)}.`;
  });

  const toggleFav = (p: Rec) => act(`fav-${p.id}`, async () => {
    const r = await run('favourites-toggle', { id: p.id });
    return r.favourited
      ? `${placeName(p)} saved to your favourites — the heart marks places you saved, nothing is sent anywhere.`
      : `${placeName(p)} removed from your favourites.`;
  });

  const notes = notesState.id === selectedId ? notesState.notes : [];
  const selectedViewing = selected
    ? viewings.find((v) => v.listingId === selected.id && v.status !== 'cancelled' && v.date >= todayStr())
    : null;

  const bookViewing = () => {
    if (!selected) return;
    act('book', async () => {
      await run('viewing-request', { listingId: selected.id, date: viewDate, time: viewTime });
      return `Viewing requested for ${placeName(selected)} on ${fmtDate(viewDate)} at ${viewTime} — nothing is booked until you confirm in Calendar.`;
    });
  };
  const confirmViewing = (v: Rec) => act(`confirm-${v.id}`, async () => {
    await run('viewing-confirm', { id: v.id });
    return `Booked in Calendar: ${v.listingTitle} on ${fmtDate(v.date)} at ${v.time}. Concord did not contact the seller or agent.`;
  });
  const cancelViewing = (v: Rec) => act(`cancel-${v.id}`, async () => {
    const r = await run('viewing-cancel', { id: v.id });
    return r.note || `Viewing cancelled for ${v.listingTitle}.`;
  });

  const exportData = (kind: 'json' | 'csv') => {
    const payload = {
      exportedAt: new Date().toISOString(),
      provenance: 'Your recorded places, viewings, offer drafts and documents from the Estate Agent Window. No prices are stored or exported — transactions are not open.',
      places, viewings, offers, documents, favouriteIds,
    };
    let blob: Blob;
    if (kind === 'json') {
      blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    } else {
      const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const rows = [['title', 'address', 'area', 'city', 'beds', 'baths', 'kind', 'source', 'sourceName', 'sourceDate', 'stale'],
        ...places.map((p) => [p.title, p.address, p.area, p.city, p.beds, p.baths, p.kind, p.sourceLabel, p.sourceName, p.sourceDate, p.stale])];
      blob = new Blob([rows.map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv' });
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `real-estate-records.${kind}`;
    a.click();
    URL.revokeObjectURL(a.href);
    setNotice(`Exported your recorded places as ${kind.toUpperCase()} — provenance included, no prices.`);
  };

  const doImport = () => act('import', async () => {
    let rows: any;
    try { rows = JSON.parse(importText); } catch { throw new Error('Import rows must be a JSON array of place records.'); }
    if (!Array.isArray(rows)) throw new Error('Import rows must be a JSON array of place records.');
    const r = await run('places-import', { sourceName: importName, rows });
    setImportOpen(false);
    const rej = r.rejected?.length ? ` Rejected: ${r.rejected.map((x: Rec) => `row ${x.row} (${x.reason})`).join('; ')}.` : '';
    return `Import from ${r.sourceName}: ${r.added} added, ${r.deduped} already recorded.${rej} Prices in import rows are not stored or shown.`;
  });

  const week = Array.from({ length: 7 }, (_, i) => dayPlus(i));
  const upcoming = viewings.filter((v) => v.status !== 'cancelled' && v.date >= todayStr());
  const dayViewings = viewings.filter((v) => v.date === selectedDay && v.status !== 'cancelled');

  const knownMissing = (p: Rec) => {
    const known: string[] = [];
    const missing: string[] = [];
    (p.photoUrl ? known : missing).push(p.photoUrl ? 'Photo recorded' : 'Photo missing');
    (p.floorPlanUrl ? known : missing).push(p.floorPlanUrl ? 'Floor plan recorded' : 'Floor plan missing');
    (p.documentCount > 0 ? known : missing).push(p.documentCount > 0 ? `${p.documentCount} document record${p.documentCount === 1 ? '' : 's'} gathered` : 'Documents missing for this listing');
    (p.beds != null ? known : missing).push(p.beds != null ? 'Beds recorded' : 'Beds not recorded');
    (p.kind ? known : missing).push(p.kind ? `Type recorded: ${p.kind}` : 'Type not recorded');
    if (p.stale) missing.push(`Source last dated ${fmtDate(p.staleBasis)} — check source`);
    if (selectedViewing) known.push(`Viewing ${selectedViewing.status} ${fmtDate(selectedViewing.date)} ${selectedViewing.time || ''}`);
    return { known, missing };
  };

  const card = (p: Rec) => (
    <article key={p.id}
      className={`relative min-w-0 overflow-hidden rounded-xl border bg-[#fffaf0] shadow-[0_1px_2px_rgba(18,59,42,0.08),0_14px_30px_-22px_rgba(18,59,42,0.55)] transition hover:-translate-y-0.5 motion-reduce:transition-none ${selectedId === p.id ? 'border-[#e4572e] ring-2 ring-[#e4572e]/30' : 'border-[#ddd2b8]'}`}>
      <div aria-hidden className="absolute left-1/2 top-0 z-10 h-3.5 w-12 -translate-x-1/2 rounded-b-md shadow-sm" style={{ background: BRASS }} />
      <button type="button" onClick={() => setSelectedId(p.id)} className="block w-full text-left" aria-label={`Select ${placeName(p)}`}>
        {p.photoUrl ? (
          <span className="relative block h-32 w-full bg-[#e9e2cd]">
            <span className="absolute inset-0 flex items-center justify-center px-4 text-center text-xs font-medium" style={{ color: MUTED }}>Photo recorded — could not load here</span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.photoUrl} alt={`Recorded photo of ${placeName(p)}`} className="absolute inset-0 h-full w-full object-cover"
              onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          </span>
        ) : (
          <div className="flex h-32 w-full items-center justify-center bg-[#e9e2cd] px-4 text-center text-xs font-medium" style={{ color: MUTED }}>
            No photo recorded for this place
          </div>
        )}
        <div className="p-3.5">
          <h3 className="truncate font-serif text-lg font-bold" style={{ color: GREEN }}>{placeName(p)}{p.area ? <span className="font-normal">, {p.area}</span> : null}</h3>
          <p className="mt-0.5 truncate text-xs" style={{ color: MUTED }}>{p.address}</p>
          <p className="mt-1 text-sm" style={{ color: SLATE }}>{factsLine(p)}</p>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {placeChips(p).map((c) => <Chip key={c.label} tone={c.tone}>{c.label}</Chip>)}
            <span className="ml-auto text-[11px]" style={{ color: MUTED }}>
              {p.sourceLabel}{p.sourceName ? ` · ${p.sourceName}` : ''}{p.sourceDate ? ` · ${fmtDate(p.sourceDate)}` : ''}
            </span>
          </div>
        </div>
      </button>
      <button type="button" onClick={() => toggleFav(p)} disabled={busy === `fav-${p.id}`}
        aria-label={favouriteIds.includes(p.id) ? `Remove ${placeName(p)} from favourites` : `Save ${placeName(p)} to favourites`}
        title="Favourite: marks a place you saved. Nothing is sent anywhere."
        className="absolute right-2 top-2 inline-flex min-h-11 min-w-11 items-center justify-center rounded-full bg-white/90 shadow-sm transition hover:scale-105 motion-reduce:transition-none">
        <Heart className="h-5 w-5" style={{ color: favouriteIds.includes(p.id) ? CORAL : MUTED }} fill={favouriteIds.includes(p.id) ? CORAL : 'none'} />
      </button>
    </article>
  );

  const rail = (
    <aside className="min-w-0 space-y-4">
      <section className="rounded-2xl border border-[#ddd2b8] bg-[#fffaf0] p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-serif text-lg font-bold" style={{ color: GREEN }}><CalendarDays className="h-5 w-5" /> Viewings</h2>
          <button type="button" className={btnGhost} onClick={() => setRoom('viewings')}>View all</button>
        </div>
        <div className="grid grid-cols-7 gap-1" aria-label="Next seven days">
          {week.map((d) => {
            const dt = new Date(`${d}T00:00:00Z`);
            const has = viewings.some((v) => v.date === d && v.status !== 'cancelled');
            return (
              <button key={d} type="button" onClick={() => { setSelectedDay(d); setRoom('viewings'); }}
                className="min-h-11 rounded-lg border px-1 py-1.5 text-center text-[11px] font-semibold"
                style={d === todayStr()
                  ? { background: GREEN, color: CREAM, borderColor: GREEN }
                  : { background: '#fff', color: SLATE, borderColor: '#ddd2b8' }}
                aria-label={`${dt.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}${has ? ', viewing recorded' : ''}`}>
                {dt.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })}
                <span className="block text-sm">{dt.getUTCDate()}</span>
                {has && <span aria-hidden className="mx-auto mt-0.5 block h-1.5 w-1.5 rounded-full" style={{ background: CORAL }} />}
              </button>
            );
          })}
        </div>
        <div className="mt-3 space-y-2">
          {upcoming.slice(0, 3).map((v) => (
            <div key={v.id} className="flex items-center gap-2 rounded-lg bg-[#f6f0df] px-2.5 py-2 text-sm">
              <span className="font-semibold" style={{ color: GREEN }}>{v.time}</span>
              <span className="min-w-0 flex-1">{v.listingTitle} · {fmtDate(v.date)}</span>
              <Chip tone={v.status === 'booked' ? 'green' : 'amber'}>{v.status === 'booked' ? 'Booked in Calendar' : 'Requested'}</Chip>
            </div>
          ))}
          {!upcoming.length && <Empty>No viewings recorded yet. Request one from a place — it books only when you confirm in Calendar.</Empty>}
        </div>
      </section>

      <section className="rounded-2xl border border-[#ddd2b8] bg-[#fffaf0] p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-serif text-lg font-bold" style={{ color: GREEN }}><FileText className="h-5 w-5" /> Offers</h2>
          <button type="button" className={btnGhost} onClick={() => setRoom('offers')}>Open offers</button>
        </div>
        <p className="rounded-lg bg-[#f0ead8] px-2.5 py-2 text-xs" style={{ color: MUTED }}>Offers are recorded here only. Nothing is sent or paid, and no amount is stored.</p>
        <div className="mt-2 space-y-2">
          {offers.slice(0, 3).map((o) => (
            <div key={o.id} className="flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium">{o.listingTitle}</span>
              <Chip tone={o.status === 'waiting_for_documents' ? 'amber' : 'grey'}>
                {o.status === 'draft_recorded' ? 'Draft recorded' : o.status === 'waiting_for_documents' ? 'Waiting for documents' : o.status.replace(/_/g, ' ')}
              </Chip>
            </div>
          ))}
          {!offers.length && <p className="text-sm" style={{ color: MUTED }}>No offer drafts recorded.</p>}
        </div>
      </section>

      <section className="rounded-2xl border border-[#ddd2b8] bg-[#fffaf0] p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-serif text-lg font-bold" style={{ color: GREEN }}><FolderOpen className="h-5 w-5" /> Documents</h2>
          <button type="button" className={btnGhost} onClick={() => setRoom('documents')}>Manage</button>
        </div>
        <div className="space-y-2 text-sm">
          {documents.slice(0, 3).map((d) => (
            <div key={d.id} className="flex items-center gap-2">
              <Check className="h-4 w-4 shrink-0 text-[#14532d]" />
              <span className="min-w-0 flex-1">{d.title} <span style={{ color: MUTED }}>for {d.listingTitle}</span></span>
              <Chip tone="grey">{d.source}</Chip>
            </div>
          ))}
          {(data?.documentsMissing || []).slice(0, 3).map((d: Rec) => (
            <div key={d.listingId} className="flex items-center gap-2">
              <span aria-hidden className="h-4 w-4 shrink-0 rounded-full border-2 border-[#d8cdb2]" />
              <span className="min-w-0 flex-1">No document recorded for {d.listingTitle}</span>
              <Chip tone="amber">Missing</Chip>
            </div>
          ))}
          {!documents.length && !(data?.documentsMissing || []).length && <p style={{ color: MUTED }}>No places recorded yet, so no documents are missing.</p>}
        </div>
      </section>
    </aside>
  );

  const detail = selected && (
    <section aria-label={`Selected place ${placeName(selected)}`} className="overflow-hidden rounded-2xl border border-[#ddd2b8] bg-[#fffaf0]">
      <div className="grid md:grid-cols-[240px_1fr_220px]">
        <div className="relative min-h-44 bg-[#e9e2cd]">
          {selected.photoUrl ? (
            <>
              <div className="absolute inset-0 flex items-center justify-center px-4 text-center text-sm" style={{ color: MUTED }}>Photo recorded — could not load here. The recorded link stays on the record.</div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={selected.photoUrl} alt={`Recorded photo of ${placeName(selected)}`} className="relative h-full max-h-72 w-full object-cover md:max-h-none"
                onError={(e) => { e.currentTarget.style.display = 'none'; }} />
            </>
          ) : (
            <div className="flex h-full min-h-44 items-center justify-center px-4 text-center text-sm" style={{ color: MUTED }}>No photo recorded for this place — add a photo URL you recorded, never a stock stand-in.</div>
          )}
          {selected.photos?.length > 0 && <span className="absolute bottom-2 left-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white">{selected.photos.length} recorded photo{selected.photos.length === 1 ? '' : 's'}</span>}
        </div>
        <div className="min-w-0 p-4">
          <div className="flex flex-wrap items-start gap-2">
            <h2 className="min-w-0 flex-1 font-serif text-2xl font-bold" style={{ color: GREEN }}>
              {placeName(selected)}{selected.area ? <span className="font-normal">, {selected.area}</span> : null}
            </h2>
            {placeChips(selected).map((c) => <Chip key={c.label} tone={c.tone}>{c.label}</Chip>)}
            <button type="button" onClick={() => toggleFav(selected)}
              aria-label={favouriteIds.includes(selected.id) ? `Remove ${placeName(selected)} from favourites` : `Save ${placeName(selected)} to favourites`}
              title="Favourite: marks a place you saved. Nothing is sent anywhere."
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-[#ddd2b8] bg-white">
              <Heart className="h-5 w-5" style={{ color: favouriteIds.includes(selected.id) ? CORAL : MUTED }} fill={favouriteIds.includes(selected.id) ? CORAL : 'none'} />
            </button>
          </div>
          <p className="mt-1 text-sm" style={{ color: MUTED }}>
            {selected.address}{selected.city ? ` · ${selected.city}` : ''}{selected.region ? ` · ${selected.region}` : ''} · {selected.sourceLabel}
            {selected.sourceName ? ` from ${selected.sourceName}` : ''}
            {selected.sourceDate ? ` · source dated ${fmtDate(selected.sourceDate)}` : ''}
            {selected.lastCheckedAt ? ` · last checked by you ${fmtDate(selected.lastCheckedAt)}` : ' · not checked by you yet'}
          </p>
          <p className="mt-2 text-sm font-medium" style={{ color: SLATE }}>{factsLine(selected)}
            {selected.yearBuilt ? ` · built ${selected.yearBuilt} (as recorded)` : ''}
            {selected.lotSqft ? ` · lot ${Number(selected.lotSqft).toLocaleString()} sq ft` : ''}
          </p>
          {selected.description && <p className="mt-2 text-sm" style={{ color: SLATE }}>{selected.description}</p>}
          {selected.openHouse && <p className="mt-2 text-sm"><Chip tone="green">Open house recorded {fmtDate(selected.openHouse.date)}{selected.openHouse.startTime ? ` ${selected.openHouse.startTime}` : ''}</Chip></p>}
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <h3 className="text-sm font-bold" style={{ color: GREEN }}>What we know</h3>
              <ul className="mt-1.5 space-y-1 text-sm">
                {knownMissing(selected).known.map((k) => <li key={k} className="flex gap-1.5"><Check className="mt-0.5 h-4 w-4 shrink-0 text-[#14532d]" />{k}</li>)}
                {!knownMissing(selected).known.length && <li style={{ color: MUTED }}>Only the address is recorded so far.</li>}
              </ul>
            </div>
            <div>
              <h3 className="text-sm font-bold" style={{ color: GREEN }}>What is missing</h3>
              <ul className="mt-1.5 space-y-1 text-sm">
                {knownMissing(selected).missing.map((k) => <li key={k} className="flex gap-1.5"><span aria-hidden className="mt-1 h-3.5 w-3.5 shrink-0 rounded-full border-2 border-[#d8cdb2]" />{k}</li>)}
                {!knownMissing(selected).missing.length && <li style={{ color: MUTED }}>Nothing on the checklist is missing from your records.</li>}
              </ul>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={btnGhost} onClick={() => openEdit(selected)}><Pencil className="h-4 w-4" /> Edit record</button>
            <button type="button" className={btnGhost} disabled={busy === 'checked'} onClick={() => act('checked', async () => {
              await run('place-record', { id: selected.id, address: selected.address, markChecked: true });
              return `Marked checked today for ${placeName(selected)} — freshness now counts from your check.`;
            })}><Check className="h-4 w-4" /> Mark checked today</button>
            <button type="button" className={btnGhost} disabled={busy === 'delete-place'} onClick={() => {
              if (!window.confirm(`Remove the record for ${placeName(selected)}? Viewings, offers and documents that name it stay as their own records.`)) return;
              act('delete-place', async () => { await run('place-delete', { id: selected.id }); return `Record removed for ${placeName(selected)}.`; });
            }}><Trash2 className="h-4 w-4" /> Remove record</button>
          </div>
          <div className="mt-4 grid gap-3 border-t border-[#e7ddc4] pt-3 sm:grid-cols-2">
            <div>
              <h3 className="flex items-center gap-1.5 text-sm font-bold" style={{ color: GREEN }}><Camera className="h-4 w-4" /> Recorded photos</h3>
              <div className="mt-2 flex gap-2">
                <input aria-label="Photo URL you recorded" className={inputCls} placeholder="Photo URL you recorded" value={photoUrl} onChange={(e) => setPhotoUrl(e.target.value)} />
                <input aria-label="Photo caption" className={inputCls} placeholder="Caption" value={photoCaption} onChange={(e) => setPhotoCaption(e.target.value)} />
              </div>
              <button type="button" className={`${btnGhost} mt-2`} disabled={!photoUrl.trim() || busy === 'photo'} onClick={() => act('photo', async () => {
                await run('listing-photos-add', { listingId: selected.id, url: photoUrl.trim(), caption: photoCaption });
                setPhotoUrl(''); setPhotoCaption('');
                return `Photo recorded for ${placeName(selected)}.`;
              })}>Add photo record</button>
              {selected.photos?.map((ph: Rec) => (
                <div key={ph.id} className="mt-1.5 flex items-center gap-2 text-xs">
                  <span className="min-w-0 flex-1 truncate">{ph.caption || ph.room || 'Recorded photo'} · {fmtDate(ph.addedAt)}</span>
                  <button type="button" className={btnGhost} aria-label={`Delete photo ${ph.caption || ''}`} onClick={() => act('photo-del', async () => {
                    await run('listing-photos-delete', { listingId: selected.id, photoId: ph.id });
                    return 'Photo record removed.';
                  })}><Trash2 className="h-3.5 w-3.5" /></button>
                </div>
              ))}
            </div>
            <div>
              <h3 className="flex items-center gap-1.5 text-sm font-bold" style={{ color: GREEN }}><StickyNote className="h-4 w-4" /> Your notes</h3>
              <div className="mt-2 flex gap-2">
                <input aria-label="Note for this place" className={inputCls} placeholder="Private note, recorded by you" value={noteText} onChange={(e) => setNoteText(e.target.value)} />
                <button type="button" className={btnGhost} disabled={!noteText.trim() || busy === 'note'} onClick={() => act('note', async () => {
                  await run('notes-save', { listingId: selected.id, text: noteText.trim() });
                  const r = await run('notes-list', { listingId: selected.id });
                  setNotesState({ id: selected.id, notes: r.notes || [] });
                  setNoteText('');
                  return `Note recorded for ${placeName(selected)}.`;
                })}>Save note</button>
              </div>
              {notes.map((n) => (
                <div key={n.id} className="mt-1.5 flex items-start gap-2 text-sm">
                  <span className="min-w-0 flex-1">{n.text} <span className="text-xs" style={{ color: MUTED }}>{fmtDate(n.timestamp)}</span></span>
                  <button type="button" className={btnGhost} aria-label="Delete note" onClick={() => act('note-del', async () => {
                    await run('notes-delete', { id: n.id });
                    const r = await run('notes-list', { listingId: selected.id });
                    setNotesState({ id: selected.id, notes: r.notes || [] });
                    return 'Note removed.';
                  })}><Trash2 className="h-3.5 w-3.5" /></button>
                </div>
              ))}
              {!notes.length && <p className="mt-1.5 text-xs" style={{ color: MUTED }}>No notes recorded for this place.</p>}
            </div>
          </div>
        </div>
        <div className="border-t border-[#e7ddc4] p-4 md:border-l md:border-t-0">
          {selected.floorPlanUrl ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={selected.floorPlanUrl} alt={`Recorded floor plan of ${placeName(selected)}`} className="w-full rounded-lg border border-[#ddd2b8] object-contain" />
              <p className="mt-1 text-xs" style={{ color: MUTED }}>Floor plan as recorded by you</p>
            </>
          ) : (
            <div className="flex min-h-28 items-center justify-center rounded-lg border border-dashed border-[#d8cdb2] bg-[#f6f0df] px-3 text-center text-xs" style={{ color: MUTED }}>
              No floor plan recorded
            </div>
          )}
          {selectedViewing ? (
            <div className="mt-4 rounded-xl bg-[#f6f0df] p-3 text-sm">
              <p className="font-semibold" style={{ color: GREEN }}>
                Viewing {selectedViewing.status === 'booked' ? 'booked in Calendar' : 'requested'} — {fmtDate(selectedViewing.date)} at {selectedViewing.time}
              </p>
              <p className="mt-1 text-xs" style={{ color: MUTED }}>
                {selectedViewing.status === 'booked'
                  ? 'This is the recorded state. Concord did not contact the seller or agent.'
                  : 'Nothing is booked until you confirm in Calendar.'}
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {selectedViewing.status === 'requested' && (
                  <button type="button" className={btnCoral} style={{ background: CORAL }} disabled={busy === `confirm-${selectedViewing.id}`} onClick={() => confirmViewing(selectedViewing)}>
                    <CalendarDays className="h-4 w-4" /> Confirm in Calendar
                  </button>
                )}
                <button type="button" className={btnGhost} disabled={busy === `cancel-${selectedViewing.id}`} onClick={() => cancelViewing(selectedViewing)}>Cancel viewing</button>
              </div>
            </div>
          ) : (
            <div className="mt-4">
              <div className="grid grid-cols-2 gap-2">
                <Field label="Viewing date"><input type="date" className={inputCls} value={viewDate} min={todayStr()} onChange={(e) => setViewDate(e.target.value)} /></Field>
                <Field label="Viewing time"><input type="time" className={inputCls} value={viewTime} onChange={(e) => setViewTime(e.target.value)} /></Field>
              </div>
              <button type="button" className={`${btnCoral} mt-2.5 w-full`} style={{ background: CORAL }} disabled={busy === 'book' || !viewDate || !viewTime} onClick={bookViewing}>
                <CalendarDays className="h-4 w-4" /> Book a viewing
              </button>
              <p className="mt-1.5 text-center text-xs" style={{ color: MUTED }}>Nothing is booked until you confirm in Calendar.</p>
            </div>
          )}
          <Link href="/lenses/environment" className="mt-3 flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-[#d8cdb2] bg-white px-3 text-sm font-medium text-[#2e3a42] transition hover:bg-[#f6f0df] motion-reduce:transition-none"
            title="Opens Earth places. The address is not transferred automatically yet.">
            <Globe2 className="h-4 w-4" /> Open place in Earth
          </Link>
          <p className="mt-1 text-center text-[11px]" style={{ color: MUTED }}>Earth opens separately — address handoff is not wired yet.</p>
        </div>
      </div>
    </section>
  );

  const placeForm = formOpen && (
    <section aria-label={editing ? 'Edit place record' : 'Add place record'} className="rounded-2xl border-2 border-[#123b2a] bg-[#fffaf0] p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-serif text-xl font-bold" style={{ color: GREEN }}>{editing ? `Edit record — ${placeName(editing)}` : 'Add a place record'}</h2>
        <button type="button" className={btnGhost} onClick={() => setFormOpen(false)} aria-label="Close place form"><X className="h-4 w-4" /></button>
      </div>
      <p className="mb-3 text-sm" style={{ color: MUTED }}>
        Record only what you know — blank stays unrecorded, nothing is filled in for you. No price field: transactions are not open and prices are not shown here.
      </p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Title"><input className={inputCls} value={form.title || ''} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Maple Grove" /></Field>
        <Field label="Address"><input className={inputCls} value={form.address || ''} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="Address as you recorded it" /></Field>
        <Field label="Area"><input className={inputCls} value={form.area || ''} onChange={(e) => setForm({ ...form, area: e.target.value })} placeholder="Your area label" /></Field>
        <Field label="City"><input className={inputCls} value={form.city || ''} onChange={(e) => setForm({ ...form, city: e.target.value })} /></Field>
        <Field label="Region"><input className={inputCls} value={form.region || ''} onChange={(e) => setForm({ ...form, region: e.target.value })} placeholder="State / province / region, your term" /></Field>
        <Field label="Postal code"><input className={inputCls} value={form.postalCode || ''} onChange={(e) => setForm({ ...form, postalCode: e.target.value })} /></Field>
        <Field label="Beds"><input type="number" min="0" className={inputCls} value={form.beds ?? ''} onChange={(e) => setForm({ ...form, beds: e.target.value })} placeholder="Blank = not recorded" /></Field>
        <Field label="Baths"><input type="number" min="0" step="0.5" className={inputCls} value={form.baths ?? ''} onChange={(e) => setForm({ ...form, baths: e.target.value })} placeholder="Blank = not recorded" /></Field>
        <Field label="Interior area (sq ft)"><input type="number" min="0" className={inputCls} value={form.sqft ?? ''} onChange={(e) => setForm({ ...form, sqft: e.target.value })} placeholder="Blank = not recorded" /></Field>
        <Field label="Type (your term)"><input className={inputCls} value={form.kind || ''} onChange={(e) => setForm({ ...form, kind: e.target.value })} placeholder="House, flat, condo — your word" /></Field>
        <Field label="Photo URL you recorded"><input className={inputCls} value={form.photoUrl || ''} onChange={(e) => setForm({ ...form, photoUrl: e.target.value })} placeholder="https://… or blank" /></Field>
        <Field label="Floor plan URL you recorded"><input className={inputCls} value={form.floorPlanUrl || ''} onChange={(e) => setForm({ ...form, floorPlanUrl: e.target.value })} placeholder="https://… or blank" /></Field>
        <Field label="Record source">
          <select className={inputCls} value={form.sourceType || 'recorded'} onChange={(e) => setForm({ ...form, sourceType: e.target.value })}>
            <option value="recorded">Recorded by you</option>
            <option value="imported">Imported listing</option>
          </select>
        </Field>
        <Field label="Source name"><input className={inputCls} value={form.sourceName || ''} onChange={(e) => setForm({ ...form, sourceName: e.target.value })} placeholder="Where this record came from" /></Field>
        <Field label="Source date"><input type="date" className={inputCls} value={form.sourceDate || ''} onChange={(e) => setForm({ ...form, sourceDate: e.target.value })} /></Field>
      </div>
      <div className="mt-3">
        <Field label="Description"><textarea className={inputCls} rows={2} value={form.description || ''} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What you recorded about this place" /></Field>
      </div>
      <label className="mt-3 flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" className="h-5 w-5 accent-[#123b2a]" checked={form.viewingOpen === true} onChange={(e) => setForm({ ...form, viewingOpen: e.target.checked })} />
        Viewing open, as recorded at the source
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={btnGreen} style={{ background: GREEN }} disabled={busy === 'save-place' || !String(form.address || '').trim()} onClick={savePlace}>
          {busy === 'save-place' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Save place record
        </button>
        <button type="button" className={btnGhost} onClick={() => setFormOpen(false)}>Cancel</button>
      </div>
    </section>
  );

  return (
    <div className="min-h-full" style={{ background: CREAM, color: SLATE }}>
      <div className="mx-auto max-w-[1500px] px-3 pb-6 pt-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label="Real Estate rooms" className="flex flex-wrap gap-1">
            {ROOMS.map((r) => (
              <button key={r.id} type="button" onClick={() => setRoom(r.id)} aria-current={room === r.id ? 'page' : undefined}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-semibold transition motion-reduce:transition-none"
                style={room === r.id
                  ? { background: GREEN, color: CREAM }
                  : { background: 'transparent', color: GREEN, boxShadow: 'inset 0 0 0 1px #cbbd97' }}>
                <r.icon className="h-4 w-4" /> {r.label}
              </button>
            ))}
          </nav>
          <span className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-[#f3e8c8] px-3 py-1.5 text-xs font-semibold text-[#6b5410]">
            <AlertTriangle className="h-3.5 w-3.5" /> Transactions not open yet — nothing is bought or paid here.
          </span>
        </div>
        <p className="mt-2 text-sm" style={{ color: MUTED }}>
          Your recorded places, viewings, offer drafts and documents. No prices are shown, no offer is sent, and a viewing books only when Calendar confirms.
          {data && <> <strong style={{ color: GREEN }}>{data.total} listing{data.total === 1 ? '' : 's'} recorded</strong>
            {data.byArea?.length ? <> · {data.byArea.map((a: Rec) => `${a.area} ${a.count}`).join(' · ')}</> : null}
            {' '}· stale after {data.staleAfterDays} days without a source date or your check.</>}
        </p>

        {error && <p role="alert" className="mt-3 rounded-xl border border-[#e4572e]/40 bg-[#fde3da] px-3 py-2.5 text-sm font-medium text-[#9a3412]">{error}</p>}
        {notice && <p role="status" aria-live="polite" className="mt-3 rounded-xl border border-[#14532d]/30 bg-[#dcecdf] px-3 py-2.5 text-sm font-medium text-[#14532d]">{notice}</p>}
        {loading && <p className="mt-6 flex items-center gap-2 text-sm" style={{ color: MUTED }}><Loader2 className="h-4 w-4 animate-spin" /> Loading your recorded places… nothing is shown as saved until the server confirms.</p>}

        {!loading && (
          <div className="mt-4 space-y-4">
            {placeForm}

            {(room === 'places' || room === 'listings') && (
              <div className="grid items-start gap-4 xl:grid-cols-[1fr_340px]">
                <div className="min-w-0 space-y-4">
                  <div className="rounded-2xl p-2.5 shadow-[inset_0_0_0_2px_rgba(246,240,223,0.25)]" style={{ background: `linear-gradient(180deg, ${GREEN2}, ${GREEN})` }}>
                    <div className="rounded-xl bg-[#fbf6e9] p-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="relative w-full min-w-44 flex-1 basis-44 sm:w-auto">
                          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: MUTED }} />
                          <span className="sr-only">Search places or areas</span>
                          <input className={`${inputCls} pl-9`} placeholder="Search places or areas" value={query} onChange={(e) => { setQuery(e.target.value); setShown(6); }} />
                        </label>
                        <label className="flex w-full items-center gap-1.5 whitespace-nowrap text-xs font-semibold sm:w-auto" style={{ color: MUTED }}>Area
                          <select aria-label="Filter by area" className={`${inputCls} ml-auto w-auto max-w-[10rem] sm:ml-0 sm:max-w-[8.75rem]`} value={area} onChange={(e) => { setArea(e.target.value); setShown(6); }}>
                            <option value="all">All areas</option>
                            {(data?.byArea || []).map((a: Rec) => <option key={a.area} value={a.area}>{a.area} ({a.count})</option>)}
                          </select>
                        </label>
                        <label className="flex w-full items-center gap-1.5 whitespace-nowrap text-xs font-semibold sm:w-auto" style={{ color: MUTED }}>Status
                          <select aria-label="Filter by status" className={`${inputCls} ml-auto w-auto max-w-[10rem] sm:ml-0 sm:max-w-[8.75rem]`} value={status} onChange={(e) => { setStatus(e.target.value); setShown(6); }}>
                            <option value="all">Any status</option>
                            <option value="viewing">Viewing open</option>
                            <option value="documents">Documents missing</option>
                            <option value="stale">Listing stale</option>
                            <option value="favourites">Favourites</option>
                          </select>
                        </label>
                        <label className="flex w-full items-center gap-1.5 whitespace-nowrap text-xs font-semibold sm:w-auto" style={{ color: MUTED }}>Source
                          <select aria-label="Filter by source" className={`${inputCls} ml-auto w-auto max-w-[10rem] sm:ml-0 sm:max-w-[8.75rem]`} value={source} onChange={(e) => { setSource(e.target.value); setShown(6); }}>
                            <option value="all">Any source</option>
                            <option value="recorded">Recorded by you</option>
                            <option value="imported">Imported listing</option>
                          </select>
                        </label>
                        <label className="flex w-full items-center gap-1.5 whitespace-nowrap text-xs font-semibold sm:w-auto" style={{ color: MUTED }}>Sort
                          <select aria-label="Sort listings" className={`${inputCls} ml-auto w-auto max-w-[10rem] sm:ml-0 sm:max-w-[8.75rem]`} value={sort} onChange={(e) => setSort(e.target.value)}>
                            <option value="newest">Newest</option>
                            <option value="area">Area</option>
                            <option value="beds">Most beds</option>
                          </select>
                        </label>
                      </div>

                      {room === 'places' && (
                        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                          {(data?.byArea || []).map((a: Rec) => (
                            <button key={a.area} type="button" onClick={() => { setArea(a.area); setRoom('listings'); setShown(6); }}
                              className="min-h-11 rounded-xl border border-[#ddd2b8] bg-white px-3 py-2.5 text-left transition hover:border-[#123b2a] motion-reduce:transition-none">
                              <span className="flex items-center gap-1.5 font-serif text-base font-bold" style={{ color: GREEN }}><MapPin className="h-4 w-4" /> {a.area}</span>
                              <span className="text-xs" style={{ color: MUTED }}>{a.count} recorded place{a.count === 1 ? '' : 's'} · counts reconcile to {data.total} total</span>
                            </button>
                          ))}
                          {!places.length && <Empty>No places recorded yet. Add your first place record — only what you know, blank stays unrecorded.</Empty>}
                        </div>
                      )}

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium" aria-live="polite">
                          Showing {Math.min(shown, filtered.length)} of {filtered.length} — search to narrow
                          {filtered.length !== places.length ? ` (${places.length} recorded in total)` : ''}
                        </p>
                        <span className="ml-auto flex flex-wrap gap-2">
                          <button type="button" className={btnGreen} style={{ background: GREEN }} onClick={openAdd}><Plus className="h-4 w-4" /> Add place record</button>
                          <button type="button" className={btnGhost} onClick={() => setImportOpen(!importOpen)}><Upload className="h-4 w-4" /> Import records</button>
                          <button type="button" className={btnGhost} onClick={() => exportData('json')}><Download className="h-4 w-4" /> Export JSON</button>
                          <button type="button" className={btnGhost} onClick={() => exportData('csv')}><Download className="h-4 w-4" /> Export CSV</button>
                        </span>
                      </div>

                      {importOpen && (
                        <div className="mt-3 rounded-xl border border-[#ddd2b8] bg-white p-3">
                          <h3 className="font-serif text-base font-bold" style={{ color: GREEN }}>Import place records</h3>
                          <p className="mt-1 text-xs" style={{ color: MUTED }}>
                            Paste a JSON array of records you have rights to use. Each row needs an address; sourceRef dedupes repeats.
                            Prices in rows are not stored or shown. Rejected rows come back with reasons — nothing is silently dropped.
                          </p>
                          <div className="mt-2 grid gap-2 sm:grid-cols-[220px_1fr]">
                            <Field label="Import source name"><input className={inputCls} value={importName} onChange={(e) => setImportName(e.target.value)} placeholder="e.g. TEST feed" /></Field>
                            <Field label="Import rows (JSON)"><textarea className={inputCls} rows={3} value={importText} onChange={(e) => setImportText(e.target.value)} placeholder='[{"title":"…","address":"…","area":"…","sourceRef":"…"}]' /></Field>
                          </div>
                          <button type="button" className={`${btnGreen} mt-2`} style={{ background: GREEN }} disabled={busy === 'import' || !importName.trim() || !importText.trim()} onClick={doImport}>
                            {busy === 'import' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Import these records
                          </button>
                        </div>
                      )}

                      {filtered.length ? (
                        <>
                          <div className="mt-3 grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
                            {filtered.slice(0, shown).map(card)}
                          </div>
                          {shown < filtered.length && (
                            <button type="button" className={`${btnGhost} mt-3`} onClick={() => setShown(shown + 6)}>
                              Show more ({filtered.length - shown} more recorded)
                            </button>
                          )}
                        </>
                      ) : (
                        <div className="mt-3"><Empty>{places.length ? 'No recorded places match that search and filters. Clear a filter or search to narrow differently.' : 'No places recorded yet. Add your first place record — only what you know, blank stays unrecorded, and no price is asked for.'}</Empty></div>
                      )}
                    </div>
                  </div>
                  {detail}
                  {selected && (
                    <p className="rounded-xl border border-[#e7ddc4] bg-[#fffaf0] px-3.5 py-2.5 text-sm">
                      <strong style={{ color: GREEN }}>Next:</strong>{' '}
                      {selectedViewing
                        ? selectedViewing.status === 'booked'
                          ? <>viewing booked in Calendar for {placeName(selected)} on {fmtDate(selectedViewing.date)}. Gather any missing documents before you go.</>
                          : <>confirm the requested viewing for {placeName(selected)} in Calendar, or cancel it — it is not booked yet.</>
                        : selected.documentsMissing
                          ? <>book a viewing for {placeName(selected)}, or gather its missing documents first.</>
                          : <>book a viewing for {placeName(selected)}, or record an offer draft — nothing is sent.</>}
                    </p>
                  )}
                </div>
                {rail}
              </div>
            )}

            {room === 'viewings' && (
              <section className="rounded-2xl border border-[#ddd2b8] bg-[#fffaf0] p-4">
                <h2 className="font-serif text-xl font-bold" style={{ color: GREEN }}>Viewings</h2>
                <p className="mt-1 text-sm" style={{ color: MUTED }}>One recorded state per viewing: requested → confirm in Calendar → booked. Cancelled stays on the record. Concord never contacts the seller or agent.</p>
                <div className="mt-3 grid grid-cols-7 gap-1.5" aria-label="Next seven days">
                  {week.map((d) => {
                    const dt = new Date(`${d}T00:00:00Z`);
                    const count = viewings.filter((v) => v.date === d && v.status !== 'cancelled').length;
                    return (
                      <button key={d} type="button" onClick={() => setSelectedDay(d)}
                        className="min-h-11 rounded-xl border px-1 py-2 text-center text-xs font-semibold"
                        style={d === selectedDay ? { background: GREEN, color: CREAM, borderColor: GREEN } : { background: '#fff', color: SLATE, borderColor: '#ddd2b8' }}
                        aria-label={`${dt.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}${count ? `, ${count} viewing recorded` : ''}`}>
                        {dt.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })}
                        <span className="block text-base">{dt.getUTCDate()}</span>
                        {count > 0 && <span aria-hidden className="mx-auto mt-0.5 block h-1.5 w-1.5 rounded-full" style={{ background: CORAL }} />}
                      </button>
                    );
                  })}
                </div>
                <h3 className="mt-4 text-sm font-bold" style={{ color: GREEN }}>{fmtDate(selectedDay)}</h3>
                <div className="mt-2 space-y-2">
                  {dayViewings.map((v) => (
                    <div key={v.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-[#f6f0df] px-3 py-2.5 text-sm">
                      <span className="font-semibold" style={{ color: GREEN }}>{v.time}</span>
                      <span className="min-w-0 flex-1">{v.listingTitle}</span>
                      <Chip tone={v.status === 'booked' ? 'green' : 'amber'}>{v.status === 'booked' ? 'Booked in Calendar' : 'Requested — not booked yet'}</Chip>
                      {v.status === 'requested' && <button type="button" className={btnCoral} style={{ background: CORAL }} disabled={busy === `confirm-${v.id}`} onClick={() => confirmViewing(v)}>Confirm in Calendar</button>}
                      <button type="button" className={btnGhost} disabled={busy === `cancel-${v.id}`} onClick={() => cancelViewing(v)}>Cancel viewing</button>
                    </div>
                  ))}
                  {!dayViewings.length && <Empty>No viewings recorded on {fmtDate(selectedDay)}.</Empty>}
                </div>
                <h3 className="mt-5 text-sm font-bold" style={{ color: GREEN }}>All recorded viewings</h3>
                <div className="mt-2 space-y-1.5 text-sm">
                  {viewings.map((v) => (
                    <p key={v.id} className="flex flex-wrap gap-x-2">
                      <span className="font-medium">{fmtDate(v.date)} {v.time}</span>
                      <span>{v.listingTitle}</span>
                      <Chip tone={v.status === 'booked' ? 'green' : v.status === 'cancelled' ? 'grey' : 'amber'}>{v.status === 'booked' ? 'Booked in Calendar' : v.status === 'cancelled' ? 'Cancelled' : 'Requested'}</Chip>
                    </p>
                  ))}
                  {!viewings.length && <p style={{ color: MUTED }}>None yet — request a viewing from a place in Listings.</p>}
                </div>
                <Link href="/lenses/calendar" className="mt-4 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold" style={{ color: GREEN }}>
                  <CalendarDays className="h-4 w-4" /> Viewings in Calendar
                </Link>
              </section>
            )}

            {room === 'offers' && (
              <section className="rounded-2xl border border-[#ddd2b8] bg-[#fffaf0] p-4">
                <h2 className="font-serif text-xl font-bold" style={{ color: GREEN }}>Offer drafts</h2>
                <p className="mt-1 rounded-lg bg-[#f0ead8] px-3 py-2 text-sm" style={{ color: MUTED }}>
                  Offers are recorded here only. Nothing is sent or paid, and no amount is stored while transactions are closed.
                  If something happened outside Concord, record it as an external fact with its source and date.
                </p>
                <div className="mt-3 grid gap-3 md:grid-cols-[1fr_1fr_auto]">
                  <Field label="Place for offer draft">
                    <select className={inputCls} value={offerForm.listingId} onChange={(e) => setOfferForm({ ...offerForm, listingId: e.target.value })}>
                      <option value="">Choose a recorded place</option>
                      {places.map((p) => <option key={p.id} value={p.id}>{placeName(p)}{p.area ? `, ${p.area}` : ''}</option>)}
                    </select>
                  </Field>
                  <Field label="Checklist (comma separated)">
                    <input className={inputCls} value={offerForm.checklist} onChange={(e) => setOfferForm({ ...offerForm, checklist: e.target.value })} placeholder="documents gathered, viewing done" />
                  </Field>
                  <button type="button" className={`${btnGreen} self-end`} style={{ background: GREEN }} disabled={!offerForm.listingId || busy === 'offer'}
                    onClick={() => act('offer', async () => {
                      const r = await run('offer-record', {
                        listingId: offerForm.listingId,
                        checklist: String(offerForm.checklist || '').split(',').map((x: string) => x.trim()).filter(Boolean),
                      });
                      setOfferForm({ listingId: '', checklist: '' });
                      return `Offer draft recorded for ${r.offer.listingTitle}. Nothing was sent or paid.`;
                    })}>
                    <Plus className="h-4 w-4" /> Record offer draft
                  </button>
                </div>
                <div className="mt-4 space-y-2">
                  {offers.map((o) => (
                    <article key={o.id} className="rounded-xl border border-[#e7ddc4] bg-white p-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="min-w-0 flex-1 font-serif text-lg font-bold" style={{ color: GREEN }}>{o.listingTitle}</h3>
                        <Chip tone={o.status === 'waiting_for_documents' ? 'amber' : 'grey'}>
                          {o.status === 'draft_recorded' ? 'Draft recorded' : o.status === 'waiting_for_documents' ? 'Waiting for documents' : o.status.replace(/_/g, ' ')}
                        </Chip>
                        <span className="text-xs" style={{ color: MUTED }}>Recorded {fmtDate(o.createdAt)} · not sent</span>
                      </div>
                      {o.checklist?.length > 0 && (
                        <ul className="mt-2 flex flex-wrap gap-1.5">
                          {o.checklist.map((c: string) => <li key={c}><Chip tone="green"><Check className="h-3 w-3" /> {c}</Chip></li>)}
                        </ul>
                      )}
                      {o.externalSource && <p className="mt-2 text-xs" style={{ color: MUTED }}>External fact recorded from {o.externalSource} on {fmtDate(o.externalDate)} — Concord sent nothing.</p>}
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {o.status === 'draft_recorded' && (
                          <button type="button" className={btnGhost} onClick={() => act(`offer-wait-${o.id}`, async () => {
                            await run('offer-record', { id: o.id, status: 'waiting_for_documents' });
                            return `Offer draft for ${o.listingTitle} marked waiting for documents.`;
                          })}>Mark waiting for documents</button>
                        )}
                        <button type="button" className={btnGhost} onClick={() => act(`offer-del-${o.id}`, async () => {
                          await run('offer-delete', { id: o.id });
                          return `Offer draft removed for ${o.listingTitle}.`;
                        })}><Trash2 className="h-4 w-4" /> Remove draft</button>
                      </div>
                    </article>
                  ))}
                  {!offers.length && <Empty>No offer drafts recorded. Record one against a place — it stays a draft here, nothing is sent.</Empty>}
                </div>
              </section>
            )}

            {room === 'documents' && (
              <section className="rounded-2xl border border-[#ddd2b8] bg-[#fffaf0] p-4">
                <h2 className="font-serif text-xl font-bold" style={{ color: GREEN }}>Documents</h2>
                <p className="mt-1 text-sm" style={{ color: MUTED }}>
                  Gathered means a document record exists for that named listing. Concord has not verified any document or its contents.
                </p>
                <div className="mt-3 grid gap-3 md:grid-cols-2 lg:grid-cols-[1fr_1fr_180px_180px_auto]">
                  <Field label="Listing for document">
                    <select className={inputCls} value={docForm.listingId} onChange={(e) => setDocForm({ ...docForm, listingId: e.target.value })}>
                      <option value="">Choose a recorded place</option>
                      {places.map((p) => <option key={p.id} value={p.id}>{placeName(p)}{p.area ? `, ${p.area}` : ''}</option>)}
                    </select>
                  </Field>
                  <Field label="Document title"><input className={inputCls} value={docForm.title} onChange={(e) => setDocForm({ ...docForm, title: e.target.value })} placeholder="e.g. Survey" /></Field>
                  <Field label="Document kind">
                    <select className={inputCls} value={docForm.kind} onChange={(e) => setDocForm({ ...docForm, kind: e.target.value })}>
                      <option value="survey">Survey</option>
                      <option value="floor_plan">Floor plan</option>
                      <option value="photo">Photo</option>
                      <option value="ownership_record">Ownership record</option>
                      <option value="id">ID</option>
                      <option value="proof_of_funds">Proof of funds</option>
                      <option value="energy_certificate">Energy certificate</option>
                      <option value="other">Other</option>
                    </select>
                  </Field>
                  <Field label="Document source">
                    <select className={inputCls} value={docForm.source} onChange={(e) => setDocForm({ ...docForm, source: e.target.value })}>
                      <option>On your computer</option>
                      <option>Recorded by you</option>
                      <option>Imported listing</option>
                      <option>Link you recorded</option>
                    </select>
                  </Field>
                  <button type="button" className={`${btnGreen} self-end`} style={{ background: GREEN }} disabled={!docForm.listingId || !String(docForm.title).trim() || busy === 'doc'}
                    onClick={() => act('doc', async () => {
                      const r = await run('document-record', docForm);
                      setDocForm({ ...docForm, title: '', url: '' });
                      return `Document record added to ${r.document.listingTitle}: ${r.document.title}.`;
                    })}>
                    <Plus className="h-4 w-4" /> Add document record
                  </button>
                </div>
                <div className="mt-4 grid gap-4 lg:grid-cols-2">
                  <div>
                    <h3 className="text-sm font-bold" style={{ color: GREEN }}>Gathered</h3>
                    <div className="mt-2 space-y-2">
                      {documents.map((d) => (
                        <div key={d.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-white px-3 py-2.5 text-sm">
                          <Check className="h-4 w-4 shrink-0 text-[#14532d]" />
                          <span className="min-w-0 flex-1"><strong>{d.title}</strong> for {d.listingTitle}
                            <span className="block text-xs" style={{ color: MUTED }}>{String(d.kind).replace(/_/g, ' ')} · recorded {fmtDate(d.recordedAt)}</span>
                          </span>
                          <Chip tone="grey">{d.source}</Chip>
                          {d.url && <a className="text-xs font-semibold underline" style={{ color: GREEN }} href={d.url} target="_blank" rel="noreferrer">Open link</a>}
                          <button type="button" className={btnGhost} aria-label={`Delete document ${d.title}`} onClick={() => act(`doc-del-${d.id}`, async () => {
                            await run('document-delete', { id: d.id });
                            return `Document record removed: ${d.title}.`;
                          })}><Trash2 className="h-4 w-4" /></button>
                        </div>
                      ))}
                      {!documents.length && <Empty>No document records gathered yet.</Empty>}
                    </div>
                  </div>
                  <div>
                    <h3 className="text-sm font-bold" style={{ color: GREEN }}>Missing, by listing</h3>
                    <div className="mt-2 space-y-2">
                      {(data?.documentsMissing || []).map((d: Rec) => (
                        <div key={d.listingId} className="flex items-center gap-2 rounded-xl bg-[#f6f0df] px-3 py-2.5 text-sm">
                          <span aria-hidden className="h-4 w-4 shrink-0 rounded-full border-2 border-[#d8cdb2]" />
                          <span className="min-w-0 flex-1">No document recorded for {d.listingTitle}</span>
                          <Chip tone="amber">Missing</Chip>
                        </div>
                      ))}
                      {!(data?.documentsMissing || []).length && <Empty>{places.length ? 'Every recorded listing has at least one document record.' : 'No places recorded yet, so nothing is missing.'}</Empty>}
                    </div>
                  </div>
                </div>
              </section>
            )}
          </div>
        )}

        <footer className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl px-4 py-3 text-sm font-medium text-[#f6f0df]" style={{ background: GREEN }}>
          <Link href="/lenses/environment" className="inline-flex min-h-11 items-center gap-1.5 hover:underline"><Globe2 className="h-4 w-4" /> Places in Earth</Link>
          <Link href="/lenses/trades" className="inline-flex min-h-11 items-center gap-1.5 hover:underline"><Wrench className="h-4 w-4" /> Repairs in Trades</Link>
          <Link href="/lenses/calendar" className="inline-flex min-h-11 items-center gap-1.5 hover:underline"><CalendarDays className="h-4 w-4" /> Viewings in Calendar</Link>
          <Link href="/lenses/docs" className="inline-flex min-h-11 items-center gap-1.5 hover:underline"><FolderOpen className="h-4 w-4" /> Documents on your computer</Link>
          <span className="ml-auto inline-flex min-h-11 items-center gap-1.5 text-[#e8dcc0]"><Wallet className="h-4 w-4" /> Wallet payments not open yet</span>
        </footer>
        <p className="mt-2 text-xs" style={{ color: MUTED }}>
          Not surfaced in this window: valuation, comparable-sales, rental-yield and mortgage-approval tools, agent messaging, and in-world property trading.
          Estimates elsewhere in Concord are labelled with their assumptions and are not an appraisal or a lender decision.
        </p>
      </div>
    </div>
  );
}
