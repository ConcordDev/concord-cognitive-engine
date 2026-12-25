'use client';

/**
 * Travel — The Steamer Trunk (approved look 2026-12-22, Tier 1).
 * Khaki canvas, cognac straps, brass hardware, cream label paper,
 * deco jade sole action. A label pastes on the trunk only when a
 * confirmed booking saves — a failed save pastes nothing, and a
 * needs-confirmation booking has no label yet (one booking, one
 * state). Concord never sells tickets: no fares or buy buttons;
 * costs are operator records. Offline carry is the downloaded
 * export; no sync/offline status is claimed. Legacy price-watch /
 * flight+hotel search / inbox-sync / loyalty / place-review
 * surfaces stay unsurfaced (named in footer + dossier).
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { lensRun } from '@/lib/api/client';

type Room = 'trips' | 'days' | 'bookings' | 'papers' | 'pack' | 'budget' | 'know';
const ROOMS: { id: Room; label: string }[] = [
  { id: 'trips', label: 'Trips' }, { id: 'days', label: 'Days' },
  { id: 'bookings', label: 'Bookings' }, { id: 'papers', label: 'Papers' },
  { id: 'pack', label: 'Pack' }, { id: 'budget', label: 'Budget' },
  { id: 'know', label: 'Know before you go' },
];
const JADE = '#14665a';
const COGNAC = '#8a5a33';

async function run(name: string, params: Record<string, unknown> = {}) {
  const r: any = await lensRun('travel', name, params);
  const data = r?.data ?? r;
  if (data?.ok === false) throw new Error(data.error || 'That did not save.');
  return data?.result ?? data;
}
const numOrNull = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v));

const canvas: React.CSSProperties = {
  backgroundColor: '#c2b28c',
  backgroundImage:
    'repeating-linear-gradient(0deg, rgba(90,75,45,0.055) 0 1px, transparent 1px 6px), repeating-linear-gradient(90deg, rgba(90,75,45,0.045) 0 1px, transparent 1px 6px), radial-gradient(circle at 20% 0%, rgba(255,248,220,0.35), transparent 45%)',
};
const panel = 'rounded-md border border-[#8a7a55] bg-[#f3ecd9] shadow-[0_2px_6px_rgba(60,45,20,0.25)]';
const labelPaper = 'relative rounded-sm border border-[#d8c9a3] bg-[#fdf8ea] px-3 py-3 shadow-[0_2px_5px_rgba(60,45,20,0.30)]';
const inputCls = 'w-full rounded border border-[#a08c5f] bg-[#fffdf4] px-2.5 py-2 text-sm text-[#2b2113] placeholder:text-[#97865f] focus:outline-none focus:ring-2 focus:ring-[#14665a]/40';
const labelCls = 'block text-[11px] font-bold uppercase tracking-[0.13em] text-[#5f4f30]';
const btnMain = 'rounded px-4 py-2 text-sm font-bold text-white disabled:opacity-50';
const btnQuiet = 'rounded border border-[#8a5a33] bg-[#fdf8ea] px-3 py-1.5 text-sm font-medium text-[#2b2113] hover:bg-[#f3ecd9] disabled:opacity-50';
const btnLink = 'text-xs font-medium text-[#5f4f30] underline-offset-2 hover:underline disabled:opacity-50';


export default function SteamerTrunk() {
  const [room, setRoom] = useState<Room>('trips');
  const [board, setBoard] = useState<any>(null);
  const [tripId, setTripId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [packOverride, setPackOverride] = useState<Record<string, boolean>>({});

  const load = useCallback(async (id?: string) => {
    const b = await run('trunk-board', id ? { tripId: id } : {});
    setBoard(b);
    if (b.trip?.id) setTripId(b.trip.id);
    return b;
  }, []);
  useEffect(() => {
    load().catch((e) => setError(String(e.message || e))).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const act = useCallback(async (name: string, params: Record<string, unknown>, fallbackNote?: string) => {
    setBusy(true); setError('');
    try {
      const r = await run(name, params);
      await load(params.tripId ? String(params.tripId) : tripId || undefined);
      setNotice((typeof r?.note === 'string' ? r.note : null) || r?.noteText || fallbackNote || 'Saved — recorded.');
      return r;
    } catch (e: any) {
      setError(String(e.message || e));
      return null;
    } finally { setBusy(false); }
  }, [load, tripId]);

  const currency: string | null = board?.settings?.currency || null;
  const money = useCallback((v: any) => {
    if (v == null || !Number.isFinite(Number(v))) return 'not recorded';
    return currency ? `${Number(v).toFixed(2)} ${currency}` : Number(v).toFixed(2);
  }, [currency]);

  const [tripForm, setTripForm] = useState({ id: '', name: '', destination: '', startDate: '', endDate: '', travelers: '2' });
  const [bookingForm, setBookingForm] = useState<any>({
    id: '', type: 'flight', provider: '', from: '', to: '', date: '', time: '',
    status: 'needs-confirmation', confirmationCode: '', cost: '', note: '',
  });
  const [dayForm, setDayForm] = useState({ title: '', day: '', time: '', location: '', category: 'activity' });
  const [paperForm, setPaperForm] = useState({ title: '', kind: 'passport', number: '', expiryDate: '' });
  const [packForm, setPackForm] = useState({ item: '', category: 'general' });
  const [budgetForm, setBudgetForm] = useState<Record<string, string>>({});
  const [companionForm, setCompanionForm] = useState({ name: '', role: 'friend' });
  const [noteForm, setNoteForm] = useState({ title: '', body: '', source: '', sourceDate: '' });
  const [importText, setImportText] = useState('');
  const [currencyForm, setCurrencyForm] = useState('');

  const labels = useMemo(() => {
    const all = board?.labels || [];
    const q = search.trim().toLowerCase();
    return q ? all.filter((b: any) => `${b.type} ${b.provider || ''} ${b.from || ''} ${b.to || ''} ${b.date || ''}`.toLowerCase().includes(q)) : all;
  }, [board, search]);

  if (loading) return <div className="min-h-full p-6 text-sm" style={canvas}>Opening the trunk…</div>;
  if (!board) return <div className="min-h-full p-6 text-sm" style={canvas}><p role="alert">{error || 'The trunk could not load.'}</p></div>;

  const trip = board.trip;
  const nextStep = !trip
    ? 'Next: name your first trip — labels paste on as confirmations are saved.'
    : board.aggregate.needingConfirmation > 0
      ? `Next: confirm ${board.aggregate.needingConfirmation} booking${board.aggregate.needingConfirmation === 1 ? '' : 's'} still needing confirmation — no label until the code is saved.`
      : board.papersMissing.length > 0
        ? `Next: gather papers — ${board.papersMissing[0]}.`
        : 'Trunk is in order. Carry the downloaded export with you.';

  const saveBooking = async () => {
    if (!trip) return;
    const r = await act('trunk-booking-save', {
      id: bookingForm.id || undefined, tripId: trip.id, type: bookingForm.type,
      provider: bookingForm.provider, from: bookingForm.from, to: bookingForm.to,
      date: bookingForm.date, time: bookingForm.time || undefined, status: bookingForm.status,
      confirmationCode: bookingForm.confirmationCode, cost: numOrNull(bookingForm.cost) ?? undefined,
      note: bookingForm.note,
    });
    if (r) setBookingForm({ id: '', type: 'flight', provider: '', from: '', to: '', date: '', time: '', status: 'needs-confirmation', confirmationCode: '', cost: '', note: '' });
  };
  const editBooking = (b: any) => setBookingForm({
    id: b.id, type: b.type, provider: b.provider || '', from: b.from || '', to: b.to || '',
    date: b.date || '', time: b.time || '', status: b.status,
    confirmationCode: b.confirmationCode || '', cost: b.cost ?? '', note: b.note || '',
  });

  const download = async () => {
    if (!trip) return;
    const r = await act('trunk-export', { tripId: trip.id });
    if (!r?.content) return;
    const blob = new Blob([r.content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = r.filename || 'steamer-trunk-trip.json'; a.click();
    URL.revokeObjectURL(url);
  };
  const doImport = async () => {
    if (!trip) return;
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
          if (row.cost) row.cost = Number(row.cost);
          return row;
        });
      }
    } catch { setError('Import text is not valid JSON or CSV with a header row.'); return; }
    const r = await act('trunk-import', { tripId: trip.id, rows });
    if (r) setNotice(`${r.imported} imported, ${r.deduped} already present, ${r.rejected.length} rejected${r.rejected.length ? `: ${r.rejected.map((x: any) => `row ${x.row} — ${x.reason}`).join('; ')}` : ''}. ${r.note || ''}`);
  };

  return (
    <div className="relative min-h-full text-[#2b2113]" style={canvas}>
      <div className="relative mx-auto max-w-[1400px] px-3 pb-10 pt-3 sm:px-5">
        <nav aria-label="Travel rooms" className="flex flex-wrap items-center gap-1.5">
          {ROOMS.map((r) => (
            <button key={r.id} type="button" onClick={() => setRoom(r.id)}
              aria-current={room === r.id ? 'page' : undefined}
              className={`rounded px-3 py-2 text-sm font-bold uppercase tracking-wide ${room === r.id ? 'text-white' : 'border border-[#8a5a33] bg-[#fdf8ea]/90 text-[#2b2113]'}`}
              style={room === r.id ? { backgroundColor: JADE } : undefined}>
              {r.label}
            </button>
          ))}
          {board.trips.length > 0 && (
            <span className="ml-auto flex items-center gap-2 text-xs">
              <label htmlFor="trunk-trip" className="font-bold uppercase tracking-wide text-[#3d2f18]">Trip</label>
              <select id="trunk-trip" aria-label="Trip" className="min-h-11 rounded border border-[#a08c5f] bg-[#fffdf4] px-2 py-1.5 text-sm"
                value={tripId} onChange={(e) => { setTripId(e.target.value); load(e.target.value).catch((err) => setError(String(err.message || err))); }}>
                {board.trips.map((t: any) => <option key={t.id} value={t.id}>{t.name} · {t.destination}</option>)}
              </select>
            </span>
          )}
        </nav>

        {error && <p role="alert" className="mt-3 rounded border border-[#8c2f24] bg-[#fbeae7] px-3 py-2 text-sm font-medium text-[#6e2118]">{error}</p>}
        {notice && !error && <p role="status" className="mt-3 rounded border border-[#14665a]/60 bg-[#fdf8ea] px-3 py-2 text-sm font-medium text-[#0d4a40]">{notice}</p>}
        <p className="mt-3 text-sm font-medium text-[#3d2f18]">{board.note}</p>

        {room === 'trips' && (
          <section aria-label="Trips and trunk labels" className="mt-4">
            <div className="relative overflow-hidden rounded-[18px] border-[10px] border-[#7a4a28] bg-[#a89468]/70 px-4 pb-6 pt-5 shadow-[inset_0_0_0_2px_rgba(255,235,200,0.25),inset_0_-18px_30px_rgba(70,45,20,0.25),0_10px_24px_rgba(60,45,20,0.28)] sm:px-6">
              <div aria-hidden className="pointer-events-none absolute inset-y-0 left-[16%] w-12 border-x-2 border-[#5f3a20] bg-[#8a5a33]/90 shadow-[inset_0_0_0_2px_rgba(255,235,200,0.16)]" />
              <div aria-hidden className="pointer-events-none absolute inset-y-0 right-[16%] hidden w-12 border-x-2 border-[#5f3a20] bg-[#8a5a33]/90 shadow-[inset_0_0_0_2px_rgba(255,235,200,0.16)] md:block" />
              <div aria-hidden className="pointer-events-none absolute left-1/2 top-0 h-9 w-16 -translate-x-1/2 rounded-b-md border-2 border-[#a8842c] bg-[#6e4525] shadow" />
              <div aria-hidden className="pointer-events-none absolute bottom-0 left-1/2 h-8 w-14 -translate-x-1/2 rounded-t-md border-2 border-[#a8842c] bg-[#6e4525] shadow" />
              <span aria-hidden className="absolute left-3 top-3 h-3 w-3 rounded-full bg-[#c9a227] shadow ring-2 ring-[#7a5a16]" /><span aria-hidden className="absolute right-3 top-3 h-3 w-3 rounded-full bg-[#c9a227] shadow ring-2 ring-[#7a5a16]" /><span aria-hidden className="absolute bottom-3 left-3 h-3 w-3 rounded-full bg-[#c9a227] shadow ring-2 ring-[#7a5a16]" /><span aria-hidden className="absolute bottom-3 right-3 h-3 w-3 rounded-full bg-[#c9a227] shadow ring-2 ring-[#7a5a16]" />
              <div className="relative z-10 flex flex-wrap items-end justify-between gap-3">
                <p className="font-serif text-3xl font-extrabold tracking-tight text-[#2b2113]">
                  {trip ? `${trip.name} · ${trip.destination}` : 'No trip on the trunk yet'}
                  <span className="block text-sm font-semibold text-[#5f4f30]">
                    {board.aggregate.trips} trip{board.aggregate.trips === 1 ? '' : 's'} · {board.aggregate.bookings} bookings ·{' '}
                    {board.aggregate.needingConfirmation} needing confirmation · {board.aggregate.labelsPasted} labels pasted
                    {trip?.startDate && <> · {trip.startDate} → {trip.endDate} ({trip.durationDays} days, {trip.travelers} travelers)</>}
                  </span>
                </p>
                <span className="w-full max-w-xs">
                  <label htmlFor="label-search" className={labelCls}>Search labels</label>
                  <input id="label-search" className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Flight, hotel, city…" />
                </span>
              </div>
              <div className="relative z-10 mt-5 flex flex-wrap gap-5">
                {labels.length === 0 && (
                  <p className="rounded-sm bg-[#fdf8ea]/80 px-3 py-4 text-sm font-medium">
                    {search ? 'No pasted labels match that search.' : 'No labels pasted yet. A label goes on only when a confirmed booking is saved — a failed save pastes nothing.'}
                  </p>
                )}
                {labels.map((b: any, i: number) => (
                  <article key={b.id} className={`${labelPaper} w-60`}
                    style={{ transform: `rotate(${i % 2 === 0 ? -1.2 : 1.1}deg)` }}>
                    <span aria-hidden className="absolute -top-2 left-1/2 h-5 w-16 -translate-x-1/2 -rotate-2 bg-[#e8d9a8]/85 shadow-sm" />
                    <p className="text-[10px] font-bold uppercase tracking-[0.2em]" style={{ color: JADE }}>{b.type} · confirmed</p>
                    <h3 className="mt-1 font-serif text-xl font-extrabold leading-tight">
                      {b.from && b.to ? `${b.from} → ${b.to}` : b.provider || b.type}
                    </h3>
                    <p className="text-sm">{b.provider && b.from ? `${b.provider} · ` : ''}{b.date}{b.time ? ` · ${b.time}` : ''}</p>
                    <p className="mt-1 font-mono text-xs">Confirmation {b.confirmationCode}</p>
                    {b.cost != null && <p className="text-xs text-[#5f4f30]">Recorded cost {money(b.cost)} (booked elsewhere)</p>}
                  </article>
                ))}
                {board.bookings.filter((b: any) => b.status === 'needs-confirmation').map((b: any) => (
                  <article key={b.id} className="w-60 rounded-sm border-2 border-dashed border-[#8a5a33] bg-[#fdf8ea]/60 px-3 py-3">
                    <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#8a5a33]">{b.type} · not pasted</p>
                    <h3 className="mt-1 font-bold">{b.from && b.to ? `${b.from} → ${b.to}` : b.provider || b.type}</h3>
                    <p className="text-sm">{b.date} — needs confirmation. Add its code in Bookings and the label pastes.</p>
                  </article>
                ))}
              </div>
            </div>
            <p className="mt-4 rounded border-l-4 bg-[#fdf8ea] px-3 py-2 text-sm font-semibold" style={{ borderColor: JADE }}>{nextStep}</p>

            <div className="mt-4 grid gap-4 lg:grid-cols-3">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act('trunk-trip-save', { ...tripForm, id: tripForm.id || undefined, travelers: numOrNull(tripForm.travelers) ?? 1 })
                  .then((r) => r && setTripForm({ id: '', name: '', destination: '', startDate: '', endDate: '', travelers: '2' }));
              }}>
                <h3 className="font-bold uppercase tracking-wide">{tripForm.id ? 'Edit trip' : 'New trip'}</h3>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <span className="col-span-2"><label className={labelCls} htmlFor="trip-name">Trip name</label>
                    <input id="trip-name" className={inputCls} value={tripForm.name} onChange={(e) => setTripForm({ ...tripForm, name: e.target.value })} required /></span>
                  <span className="col-span-2"><label className={labelCls} htmlFor="trip-destination">Destination</label>
                    <input id="trip-destination" className={inputCls} value={tripForm.destination} onChange={(e) => setTripForm({ ...tripForm, destination: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="trip-start">Start date</label>
                    <input id="trip-start" type="date" className={inputCls} value={tripForm.startDate} onChange={(e) => setTripForm({ ...tripForm, startDate: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="trip-end">End date</label>
                    <input id="trip-end" type="date" className={inputCls} value={tripForm.endDate} onChange={(e) => setTripForm({ ...tripForm, endDate: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="trip-travelers">Travelers</label>
                    <input id="trip-travelers" className={inputCls} inputMode="numeric" value={tripForm.travelers} onChange={(e) => setTripForm({ ...tripForm, travelers: e.target.value })} required /></span>
                </div>
                <div className="mt-3 flex flex-wrap gap-2"><button type="submit" disabled={busy} className={btnMain} style={{ backgroundColor: JADE }}>Save trip</button>{trip && !tripForm.id && <button type="button" className={btnQuiet} onClick={() => setTripForm({ id: trip.id, name: trip.name || '', destination: trip.destination || '', startDate: trip.startDate || '', endDate: trip.endDate || '', travelers: String(trip.travelers || 1) })}>Edit current trip</button>}{tripForm.id && <button type="button" className={btnQuiet} onClick={() => setTripForm({ id: '', name: '', destination: '', startDate: '', endDate: '', travelers: '2' })}>Cancel edit</button>}</div>
              </form>

              <div className={`${panel} p-4`}>
                <h3 className="font-bold uppercase tracking-wide">Companions</h3>
                {Object.keys(board.companionsByRole).length === 0
                  ? <p className="mt-2 text-sm">No companions recorded. Only real groups show — no empty rows.</p>
                  : <ul className="mt-2 space-y-1 text-sm">
                      {Object.entries(board.companionsByRole).map(([role, n]: any) => (
                        <li key={role}><strong className="capitalize">{role}</strong>: {n} — {board.companions.filter((c: any) => c.role === role).map((c: any) => c.name).join(', ')}</li>
                      ))}
                    </ul>}
                {trip && (
                  <form className="mt-3 grid grid-cols-2 gap-2" onSubmit={(e) => {
                    e.preventDefault();
                    act('trunk-companion-save', { tripId: trip.id, ...companionForm }, 'Companion recorded.')
                      .then((r) => r && setCompanionForm({ name: '', role: 'friend' }));
                  }}>
                    <span><label className={labelCls} htmlFor="companion-name">Companion name</label>
                      <input id="companion-name" className={inputCls} value={companionForm.name} onChange={(e) => setCompanionForm({ ...companionForm, name: e.target.value })} required /></span>
                    <span><label className={labelCls} htmlFor="companion-role">Role</label>
                      <input id="companion-role" className={inputCls} value={companionForm.role} onChange={(e) => setCompanionForm({ ...companionForm, role: e.target.value })} required /></span>
                    <button type="submit" disabled={busy} className={btnQuiet}>Add companion</button>
                  </form>
                )}
              </div>

              <div className={`${panel} p-4`}>
                <h3 className="font-bold uppercase tracking-wide">Carry it with you</h3>
                <p className="mt-2 text-sm">Download the trip file and carry that. No saved-on-device or offline status is claimed in the app — the file is the offline copy.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" disabled={busy || !trip} className={btnMain} style={{ backgroundColor: JADE }} onClick={download}>Download trip file</button>
                  <button type="button" disabled={busy || !trip} className={btnQuiet}
                    onClick={() => trip && act('trunk-calendar', { tripId: trip.id })}>Add trip to Calendar</button>
                </div>
                {board.calendar?.confirmed && <p className="mt-2 text-xs">Trip block in Calendar (event {board.calendar.eventId}).</p>}
                <p className="mt-3 text-sm">
                  Papers: {board.papers.length} gathered{board.papersMissing.length ? ` · missing: ${board.papersMissing.join('; ')}` : ' · nothing named missing'}.
                </p>
                <button type="button" className={`${btnLink} mt-1`} onClick={() => setRoom('papers')}>Open Papers</button>
              </div>
            </div>
          </section>
        )}

        {room === 'days' && (
          <section aria-label="Days" className="mt-4">
            {!trip && <div className={`${panel} p-4 text-sm`}>Save a trip first — day columns and pins number its dates.</div>}
            {trip && (
              <>
                <form className={`${panel} p-4`} onSubmit={(e) => {
                  e.preventDefault();
                  act('trunk-day-add', { tripId: trip.id, ...dayForm, time: dayForm.time || undefined })
                    .then((r) => r && setDayForm({ title: '', day: '', time: '', location: '', category: 'activity' }));
                }}>
                  <h3 className="font-bold uppercase tracking-wide">Plan a day · {trip.startDate} → {trip.endDate}</h3>
                  <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-5">
                    <span className="md:col-span-2"><label className={labelCls} htmlFor="day-title">Plan</label>
                      <input id="day-title" className={inputCls} value={dayForm.title} onChange={(e) => setDayForm({ ...dayForm, title: e.target.value })} placeholder="Land and check in" required /></span>
                    <span><label className={labelCls} htmlFor="day-date">Day</label>
                      <input id="day-date" type="date" className={inputCls} value={dayForm.day} min={trip.startDate} max={trip.endDate} onChange={(e) => setDayForm({ ...dayForm, day: e.target.value })} required /></span>
                    <span><label className={labelCls} htmlFor="day-time">Time</label>
                      <input id="day-time" type="time" className={inputCls} value={dayForm.time} onChange={(e) => setDayForm({ ...dayForm, time: e.target.value })} /></span>
                    <span><label className={labelCls} htmlFor="day-location">Place</label>
                      <input id="day-location" className={inputCls} value={dayForm.location} onChange={(e) => setDayForm({ ...dayForm, location: e.target.value })} /></span>
                  </div>
                  <button type="submit" disabled={busy} className={`${btnMain} mt-3`} style={{ backgroundColor: JADE }}>Add to day</button>
                  <p className="mt-1 text-xs text-[#5f4f30]">Days outside the trip dates are refused — extend the trip first if plans changed. Pins below number the same days; this is a schematic, not a map. Places live in <Link className="underline" href="/lenses/atlas">Atlas</Link> (link only).</p>
                </form>
                <div className="mt-4 flex items-center gap-2" aria-label="Day pins">
                  {board.days.map((d: any) => (
                    <span key={d.pin} className="flex h-9 w-9 items-center justify-center rounded-full border-2 border-[#a8842c] bg-[#fdf8ea] font-extrabold"
                      title={`${d.date}: ${d.items.length} planned`}>{d.pin}</span>
                  ))}
                  <span className="text-xs font-semibold text-[#3d2f18]">pins match the day columns, in order</span>
                </div>
                <div className="mt-3 grid gap-3 md:grid-cols-3 xl:grid-cols-5">
                  {board.days.map((d: any) => (
                    <article key={d.date} className={labelPaper}>
                      <p className="text-[10px] font-bold uppercase tracking-[0.2em]" style={{ color: JADE }}>Day {d.pin}</p>
                      <h3 className="font-bold">{d.date}</h3>
                      {d.items.length === 0
                        ? <p className="mt-2 text-sm text-[#5f4f30]">Nothing planned — a blank day is fine.</p>
                        : <ul className="mt-2 space-y-2 text-sm">
                            {d.items.map((x: any) => (
                              <li key={x.id}>
                                <strong>{x.time ? `${x.time} · ` : ''}{x.title}</strong>
                                {x.location && <span className="block text-xs text-[#5f4f30]">{x.location}</span>}
                                <button type="button" disabled={busy} className={btnLink}
                                  onClick={() => act('trunk-day-delete', { tripId: trip.id, id: x.id }, 'Day plan removed.')}>Remove</button>
                              </li>
                            ))}
                          </ul>}
                    </article>
                  ))}
                </div>
              </>
            )}
          </section>
        )}

        {room === 'bookings' && (
          <section aria-label="Bookings" className="mt-4 grid gap-4 xl:grid-cols-[minmax(340px,460px)_1fr]">
            <form className={`${panel} p-4`} onSubmit={(e) => { e.preventDefault(); saveBooking(); }}>
              <h3 className="font-bold uppercase tracking-wide">{bookingForm.id ? 'Edit booking' : 'Paste a confirmation'}</h3>
              <p className="mt-1 text-xs text-[#5f4f30]">Record a booking you made elsewhere. Concord never sells tickets and takes no payment — the label pastes only when a confirmed booking with its code saves.</p>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <span><label className={labelCls} htmlFor="booking-type">Type</label>
                  <select id="booking-type" aria-label="Type" className={`${inputCls} min-h-11`} value={bookingForm.type} onChange={(e) => setBookingForm({ ...bookingForm, type: e.target.value })}>
                    <option value="flight">Flight</option><option value="hotel">Hotel</option><option value="rail">Rail</option>
                    <option value="car">Car</option><option value="activity">Activity</option><option value="cruise">Cruise</option>
                  </select></span>
                <span><label className={labelCls} htmlFor="booking-provider">Provider</label>
                  <input id="booking-provider" className={inputCls} value={bookingForm.provider} onChange={(e) => setBookingForm({ ...bookingForm, provider: e.target.value })} /></span>
                <span><label className={labelCls} htmlFor="booking-from">From</label>
                  <input id="booking-from" className={inputCls} value={bookingForm.from} onChange={(e) => setBookingForm({ ...bookingForm, from: e.target.value })} placeholder="JFK" /></span>
                <span><label className={labelCls} htmlFor="booking-to">To</label>
                  <input id="booking-to" className={inputCls} value={bookingForm.to} onChange={(e) => setBookingForm({ ...bookingForm, to: e.target.value })} placeholder="LIS" /></span>
                <span><label className={labelCls} htmlFor="booking-date">Date</label>
                  <input id="booking-date" type="date" className={inputCls} value={bookingForm.date} onChange={(e) => setBookingForm({ ...bookingForm, date: e.target.value })} required /></span>
                <span><label className={labelCls} htmlFor="booking-time">Time</label>
                  <input id="booking-time" type="time" className={inputCls} value={bookingForm.time} onChange={(e) => setBookingForm({ ...bookingForm, time: e.target.value })} /></span>
                <span><label className={labelCls} htmlFor="booking-status">Status</label>
                  <select id="booking-status" aria-label="Status" className={`${inputCls} min-h-11`} value={bookingForm.status} onChange={(e) => setBookingForm({ ...bookingForm, status: e.target.value })}>
                    <option value="needs-confirmation">Needs confirmation</option>
                    <option value="confirmed">Confirmed (code required)</option>
                    <option value="cancelled">Cancelled</option>
                  </select></span>
                <span><label className={labelCls} htmlFor="booking-code">Confirmation code</label>
                  <input id="booking-code" className={inputCls} value={bookingForm.confirmationCode} onChange={(e) => setBookingForm({ ...bookingForm, confirmationCode: e.target.value })} /></span>
                <span><label className={labelCls} htmlFor="booking-cost">Recorded cost (optional)</label>
                  <input id="booking-cost" className={inputCls} inputMode="decimal" value={bookingForm.cost} onChange={(e) => setBookingForm({ ...bookingForm, cost: e.target.value })} placeholder="What you paid elsewhere" /></span>
                <span><label className={labelCls} htmlFor="booking-note">Note</label>
                  <input id="booking-note" className={inputCls} value={bookingForm.note} onChange={(e) => setBookingForm({ ...bookingForm, note: e.target.value })} /></span>
              </div>
              <button type="submit" disabled={busy || !trip} className={`${btnMain} mt-4`} style={{ backgroundColor: JADE }}>
                {bookingForm.status === 'confirmed' ? 'Paste confirmation label' : 'Save booking record'}
              </button>
              {!trip && <p className="mt-2 text-sm">Save a trip first.</p>}
              <div className="mt-5 border-t border-[#c9b98d] pt-3">
                <label className={labelCls} htmlFor="booking-import">Import bookings — JSON list or CSV with header</label>
                <textarea id="booking-import" className={inputCls} rows={4} value={importText} onChange={(e) => setImportText(e.target.value)}
                  placeholder={'type,from,to,date,status,confirmationCode\nrail,Lisbon,Porto,2027-05-12,confirmed,R1'} />
                <button type="button" disabled={busy || !trip} className={`${btnQuiet} mt-2`} onClick={doImport}>Import bookings</button>
                <p className="mt-1 text-xs text-[#5f4f30]">Duplicates skipped, rejections named. Inbox sync is not wired here — paste or import records yourself.</p>
              </div>
            </form>
            <div className="space-y-3">
              {board.bookings.length === 0 && <div className={`${panel} p-4 text-sm`}>No bookings recorded. Paste a confirmation and its label goes on the trunk.</div>}
              {board.bookings.map((b: any) => (
                <article key={b.id} className={b.labelPasted ? labelPaper : 'rounded-sm border-2 border-dashed border-[#8a5a33] bg-[#fdf8ea]/70 px-3 py-3'}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-extrabold">{b.type} · {b.from && b.to ? `${b.from} → ${b.to}` : b.provider || 'booking'}</h3>
                    <span className="text-xs font-bold uppercase tracking-wide" style={{ color: b.labelPasted ? JADE : COGNAC }}>
                      {b.labelPasted ? 'label pasted · confirmed' : b.status.replace('-', ' ')}
                    </span>
                  </div>
                  <p className="text-sm">{b.provider && b.from ? `${b.provider} · ` : ''}{b.date}{b.time ? ` · ${b.time}` : ''}
                    {b.confirmationCode && <> · code <span className="font-mono">{b.confirmationCode}</span></>}
                    {b.cost != null ? <> · recorded cost {money(b.cost)}</> : ' · cost not recorded'}
                    {b.legacy && ' · older record'}
                  </p>
                  {b.note && <p className="text-sm text-[#5f4f30]">{b.note}</p>}
                  <div className="mt-2 flex gap-3">
                    <button type="button" className={btnLink} onClick={() => editBooking(b)}>Edit booking</button>
                    <button type="button" disabled={busy} className={btnLink}
                      onClick={() => trip && act('trunk-booking-delete', { tripId: trip.id, id: b.id })}>Delete record</button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {room === 'papers' && (
          <section aria-label="Papers" className="mt-4 grid gap-4 xl:grid-cols-[minmax(320px,440px)_1fr]">
            <form className={`${panel} p-4`} onSubmit={(e) => {
              e.preventDefault();
              act('trunk-paper-save', { tripId: trip?.id, ...paperForm, expiryDate: paperForm.expiryDate || undefined })
                .then((r) => r && setPaperForm({ title: '', kind: 'passport', number: '', expiryDate: '' }));
            }}>
              <h3 className="font-bold uppercase tracking-wide">Gather a paper</h3>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <span className="col-span-2"><label className={labelCls} htmlFor="paper-title">Title</label>
                  <input id="paper-title" className={inputCls} value={paperForm.title} onChange={(e) => setPaperForm({ ...paperForm, title: e.target.value })} placeholder="Passport" required /></span>
                <span><label className={labelCls} htmlFor="paper-kind">Kind</label>
                  <select id="paper-kind" aria-label="Kind" className={`${inputCls} min-h-11`} value={paperForm.kind} onChange={(e) => setPaperForm({ ...paperForm, kind: e.target.value })}>
                    <option value="passport">Passport</option><option value="visa">Visa</option><option value="insurance">Insurance</option>
                    <option value="ticket">Ticket</option><option value="reservation">Reservation</option>
                    <option value="vaccination">Vaccination</option><option value="other">Other</option>
                  </select></span>
                <span><label className={labelCls} htmlFor="paper-expiry">Expiry date</label>
                  <input id="paper-expiry" type="date" className={inputCls} value={paperForm.expiryDate} onChange={(e) => setPaperForm({ ...paperForm, expiryDate: e.target.value })} /></span>
                <span className="col-span-2"><label className={labelCls} htmlFor="paper-number">Number (shown masked only)</label>
                  <input id="paper-number" className={inputCls} value={paperForm.number} onChange={(e) => setPaperForm({ ...paperForm, number: e.target.value })} autoComplete="off" /></span>
              </div>
              <button type="submit" disabled={busy} className={`${btnMain} mt-3`} style={{ backgroundColor: JADE }}>Gather paper</button>
              <p className="mt-1 text-xs text-[#5f4f30]">Numbers display masked (last 4) and never export in full. This records that you gathered it — it does not verify the document.</p>
            </form>
            <div className="space-y-3">
              <div className={`${panel} p-4`}>
                <h3 className="font-bold uppercase tracking-wide">Gathered · {board.papers.length}</h3>
                {board.papers.length === 0 && <p className="mt-2 text-sm">No papers gathered yet.</p>}
                <ul className="mt-2 space-y-2 text-sm">
                  {board.papers.map((p: any) => (
                    <li key={p.id} className="rounded border border-[#d8c9a3] bg-[#fdf8ea] px-3 py-2">
                      <strong>{p.title}</strong> · {p.kind}
                      {p.numberMasked && <> · {p.numberMasked}</>}
                      {p.expiryDate && <> · expires {p.expiryDate}</>}
                      {' '}· <span className="font-semibold">{p.expiryStatus.replace('-', ' ')}</span>
                    </li>
                  ))}
                </ul>
                <h3 className="mt-4 font-bold uppercase tracking-wide">Missing</h3>
                {board.papersMissing.length === 0
                  ? <p className="mt-1 text-sm">Nothing named missing from your records. Entry requirements still need checking against official guidance — see Know before you go.</p>
                  : <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">{board.papersMissing.map((m: string) => <li key={m}>{m}</li>)}</ul>}
              </div>
            </div>
          </section>
        )}

        {room === 'pack' && (
          <section aria-label="Pack" className="mt-4 grid gap-4 xl:grid-cols-[minmax(320px,440px)_1fr]">
            <div className={`${panel} p-4`}>
              <h3 className="font-bold uppercase tracking-wide">Packing list</h3>
              <p className="mt-1 text-sm">{board.pack.done} of {board.pack.total} packed.</p>
              {trip && (
                <form className="mt-3 grid grid-cols-2 gap-2" onSubmit={(e) => {
                  e.preventDefault();
                  act('trunk-pack-add', { tripId: trip.id, ...packForm }, 'Packing item added.')
                    .then((r) => r && setPackForm({ item: '', category: 'general' }));
                }}>
                  <span><label className={labelCls} htmlFor="pack-item">Item</label>
                    <input id="pack-item" className={inputCls} value={packForm.item} onChange={(e) => setPackForm({ ...packForm, item: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="pack-category">Category</label>
                    <input id="pack-category" className={inputCls} value={packForm.category} onChange={(e) => setPackForm({ ...packForm, category: e.target.value })} /></span>
                  <button type="submit" disabled={busy} className={btnQuiet}>Add item</button>
                </form>
              )}
              <h4 className="mt-4 text-sm font-bold uppercase tracking-wide">Suggestions — not added until you tap</h4>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {board.packSuggestions.map((s: string) => (
                  <button key={s} type="button" disabled={busy || !trip} className={btnQuiet}
                    onClick={() => trip && act('trunk-pack-add', { tripId: trip.id, item: s, category: 'suggested' }, `Added suggestion: ${s}.`)}>
                    + {s}
                  </button>
                ))}
              </div>
            </div>
            <div className={`${panel} p-4`}>
              {board.pack.total === 0 && <p className="text-sm">Nothing on the list yet. Suggestions stay suggestions until you add them.</p>}
              {[...new Set(board.pack.items.map((i: any) => i.category || 'general'))].map((cat: any) => (
                <div key={cat} className="mb-3">
                  <p className="text-[11px] font-bold uppercase tracking-[0.15em] text-[#5f4f30]">{cat}</p>
                  <ul className="mt-1 space-y-1">
                    {board.pack.items.filter((i: any) => (i.category || 'general') === cat).map((i: any) => (
                      <li key={i.id}>
                        <label className="flex items-center gap-2 text-sm">
                          <input type="checkbox" className="h-5 w-5 accent-[#14665a]"
                            checked={packOverride[i.id] ?? i.done} aria-label={`${i.item} packed`}
                            onChange={async (e) => {
                              if (!trip) return;
                              const want = e.target.checked;
                              setPackOverride((o) => ({ ...o, [i.id]: want }));
                              const r = await act('trunk-pack-toggle', { tripId: trip.id, id: i.id, done: want },
                                want ? `Packed: ${i.item}.` : `Unpacked: ${i.item}.`);
                              if (!r) setPackOverride((o) => { const n = { ...o }; delete n[i.id]; return n; });
                            }} />
                          <span className={(packOverride[i.id] ?? i.done) ? 'line-through opacity-60' : ''}>{i.item}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}

        {room === 'budget' && (
          <section aria-label="Budget" className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className={`${panel} p-4`}>
              <h3 className="font-bold uppercase tracking-wide">Planned vs recorded</h3>
              {!currency && <p className="mt-1 text-sm">No currency set — amounts show without a code. Set yours; none is assumed from destination or locale.</p>}
              <form className="mt-3 flex items-end gap-2" onSubmit={(e) => {
                e.preventDefault();
                act('trunk-settings-save', { currency: currencyForm }, 'Currency saved.');
              }}>
                <span><label className={labelCls} htmlFor="budget-currency">Currency code you use</label>
                  <input id="budget-currency" className={`${inputCls} w-28`} maxLength={3} value={currencyForm}
                    onChange={(e) => setCurrencyForm(e.target.value.toUpperCase())} placeholder="USD" /></span>
                <button type="submit" disabled={busy} className={btnQuiet}>Save currency</button>
              </form>
              {board.budget && (
                <>
                  <dl className="mt-4 space-y-1 text-sm">
                    <div className="flex justify-between"><dt>Planned</dt><dd className="font-mono">{money(board.budget.planned)}</dd></div>
                    <div className="flex justify-between"><dt>Recorded booked</dt><dd className="font-mono">{money(board.budget.recordedBooked)}</dd></div>
                    <div className="flex justify-between font-bold"><dt>Remaining against plan</dt><dd className="font-mono">{money(board.budget.remaining)}</dd></div>
                  </dl>
                  <p className="mt-2 text-xs text-[#5f4f30]">{board.budget.basis}
                    {board.budget.bookingsWithoutCost > 0 && <> {board.budget.bookingsWithoutCost} booking(s) have no recorded cost and are not in the recorded total.</>}</p>
                  <ul className="mt-3 space-y-1 text-sm">
                    {Object.entries(board.budget.categories).map(([k, v]: any) => (
                      <li key={k} className="flex justify-between"><span className="capitalize">{k}</span><span className="font-mono">{money(v)}</span></li>
                    ))}
                  </ul>
                </>
              )}
            </div>
            <form className={`${panel} p-4`} onSubmit={(e) => {
              e.preventDefault();
              if (!trip) return;
              const categories: Record<string, number> = { ...(board.budget?.categories || {}) };
              for (const [k, v] of Object.entries(budgetForm)) {
                const n = numOrNull(v);
                if (n == null) delete categories[k]; else categories[k] = n;
              }
              act('trunk-budget-set', { tripId: trip.id, categories });
            }}>
              <h3 className="font-bold uppercase tracking-wide">Plan amounts</h3>
              <div className="mt-3 grid grid-cols-2 gap-3">
                {['flights', 'hotel', 'rail', 'car', 'food', 'activities'].map((k) => (
                  <span key={k}><label className={labelCls} htmlFor={`budget-${k}`}>Planned {k}</label>
                    <input id={`budget-${k}`} className={inputCls} inputMode="decimal"
                      value={budgetForm[k] ?? (board.budget?.categories?.[k] ?? '')}
                      onChange={(e) => setBudgetForm({ ...budgetForm, [k]: e.target.value })} placeholder="Blank = not planned" /></span>
                ))}
              </div>
              <button type="submit" disabled={busy || !trip} className={`${btnMain} mt-3`} style={{ backgroundColor: JADE }}>Save plan</button>
              <p className="mt-1 text-xs text-[#5f4f30]">Your plan figures only. No fare estimates, price predictions or buy/wait advice are generated here.</p>
            </form>
          </section>
        )}

        {room === 'know' && (
          <section aria-label="Know before you go" className="mt-4 grid gap-4 xl:grid-cols-[minmax(340px,460px)_1fr]">
            <form className={`${panel} p-4`} onSubmit={(e) => {
              e.preventDefault();
              if (!trip) return;
              act('trunk-note-save', { tripId: trip.id, ...noteForm })
                .then((r) => r && setNoteForm({ title: '', body: '', source: '', sourceDate: '' }));
            }}>
              <h3 className="font-bold uppercase tracking-wide">Record what you checked</h3>
              <div className="mt-3 space-y-3">
                <span className="block"><label className={labelCls} htmlFor="note-title">Topic</label>
                  <input id="note-title" className={inputCls} value={noteForm.title} onChange={(e) => setNoteForm({ ...noteForm, title: e.target.value })} placeholder="Entry / visa / health" required /></span>
                <span className="block"><label className={labelCls} htmlFor="note-body">What you found</label>
                  <textarea id="note-body" className={inputCls} rows={3} value={noteForm.body} onChange={(e) => setNoteForm({ ...noteForm, body: e.target.value })} required /></span>
                <span className="block"><label className={labelCls} htmlFor="note-source">Source you checked</label>
                  <input id="note-source" className={inputCls} value={noteForm.source} onChange={(e) => setNoteForm({ ...noteForm, source: e.target.value })} placeholder="Official guidance page / embassy" required /></span>
                <span className="block"><label className={labelCls} htmlFor="note-source-date">Date you checked it</label>
                  <input id="note-source-date" type="date" className={inputCls} value={noteForm.sourceDate} onChange={(e) => setNoteForm({ ...noteForm, sourceDate: e.target.value })} required /></span>
              </div>
              <button type="submit" disabled={busy || !trip} className={`${btnMain} mt-3`} style={{ backgroundColor: JADE }}>Save checked note</button>
              <p className="mt-1 text-xs text-[#5f4f30]">Entry, visa and health rules change. Unsourced facts are refused here; re-check official guidance before you travel. This is your record, not advice.</p>
            </form>
            <div className="space-y-3">
              {board.notes.length === 0 && <div className={`${panel} p-4 text-sm`}>Nothing checked and recorded yet. Add the source and date with every fact.</div>}
              {board.notes.map((n: any) => (
                <article key={n.id} className={labelPaper}>
                  <h3 className="font-extrabold">{n.title}</h3>
                  <p className="mt-1 text-sm">{n.body}</p>
                  <p className="mt-2 text-xs text-[#5f4f30]">Source: {n.source} · checked {n.sourceDate}. Re-check before travel.</p>
                </article>
              ))}
              <div className={`${panel} p-4 text-sm`}>
                <h3 className="font-bold uppercase tracking-wide">Elsewhere in Concord</h3>
                <p className="mt-1">
                  <Link className="underline" href="/lenses/calendar">Calendar</Link> (trip block transfers with dedupe from Trips) ·{' '}
                  <Link className="underline" href="/lenses/atlas">Atlas places</Link> (link only) ·{' '}
                  <Link className="underline" href="/lenses/messages">Messages</Link> (link only — companions are not notified from here).
                </p>
              </div>
            </div>
          </section>
        )}

        <footer className="mt-8 border-t border-[#8a7a55] pt-3 text-xs text-[#3d2f18]">
          <p>
            Not built / unsurfaced, named: ticket selling, fares, flight/hotel search and price-watch buy/wait guidance (money off);
            inbox sync; loyalty points; place reviews/ratings; live flight status and weather forecasts (external facts need a
            sourced, dated feed — record checked notes instead); currency conversion rates; drawn map (day pins are schematic).
            Older records for all of these are preserved in travel state. Manifest label/tier held for the Home pass.
          </p>
        </footer>
      </div>
    </div>
  );
}
