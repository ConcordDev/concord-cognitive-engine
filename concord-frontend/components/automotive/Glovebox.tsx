'use client';

/**
 * Automotive — The Glovebox (approved look 2026-12-22 17:43 ET). Dove-
 * grey dashboard plastic, chrome latch, vinyl sleeve, owner's manual
 * booklet, thermal receipts, windshield service sticker. Washer-fluid
 * blue sole action. Rooms once: Garage · Fuel & Charge · Service ·
 * Paperwork · Money · Light on · VIN check. Honesty: your own record —
 * not a live link to the car. Odometer is derived from the highest
 * reading logged; out-of-order readings are flagged, never silently
 * reordered. A new sticker prints only when a service is recorded.
 * Economy only from full-tank pairs or logged charge sessions; no
 * charge % or range invented. Overdue only when the server derives it
 * from interval + readings. Paperwork days left from stated expiry.
 * Money categories reconcile to the total; fuel/service expense
 * mirrors labelled by source. DTC panel is a reference, not a
 * diagnosis; cost ranges are not quotes. VIN decode is NHTSA vPIC with
 * source + checked date, unreachable named plain; decode does not
 * check title, finance or write-off history. The earlier tools are in
 * the Toolbox room (AutomotiveTools.tsx).
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import Link from 'next/link';
import { lensRun } from '@/lib/api/client';
import { AutomotiveTools } from './AutomotiveTools';
import './glovebox.css';

type Room = 'garage' | 'fuel' | 'service' | 'paperwork' | 'money' | 'light' | 'vin' | 'tools';
const ROOMS: { id: Room; label: string }[] = [
  { id: 'garage', label: 'Garage' }, { id: 'fuel', label: 'Fuel & Charge' },
  { id: 'service', label: 'Service' }, { id: 'paperwork', label: 'Paperwork' },
  { id: 'money', label: 'Money' }, { id: 'light', label: 'Light on' },
  { id: 'vin', label: 'VIN check' },
  { id: 'tools', label: 'Toolbox' },
];
const BLUE = 'var(--gx-blue)';
const panel = 'rounded-xl border border-[color:var(--gx-line)] bg-[color:var(--gx-card)] shadow-[0_2px_10px_var(--gx-lift)]';
const inputCls = 'w-full rounded-lg border border-[color:var(--gx-line-2)] bg-[color:var(--gx-card)] px-2.5 py-2 text-sm text-[color:var(--gx-ink)] placeholder:text-[color:var(--gx-faint)] focus:outline-none focus:ring-2 focus:ring-[color:color-mix(in_srgb,var(--gx-blue)_30%,transparent)]';
const labelCls = 'block text-[11px] font-bold uppercase tracking-[0.13em] text-[color:var(--gx-muted)]';
const btnMain = 'min-h-[40px] rounded-lg px-4 py-2 text-sm font-bold text-[color:var(--gx-on-blue)] disabled:opacity-50';
const btnQuiet = 'min-h-[40px] rounded-lg border border-[color:var(--gx-muted)] bg-[color:var(--gx-card)] px-3 py-1.5 text-sm font-medium text-[color:var(--gx-ink)] hover:bg-[color:var(--gx-wash)] disabled:opacity-50';
const btnLink = 'text-xs font-medium text-[color:var(--gx-muted)] underline-offset-2 hover:underline disabled:opacity-50';
const chip = 'rounded-full border border-[color:var(--gx-line)] bg-[color:var(--gx-wash)] px-2 py-0.5 text-[11px] font-bold text-[color:var(--gx-ink-2)]';
const EXPENSE_CATEGORIES = ['fuel', 'repair', 'maintenance', 'insurance', 'registration', 'tax', 'parking', 'toll', 'cleaning', 'other'];
const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fmt = (n: number) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });

export function gloveWords(action: string, raw: unknown) {
  const msg = String(raw || `${action} failed`);
  if (/STATE unavailable/i.test(msg)) return 'The glovebox could not reach its records just now — nothing was changed. Try again in a moment.';
  if (/vehicle not found/i.test(msg)) return 'That vehicle is no longer in your garage — nothing was changed.';
  if (/unreachable|fetch failed|network|ECONN|ETIMEDOUT|ENOTFOUND|abort|geocoder_unavailable|nhtsa (vpic|recalls) \d{3}|vpic returned no/i.test(msg)) {
    if (action === 'vin-decode') return 'NHTSA vPIC is unavailable right now — no decode was returned and nothing was saved from this attempt. Try again later.';
    if (action === 'recall-lookup') return 'NHTSA recalls are unavailable right now — no lookup result was returned. That says nothing about this vehicle; try again later.';
    if (action === 'shops-geocode') return 'OpenStreetMap address search is unavailable right now — no matches were returned. You can still type the shop address yourself.';
  }
  return msg;
}

async function runRaw(action: string, input: Record<string, unknown> = {}) {
  const r: any = await lensRun({ domain: 'automotive', action, input, inlineError: true });
  const macro = r?.data?.result ?? r?.data ?? r;
  if (r?.data?.ok === false) throw new Error(gloveWords(action, r.data.error));
  if (macro?.ok === false) throw new Error(gloveWords(action, macro.error || macro.message));
  const data = macro?.result ?? macro;
  return { data, note: (macro?.note || data?.note) as string | undefined };
}

// Asks in the glovebox, in place, before anything is deleted. No browser dialog.
function ConfirmButton({ question, onConfirm, children, className, disabled }:
  { question: string; onConfirm: () => unknown; children: ReactNode; className?: string; disabled?: boolean }) {
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <span role="alertdialog" aria-label={question} className="inline-flex flex-wrap items-center gap-2 text-xs font-semibold">
        {question}
        <button type="button" disabled={disabled} className={className} onClick={() => { setAsking(false); void onConfirm(); }}>{children}</button>
        <button type="button" className="min-h-[40px] px-1 text-xs font-bold underline" onClick={() => setAsking(false)}>Keep</button>
      </span>
    );
  }
  return <button type="button" className={className} disabled={disabled} onClick={() => setAsking(true)}>{children}</button>;
}

export default function Glovebox() {
  const [room, setRoom] = useState<Room>('garage');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [board, setBoard] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [vehicleForm, setVehicleForm] = useState({ name: '', make: '', model: '', year: '', odometer: '', licensePlate: '', vin: '', odometerUnit: 'mi', fuelUnit: 'gal' });
  const [fuelForm, setFuelForm] = useState({ kind: 'fill', date: todayLocal(), odometer: '', volume: '', totalCost: '', station: '', fullTank: true });
  const [tripForm, setTripForm] = useState({ date: todayLocal(), distance: '', purpose: 'personal', from: '', to: '' });
  const [serviceForm, setServiceForm] = useState({ serviceType: '', date: todayLocal(), odometer: '', cost: '', shop: '', notes: '' });
  const [scheduleForm, setScheduleForm] = useState({ serviceType: '', intervalMiles: '', intervalMonths: '' });
  const [reminderDate, setReminderDate] = useState('');
  const [docForm, setDocForm] = useState({ kind: 'insurance', title: '', provider: '', policyNumber: '', expiryDate: '' });
  const [renewalForm, setRenewalForm] = useState({ kind: 'warranty', title: '', provider: '', renewalDate: '', premium: '' });
  const [attachForm, setAttachForm] = useState({ kind: 'receipt', url: '', caption: '' });
  const [expenseForm, setExpenseForm] = useState({ category: 'repair', amount: '', date: todayLocal(), note: '' });
  const [tcoForm, setTcoForm] = useState({ purchasePrice: '', salvageValue: '' });
  const [tco, setTco] = useState<any>(null);
  const [dtcCode, setDtcCode] = useState('');
  const [dtc, setDtc] = useState<any>(null);
  const [obdText, setObdText] = useState('');
  const [shopForm, setShopForm] = useState({ name: '', address: '', phone: '' });
  const [geoQuery, setGeoQuery] = useState('');
  const [geoMatches, setGeoMatches] = useState<any[] | null>(null);
  const [apptForm, setApptForm] = useState({ date: '', time: '', serviceType: '', shopId: '' });
  const [estimateForm, setEstimateForm] = useState({ name: '', partsCost: '', laborHours: '', laborRate: '' });
  const [estimate, setEstimate] = useState<any>(null);
  const [vinForm, setVinForm] = useState({ vin: '', make: '', model: '', year: '' });
  const [vinResult, setVinResult] = useState<any>(null);
  const [recallResult, setRecallResult] = useState<any>(null);
  const [reference, setReference] = useState<any>(null);
  const [currencyForm, setCurrencyForm] = useState('');

  const load = useCallback(async () => {
    const { data } = await runRaw('glove-board', { today: todayLocal() });
    setBoard(data);
    setCurrencyForm(data.settings?.currency || '');
    setSelectedId((prev) => (data.vehicles?.some((v: any) => v.id === prev) ? prev : data.vehicles?.[0]?.id || ''));
    return data;
  }, []);

  useEffect(() => {
    load().catch((e) => setLoadError(String(e.message || e))).finally(() => setLoading(false));
  }, [load]);

  const act = useCallback(async (fn: () => Promise<{ data: any; note?: string }>, reload = true) => {
    setBusy(true); setError('');
    try {
      const r = await fn();
      if (reload) await load();
      if (r.note) setNotice(r.note);
      return r;
    } catch (e: any) {
      setError(String(e.message || e));
      return null;
    } finally { setBusy(false); }
  }, [load]);

  const vehicles: any[] = board?.vehicles || [];
  const selected = vehicles.find((v) => v.id === selectedId) || null;
  const currency = board?.settings?.currency || '';
  const money = (n: number) => currency ? `${currency} ${Number(n).toFixed(2)}` : Number(n).toFixed(2);
  const visibleVehicles = useMemo(() => vehicles.filter((v) => {
    const q = search.trim().toLowerCase();
    return !q || v.name.toLowerCase().includes(q) || (v.make || '').toLowerCase().includes(q)
      || (v.model || '').toLowerCase().includes(q) || (v.licensePlate || '').toLowerCase().includes(q);
  }), [vehicles, search]);

  if (loading) return <div role="status" className="gx-root min-h-full bg-[color:var(--gx-bg)] p-6 text-sm">Opening the glovebox…</div>;
  if (loadError) {
    return (
      <div className="gx-root min-h-full bg-[color:var(--gx-bg)] p-6">
        <p role="alert" className="rounded border border-[#8c2f24] bg-[#fbeae7] px-3 py-2 text-sm font-medium text-[#6e2118]">
          The glovebox could not load: {loadError}
        </p>
        <button type="button" className={`${btnMain} mt-3`} style={{ backgroundColor: BLUE }}
          onClick={() => { setLoading(true); setLoadError(''); load().catch((e) => setLoadError(String(e.message || e))).finally(() => setLoading(false)); }}>
          Retry
        </button>
      </div>
    );
  }

  const agg = board.aggregate;
  const statusChip = (status: string) => (
    <span className={chip} style={status === 'overdue' || status === 'expired'
      ? { borderColor: '#8c2f24', color: '#8c2f24', backgroundColor: '#fbeae7' }
      : status === 'due_soon' ? { borderColor: '#9a6a1c', color: '#7a5410', backgroundColor: '#fdf3d7' } : undefined}>
      {status.replace('_', ' ')}
    </span>
  );
  const daysWords = (p: any) => p.daysLeft === null ? 'no expiry stated'
    : p.daysLeft < 0 ? `expired ${-p.daysLeft} days ago`
    : p.daysLeft === 0 ? 'expires today' : `in ${p.daysLeft} days`;
  const vehicleSelect = (id: string) => (
    <span>
      <label className={labelCls} htmlFor={id}>Vehicle</label>
      <select id={id} aria-label="Vehicle" className={`${inputCls} min-h-11`} value={selectedId}
        onChange={(e) => setSelectedId(e.target.value)}>
        {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
      </select>
    </span>
  );
  const needVehicle = vehicles.length === 0 && (
    <p className="mt-3 rounded bg-[#fdf3d7] px-3 py-2 text-sm text-[rgb(34,38,45)]">Add a vehicle in Garage first — every log hangs off a vehicle record.</p>
  );

  return (
    <div className="gx-root min-h-full bg-[color:var(--gx-bg)] text-[color:var(--gx-ink)]">
      <div className="mx-auto max-w-[1500px] px-3 pb-10 pt-3 sm:px-5">
        <nav aria-label="Automotive rooms" className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto whitespace-nowrap border-b border-[color:var(--gx-line)]">
          {ROOMS.map((r) => (
            <button key={r.id} type="button" onClick={() => setRoom(r.id)}
              aria-current={room === r.id ? 'page' : undefined}
              className={`relative inline-flex min-h-11 shrink-0 items-center px-3 py-2 text-base transition-colors ${room === r.id ? 'font-bold' : 'text-[color:var(--gx-muted)] hover:text-[color:var(--gx-ink)]'}`}
              style={room === r.id ? { color: BLUE } : undefined}>
              {r.label}
              {/* A dash-light line slides under the open room. */}
              {room === r.id && (
                <motion.span layoutId="gx-room-line" aria-hidden className="absolute inset-x-2 bottom-0 h-[3px] rounded-full bg-[color:var(--gx-blue)]"
                  transition={{ type: 'spring', stiffness: 500, damping: 40 }} />
              )}
            </button>
          ))}
          <span className="ml-auto hidden items-center gap-2 text-xs text-[color:var(--gx-muted)] lg:flex">
            <span>{agg.vehicles} vehicle{agg.vehicles === 1 ? '' : 's'}{agg.overdue ? ` · ${agg.overdue} service overdue` : agg.dueSoon ? ` · ${agg.dueSoon} service due soon` : ''}</span>
            <span aria-hidden="true">·</span>
            <span>Your own record — not a live link to the car</span>
          </span>
        </nav>
        {error && <p role="alert" className="mt-3 rounded border border-[#8c2f24] bg-[#fbeae7] px-3 py-2 text-sm font-medium text-[#6e2118]">{error}</p>}
        {notice && !error && <p role="status" className="mt-3 rounded border border-[color:color-mix(in_srgb,var(--gx-blue)_40%,transparent)] bg-[color:var(--gx-card)] px-3 py-2 text-sm font-medium text-[color:var(--gx-notice-ink)]">{notice}</p>}

        <AnimatePresence mode="wait" initial={false}>
        <motion.div key={room} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
        {room === 'garage' && (
          <section aria-label="Garage" className="mt-4 grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)_340px]">
            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <span className="flex items-baseline justify-between gap-2">
                  <h2 className="text-xl font-extrabold">Your garage</h2>
                  <span className={chip}>{agg.vehicles} vehicles</span>
                </span>
                <label className={`${labelCls} mt-3`} htmlFor="garage-search">Search to narrow</label>
                <input id="garage-search" className={inputCls} value={search}
                  onChange={(e) => setSearch(e.target.value)} placeholder="Name, make, model, plate…" />
                <p className="mt-1 text-xs text-[color:var(--gx-muted)]">Showing {visibleVehicles.length} of {vehicles.length} · no hidden vehicles</p>
                {visibleVehicles.map((v) => (
                  <button key={v.id} type="button" onClick={() => setSelectedId(v.id)}
                    aria-label={`Open ${v.name}`}
                    className={`mt-3 block w-full rounded-lg border p-3 text-left ${selected?.id === v.id ? 'border-[color:var(--gx-blue)] bg-[color:var(--gx-selected)] outline outline-1 outline-[color:var(--gx-blue)]' : 'border-[color:var(--gx-line)] bg-[color:var(--gx-card)] hover:bg-[color:var(--gx-hover)]'}`}>
                    <span className="flex items-baseline justify-between gap-2">
                      <strong>{v.year ? `${v.year} ` : ''}{v.make} {v.model}</strong>
                      <span className="text-xs text-[color:var(--gx-muted)]">{v.name}</span>
                    </span>
                    {v.licensePlate && <span className="mt-1 inline-block rounded border border-[color:var(--gx-line-2)] bg-[color:var(--gx-card)] px-1.5 py-0.5 font-mono text-[11px] font-bold tracking-wider">Plate {v.licensePlate}</span>}
                    <span className="mt-2 block space-y-0.5 text-sm">
                      <span className="flex justify-between"><span className="text-[color:var(--gx-muted)]">Odometer</span><strong>{fmt(v.odometerDerived)} {v.odometerUnit}</strong></span>
                      <span className="flex justify-between gap-2"><span className="text-[color:var(--gx-muted)]">Next service</span>
                        <span className="text-right">{v.nextService
                          ? `${v.nextService.serviceType} · ${v.nextService.status.replace('_', ' ')}${v.nextService.milesRemaining !== null ? ` · ${fmt(v.nextService.milesRemaining)} ${v.odometerUnit} left` : ''}${v.nextService.dueDate ? ` · due ${v.nextService.dueDate}` : ''}`
                          : 'no schedule on record'}</span></span>
                      <span className="flex justify-between gap-2"><span className="text-[color:var(--gx-muted)]">Paperwork</span>
                        <span className="text-right">{v.paperworkNearest
                          ? `${v.paperworkNearest.title} · ${daysWords(v.paperworkNearest)}`
                          : 'none on record'}</span></span>
                      {v.chargeTotals.sessions > 0 && (
                        <span className="flex justify-between"><span className="text-[color:var(--gx-muted)]">Charge sessions logged</span>
                          <span>{v.chargeTotals.sessions} · {fmt(v.chargeTotals.kwh)} kWh</span></span>
                      )}
                    </span>
                  </button>
                ))}
                {vehicles.length === 0 && (
                  <p className="mt-3 text-sm text-[color:var(--gx-muted)]">The glovebox is empty. Add your first vehicle below — name and odometer reading are enough; everything else can be stated later.</p>
                )}
                <button type="button" disabled={vehicles.length === 0} className={`${btnMain} mt-4 w-full`} style={{ backgroundColor: BLUE }}
                  onClick={() => setRoom('fuel')}>
                  + Log a fill-up or charge
                </button>
              </div>

              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act(() => runRaw('vehicles-create', {
                  name: vehicleForm.name, make: vehicleForm.make || undefined,
                  model: vehicleForm.model || undefined,
                  year: vehicleForm.year ? Number(vehicleForm.year) : undefined,
                  odometer: vehicleForm.odometer ? Number(vehicleForm.odometer) : 0,
                  licensePlate: vehicleForm.licensePlate || undefined,
                  vin: vehicleForm.vin || undefined,
                  odometerUnit: vehicleForm.odometerUnit, fuelUnit: vehicleForm.fuelUnit,
                })).then((r) => {
                  if (r) {
                    setNotice(`In the garage: ${vehicleForm.name}. Odometer is your stated reading — Concord does not read the car.`);
                    setVehicleForm({ name: '', make: '', model: '', year: '', odometer: '', licensePlate: '', vin: '', odometerUnit: 'mi', fuelUnit: 'gal' });
                  }
                });
              }}>
                <h3 className="text-lg font-extrabold">Add vehicle</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <span>
                    <label className={labelCls} htmlFor="veh-name">Name</label>
                    <input id="veh-name" required className={inputCls} value={vehicleForm.name}
                      onChange={(e) => setVehicleForm({ ...vehicleForm, name: e.target.value })} placeholder="e.g. Hatch" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="veh-odo">Odometer reading</label>
                    <input id="veh-odo" type="number" min="0" step="any" className={inputCls} value={vehicleForm.odometer}
                      onChange={(e) => setVehicleForm({ ...vehicleForm, odometer: e.target.value })} placeholder="as read on the dash" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="veh-make">Make</label>
                    <input id="veh-make" className={inputCls} value={vehicleForm.make}
                      onChange={(e) => setVehicleForm({ ...vehicleForm, make: e.target.value })} placeholder="optional" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="veh-model">Model</label>
                    <input id="veh-model" className={inputCls} value={vehicleForm.model}
                      onChange={(e) => setVehicleForm({ ...vehicleForm, model: e.target.value })} placeholder="optional" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="veh-year">Year</label>
                    <input id="veh-year" type="number" className={inputCls} value={vehicleForm.year}
                      onChange={(e) => setVehicleForm({ ...vehicleForm, year: e.target.value })} placeholder="optional" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="veh-plate">Plate</label>
                    <input id="veh-plate" className={inputCls} value={vehicleForm.licensePlate}
                      onChange={(e) => setVehicleForm({ ...vehicleForm, licensePlate: e.target.value })} placeholder="optional" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="veh-unit">Distance unit</label>
                    <select id="veh-unit" aria-label="Distance unit" className={`${inputCls} min-h-11`} value={vehicleForm.odometerUnit}
                      onChange={(e) => setVehicleForm({ ...vehicleForm, odometerUnit: e.target.value })}>
                      <option value="mi">miles</option><option value="km">kilometres</option>
                    </select>
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="veh-fuelunit">Fuel unit</label>
                    <select id="veh-fuelunit" aria-label="Fuel unit" className={`${inputCls} min-h-11`} value={vehicleForm.fuelUnit}
                      onChange={(e) => setVehicleForm({ ...vehicleForm, fuelUnit: e.target.value })}>
                      <option value="gal">gallons</option><option value="L">litres</option>
                    </select>
                  </span>
                </div>
                <label className={`${labelCls} mt-3`} htmlFor="veh-vin">VIN (optional, masked on the board)</label>
                <input id="veh-vin" className={`${inputCls} font-mono`} maxLength={17} value={vehicleForm.vin}
                  onChange={(e) => setVehicleForm({ ...vehicleForm, vin: e.target.value.toUpperCase() })} placeholder="17 characters" />
                <button type="submit" disabled={busy} className={`${btnQuiet} mt-4`}>Add to garage</button>
              </form>
            </div>

            <div className="min-w-0 space-y-4">
              {selected ? (
                <>
                  <div className="overflow-hidden rounded-xl border border-[color:var(--gx-line-3)] shadow-[0_2px_10px_var(--gx-lift-2)]">
                    <div className="flex flex-wrap items-baseline gap-2 bg-[color:var(--gx-head)] px-4 py-3">
                      <span className="text-xs text-[color:var(--gx-muted)]">Selected vehicle</span>
                      <h3 className="text-xl font-extrabold">{selected.year ? `${selected.year} ` : ''}{selected.make} {selected.model} — glovebox</h3>
                      <span className="ml-auto flex gap-2 text-xs">
                        {selected.licensePlate && <span className={chip}>{selected.licensePlate}</span>}
                        <span className={chip}>{fmt(selected.odometerDerived)} {selected.odometerUnit}</span>
                        {selected.vinMasked && <span className={chip}>VIN {selected.vinMasked}</span>}
                      </span>
                    </div>
                    <div className="relative bg-gradient-to-b from-[#4a4f57] via-[#33373e] to-[#23262c] px-4 pb-5 pt-4">
                      <div aria-hidden="true" className="mx-auto mb-4 h-2.5 w-40 rounded-full bg-gradient-to-b from-[#e8ebef] via-[#aeb6c0] to-[#79828e] shadow" />
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="rounded-md border border-white/40 bg-[color:var(--gx-card)] p-3 shadow backdrop-blur-[1px]">
                          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[color:var(--gx-muted)]">Vinyl sleeve</p>
                          {board.paperwork.filter((p: any) => p.vehicleId === selected.id).slice(0, 3).map((p: any) => (
                            <p key={p.id} className="mt-2 border-b border-[color:var(--gx-line)] pb-1.5 text-sm">
                              <strong className="capitalize">{p.kind.replace('_', ' ')}</strong>
                              <span className="block text-xs text-[color:var(--gx-ink-2)]">{p.title}{p.provider ? ` · ${p.provider}` : ''}</span>
                              <span className="block text-xs">{p.expiryDate ? `Expires ${p.expiryDate} · ${daysWords(p)}` : 'No expiry stated'}</span>
                            </p>
                          ))}
                          {board.paperwork.filter((p: any) => p.vehicleId === selected.id).length === 0 && (
                            <p className="mt-2 text-sm text-[color:var(--gx-ink-2)]">No paperwork in the sleeve yet. Add insurance or registration in Paperwork.</p>
                          )}
                        </div>
                        <div className="rounded-md bg-[rgb(34,38,45)] p-3 text-white shadow">
                          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#aeb6c0]">Owner's manual</p>
                          <p className="mt-2 text-lg font-extrabold leading-tight">{selected.make || 'Vehicle'} {selected.model}</p>
                          <p className="text-sm text-[#c9cfd8]">{selected.year || 'Year not stated'} · {selected.name}</p>
                          <p className="mt-3 text-xs text-[#aeb6c0]">Intervals in Service are typical references — the manual for this vehicle wins.</p>
                          <p className="mt-2 font-mono text-[11px] text-[#aeb6c0]">{selected.number}{selected.vinMasked ? ` · VIN ${selected.vinMasked}` : ''}</p>
                        </div>
                        <div className="relative">
                          <div className="gx-paper rotate-1 rounded-sm bg-[#fbfaf6] px-3 pb-14 pt-3 font-mono text-[11px] leading-relaxed text-[color:var(--gx-ink-2)] shadow">
                            <p className="text-center font-bold uppercase tracking-widest">Thermal receipts</p>
                            {board.fuel.filter((f: any) => f.vehicleId === selected.id).slice(0, 3).map((f: any) => (
                              <p key={f.id} className="mt-1.5 border-b border-dashed border-[#c9cfd8] pb-1">
                                {f.date} · {f.kind === 'charge' ? `${fmt(f.volume)} kWh` : `${fmt(f.volume)} ${selected.fuelUnit}`}
                                <span className="flex justify-between gap-2"><span>{fmt(f.odometer)} {selected.odometerUnit}{f.station ? ` · ${f.station}` : ''}</span><strong>{money(f.totalCost)}</strong></span>
                              </p>
                            ))}
                            {board.fuel.filter((f: any) => f.vehicleId === selected.id).length === 0 && (
                              <p className="mt-2">No receipts clipped yet.</p>
                            )}
                          </div>
                          {selected.sticker ? (
                            <div className="absolute -bottom-3 right-0 rotate-[-3deg] rounded-md border border-[color:var(--gx-line)] bg-[color:var(--gx-card)] px-3 py-2 text-center shadow-lg">
                              <p className="text-[9px] font-bold uppercase tracking-[0.18em] text-[color:var(--gx-muted)]">Next service</p>
                              <p className="text-xl font-extrabold leading-none">
                                {selected.sticker.nextDueOdometer !== null
                                  ? `${fmt(selected.sticker.nextDueOdometer)} ${selected.odometerUnit}`
                                  : selected.sticker.nextDueDate || '—'}
                              </p>
                              <p className="mt-0.5 text-[10px] text-[color:var(--gx-muted)]">
                                {selected.sticker.serviceType} done {selected.sticker.date}
                                {selected.sticker.nextDueDate && selected.sticker.nextDueOdometer !== null ? ` · by ${selected.sticker.nextDueDate}` : ''}
                              </p>
                            </div>
                          ) : (
                            <div className="absolute -bottom-3 right-0 rotate-[-3deg] rounded-md gx-paper border border-dashed border-[#aeb6c0] bg-[rgb(255,255,255)]/90 px-3 py-2 text-center shadow">
                              <p className="text-[10px] font-bold uppercase tracking-widest text-[color:var(--gx-muted)]">No sticker yet</p>
                              <p className="text-[10px] text-[color:var(--gx-muted)]">Record a service to print one</p>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                    <p className="bg-[color:var(--gx-card)] px-4 py-2.5 text-sm text-[color:var(--gx-ink-2)]">
                      A new sticker prints only when a service is recorded — nothing prints until the save is confirmed.
                      {selected.sticker ? ` ${selected.sticker.basis}` : ''}
                    </p>
                  </div>

                  <div className="grid gap-4 lg:grid-cols-2">
                    <div className={`${panel} p-4`}>
                      <span className="flex items-baseline justify-between">
                        <h3 className="font-extrabold">Fuel &amp; Charge log</h3>
                        <button type="button" className={btnLink} onClick={() => setRoom('fuel')}>View all</button>
                      </span>
                      {board.fuel.filter((f: any) => f.vehicleId === selected.id).slice(0, 4).map((f: any) => (
                        <p key={f.id} className="mt-2 flex justify-between gap-2 border-b border-[color:var(--gx-bg)] pb-1.5 text-sm">
                          <span>{f.date} · {f.kind === 'charge' ? 'Charge' : 'Fill-up'}{f.station ? ` · ${f.station}` : ''}
                            <span className="block text-xs text-[color:var(--gx-muted)]">{fmt(f.odometer)} {selected.odometerUnit} · {f.kind === 'charge' ? `${fmt(f.volume)} kWh` : `${fmt(f.volume)} ${selected.fuelUnit}`}{f.fullTank === false && f.kind === 'fill' ? ' · partial fill' : ''}</span>
                          </span>
                          <strong>{money(f.totalCost)}</strong>
                        </p>
                      ))}
                      {board.fuel.filter((f: any) => f.vehicleId === selected.id).length === 0 && (
                        <p className="mt-2 text-sm text-[color:var(--gx-muted)]">No fill-ups or charge sessions logged for {selected.name}.</p>
                      )}
                      <p className="mt-2 text-xs text-[color:var(--gx-muted)]">
                        Totals from records: {fmt(selected.fuelTotals.volume)} {selected.fuelUnit} · {money(selected.fuelTotals.cost)}
                        {selected.chargeTotals.sessions ? ` · ${fmt(selected.chargeTotals.kwh)} kWh · ${money(selected.chargeTotals.cost)}` : ''}
                        {selected.economy ? ` · ${selected.economy.value} ${selected.economy.unit}` : ''}
                      </p>
                      {selected.economy && <p className="mt-1 text-[11px] text-[color:var(--gx-muted)]">{selected.economy.basis}</p>}
                    </div>
                    <div className={`${panel} p-4`}>
                      <span className="flex items-baseline justify-between">
                        <h3 className="font-extrabold">Service timeline</h3>
                        <button type="button" className={btnLink} onClick={() => setRoom('service')}>All history</button>
                      </span>
                      {board.service.filter((x: any) => x.vehicleId === selected.id).slice(0, 4).map((x: any) => (
                        <p key={x.id} className="mt-2 border-b border-[color:var(--gx-bg)] pb-1.5 text-sm">
                          <strong>{x.date}</strong> · {x.serviceType}
                          <span className="block text-xs text-[color:var(--gx-muted)]">
                            {fmt(x.odometer)} {selected.odometerUnit}{x.shop ? ` · ${x.shop}` : ''}{x.cost ? ` · ${money(x.cost)}` : ''}
                            {x.outOfOrder ? ' · ⚠ reading below an earlier record — check the entry' : ''}
                          </span>
                        </p>
                      ))}
                      {selected.serviceCount === 0 && <p className="mt-2 text-sm text-[color:var(--gx-muted)]">No services recorded yet. The timeline starts with the first recorded service.</p>}
                      {selected.nextService && (
                        <p className="mt-2 rounded bg-[color:var(--gx-wash)] px-3 py-2 text-sm">
                          Next due: <strong>{selected.nextService.serviceType}</strong> · {selected.nextService.status.replace('_', ' ')}
                          {selected.nextService.milesRemaining !== null ? ` · ${fmt(selected.nextService.milesRemaining)} ${selected.odometerUnit} remaining` : ''}
                          {selected.nextService.dueDate ? ` · due ${selected.nextService.dueDate}` : ''}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className={`${panel} flex flex-wrap items-center gap-3 p-4`}>
                    <span className="text-sm">
                      <strong>{selected.name}</strong> · derived odometer {fmt(selected.odometerDerived)} {selected.odometerUnit}
                      <span className="block text-xs text-[color:var(--gx-muted)]">Highest reading on record (stated {fmt(selected.odometerRecorded)}). Out-of-order readings flagged: {agg.outOfOrderReadings}.</span>
                    </span>
                    <span className="ml-auto flex gap-2">
                      <button type="button" disabled={busy} className={btnQuiet}
                        onClick={() => {
                          const v = window.prompt(`Correct the stated odometer for ${selected.name} (${selected.odometerUnit})`, String(selected.odometerRecorded));
                          if (v !== null && v.trim() !== '') {
                            act(() => runRaw('vehicles-update', { id: selected.id, odometer: Number(v) }))
                              .then((r) => r && setNotice(`Stated odometer corrected for ${selected.name}. Derived odometer still follows the highest logged reading.`));
                          }
                        }}>
                        Correct odometer
                      </button>
                      <ConfirmButton disabled={busy} className={btnLink}
                        question={`Delete ${selected.name} and all its fuel, service, paperwork and money records? This cannot be undone.`}
                        onConfirm={() => act(() => runRaw('vehicles-delete', { id: selected.id }))
                          .then((r) => { if (r) { setNotice(`Deleted ${selected.name} with its records.`); setSelectedId(''); } })}>
                        Delete vehicle
                      </ConfirmButton>
                    </span>
                  </div>
                </>
              ) : (
                <div className={`${panel} p-6 text-center`}>
                  <p className="text-lg font-extrabold">Nothing in the glovebox yet</p>
                  <p className="mx-auto mt-1 max-w-md text-sm text-[color:var(--gx-muted)]">
                    Add a vehicle and its sleeve, manual, receipts and service sticker build from your records.
                    No live link, no telemetry, no invented charge level.
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <span className="flex items-baseline justify-between">
                  <h3 className="font-extrabold">Paperwork renewals</h3>
                  <span className={chip}>{board.paperwork.length} items</span>
                </span>
                {board.paperwork.slice(0, 4).map((p: any) => (
                  <p key={p.id} className="mt-2 flex items-center justify-between gap-2 border-b border-[color:var(--gx-bg)] pb-1.5 text-sm">
                    <span><strong className="capitalize">{p.kind.replace('_', ' ')}</strong>
                      <span className="block text-xs text-[color:var(--gx-muted)]">{p.vehicleName} · {p.expiryDate ? `expires ${p.expiryDate}` : 'no expiry stated'}</span>
                    </span>
                    <span className="flex items-center gap-1.5">{statusChip(p.status)}<span className="text-xs">{daysWords(p)}</span></span>
                  </p>
                ))}
                {board.paperwork.length === 0 && <p className="mt-2 text-sm text-[color:var(--gx-muted)]">No paperwork on record.</p>}
                <button type="button" className={`${btnLink} mt-2`} onClick={() => setRoom('paperwork')}>Open Paperwork</button>
              </div>
              <div className={`${panel} p-4`}>
                <span className="flex items-baseline justify-between">
                  <h3 className="font-extrabold">Money this year</h3>
                  <span className={chip}>{board.money.year}</span>
                </span>
                <p className="mt-0.5 text-xs text-[color:var(--gx-muted)]">Your own record · categories sum to the total</p>
                {Object.entries(board.money.byCategoryYear).sort((a: any, b: any) => b[1] - a[1]).slice(0, 5).map(([cat, amt]: any) => (
                  <p key={cat} className="mt-1.5 flex justify-between text-sm capitalize">
                    <span>{cat}</span><strong>{money(amt)}</strong>
                  </p>
                ))}
                <p className="mt-2 flex justify-between border-t border-[color:var(--gx-line)] pt-2 text-sm">
                  <strong>Total recorded</strong><strong>{money(board.money.totalYear)}</strong>
                </p>
                <p className="mt-1 text-[11px] text-[color:var(--gx-muted)]">Based on receipts you logged. No prices from elsewhere.</p>
                <button type="button" className={`${btnLink} mt-1`} onClick={() => setRoom('money')}>Open Money</button>
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Light on</h3>
                <p className="mt-1 text-sm text-[color:var(--gx-muted)]">
                  Warning light showing? Look up the code for plain words and likely causes.
                  The panel is not a diagnosis — it lists likely causes only.
                </p>
                <button type="button" className={`${btnQuiet} mt-2`} onClick={() => setRoom('light')}>Look up a code</button>
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Glovebox export</h3>
                <span className="mt-2 flex flex-wrap gap-2">
                  <button type="button" disabled={busy} className={btnQuiet} onClick={async () => {
                    const r = await act(() => runRaw('glove-export'), false);
                    if (!r?.data?.content) return;
                    const blob = new Blob([r.data.content], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url; a.download = r.data.filename || 'glovebox.json'; a.click();
                    URL.revokeObjectURL(url);
                  }}>Download glovebox export</button>
                  <label className={`${btnQuiet} cursor-pointer focus-within:ring-2 focus-within:ring-[color:var(--gx-blue)]`}>
                    Import glovebox
                    <input type="file" accept="application/json" className="sr-only" aria-label="Import glovebox file" disabled={busy}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        try {
                          const parsed = JSON.parse(await file.text());
                          await act(() => runRaw('glove-import', parsed));
                        } catch { setError('That file is not a Glovebox export (JSON with a vehicles array).'); }
                      }} />
                  </label>
                </span>
                <form className="mt-3 flex gap-2" onSubmit={(e) => {
                  e.preventDefault();
                  act(() => runRaw('glove-settings', { currency: currencyForm }));
                }}>
                  <input aria-label="Money currency code" className={inputCls} maxLength={3} value={currencyForm}
                    onChange={(e) => setCurrencyForm(e.target.value.toUpperCase())} placeholder="USD" />
                  <button type="submit" disabled={busy} className={btnQuiet}>Set currency</button>
                </form>
                <p className="mt-1.5 text-[11px] text-[color:var(--gx-muted)]">Export carries VINs and plates as entered — keep the file private.</p>
              </div>
            </div>
          </section>
        )}

        {room === 'fuel' && (
          <section aria-label="Fuel and Charge" className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className="space-y-4">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                if (!selected) return;
                act(() => runRaw('fuel-log', {
                  vehicleId: selected.id, date: fuelForm.date,
                  odometer: Number(fuelForm.odometer), volume: Number(fuelForm.volume),
                  totalCost: Number(fuelForm.totalCost),
                  fuelGrade: fuelForm.kind === 'charge' ? 'electric' : 'regular',
                  fullTank: fuelForm.kind === 'charge' ? true : fuelForm.fullTank,
                  station: fuelForm.station || undefined,
                })).then((r) => {
                  if (r) {
                    setNotice(fuelForm.kind === 'charge'
                      ? `Charge session logged for ${selected.name}: ${fuelForm.volume} kWh. No charge level or range is recorded or estimated.`
                      : `Fill-up logged for ${selected.name}. Economy updates only across full-tank pairs.`);
                    setFuelForm({ ...fuelForm, odometer: '', volume: '', totalCost: '', station: '' });
                  }
                });
              }}>
                <h2 className="text-xl font-extrabold">Log a fill-up or charge</h2>
                {needVehicle}
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {vehicleSelect('fuel-vehicle')}
                  <span>
                    <label className={labelCls} htmlFor="fuel-kind">Kind</label>
                    <select id="fuel-kind" aria-label="Entry kind" className={`${inputCls} min-h-11`} value={fuelForm.kind}
                      onChange={(e) => setFuelForm({ ...fuelForm, kind: e.target.value })}>
                      <option value="fill">Fill-up</option>
                      <option value="charge">Charge session (EV)</option>
                    </select>
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="fuel-date">Date</label>
                    <input id="fuel-date" type="date" className={inputCls} value={fuelForm.date}
                      onChange={(e) => setFuelForm({ ...fuelForm, date: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="fuel-odo">Odometer ({selected?.odometerUnit || 'mi'})</label>
                    <input id="fuel-odo" required type="number" min="0" step="any" className={inputCls} value={fuelForm.odometer}
                      onChange={(e) => setFuelForm({ ...fuelForm, odometer: e.target.value })} placeholder={selected ? `last derived ${fmt(selected.odometerDerived)}` : ''} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="fuel-volume">{fuelForm.kind === 'charge' ? 'Energy (kWh)' : `Volume (${selected?.fuelUnit || 'gal'})`}</label>
                    <input id="fuel-volume" required type="number" min="0" step="any" className={inputCls} value={fuelForm.volume}
                      onChange={(e) => setFuelForm({ ...fuelForm, volume: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="fuel-cost">Total cost ({currency || 'your currency'})</label>
                    <input id="fuel-cost" required type="number" min="0" step="any" className={inputCls} value={fuelForm.totalCost}
                      onChange={(e) => setFuelForm({ ...fuelForm, totalCost: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="fuel-station">{fuelForm.kind === 'charge' ? 'Charger / place' : 'Station'}</label>
                    <input id="fuel-station" className={inputCls} value={fuelForm.station}
                      onChange={(e) => setFuelForm({ ...fuelForm, station: e.target.value })} placeholder="optional" />
                  </span>
                  {fuelForm.kind === 'fill' && (
                    <label className="flex min-h-11 items-center gap-2 self-end text-sm">
                      <input type="checkbox" className="h-5 w-5 accent-[color:var(--gx-blue)]" checked={fuelForm.fullTank}
                        onChange={(e) => setFuelForm({ ...fuelForm, fullTank: e.target.checked })} />
                      Filled the tank (economy pairs need this)
                    </label>
                  )}
                </div>
                <button type="submit" disabled={busy || !selected} className={`${btnMain} mt-4`} style={{ backgroundColor: BLUE }}>
                  {fuelForm.kind === 'charge' ? 'Log charge session' : 'Log fill-up'}
                </button>
                <p className="mt-2 text-xs text-[color:var(--gx-muted)]">
                  Each entry mirrors into Money as a fuel expense, labelled by source. Deleting the entry removes its mirror.
                </p>
              </form>

              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                if (!selected) return;
                act(() => runRaw('trips-log', {
                  vehicleId: selected.id, date: tripForm.date, distance: Number(tripForm.distance),
                  purpose: tripForm.purpose, from: tripForm.from || undefined, to: tripForm.to || undefined,
                })).then((r) => {
                  if (r) {
                    setNotice(`Trip logged for ${selected.name}: ${tripForm.distance} ${selected.odometerUnit} (${tripForm.purpose}). Distance is your record — no route or tax claim is made.`);
                    setTripForm({ ...tripForm, distance: '', from: '', to: '' });
                  }
                });
              }}>
                <h3 className="text-lg font-extrabold">Trips</h3>
                <p className="mt-1 text-sm text-[color:var(--gx-muted)]">
                  {fmt(board.trips.totalMiles)} total · {fmt(board.trips.businessMiles)} business, from logged trips only.
                </p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <span>
                    <label className={labelCls} htmlFor="trip-date">Date</label>
                    <input id="trip-date" type="date" className={inputCls} value={tripForm.date}
                      onChange={(e) => setTripForm({ ...tripForm, date: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="trip-distance">Distance ({selected?.odometerUnit || 'mi'})</label>
                    <input id="trip-distance" required type="number" min="0" step="any" className={inputCls} value={tripForm.distance}
                      onChange={(e) => setTripForm({ ...tripForm, distance: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="trip-purpose">Purpose</label>
                    <select id="trip-purpose" aria-label="Trip purpose" className={`${inputCls} min-h-11 capitalize`} value={tripForm.purpose}
                      onChange={(e) => setTripForm({ ...tripForm, purpose: e.target.value })}>
                      {['personal', 'business', 'commute', 'other'].map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="trip-from">From</label>
                    <input id="trip-from" className={inputCls} value={tripForm.from}
                      onChange={(e) => setTripForm({ ...tripForm, from: e.target.value })} placeholder="optional" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="trip-to">To</label>
                    <input id="trip-to" className={inputCls} value={tripForm.to}
                      onChange={(e) => setTripForm({ ...tripForm, to: e.target.value })} placeholder="optional" />
                  </span>
                </div>
                <button type="submit" disabled={busy || !selected} className={`${btnQuiet} mt-3`}>Log trip</button>
                {board.trips.list.slice(0, 6).map((t: any) => (
                  <p key={t.id} className="mt-2 flex flex-wrap items-center gap-2 border-b border-[color:var(--gx-bg)] pb-1.5 text-sm">
                    <strong>{t.date}</strong> {t.vehicleName} · {fmt(t.distance)} · <span className="capitalize">{t.purpose}</span>
                    {(t.from || t.to) && <span className="text-[color:var(--gx-muted)]">{t.from}{t.from && t.to ? ' → ' : ''}{t.to}</span>}
                    <ConfirmButton disabled={busy} className={`${btnLink} ml-auto`} question={`Delete this trip record?`}
                      onConfirm={() => act(() => runRaw('trips-delete', { id: t.id }))
                        .then((r) => r && setNotice('Trip record deleted.'))}>
                      Delete
                    </ConfirmButton>
                  </p>
                ))}
              </form>
            </div>

            <div className={`${panel} p-4`}>
              <h3 className="text-lg font-extrabold">Fuel &amp; Charge log — all vehicles</h3>
              <p className="mt-1 text-sm text-[color:var(--gx-muted)]">
                {agg.fuelEntries} fill-ups · {agg.chargeSessions} charge sessions. Footer sums the rows shown.
              </p>
              {board.fuel.slice(0, 30).map((f: any) => (
                <p key={f.id} className="mt-2 flex flex-wrap items-center gap-2 border-b border-[color:var(--gx-bg)] pb-1.5 text-sm">
                  <strong>{f.date}</strong>
                  <span>{f.vehicleName} · {f.kind === 'charge' ? 'Charge' : 'Fill-up'}{f.station ? ` · ${f.station}` : ''}</span>
                  <span className="text-[color:var(--gx-muted)]">
                    {fmt(f.odometer)} · {f.kind === 'charge' ? `${fmt(f.volume)} kWh` : `${fmt(f.volume)} vol`}
                    {f.fullTank === false && f.kind === 'fill' ? ' · partial' : ''}
                    {f.outOfOrder ? ' · ⚠ out-of-order reading' : ''}
                  </span>
                  <strong className="ml-auto">{money(f.totalCost)}</strong>
                  <ConfirmButton disabled={busy} className={btnLink} question={`Delete this fill-up record?`}
                    onConfirm={() => act(() => runRaw('fuel-delete', { id: f.id }))
                      .then((r) => r && setNotice('Entry deleted with its Money mirror.'))}>
                    Delete
                  </ConfirmButton>
                </p>
              ))}
              {board.fuel.length === 0 && <p className="mt-2 text-sm text-[color:var(--gx-muted)]">No entries yet. The first fill-up starts the economy record; it takes two full tanks to derive economy.</p>}
              <p className="mt-3 border-t border-[color:var(--gx-line)] pt-2 text-sm">
                Shown rows sum: {fmt(board.fuel.slice(0, 30).filter((f: any) => f.kind === 'fill').reduce((a: number, f: any) => a + f.volume, 0))} fuel volume ·{' '}
                {fmt(board.fuel.slice(0, 30).filter((f: any) => f.kind === 'charge').reduce((a: number, f: any) => a + f.volume, 0))} kWh ·{' '}
                {money(board.fuel.slice(0, 30).reduce((a: number, f: any) => a + f.totalCost, 0))}
              </p>
              {selected?.economy && (
                <p className="mt-2 rounded bg-[color:var(--gx-wash)] px-3 py-2 text-sm">
                  {selected.name} economy: <strong>{selected.economy.value} {selected.economy.unit}</strong>
                  <span className="block text-xs text-[color:var(--gx-muted)]">{selected.economy.basis}</span>
                </p>
              )}
            </div>
          </section>
        )}

        {room === 'service' && (
          <section aria-label="Service" className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className="space-y-4">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                if (!selected) return;
                act(() => runRaw('service-log', {
                  vehicleId: selected.id, serviceType: serviceForm.serviceType, date: serviceForm.date,
                  odometer: serviceForm.odometer ? Number(serviceForm.odometer) : undefined,
                  cost: serviceForm.cost ? Number(serviceForm.cost) : 0,
                  shop: serviceForm.shop || undefined, notes: serviceForm.notes || undefined,
                })).then((r) => {
                  if (r) {
                    setNotice(`Service recorded for ${selected.name}: ${serviceForm.serviceType}. A new sticker prints from this record — check Garage.`);
                    setServiceForm({ serviceType: '', date: todayLocal(), odometer: '', cost: '', shop: '', notes: '' });
                  }
                });
              }}>
                <h2 className="text-xl font-extrabold">Record a service</h2>
                {needVehicle}
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {vehicleSelect('service-vehicle')}
                  <span>
                    <label className={labelCls} htmlFor="svc-type">Service</label>
                    <input id="svc-type" required className={inputCls} value={serviceForm.serviceType}
                      onChange={(e) => setServiceForm({ ...serviceForm, serviceType: e.target.value })} placeholder="e.g. Oil Change" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="svc-date">Date done</label>
                    <input id="svc-date" type="date" className={inputCls} value={serviceForm.date}
                      onChange={(e) => setServiceForm({ ...serviceForm, date: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="svc-odo">Odometer ({selected?.odometerUnit || 'mi'})</label>
                    <input id="svc-odo" type="number" min="0" step="any" className={inputCls} value={serviceForm.odometer}
                      onChange={(e) => setServiceForm({ ...serviceForm, odometer: e.target.value })} placeholder={selected ? `derived ${fmt(selected.odometerDerived)}` : ''} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="svc-cost">Cost ({currency || 'your currency'})</label>
                    <input id="svc-cost" type="number" min="0" step="any" className={inputCls} value={serviceForm.cost}
                      onChange={(e) => setServiceForm({ ...serviceForm, cost: e.target.value })} placeholder="optional" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="svc-shop">Shop</label>
                    <input id="svc-shop" className={inputCls} value={serviceForm.shop}
                      onChange={(e) => setServiceForm({ ...serviceForm, shop: e.target.value })} placeholder="who did it" />
                  </span>
                </div>
                <label className={`${labelCls} mt-3`} htmlFor="svc-notes">Notes</label>
                <input id="svc-notes" className={inputCls} value={serviceForm.notes}
                  onChange={(e) => setServiceForm({ ...serviceForm, notes: e.target.value })} placeholder="parts, oil grade, what was found…" />
                <button type="submit" disabled={busy || !selected} className={`${btnMain} mt-4`} style={{ backgroundColor: BLUE }}>
                  Record service — print sticker
                </button>
                <p className="mt-2 text-xs text-[color:var(--gx-muted)]">Cost over zero mirrors into Money as maintenance, labelled by source.</p>
              </form>

              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Schedule &amp; reminders</h3>
                <p className="mt-1 text-sm text-[color:var(--gx-muted)]">
                  {agg.overdue} overdue · {agg.dueSoon} due soon — derived from interval + last-done record against derived odometer and today.
                </p>
                {board.schedule.map((x: any) => (
                  <div key={x.id} className="mt-2 border-b border-[color:var(--gx-bg)] pb-2 text-sm">
                    <p className="flex flex-wrap items-center gap-2">
                      <strong>{x.serviceType}</strong> <span className="text-[color:var(--gx-muted)]">{x.vehicleName}</span>
                      {statusChip(x.status)}
                      <span className="ml-auto flex gap-2">
                        <button type="button" disabled={busy} className={btnLink}
                          onClick={() => {
                            const date = reminderDate || x.dueDate || todayLocal();
                            act(() => runRaw('glove-calendar', { title: `${x.serviceType} — ${x.vehicleName}`, date }), false);
                          }}>
                          Calendar reminder
                        </button>
                        <ConfirmButton disabled={busy} className={btnLink} question={`Delete this schedule item?`}
                          onConfirm={() => act(() => runRaw('schedule-delete', { id: x.id }))
                            .then((r) => r && setNotice(`Schedule removed: ${x.serviceType}. Service history stays.`))}>
                          Remove
                        </ConfirmButton>
                      </span>
                    </p>
                    <p className="mt-0.5 text-xs text-[color:var(--gx-muted)]">
                      Every {x.intervalMiles ? `${fmt(x.intervalMiles)} distance` : ''}{x.intervalMiles && x.intervalMonths ? ' or ' : ''}{x.intervalMonths ? `${x.intervalMonths} months` : ''}
                      {x.dueAtOdometer !== null ? ` · due at ${fmt(x.dueAtOdometer)} (${fmt(x.milesRemaining)} remaining)` : ''}
                      {x.dueDate ? ` · due ${x.dueDate} (${x.daysRemaining} days)` : ''}
                    </p>
                    <p className="text-[11px] text-[color:var(--gx-muted)]">{x.basis}</p>
                  </div>
                ))}
                {board.schedule.length === 0 && <p className="mt-2 text-sm text-[color:var(--gx-muted)]">No schedule yet. Add an interval and due is derived from the last matching service record.</p>}
                <label className={`${labelCls} mt-3`} htmlFor="reminder-date">Reminder date override</label>
                <input id="reminder-date" type="date" className={inputCls} value={reminderDate}
                  onChange={(e) => setReminderDate(e.target.value)} />
                <form className="mt-3 grid gap-2 sm:grid-cols-[1fr_120px_120px_auto]" onSubmit={(e) => {
                  e.preventDefault();
                  if (!selected) return;
                  act(() => runRaw('schedule-create', {
                    vehicleId: selected.id, serviceType: scheduleForm.serviceType,
                    intervalMiles: scheduleForm.intervalMiles ? Number(scheduleForm.intervalMiles) : undefined,
                    intervalMonths: scheduleForm.intervalMonths ? Number(scheduleForm.intervalMonths) : undefined,
                  })).then((r) => {
                    if (r) {
                      setNotice(`Schedule added for ${selected.name}: ${scheduleForm.serviceType}. Due derives from the last matching service record.`);
                      setScheduleForm({ serviceType: '', intervalMiles: '', intervalMonths: '' });
                    }
                  });
                }}>
                  <input aria-label="Scheduled service" required className={inputCls} value={scheduleForm.serviceType}
                    onChange={(e) => setScheduleForm({ ...scheduleForm, serviceType: e.target.value })} placeholder="e.g. Oil Change" />
                  <input aria-label="Interval distance" type="number" min="0" className={inputCls} value={scheduleForm.intervalMiles}
                    onChange={(e) => setScheduleForm({ ...scheduleForm, intervalMiles: e.target.value })} placeholder="every miles" />
                  <input aria-label="Interval months" type="number" min="0" className={inputCls} value={scheduleForm.intervalMonths}
                    onChange={(e) => setScheduleForm({ ...scheduleForm, intervalMonths: e.target.value })} placeholder="or months" />
                  <button type="submit" disabled={busy || !selected} className={btnQuiet}>Add schedule</button>
                </form>
              </div>
            </div>

            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Service timeline — recorded services</h3>
                {board.service.slice(0, 30).map((x: any) => (
                  <p key={x.id} className="mt-2 flex flex-wrap items-center gap-2 border-b border-[color:var(--gx-bg)] pb-1.5 text-sm">
                    <strong>{x.date}</strong>
                    <span>{x.vehicleName} · {x.serviceType}</span>
                    <span className="text-[color:var(--gx-muted)]">{fmt(x.odometer)}{x.shop ? ` · ${x.shop}` : ''}{x.cost ? ` · ${money(x.cost)}` : ''}</span>
                    {x.outOfOrder && <span className={chip} style={{ borderColor: '#9a6a1c', color: '#7a5410' }}>⚠ out-of-order reading</span>}
                    <ConfirmButton disabled={busy} className={`${btnLink} ml-auto`} question={`Delete this service record?`}
                      onConfirm={() => act(() => runRaw('service-delete', { id: x.id }))
                        .then((r) => r && setNotice('Service record deleted with its Money mirror. Sticker re-derives from the latest remaining service.'))}>
                      Delete
                    </ConfirmButton>
                  </p>
                ))}
                {board.service.length === 0 && <p className="mt-2 text-sm text-[color:var(--gx-muted)]">No services recorded. Nothing prints, nothing is due — the record starts when you log one.</p>}
                {agg.outOfOrderReadings > 0 && (
                  <p className="mt-2 rounded bg-[#fdf3d7] px-3 py-2 text-sm">
                    {agg.outOfOrderReadings} reading{agg.outOfOrderReadings === 1 ? '' : 's'} sit below an earlier record in date order.
                    They are flagged, not reordered — check for a typo before relying on due maths.
                  </p>
                )}
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Typical intervals — reference only</h3>
                <p className="mt-1 text-sm text-[color:var(--gx-muted)]">
                  Generic OEM-style intervals from the built-in reference, against {selected ? `${selected.name}'s derived odometer` : 'the selected vehicle'}.
                  Your owner's manual wins; these do not create schedule records, and no due state is claimed here because last-done is not part of the reference.
                </p>
                <button type="button" disabled={busy || !selected} className={`${btnQuiet} mt-2`}
                  onClick={() => selected && act(() => runRaw('maintenanceSchedule', { mileage: selected.odometerDerived }), false)
                    .then((r) => r && setReference(r.data))}>
                  Show reference intervals
                </button>
                {reference?.services?.map((s: any) => (
                  <p key={s.service} className="mt-1.5 flex flex-wrap justify-between gap-2 border-b border-[color:var(--gx-bg)] pb-1 text-sm">
                    <span>{s.service} <span className="text-xs text-[color:var(--gx-muted)]">every {fmt(s.intervalMiles)} / {s.intervalMonths} mo</span></span>
                    <span className="text-xs text-[color:var(--gx-muted)]">{s.notes}</span>
                  </p>
                ))}
                {reference?.notes && <p className="mt-2 text-xs text-[color:var(--gx-muted)]">{reference.notes}</p>}
              </div>
            </div>
          </section>
        )}

        {room === 'paperwork' && (
          <section aria-label="Paperwork" className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className={`${panel} p-4`}>
              <h2 className="text-xl font-extrabold">Paperwork sleeve</h2>
              <p className="mt-1 text-sm text-[color:var(--gx-muted)]">
                {agg.paperworkExpired} expired · {agg.paperworkDueSoon} due within 30 days. Days left from the expiry you stated — Concord does not verify cover.
              </p>
              {board.paperwork.map((p: any) => (
                <div key={p.id} className="mt-2 border-b border-[color:var(--gx-bg)] pb-2 text-sm">
                  <p className="flex flex-wrap items-center gap-2">
                    <strong className="capitalize">{p.kind.replace('_', ' ')}</strong>
                    <span>{p.title}</span>
                    <span className="text-[color:var(--gx-muted)]">{p.vehicleName}</span>
                    {statusChip(p.status)}
                    <span className="ml-auto flex gap-2">
                      {p.expiryDate && (
                        <button type="button" disabled={busy} className={btnLink}
                          onClick={() => act(() => runRaw('glove-calendar', { title: `${p.title} expires — ${p.vehicleName}`, date: p.expiryDate }), false)}>
                          Calendar reminder
                        </button>
                      )}
                      <ConfirmButton disabled={busy} className={btnLink} question={`Remove ${p.title}?`}
                        onConfirm={() => act(() => runRaw(p.source === 'renewal' ? 'renewals-delete' : 'documents-delete', { id: p.id }))
                          .then((r) => r && setNotice(`Paperwork record removed: ${p.title}.`))}>
                        Remove
                      </ConfirmButton>
                    </span>
                  </p>
                  <p className="mt-0.5 text-xs text-[color:var(--gx-muted)]">
                    {p.provider ? `${p.provider} · ` : ''}{p.policyMasked ? `policy ${p.policyMasked} · ` : ''}
                    {p.expiryDate ? `expires ${p.expiryDate} · ${daysWords(p)}` : 'no expiry stated'}
                    {p.premium ? ` · premium ${money(p.premium)}` : ''}{p.autoRenew ? ' · auto-renew stated' : ''}
                    {p.fileUrl ? <> · <a className="underline" href={p.fileUrl} target="_blank" rel="noreferrer">file link</a></> : ''}
                  </p>
                </div>
              ))}
              {board.paperwork.length === 0 && <p className="mt-2 text-sm text-[color:var(--gx-muted)]">Sleeve is empty. Add insurance, registration or a warranty with its stated expiry.</p>}
              <h3 className="mt-5 font-extrabold">Attachments</h3>
              <p className="mt-1 text-xs text-[color:var(--gx-muted)]">Receipt/document links you supply — Concord stores the link, not the file, and does not verify contents.</p>
              {board.attachments.slice(0, 10).map((a: any) => (
                <p key={a.id} className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
                  <span className={chip}>{a.kind}</span>
                  <a className="underline" href={a.url} target="_blank" rel="noreferrer">{a.caption || a.url}</a>
                  <span className="text-xs text-[color:var(--gx-muted)]">{a.vehicleName} · {a.date}</span>
                  <ConfirmButton disabled={busy} className={`${btnLink} ml-auto`} question={`Remove this attachment?`}
                    onConfirm={() => act(() => runRaw('attachments-delete', { id: a.id }))
                      .then((r) => r && setNotice('Attachment link removed.'))}>
                    Remove
                  </ConfirmButton>
                </p>
              ))}
              <form className="mt-3 grid gap-2 sm:grid-cols-[130px_1fr_1fr_auto]" onSubmit={(e) => {
                e.preventDefault();
                if (!selected) return;
                act(() => runRaw('attachments-add', {
                  vehicleId: selected.id, kind: attachForm.kind, url: attachForm.url, caption: attachForm.caption || undefined,
                })).then((r) => { if (r) { setNotice(`Attachment linked for ${selected.name}. Link only — contents not verified.`); setAttachForm({ kind: 'receipt', url: '', caption: '' }); } });
              }}>
                <select aria-label="Attachment kind" className={`${inputCls} min-h-11 capitalize`} value={attachForm.kind}
                  onChange={(e) => setAttachForm({ ...attachForm, kind: e.target.value })}>
                  {['receipt', 'odometer', 'damage', 'document', 'other'].map((k) => <option key={k} value={k}>{k}</option>)}
                </select>
                <input aria-label="Attachment URL" required className={inputCls} value={attachForm.url}
                  onChange={(e) => setAttachForm({ ...attachForm, url: e.target.value })} placeholder="https://…" />
                <input aria-label="Attachment caption" className={inputCls} value={attachForm.caption}
                  onChange={(e) => setAttachForm({ ...attachForm, caption: e.target.value })} placeholder="caption" />
                <button type="submit" disabled={busy || !selected} className={btnQuiet}>Link file</button>
              </form>
            </div>
            <div className="space-y-4">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                if (!selected) return;
                act(() => runRaw('documents-create', {
                  vehicleId: selected.id, kind: docForm.kind, title: docForm.title || undefined,
                  provider: docForm.provider || undefined, policyNumber: docForm.policyNumber || undefined,
                  expiryDate: docForm.expiryDate || undefined,
                })).then((r) => {
                  if (r) {
                    setNotice(`In the sleeve for ${selected.name}: ${docForm.title || docForm.kind}. Expiry is as you stated it — cover is not verified.`);
                    setDocForm({ kind: 'insurance', title: '', provider: '', policyNumber: '', expiryDate: '' });
                  }
                });
              }}>
                <h3 className="text-lg font-extrabold">Add document</h3>
                {needVehicle}
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {vehicleSelect('doc-vehicle')}
                  <span>
                    <label className={labelCls} htmlFor="doc-kind">Kind</label>
                    <select id="doc-kind" aria-label="Document kind" className={`${inputCls} min-h-11 capitalize`} value={docForm.kind}
                      onChange={(e) => setDocForm({ ...docForm, kind: e.target.value })}>
                      {['insurance', 'registration', 'inspection', 'warranty', 'title', 'other'].map((k) => <option key={k} value={k}>{k}</option>)}
                    </select>
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="doc-title">Title</label>
                    <input id="doc-title" className={inputCls} value={docForm.title}
                      onChange={(e) => setDocForm({ ...docForm, title: e.target.value })} placeholder="e.g. Insurance card" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="doc-provider">Provider</label>
                    <input id="doc-provider" className={inputCls} value={docForm.provider}
                      onChange={(e) => setDocForm({ ...docForm, provider: e.target.value })} placeholder="optional" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="doc-policy">Policy number</label>
                    <input id="doc-policy" className={inputCls} value={docForm.policyNumber}
                      onChange={(e) => setDocForm({ ...docForm, policyNumber: e.target.value })} placeholder="masked on board" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="doc-expiry">Expiry date</label>
                    <input id="doc-expiry" type="date" className={inputCls} value={docForm.expiryDate}
                      onChange={(e) => setDocForm({ ...docForm, expiryDate: e.target.value })} />
                  </span>
                </div>
                <button type="submit" disabled={busy || !selected} className={`${btnMain} mt-4`} style={{ backgroundColor: BLUE }}>Put in sleeve</button>
              </form>
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                if (!selected) return;
                act(() => runRaw('renewals-create', {
                  vehicleId: selected.id, kind: renewalForm.kind, title: renewalForm.title,
                  provider: renewalForm.provider || undefined, renewalDate: renewalForm.renewalDate,
                  premium: renewalForm.premium ? Number(renewalForm.premium) : undefined,
                })).then((r) => {
                  if (r) {
                    setNotice(`Renewal tracked for ${selected.name}: ${renewalForm.title} on ${renewalForm.renewalDate}. Nothing renews itself here.`);
                    setRenewalForm({ kind: 'warranty', title: '', provider: '', renewalDate: '', premium: '' });
                  }
                });
              }}>
                <h3 className="text-lg font-extrabold">Track a renewal</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <span>
                    <label className={labelCls} htmlFor="ren-kind">Kind</label>
                    <select id="ren-kind" aria-label="Renewal kind" className={`${inputCls} min-h-11 capitalize`} value={renewalForm.kind}
                      onChange={(e) => setRenewalForm({ ...renewalForm, kind: e.target.value })}>
                      {['warranty', 'insurance', 'registration', 'inspection', 'lease', 'extended_warranty', 'roadside', 'other'].map((k) => <option key={k} value={k}>{k.replace('_', ' ')}</option>)}
                    </select>
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="ren-title">Title</label>
                    <input id="ren-title" required className={inputCls} value={renewalForm.title}
                      onChange={(e) => setRenewalForm({ ...renewalForm, title: e.target.value })} placeholder="e.g. Powertrain warranty" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="ren-date">Renewal date</label>
                    <input id="ren-date" required type="date" className={inputCls} value={renewalForm.renewalDate}
                      onChange={(e) => setRenewalForm({ ...renewalForm, renewalDate: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="ren-premium">Premium ({currency || 'your currency'})</label>
                    <input id="ren-premium" type="number" min="0" step="any" className={inputCls} value={renewalForm.premium}
                      onChange={(e) => setRenewalForm({ ...renewalForm, premium: e.target.value })} placeholder="optional record" />
                  </span>
                </div>
                <button type="submit" disabled={busy || !selected} className={`${btnQuiet} mt-4`}>Track renewal</button>
              </form>
            </div>
          </section>
        )}

        {room === 'money' && (
          <section aria-label="Money" className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <span className="flex items-baseline justify-between">
                  <h2 className="text-xl font-extrabold">Money this year — {board.money.year}</h2>
                  <span className={chip}>your own record</span>
                </span>
                {Object.entries(board.money.byCategoryYear).sort((a: any, b: any) => b[1] - a[1]).map(([cat, amt]: any) => (
                  <div key={cat} className="mt-2">
                    <p className="flex justify-between text-sm capitalize"><span>{cat}</span><strong>{money(amt)}</strong></p>
                    <span className="mt-1 block h-2 overflow-hidden rounded bg-[color:var(--gx-bg)]">
                      <span className="block h-full" style={{
                        width: `${board.money.totalYear > 0 ? Math.min(100, (amt / board.money.totalYear) * 100) : 0}%`,
                        backgroundColor: BLUE,
                      }} />
                    </span>
                  </div>
                ))}
                {Object.keys(board.money.byCategoryYear).length === 0 && (
                  <p className="mt-2 text-sm text-[color:var(--gx-muted)]">No money recorded this year. Fuel and service logs mirror here automatically, labelled by source.</p>
                )}
                <p className="mt-3 flex justify-between border-t border-[color:var(--gx-line)] pt-2">
                  <strong>Total recorded {board.money.year}</strong><strong>{money(board.money.totalYear)}</strong>
                </p>
                <p className="mt-1 text-xs text-[color:var(--gx-muted)]">
                  Categories sum to the total. All-time recorded {money(board.money.totalAll)}.
                  No prices from elsewhere; nothing is bought or paid here.
                </p>
              </div>
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                if (!selected) return;
                act(() => runRaw('expenses-log', {
                  vehicleId: selected.id, category: expenseForm.category,
                  amount: Number(expenseForm.amount), date: expenseForm.date,
                  note: expenseForm.note || undefined,
                })).then((r) => {
                  if (r) {
                    setNotice(`Expense recorded for ${selected.name}: ${expenseForm.category} ${money(Number(expenseForm.amount))}. Record only — nothing was paid here.`);
                    setExpenseForm({ ...expenseForm, amount: '', note: '' });
                  }
                });
              }}>
                <h3 className="text-lg font-extrabold">Record an expense</h3>
                {needVehicle}
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {vehicleSelect('exp-vehicle')}
                  <span>
                    <label className={labelCls} htmlFor="exp-category">Category</label>
                    <select id="exp-category" aria-label="Expense category" className={`${inputCls} min-h-11 capitalize`} value={expenseForm.category}
                      onChange={(e) => setExpenseForm({ ...expenseForm, category: e.target.value })}>
                      {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="exp-amount">Amount ({currency || 'your currency'})</label>
                    <input id="exp-amount" required type="number" min="0" step="any" className={inputCls} value={expenseForm.amount}
                      onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="exp-date">Date</label>
                    <input id="exp-date" type="date" className={inputCls} value={expenseForm.date}
                      onChange={(e) => setExpenseForm({ ...expenseForm, date: e.target.value })} />
                  </span>
                </div>
                <label className={`${labelCls} mt-3`} htmlFor="exp-note">Note</label>
                <input id="exp-note" className={inputCls} value={expenseForm.note}
                  onChange={(e) => setExpenseForm({ ...expenseForm, note: e.target.value })} placeholder="what it was for" />
                <button type="submit" disabled={busy || !selected} className={`${btnMain} mt-4`} style={{ backgroundColor: BLUE }}>Record expense</button>
              </form>
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Compare vehicles — from records</h3>
                {vehicles.map((v) => (
                  <p key={v.id} className="mt-2 flex flex-wrap justify-between gap-2 border-b border-[color:var(--gx-bg)] pb-1.5 text-sm">
                    <strong>{v.name}</strong>
                    <span>{fmt(v.odometerDerived)} {v.odometerUnit} · {board.money.year} {money(v.expensesYear)}
                      {v.economy ? ` · ${v.economy.value} ${v.economy.unit}` : ' · economy not derivable yet'}</span>
                  </p>
                ))}
                {vehicles.length === 0 && <p className="mt-2 text-sm text-[color:var(--gx-muted)]">No vehicles yet.</p>}
                <p className="mt-2 text-[11px] text-[color:var(--gx-muted)]">No winner is declared — different vehicles, different records. Economy bases are stated in Fuel &amp; Charge.</p>
              </div>
            </div>
            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Expense records</h3>
                {board.money.expenses.slice(0, 30).map((e: any) => (
                  <p key={e.id} className="mt-2 flex flex-wrap items-center gap-2 border-b border-[color:var(--gx-bg)] pb-1.5 text-sm">
                    <strong>{e.date}</strong>
                    <span className="capitalize">{e.category}</span>
                    <span className="text-[color:var(--gx-muted)]">{e.vehicleName}{e.note ? ` · ${e.note}` : ''}</span>
                    <span className={chip}>{e.source}</span>
                    <strong className="ml-auto">{money(e.amount)}</strong>
                    {e.source === 'manual' && (
                      <ConfirmButton disabled={busy} className={btnLink} question={`Delete this expense record?`}
                        onConfirm={() => act(() => runRaw('expenses-delete', { id: e.id }))
                          .then((r) => r && setNotice('Expense record deleted.'))}>
                        Delete
                      </ConfirmButton>
                    )}
                  </p>
                ))}
                {board.money.expenses.length === 0 && <p className="mt-2 text-sm text-[color:var(--gx-muted)]">No expenses recorded.</p>}
                <p className="mt-2 text-[11px] text-[color:var(--gx-muted)]">Fuel/service mirrors delete with their source entry, so totals never double-count.</p>
              </div>
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                if (!selected) return;
                act(() => runRaw('cost-of-ownership', {
                  vehicleId: selected.id,
                  purchasePrice: tcoForm.purchasePrice ? Number(tcoForm.purchasePrice) : 0,
                  salvageValue: tcoForm.salvageValue ? Number(tcoForm.salvageValue) : 0,
                }), false).then((r) => r && setTco(r.data));
              }}>
                <h3 className="text-lg font-extrabold">Cost of ownership — your numbers</h3>
                <p className="mt-1 text-sm text-[color:var(--gx-muted)]">
                  Operating cost from expense records, plus depreciation only from purchase/current values you state.
                  Months counted from when the vehicle was added to Concord, not from when you bought it.
                </p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <span>
                    <label className={labelCls} htmlFor="tco-purchase">Purchase price you paid</label>
                    <input id="tco-purchase" type="number" min="0" step="any" className={inputCls} value={tcoForm.purchasePrice}
                      onChange={(e) => setTcoForm({ ...tcoForm, purchasePrice: e.target.value })} placeholder="optional" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="tco-salvage">Current value you state</label>
                    <input id="tco-salvage" type="number" min="0" step="any" className={inputCls} value={tcoForm.salvageValue}
                      onChange={(e) => setTcoForm({ ...tcoForm, salvageValue: e.target.value })} placeholder="optional" />
                  </span>
                </div>
                <button type="submit" disabled={busy || !selected} className={`${btnQuiet} mt-3`}>Compute from records</button>
                {tco && (
                  <div className="mt-3 rounded bg-[color:var(--gx-wash)] px-3 py-2 text-sm">
                    <p>{tco.vehicleName}: operating {money(tco.operatingCost)} + depreciation {money(tco.depreciation)} = <strong>{money(tco.totalCostOfOwnership)}</strong></p>
                    <p className="mt-1 text-xs text-[color:var(--gx-muted)]">
                      {tco.milesTracked > 0
                        ? `${fmt(tco.milesTracked)} tracked distance between logged readings · ${money(tco.costPerMile)} per unit all-in · ${money(tco.operatingCostPerMile)} operating`
                        : 'Cost per distance needs a second logged reading.'}
                      {' '}· {money(tco.costPerMonth)}/month over {tco.ownedMonths} month(s) since added to Concord.
                      {tco.note ? ` ${tco.note}` : ''}
                    </p>
                  </div>
                )}
              </form>
            </div>
          </section>
        )}

        {room === 'light' && (
          <section aria-label="Light on" className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className="space-y-4">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act(() => runRaw('diagnosticLookup', { code: dtcCode }), false)
                  .then((r) => r && setDtc(r.data));
              }}>
                <h2 className="text-xl font-extrabold">Light on — code lookup</h2>
                <p className="mt-1 text-sm text-[color:var(--gx-muted)]">
                  Plain words and likely causes from the built-in SAE J2012 reference.
                  This panel is not a diagnosis, and any cost range is a reference range, not a quote.
                  A flashing light, overheating, oil-pressure or brake warning means stop and get help — do not drive on a lookup.
                </p>
                <div className="mt-3 flex gap-2">
                  <input aria-label="Diagnostic trouble code" required className={`${inputCls} font-mono uppercase`} value={dtcCode}
                    onChange={(e) => setDtcCode(e.target.value.toUpperCase())} placeholder="e.g. P0300" maxLength={5} />
                  <button type="submit" disabled={busy} className={`${btnMain} shrink-0`} style={{ backgroundColor: BLUE }}>Look up code</button>
                </div>
                {dtc && (
                  <div className="mt-3 rounded bg-[color:var(--gx-wash)] px-3 py-3 text-sm">
                    <p className="flex flex-wrap items-center gap-2">
                      <strong className="font-mono">{dtc.code}</strong>
                      <span className={chip}>{dtc.system}</span>
                      <span className={chip}>{dtc.severity}</span>
                      <span className="text-xs text-[color:var(--gx-muted)]">source: {dtc.source === 'sae-j2012' ? 'built-in SAE J2012 reference' : 'generic SAE interpretation — code not in reference'}</span>
                    </p>
                    <p className="mt-2 font-medium">{dtc.description}</p>
                    {dtc.commonCauses?.length > 0 && (
                      <>
                        <p className="mt-2 font-bold">Likely causes</p>
                        <ul className="list-disc pl-5">
                          {dtc.commonCauses.map((c: string) => <li key={c}>{c}</li>)}
                        </ul>
                      </>
                    )}
                    <p className="mt-2"><strong>Reference guidance:</strong> {dtc.repairGuidance}</p>
                    <p className="mt-1"><strong>Urgency (reference):</strong> {dtc.urgency}</p>
                    {dtc.estimatedCost && (
                      <p className="mt-1 text-[color:var(--gx-muted)]">Reference cost range: {costWords(dtc.estimatedCost)} — not a quote; a shop diagnosis decides.</p>
                    )}
                  </div>
                )}
              </form>

              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">OBD readings — dongle-reported</h3>
                <p className="mt-1 text-sm text-[color:var(--gx-muted)]">
                  {board.obd.count} readings on record. Values are what a dongle reported at their timestamp — not live telemetry.
                  Paste decoded readings as JSON: [{`{"metric":"rpm","value":850,"unit":"rpm"}`}]
                </p>
                {selected && board.obd.latestByVehicle[selected.id] && (
                  <div className="mt-2">
                    <p className="text-sm font-bold">Latest per metric — {selected.name}</p>
                    {Object.entries(board.obd.latestByVehicle[selected.id]).map(([metric, r]: any) => (
                      <p key={metric} className="mt-1 flex justify-between border-b border-[color:var(--gx-bg)] pb-1 text-sm">
                        <span className="font-mono">{metric}</span>
                        <span>{r.value} {r.unit} <span className="text-xs text-[color:var(--gx-muted)]">· {r.timestamp} · {r.dongle}</span></span>
                      </p>
                    ))}
                  </div>
                )}
                <label className={`${labelCls} mt-3`} htmlFor="obd-json">Readings JSON</label>
                <textarea id="obd-json" className={`${inputCls} font-mono`} rows={3} value={obdText}
                  onChange={(e) => setObdText(e.target.value)} placeholder='[{"metric":"coolantTemp","value":91,"unit":"°C"}]' />
                <button type="button" disabled={busy || !selected} className={`${btnQuiet} mt-2`}
                  onClick={() => {
                    if (!selected) return;
                    let readings: any;
                    try { readings = JSON.parse(obdText); } catch { setError('Readings must be a JSON array of {metric, value}.'); return; }
                    act(() => runRaw('obd-import', { vehicleId: selected.id, readings }))
                      .then((r) => { if (r) { setNotice(`OBD readings stored for ${selected.name}: ${r.data.imported}. Timestamped records, not a live link.`); setObdText(''); } });
                  }}>
                  Store readings for {selected?.name || 'vehicle'}
                </button>
              </div>

              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act(() => runRaw('repairEstimate', {
                  repairs: [{
                    name: estimateForm.name, partsCost: Number(estimateForm.partsCost) || 0,
                    laborHours: Number(estimateForm.laborHours) || 0,
                    laborRate: estimateForm.laborRate ? Number(estimateForm.laborRate) : undefined,
                  }],
                }), false).then((r) => r && setEstimate(r.data));
              }}>
                <h3 className="text-lg font-extrabold">Repair estimate — your numbers</h3>
                <p className="mt-1 text-sm text-[color:var(--gx-muted)]">Arithmetic on parts and labour you state. Not a quote, not a shop price.</p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <span>
                    <label className={labelCls} htmlFor="est-name">Repair</label>
                    <input id="est-name" required className={inputCls} value={estimateForm.name}
                      onChange={(e) => setEstimateForm({ ...estimateForm, name: e.target.value })} placeholder="e.g. Front pads" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="est-parts">Parts cost</label>
                    <input id="est-parts" type="number" min="0" step="any" className={inputCls} value={estimateForm.partsCost}
                      onChange={(e) => setEstimateForm({ ...estimateForm, partsCost: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="est-hours">Labour hours</label>
                    <input id="est-hours" type="number" min="0" step="any" className={inputCls} value={estimateForm.laborHours}
                      onChange={(e) => setEstimateForm({ ...estimateForm, laborHours: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="est-rate">Labour rate / hour</label>
                    <input id="est-rate" type="number" min="0" step="any" className={inputCls} value={estimateForm.laborRate}
                      onChange={(e) => setEstimateForm({ ...estimateForm, laborRate: e.target.value })} placeholder="your stated rate" />
                  </span>
                </div>
                <button type="submit" disabled={busy} className={`${btnQuiet} mt-3`}>Add it up</button>
                {estimate && (
                  <p className="mt-3 rounded bg-[color:var(--gx-wash)] px-3 py-2 text-sm">
                    Parts {money(estimate.subtotalParts)} + labour {money(estimate.subtotalLabor)} = <strong>{money(estimate.grandTotal ?? estimate.total ?? (estimate.subtotalParts + estimate.subtotalLabor))}</strong>
                    <span className="block text-xs text-[color:var(--gx-muted)]">Your stated numbers only — a shop quote will differ.</span>
                  </p>
                )}
              </form>
            </div>

            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Shops — your list</h3>
                <p className="mt-1 text-sm text-[color:var(--gx-muted)]">Shops you record. Address search uses OpenStreetMap Nominatim; no booking or payment happens here.</p>
                {board.shops.map((sh: any) => (
                  <p key={sh.id} className="mt-2 flex flex-wrap items-center gap-2 border-b border-[color:var(--gx-bg)] pb-1.5 text-sm">
                    <strong>{sh.name}</strong>
                    <span className="text-[color:var(--gx-muted)]">{sh.address}{sh.phone ? ` · ${sh.phone}` : ''}{sh.laborRate ? ` · labour ${money(sh.laborRate)}/hr stated` : ''}</span>
                    <ConfirmButton disabled={busy} className={`${btnLink} ml-auto`} question={`Delete ${sh.name}?`}
                      onConfirm={() => act(() => runRaw('shops-delete', { id: sh.id }))
                        .then((r) => r && setNotice(`Shop removed: ${sh.name}. Appointments keep their record, unlinked.`))}>
                      Remove
                    </ConfirmButton>
                  </p>
                ))}
                {board.shops.length === 0 && <p className="mt-2 text-sm text-[color:var(--gx-muted)]">No shops recorded yet.</p>}
                <form className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => {
                  e.preventDefault();
                  act(() => runRaw('shops-geocode', { query: geoQuery }), false)
                    .then((r) => { if (r) { if (r.data.geocoderUnavailable) { setGeoMatches(null); setError('OpenStreetMap address search is unavailable right now — no matches were returned. You can still type the shop address yourself.'); } else setGeoMatches(r.data.matches || []); } });
                }}>
                  <input aria-label="Address search" required className={inputCls} value={geoQuery}
                    onChange={(e) => setGeoQuery(e.target.value)} placeholder="Search an address or place" />
                  <span className="self-center text-xs text-[color:var(--gx-muted)]">source: OpenStreetMap Nominatim</span>
                  <button type="submit" disabled={busy} className={btnQuiet}>Search address</button>
                </form>
                {geoMatches !== null && (
                  <div className="mt-2">
                    {geoMatches.length === 0 && <p className="text-sm text-[color:var(--gx-muted)]">No matches from OpenStreetMap for that search.</p>}
                    {geoMatches.map((m: any, i: number) => (
                      <button key={i} type="button" className="mt-1 block w-full rounded border border-[color:var(--gx-line)] px-2.5 py-1.5 text-left text-sm hover:bg-[color:var(--gx-hover)]"
                        onClick={() => { setShopForm({ ...shopForm, address: m.displayName }); setNotice('Address filled from OpenStreetMap match. Check it before saving the shop.'); }}>
                        {m.displayName} <span className="text-xs text-[color:var(--gx-muted)]">({m.lat}, {m.lon})</span>
                      </button>
                    ))}
                  </div>
                )}
                <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => {
                  e.preventDefault();
                  act(() => runRaw('shops-create', {
                    name: shopForm.name, address: shopForm.address || undefined, phone: shopForm.phone || undefined,
                  })).then((r) => { if (r) { setNotice(`Shop recorded: ${shopForm.name}. Nothing was booked.`); setShopForm({ name: '', address: '', phone: '' }); } });
                }}>
                  <input aria-label="Shop name" required className={inputCls} value={shopForm.name}
                    onChange={(e) => setShopForm({ ...shopForm, name: e.target.value })} placeholder="Shop name" />
                  <input aria-label="Shop phone" className={inputCls} value={shopForm.phone}
                    onChange={(e) => setShopForm({ ...shopForm, phone: e.target.value })} placeholder="Phone (optional)" />
                  <input aria-label="Shop address" className={`${inputCls} sm:col-span-2`} value={shopForm.address}
                    onChange={(e) => setShopForm({ ...shopForm, address: e.target.value })} placeholder="Address" />
                  <button type="submit" disabled={busy} className={`${btnQuiet} sm:col-span-2`}>Record shop</button>
                </form>
              </div>

              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Appointments — records</h3>
                <p className="mt-1 text-sm text-[color:var(--gx-muted)]">
                  {agg.appointmentsUpcoming} upcoming. Status is what you record — Concord does not book with the shop or confirm on their behalf.
                </p>
                {board.appointments.map((a: any) => (
                  <p key={a.id} className="mt-2 flex flex-wrap items-center gap-2 border-b border-[color:var(--gx-bg)] pb-1.5 text-sm">
                    <strong>{a.date}{a.time ? ` ${a.time}` : ''}</strong>
                    <span>{a.vehicleName} · {a.serviceType || 'service'}{a.shopName ? ` · ${a.shopName}` : ''}</span>
                    <span className={chip}>{a.status}</span>
                    <span className="ml-auto flex gap-2">
                      {a.status !== 'completed' && a.status !== 'cancelled' && (
                        <>
                          <button type="button" disabled={busy} className={btnLink}
                            onClick={() => act(() => runRaw('glove-calendar', { title: `${a.serviceType || 'Appointment'} — ${a.vehicleName}`, date: a.date }), false)}>
                            Calendar reminder
                          </button>
                          <button type="button" disabled={busy} className={btnLink}
                            onClick={() => act(() => runRaw('appointments-update', { id: a.id, status: 'completed' }))
                              .then((r) => r && setNotice('Appointment marked completed. Record the service in Service to print a sticker.'))}>
                            Mark completed
                          </button>
                          <button type="button" disabled={busy} className={btnLink}
                            onClick={() => act(() => runRaw('appointments-update', { id: a.id, status: 'cancelled' }))
                              .then((r) => r && setNotice('Appointment marked cancelled in your record. The shop was not contacted.'))}>
                            Cancel record
                          </button>
                        </>
                      )}
                      <ConfirmButton disabled={busy} className={btnLink} question={`Delete this appointment?`}
                        onConfirm={() => act(() => runRaw('appointments-delete', { id: a.id }))
                          .then((r) => r && setNotice('Appointment record deleted.'))}>
                        Delete
                      </ConfirmButton>
                    </span>
                  </p>
                ))}
                <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => {
                  e.preventDefault();
                  if (!selected) return;
                  act(() => runRaw('appointments-create', {
                    vehicleId: selected.id, date: apptForm.date, time: apptForm.time || undefined,
                    serviceType: apptForm.serviceType || undefined, shopId: apptForm.shopId || undefined,
                    status: 'scheduled',
                  })).then((r) => {
                    if (r) {
                      setNotice(`Appointment recorded for ${selected.name} on ${apptForm.date} — scheduled in your record only; the shop has not confirmed anything here.`);
                      setApptForm({ date: '', time: '', serviceType: '', shopId: '' });
                    }
                  });
                }}>
                  <span>
                    <label className={labelCls} htmlFor="appt-date">Date</label>
                    <input id="appt-date" required type="date" className={inputCls} value={apptForm.date}
                      onChange={(e) => setApptForm({ ...apptForm, date: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="appt-time">Time</label>
                    <input id="appt-time" type="time" className={inputCls} value={apptForm.time}
                      onChange={(e) => setApptForm({ ...apptForm, time: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="appt-service">Service</label>
                    <input id="appt-service" className={inputCls} value={apptForm.serviceType}
                      onChange={(e) => setApptForm({ ...apptForm, serviceType: e.target.value })} placeholder="e.g. Brake Inspection" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="appt-shop">Shop</label>
                    <select id="appt-shop" aria-label="Appointment shop" className={`${inputCls} min-h-11`} value={apptForm.shopId}
                      onChange={(e) => setApptForm({ ...apptForm, shopId: e.target.value })}>
                      <option value="">No shop stated</option>
                      {board.shops.map((sh: any) => <option key={sh.id} value={sh.id}>{sh.name}</option>)}
                    </select>
                  </span>
                  <button type="submit" disabled={busy || !selected} className={`${btnQuiet} sm:col-span-2`}>
                    Record appointment for {selected?.name || 'vehicle'}
                  </button>
                </form>
              </div>
            </div>
          </section>
        )}

        {room === 'tools' && <AutomotiveTools />}
        {room === 'vin' && (
          <section aria-label="VIN check" className="mt-4 grid gap-4 xl:grid-cols-2">
            <form className={`${panel} p-4`} onSubmit={(e) => {
              e.preventDefault();
              setVinResult(null);
              act(() => runRaw('vin-decode', { vin: vinForm.vin, year: vinForm.year ? Number(vinForm.year) : undefined }), false)
                .then((r) => { if (r) setVinResult({ ...r.data, checkedAt: todayLocal() }); })
                .catch(() => {});
            }}>
              <h2 className="text-xl font-extrabold">VIN check</h2>
              <p className="mt-1 text-sm text-[color:var(--gx-muted)]">
                Decodes make/model/year/trim from NHTSA vPIC. It does <strong>not</strong> check title,
                finance, write-off, mileage or ownership history — no such claim is made here.
                The VIN is sent to NHTSA for decoding; successful decodes are saved to your report list.
              </p>
              {selected?.vinMasked && (
                <p className="mt-2 text-sm">{selected.name} VIN on record: <span className="font-mono">{selected.vinMasked}</span> (masked — type the full VIN to decode).</p>
              )}
              <label className={`${labelCls} mt-3`} htmlFor="vin-input">VIN (17 characters, no I/O/Q)</label>
              <input id="vin-input" required className={`${inputCls} font-mono uppercase`} maxLength={17} value={vinForm.vin}
                onChange={(e) => setVinForm({ ...vinForm, vin: e.target.value.toUpperCase() })} placeholder="Enter VIN (17 characters)" />
              <label className={`${labelCls} mt-3`} htmlFor="vin-year">Model year (optional, helps decode)</label>
              <input id="vin-year" type="number" className={inputCls} value={vinForm.year}
                onChange={(e) => setVinForm({ ...vinForm, year: e.target.value })} placeholder={selected?.year ? String(selected.year) : 'optional'} />
              <button type="submit" disabled={busy} className={`${btnMain} mt-4`} style={{ backgroundColor: BLUE }}>Decode VIN</button>
              {vinResult && (
                <div className="mt-3 rounded bg-[color:var(--gx-wash)] px-3 py-3 text-sm">
                  <p className="font-extrabold">{vinResult.year || ''} {vinResult.make || 'Make not returned'} {vinResult.model || ''} {vinResult.trim || ''}</p>
                  <p className="mt-1 text-xs text-[color:var(--gx-muted)]">Source: NHTSA vPIC · checked {vinResult.checkedAt} · VIN …{String(vinResult.vin || vinForm.vin).slice(-4)}</p>
                  <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
                    {[
                      ['Body', vinResult.bodyClass], ['Drive', vinResult.driveType],
                      ['Engine', vinResult.engineCylinders ? `${vinResult.engineCylinders} cyl${vinResult.engineDisplacementL ? ` · ${vinResult.engineDisplacementL}L` : ''}` : null],
                      ['Fuel', vinResult.fuelType], ['Transmission', vinResult.transmission],
                      ['Manufacturer', vinResult.manufacturer],
                      ['Plant', [vinResult.plantCity, vinResult.plantCountry].filter(Boolean).join(', ') || null],
                      ['Electrification', vinResult.electrificationLevel],
                    ].filter(([, v]) => v).map(([k, v]) => (
                      <span key={k as string} className="flex justify-between gap-2 border-b border-[color:var(--gx-line)] pb-0.5">
                        <dt className="text-[color:var(--gx-muted)]">{k}</dt><dd className="text-right font-medium">{v as string}</dd>
                      </span>
                    ))}
                  </dl>
                  {vinResult.errorText && <p className="mt-2 text-xs text-[#7a5410]">NHTSA note: {vinResult.errorText}</p>}
                  <p className="mt-2 text-xs text-[color:var(--gx-muted)]">Decode only — title/finance/write-off history not checked.</p>
                </div>
              )}
            </form>
            <form className={`${panel} p-4`} onSubmit={(e) => {
              e.preventDefault();
              setRecallResult(null);
              act(() => runRaw('recall-lookup', {
                make: vinForm.make || selected?.make, model: vinForm.model || selected?.model,
                year: Number(vinForm.year || selected?.year),
              }), false).then((r) => { if (r) setRecallResult({ ...r.data, checkedAt: todayLocal() }); });
            }}>
              <h3 className="text-lg font-extrabold">Recall lookup</h3>
              <p className="mt-1 text-sm text-[color:var(--gx-muted)]">
                NHTSA recalls by make/model/year. A recall listing does not prove this vehicle is affected or fixed —
                check the campaign against the VIN with the manufacturer or dealer.
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <span>
                  <label className={labelCls} htmlFor="recall-make">Make</label>
                  <input id="recall-make" className={inputCls} value={vinForm.make}
                    onChange={(e) => setVinForm({ ...vinForm, make: e.target.value })} placeholder={selected?.make || 'make'} />
                </span>
                <span>
                  <label className={labelCls} htmlFor="recall-model">Model</label>
                  <input id="recall-model" className={inputCls} value={vinForm.model}
                    onChange={(e) => setVinForm({ ...vinForm, model: e.target.value })} placeholder={selected?.model || 'model'} />
                </span>
                <span>
                  <label className={labelCls} htmlFor="recall-year">Year</label>
                  <input id="recall-year" type="number" className={inputCls} value={vinForm.year}
                    onChange={(e) => setVinForm({ ...vinForm, year: e.target.value })} placeholder={selected?.year ? String(selected.year) : 'year'} />
                </span>
              </div>
              <button type="submit" disabled={busy} className={`${btnQuiet} mt-3`}>Look up recalls</button>
              {recallResult && (
                <div className="mt-3 text-sm">
                  <p><strong>{recallResult.count} recall campaign{recallResult.count === 1 ? '' : 's'}</strong> for {recallResult.year} {recallResult.make} {recallResult.model}
                    <span className="block text-xs text-[color:var(--gx-muted)]">Source: NHTSA recalls · checked {recallResult.checkedAt}</span></p>
                  {(recallResult.recalls || []).slice(0, 10).map((rec: any, i: number) => (
                    <div key={i} className="mt-2 border-b border-[color:var(--gx-bg)] pb-2">
                      <p className="font-bold">{rec.component || rec.Component || 'Recall'}{rec.campaignNumber || rec.NHTSACampaignNumber || rec.nhtsaId ? ` · campaign ${rec.campaignNumber || rec.NHTSACampaignNumber || rec.nhtsaId}` : ''}</p>
                      {(rec.summary || rec.Summary) && <p className="mt-0.5 text-[color:var(--gx-ink-2)]">{rec.summary || rec.Summary}</p>}
                      {(rec.remedy || rec.Remedy) && <p className="mt-0.5 text-xs text-[color:var(--gx-muted)]">Remedy: {rec.remedy || rec.Remedy}</p>}
                    </div>
                  ))}
                  {recallResult.count === 0 && <p className="mt-2 text-[color:var(--gx-muted)]">NHTSA returned no campaigns for that make/model/year. That is the lookup result, not a guarantee about this vehicle.</p>}
                </div>
              )}
            </form>
          </section>
        )}
        </motion.div>
        </AnimatePresence>

        <footer className="mt-8 border-t border-[color:var(--gx-line)] pt-3 text-xs text-[color:var(--gx-muted)]">
          <p>
            Elsewhere: <strong>Calendar</strong> service/paperwork/appointment reminders (confirmed + deduped) ·{' '}
            <Link className="underline" href="/lenses/atlas">Atlas</Link> (link only — shops are your list here, address search is OpenStreetMap) ·{' '}
            <Link className="underline" href="/lenses/wallet">Wallet</Link> (link only — money here is your vehicle record) ·{' '}
            <strong>Files</strong> via glovebox export download (carries VINs/plates — keep private).
          </p>
          <p className="mt-1">Not available yet: live readings from a plugged-in scanner, and booking or paying a shop online.</p>
        </footer>
      </div>
    </div>
  );
}

/** A reference cost as people read it, never wrapped in quote marks. */
export function costWords(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && 'min' in v && 'max' in v) {
    const o = v as { min: number; max: number };
    return `$${Number(o.min).toLocaleString('en-US')}–$${Number(o.max).toLocaleString('en-US')}`;
  }
  return v == null ? '' : String(v);
}
