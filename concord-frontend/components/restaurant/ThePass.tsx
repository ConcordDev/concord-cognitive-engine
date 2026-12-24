'use client';

/**
 * Restaurant — The Pass (approved look 2026-12-22, Tier 1).
 * Subway tile, aluminium ticket rail, thermal tickets, order spike.
 * A ticket spikes only when the server confirms the work is done
 * (party seated, delivery received in full, prep finished, reply
 * posted) — never on click or drag alone. Sole action colour is
 * allergen purple; allergens are named in words with a marker.
 * Operator records only: no payments, bookings requested until
 * accepted, purchase orders are drafts/records (Concord does not
 * contact suppliers), reviews are own-page from completed bookings,
 * no imported ratings. Legacy directory/tips/check-ins/collections/
 * brewery macros stay unsurfaced (named in footer + dossier).
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { lensRun } from '@/lib/api/client';

export type Room = 'pass' | 'menu' | 'ordering' | 'prep' | 'floor' | 'schedule' | 'page';
export const ROOMS: { id: Room; label: string }[] = [
  { id: 'pass', label: 'Pass' }, { id: 'menu', label: 'Menu & Costs' },
  { id: 'ordering', label: 'Ordering' }, { id: 'prep', label: 'Prep' },
  { id: 'floor', label: 'Floor' }, { id: 'schedule', label: 'Schedule' },
  { id: 'page', label: 'Page' },
];
const PURPLE = '#5b2a86';

function localToday(): string {
  const d = new Date(); const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
async function run(name: string, params: Record<string, unknown> = {}) {
  const r: any = await lensRun('food', name, { today: localToday(), ...params });
  const data = r?.data ?? r;
  if (data?.ok === false) throw new Error(data.error || 'That did not save.');
  return data?.result ?? data;
}
const numOrNull = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v));

const tileBg: React.CSSProperties = {
  backgroundColor: '#e9e7e1',
  backgroundImage:
    'linear-gradient(#d8d5cc 2px, transparent 2px), linear-gradient(90deg, #d8d5cc 2px, transparent 2px), linear-gradient(#e2dfd6 1px, transparent 1px)',
  backgroundSize: '96px 48px, 96px 48px, 96px 24px',
};
const panel = 'rounded-md border border-[#c9c5ba] bg-[#f7f5ef] shadow-[0_1px_0_rgba(0,0,0,0.08)]';
const ticketCls = 'relative rounded-sm border border-[#d5d1c6] bg-white px-3 pb-3 pt-4 shadow-[0_2px_5px_rgba(60,55,40,0.16)]';
const inputCls = 'w-full rounded border border-[#b9b4a6] bg-white px-2.5 py-2 text-sm text-[#1d1b16] placeholder:text-[#8a8578] focus:outline-none focus:ring-2 focus:ring-[#5b2a86]/40';
const labelCls = 'block text-[11px] font-bold uppercase tracking-[0.13em] text-[#5c574c]';
const btnMain = 'rounded px-4 py-2 text-sm font-bold text-white disabled:opacity-50';
const btnQuiet = 'rounded border border-[#8f8a7c] bg-white px-3 py-1.5 text-sm font-medium text-[#2a2822] hover:bg-[#efede6] disabled:opacity-50';
const btnLink = 'text-xs font-medium text-[#5c574c] underline-offset-2 hover:underline disabled:opacity-50';

function Clip() {
  return <span aria-hidden className="absolute -top-2 left-1/2 h-4 w-8 -translate-x-1/2 rounded-sm border border-[#9aa0a3] bg-gradient-to-b from-[#d7dbdd] to-[#a9afb2]" />;
}
function AllergenLine({ dish }: { dish: any }) {
  if (dish.allergenStatus === 'declared') {
    return (
      <p className="text-xs font-semibold text-[#3d1a5e]">
        <span aria-hidden className="mr-1 inline-block h-2 w-2 rotate-45 bg-[#5b2a86]" />
        Allergens declared: {dish.allergens.join(', ')}. Cross-contact is not guaranteed — ask the kitchen.
      </p>
    );
  }
  return <p className="text-xs text-[#5c574c]">{dish.allergenNote}</p>;
}

export default function ThePass({ room: asked, onRoomChange }: { room?: Room; onRoomChange?: (r: Room) => void } = {}) {
  const [own, setOwn] = useState<Room>('pass');
  const room = asked ?? own;
  const setRoom = (r: Room) => { setOwn(r); onRoomChange?.(r); };
  const [board, setBoard] = useState<any>(null);
  const [date, setDate] = useState(localToday());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');

  const load = useCallback(async (d: string) => {
    const b = await run('pass-board', { date: d });
    setBoard(b);
    return b;
  }, []);
  useEffect(() => {
    load(date).catch((e) => setError(String(e.message || e))).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const act = useCallback(async (name: string, params: Record<string, unknown>, fallbackNote?: string) => {
    setBusy(true); setError('');
    try {
      const r = await run(name, params);
      await load(date);
      setNotice(r?.note || fallbackNote || 'Saved — recorded.');
      return r;
    } catch (e: any) {
      setError(String(e.message || e));
      return null;
    } finally { setBusy(false); }
  }, [date, load]);

  const currency: string | null = board?.settings?.currency || null;
  const money = useCallback((v: any) => {
    if (v == null || !Number.isFinite(Number(v))) return 'unknown';
    return currency ? `${Number(v).toFixed(2)} ${currency}` : Number(v).toFixed(2);
  }, [currency]);

  // ── forms ──
  const [dishForm, setDishForm] = useState<any>({
    id: '', name: '', kind: 'food', section: '', price: '', target: '', sales: '',
    allergenStatus: 'unknown', allergens: [] as string[],
    lines: [{ name: '', qty: '', unit: 'oz', costPerUnit: '', yieldPct: '' }],
    kcal: '', nutritionSource: '',
  });
  const [tableForm, setTableForm] = useState({ label: '', seats: '4', section: 'Main' });
  const [bookingForm, setBookingForm] = useState({ guest: '', partySize: '2', date: localToday(), time: '19:00', tableId: '', notes: '' });
  const [guestForm, setGuestForm] = useState({ guest: '', partySize: '2', date: localToday(), time: '19:00', notes: '' });
  const [waitForm, setWaitForm] = useState({ guest: '', partySize: '2', quoted: '' });
  const [supplierForm, setSupplierForm] = useState({ name: '', contactNote: '' });
  const [stockForm, setStockForm] = useState({ name: '', supplierId: '', qty: '', unit: 'lb', par: '', caseSize: '', costPerUnit: '', expiryDate: '', storage: '' });
  const [receiveQty, setReceiveQty] = useState<Record<string, string>>({});
  const [receiveCost, setReceiveCost] = useState<Record<string, string>>({});
  const [prepForm, setPrepForm] = useState<any>({
    date: localToday(), covers: '',
    tasks: [{ name: '', station: 'Larder', qtyPerCover: '', unit: 'portions' }],
  });
  const [shiftForm, setShiftForm] = useState({ staffName: '', station: 'Hot line', date: localToday(), start: '15:00', end: '23:00', rate: '' });
  const [settingsForm, setSettingsForm] = useState<any>(null);
  const [reviewForm, setReviewForm] = useState({ bookingId: '', rating: '5', text: '' });
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const [tempForm, setTempForm] = useState({ area: '', kind: 'cold', tempF: '' });
  const [wasteForm, setWasteForm] = useState({ item: '', qty: '', unit: 'kg', reason: 'spoilage', costImpact: '' });
  const [importForm, setImportForm] = useState({ kind: 'bookings', text: '' });
  const [acceptTable, setAcceptTable] = useState<Record<string, string>>({});
  const [prepOverride, setPrepOverride] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (board && !settingsForm) {
      const s = board.settings;
      setSettingsForm({
        name: s.name || '', currency: s.currency || '', hours: s.hours || '',
        address: s.address || '', cuisine: s.cuisine || '',
        target: String(s.targetFoodCostPct ?? 30), published: !!s.published,
        weekSales: s.weekSales ?? '', weekSalesBasis: s.weekSalesBasis || '',
      });
    }
  }, [board, settingsForm]);

  const tickets = useMemo(() => {
    const all = board?.tickets || [];
    const q = search.trim().toLowerCase();
    return q ? all.filter((t: any) => `${t.title} ${t.detail} ${t.kind}`.toLowerCase().includes(q)) : all;
  }, [board, search]);
  const shownTickets = tickets.slice(0, 6);
  const moreTickets = tickets.length - shownTickets.length;

  if (loading) return <div className="min-h-full p-6 text-sm" style={tileBg}>Opening the pass…</div>;
  if (!board) return <div className="min-h-full p-6 text-sm" style={tileBg}><p role="alert">{error || 'The pass could not load.'}</p></div>;

  const tonight = board.tonight;
  const nextStep = board.tickets[0]
    ? `Next: ${board.tickets[0].title} — ${board.tickets[0].detail}.`
    : 'Rail is clear. Bookings, orders and prep lists clip here as they come in.';

  const saveDish = async () => {
    const r = await act('pass-dish-save', {
      id: dishForm.id || undefined, name: dishForm.name, kind: dishForm.kind, section: dishForm.section,
      price: numOrNull(dishForm.price), targetFoodCostPct: numOrNull(dishForm.target),
      salesCount: numOrNull(dishForm.sales), salesBasis: 'operator-entered count',
      allergenStatus: dishForm.allergenStatus, allergens: dishForm.allergens,
      lines: dishForm.lines.filter((l: any) => l.name.trim()).map((l: any) => ({
        name: l.name, qty: numOrNull(l.qty), unit: l.unit,
        costPerUnit: numOrNull(l.costPerUnit), yieldPct: numOrNull(l.yieldPct),
      })),
      nutrition: dishForm.kcal.trim() ? { kcal: numOrNull(dishForm.kcal), source: dishForm.nutritionSource } : undefined,
    }, 'Dish saved — plate cost worked out from the lines you entered.');
    if (r) setDishForm({ id: '', name: '', kind: 'food', section: '', price: '', target: '', sales: '', allergenStatus: 'unknown', allergens: [], lines: [{ name: '', qty: '', unit: 'oz', costPerUnit: '', yieldPct: '' }], kcal: '', nutritionSource: '' });
  };
  const editDish = (d: any) => setDishForm({
    id: d.id, name: d.name, kind: d.kind, section: d.section || '',
    price: d.price ?? '', target: d.targetFoodCostPct ?? '', sales: d.salesCount ?? '',
    allergenStatus: d.allergenStatus, allergens: d.allergens || [],
    lines: (d.lines?.length ? d.lines : [{ name: '', qty: '', unit: 'oz', costPerUnit: '', yieldPct: '' }])
      .map((l: any) => ({ name: l.name, qty: l.qty ?? '', unit: l.unit || '', costPerUnit: l.costPerUnit ?? '', yieldPct: l.yieldPct ?? '' })),
    kcal: d.nutrition?.kcal ?? '', nutritionSource: d.nutrition?.source || '',
  });

  const download = async (format: string) => {
    const r = await act('pass-export', { format }, 'Export downloaded — operator records with provenance.');
    if (!r?.content) return;
    const blob = new Blob([r.content], { type: format === 'csv' ? 'text/csv' : 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = r.filename || 'restaurant-export'; a.click();
    URL.revokeObjectURL(url);
  };
  const doImport = async () => {
    let rows: any[] = [];
    const text = importForm.text.trim();
    try {
      if (text.startsWith('[')) rows = JSON.parse(text);
      else {
        const [head, ...rest] = text.split('\n').filter(Boolean);
        const keys = head.split(',').map((k) => k.trim());
        rows = rest.map((line) => {
          const vals = line.split(',').map((v) => v.trim());
          const row: any = {};
          keys.forEach((k, i) => { row[k] = vals[i]; });
          for (const k of ['partySize', 'price', 'salesCount', 'qty', 'par', 'caseSize', 'costPerUnit']) {
            if (row[k] != null && row[k] !== '') row[k] = Number(row[k]);
          }
          return row;
        });
      }
    } catch { setError('Import text is not valid JSON or CSV with a header row.'); return; }
    const r = await act('pass-import', { kind: importForm.kind, rows });
    if (r) setNotice(`${r.imported} imported, ${r.deduped} already present, ${r.rejected.length} rejected${r.rejected.length ? `: ${r.rejected.map((x: any) => `row ${x.row} — ${x.reason}`).join('; ')}` : ''}. ${r.note || ''}`);
  };

  return (
    <div className="min-h-full text-[#1d1b16]" style={tileBg}>
      <div className="mx-auto max-w-[1500px] px-3 pb-10 pt-3 sm:px-5">
        <nav aria-label="Restaurant rooms" className="flex flex-wrap items-center gap-1.5">
          {ROOMS.map((r) => (
            <button key={r.id} type="button" onClick={() => setRoom(r.id)}
              aria-current={room === r.id ? 'page' : undefined}
              className={`rounded px-3 py-2 text-sm font-bold uppercase tracking-wide ${room === r.id ? 'text-white' : 'border border-[#8f8a7c] bg-white/80 text-[#2a2822]'}`}
              style={room === r.id ? { backgroundColor: PURPLE } : undefined}>
              {r.label}
            </button>
          ))}
          <span className="ml-auto flex items-center gap-2 text-xs text-[#5c574c]">
            <label htmlFor="pass-date" className="font-bold uppercase tracking-wide">Service date</label>
            <input id="pass-date" type="date" value={date} className="rounded border border-[#b9b4a6] bg-white px-2 py-1.5 text-sm"
              onChange={(e) => { setDate(e.target.value); load(e.target.value).catch((err) => setError(String(err.message || err))); }} />
          </span>
        </nav>

        {error && <p role="alert" className="mt-3 rounded border border-[#8c2f24] bg-[#fbeae7] px-3 py-2 text-sm font-medium text-[#6e2118]">{error} Nothing was marked done.</p>}
        {notice && !error && <p role="status" className="mt-3 rounded border border-[#5b2a86]/50 bg-white px-3 py-2 text-sm font-medium text-[#3d1a5e]">{notice}</p>}
        <p className="mt-3 text-sm text-[#3d3a31]">{board.note}</p>
        {!currency && <p className="text-xs text-[#5c574c]">No currency set — amounts show without a code. Set yours in Page; none is assumed from locale.</p>}

        {room === 'pass' && (
          <section aria-label="The pass rail" className="mt-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <p className="text-2xl font-extrabold tracking-tight">
                Tonight: {tonight.covers} covers accepted
                {tonight.requestedCovers > 0 && <span className="font-medium text-[#5c574c]"> · {tonight.requestedCovers} more requested, not accepted</span>}
                {' '}· {tonight.tablesTotal} tables ({tonight.tablesOccupied} occupied, {tonight.tablesFree} free)
                {' '}· {tonight.ticketsNeedYou} ticket{tonight.ticketsNeedYou === 1 ? '' : 's'} need you
              </p>
              <span className="w-full max-w-xs">
                <label htmlFor="ticket-search" className={labelCls}>Search tickets</label>
                <input id="ticket-search" className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Guest, order, prep…" />
              </span>
            </div>
            <p className="mt-1 text-xs text-[#5c574c]">{tonight.basis}</p>

            <div className="mt-4 rounded-md border border-[#9aa0a3] bg-gradient-to-b from-[#cfd4d6] via-[#e8ebec] to-[#a9afb2] px-3 pb-4 pt-3 shadow-inner">
              <div className="flex min-h-[150px] items-start gap-4 overflow-x-auto pb-1">
                {shownTickets.length === 0 && (
                  <p className="py-6 text-sm font-medium text-[#3d3a31]">
                    {search ? 'No tickets match that search.' : 'Rail is clear. Bookings, orders and prep lists clip here as they come in.'}
                  </p>
                )}
                {shownTickets.map((t: any) => (
                  <article key={t.id} className={`${ticketCls} w-56 shrink-0`}>
                    <Clip />
                    <p className="-mx-3 -mt-4 bg-[#1d1b16] px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-white">{t.kind.replace('-', ' ')}</p>
                    <h3 className="mt-1 font-bold leading-snug">{t.title}</h3>
                    <p className="mt-1 text-sm text-[#3d3a31]">{t.detail}</p>
                    <button type="button" className={`${btnLink} mt-2`}
                      onClick={() => setRoom(t.kind === 'booking' ? 'floor' : t.kind === 'purchase-order' ? 'ordering' : t.kind === 'prep' ? 'prep' : t.kind === 'review' ? 'page' : 'menu')}>
                      Open in {t.kind === 'booking' ? 'Floor' : t.kind === 'purchase-order' ? 'Ordering' : t.kind === 'prep' ? 'Prep' : t.kind === 'review' ? 'Page' : 'Menu & Costs'}
                    </button>
                  </article>
                ))}
                <div className="ml-auto flex w-44 shrink-0 flex-col items-center px-2 text-center" aria-label="Order spike">
                  <span aria-hidden className="block h-16 w-1.5 rounded bg-gradient-to-b from-[#6d7276] to-[#3c4043]" />
                  <span aria-hidden className="-mt-1 block h-2 w-20 rounded bg-[#565b5f]" />
                  <p className="mt-2 text-xs font-bold uppercase tracking-wide">Spike</p>
                  <p className="text-xs text-[#3d3a31]">Spiked = done and recorded. {board.spiked.length} today.</p>
                  <ul className="mt-2 space-y-1 text-left text-xs text-[#3d3a31]">
                    {board.spiked.slice(-5).map((s: any) => <li key={s.id} className="rounded-sm bg-white/80 px-2 py-1 shadow-sm">{s.detail}</li>)}
                  </ul>
                </div>
              </div>
              {moreTickets > 0 && <p className="mt-2 text-sm font-medium">+{moreTickets} more — search to narrow</p>}
            </div>

            <p className="mt-4 rounded border-l-4 bg-white px-3 py-2 text-sm font-semibold" style={{ borderColor: PURPLE }}>{nextStep}</p>

            <div className="mt-4 grid gap-4 lg:grid-cols-3">
              <div className={`${panel} p-4`}>
                <h3 className="font-bold uppercase tracking-wide">Floor · {board.tables.length} tables</h3>
                {board.tables.length === 0
                  ? <p className="mt-2 text-sm">No tables yet. Set up the floor so bookings can be seated.</p>
                  : <ul className="mt-2 grid grid-cols-2 gap-2 text-sm">
                      {board.tables.map((t: any) => (
                        <li key={t.id} className="rounded border border-[#c9c5ba] bg-white px-2 py-2">
                          <strong>{t.label}</strong> · seats {t.seats}<br />
                          <span className="text-[#5c574c]">{t.section} · {t.status.replace('-', ' ')}</span>
                        </li>
                      ))}
                    </ul>}
                <button type="button" className={`${btnLink} mt-3`} onClick={() => setRoom('floor')}>Open Floor</button>
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="font-bold uppercase tracking-wide">Menu &amp; costs</h3>
                {board.dishes.length === 0
                  ? <p className="mt-2 text-sm">No dishes costed yet. Cost a plate from ingredient lines and yield.</p>
                  : <ul className="mt-2 space-y-2 text-sm">
                      {board.dishes.slice(0, 5).map((d: any) => (
                        <li key={d.id} className="flex justify-between gap-2">
                          <span>{d.name}</span>
                          <span className="font-mono text-xs">{d.plateCost == null ? 'cost unknown' : `${money(d.plateCost)} · ${d.foodCostPct == null ? 'no price' : `${d.foodCostPct}%`}`}</span>
                        </li>
                      ))}
                    </ul>}
                <button type="button" className={`${btnLink} mt-3`} onClick={() => setRoom('menu')}>Open Menu &amp; Costs</button>
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="font-bold uppercase tracking-wide">Prep</h3>
                {board.prepLists.filter((p: any) => p.date === date).length === 0
                  ? <p className="mt-2 text-sm">No prep list for {date}. Scale one to tonight&apos;s covers.</p>
                  : board.prepLists.filter((p: any) => p.date === date).map((p: any) => (
                      <p key={p.id} className="mt-2 text-sm">For {p.covers} covers: {p.doneCount} of {p.tasks.length} tasks done{p.status === 'finished' ? ' — finished and spiked' : ''}.</p>
                    ))}
                <button type="button" className={`${btnLink} mt-3`} onClick={() => setRoom('prep')}>Open Prep</button>
              </div>
            </div>
          </section>
        )}

        {room === 'menu' && (
          <section aria-label="Menu and costs" className="mt-4 grid gap-4 xl:grid-cols-[minmax(340px,460px)_1fr]">
            <form className={`${panel} p-4`} onSubmit={(e) => { e.preventDefault(); saveDish(); }}>
              <h3 className="font-bold uppercase tracking-wide">{dishForm.id ? 'Edit dish' : 'Cost a dish'}</h3>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <span className="col-span-2"><label className={labelCls} htmlFor="dish-name">Dish name</label>
                  <input id="dish-name" className={inputCls} value={dishForm.name} onChange={(e) => setDishForm({ ...dishForm, name: e.target.value })} required /></span>
                <span><label className={labelCls} htmlFor="dish-kind">Kind</label>
                  <select id="dish-kind" className={inputCls} value={dishForm.kind} onChange={(e) => setDishForm({ ...dishForm, kind: e.target.value })}>
                    <option value="food">Food</option><option value="drink">Drink (pour cost)</option>
                  </select></span>
                <span><label className={labelCls} htmlFor="dish-section">Menu section</label>
                  <input id="dish-section" className={inputCls} value={dishForm.section} onChange={(e) => setDishForm({ ...dishForm, section: e.target.value })} placeholder="Mains" /></span>
                <span><label className={labelCls} htmlFor="dish-price">Menu price</label>
                  <input id="dish-price" className={inputCls} inputMode="decimal" value={dishForm.price} onChange={(e) => setDishForm({ ...dishForm, price: e.target.value })} placeholder="Blank = unknown" /></span>
                <span><label className={labelCls} htmlFor="dish-target">Target food cost %</label>
                  <input id="dish-target" className={inputCls} inputMode="decimal" value={dishForm.target} onChange={(e) => setDishForm({ ...dishForm, target: e.target.value })} placeholder={String(board.settings.targetFoodCostPct ?? 30)} /></span>
                <span className="col-span-2"><label className={labelCls} htmlFor="dish-sales">Recorded sales count (for menu engineering)</label>
                  <input id="dish-sales" className={inputCls} inputMode="numeric" value={dishForm.sales} onChange={(e) => setDishForm({ ...dishForm, sales: e.target.value })} placeholder="Blank = not recorded" /></span>
              </div>
              <fieldset className="mt-4">
                <legend className={labelCls}>Ingredient lines — quantity × cost per unit ÷ yield</legend>
                {dishForm.lines.map((l: any, i: number) => (
                  <div key={i} className="mt-2 grid grid-cols-[1fr_64px_56px_84px_64px] gap-1.5">
                    <input aria-label={`Ingredient ${i + 1} name`} className={inputCls} value={l.name} placeholder="Salmon"
                      onChange={(e) => { const lines = [...dishForm.lines]; lines[i] = { ...l, name: e.target.value }; setDishForm({ ...dishForm, lines }); }} />
                    <input aria-label={`Ingredient ${i + 1} quantity`} className={inputCls} inputMode="decimal" value={l.qty} placeholder="Qty"
                      onChange={(e) => { const lines = [...dishForm.lines]; lines[i] = { ...l, qty: e.target.value }; setDishForm({ ...dishForm, lines }); }} />
                    <input aria-label={`Ingredient ${i + 1} unit`} className={inputCls} value={l.unit} placeholder="oz"
                      onChange={(e) => { const lines = [...dishForm.lines]; lines[i] = { ...l, unit: e.target.value }; setDishForm({ ...dishForm, lines }); }} />
                    <input aria-label={`Ingredient ${i + 1} cost per unit`} className={inputCls} inputMode="decimal" value={l.costPerUnit} placeholder="Cost/unit"
                      onChange={(e) => { const lines = [...dishForm.lines]; lines[i] = { ...l, costPerUnit: e.target.value }; setDishForm({ ...dishForm, lines }); }} />
                    <input aria-label={`Ingredient ${i + 1} yield percent`} className={inputCls} inputMode="decimal" value={l.yieldPct} placeholder="Yield %"
                      onChange={(e) => { const lines = [...dishForm.lines]; lines[i] = { ...l, yieldPct: e.target.value }; setDishForm({ ...dishForm, lines }); }} />
                  </div>
                ))}
                <button type="button" className={`${btnLink} mt-2`}
                  onClick={() => setDishForm({ ...dishForm, lines: [...dishForm.lines, { name: '', qty: '', unit: 'oz', costPerUnit: '', yieldPct: '' }] })}>
                  Add ingredient line
                </button>
                <p className="mt-1 text-xs text-[#5c574c]">A blank cost or quantity makes the plate cost unknown — it is never filled in for you.</p>
              </fieldset>
              <div className="mt-4">
                <label className={labelCls} htmlFor="dish-allergen-status">Allergen declaration</label>
                <select id="dish-allergen-status" className={inputCls} value={dishForm.allergenStatus}
                  onChange={(e) => setDishForm({ ...dishForm, allergenStatus: e.target.value })}>
                  <option value="unknown">Not declared yet</option>
                  <option value="declared">Contains named allergens</option>
                  <option value="none-declared">None of the listed allergens in this dish</option>
                </select>
                {dishForm.allergenStatus === 'declared' && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {board.allergens.map((a: string) => {
                      const on = dishForm.allergens.includes(a);
                      return (
                        <button key={a} type="button" aria-pressed={on}
                          className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${on ? 'text-white' : 'bg-white text-[#2a2822]'}`}
                          style={on ? { backgroundColor: PURPLE, borderColor: PURPLE } : { borderColor: '#8f8a7c' }}
                          onClick={() => setDishForm({ ...dishForm, allergens: on ? dishForm.allergens.filter((x: string) => x !== a) : [...dishForm.allergens, a] })}>
                          <span aria-hidden className="mr-1 inline-block h-1.5 w-1.5 rotate-45 bg-current" />{a}
                        </button>
                      );
                    })}
                  </div>
                )}
                <p className="mt-1 text-xs text-[#5c574c]">A declaration, not a guarantee: cross-contact is possible and guests are told to ask the kitchen. No allergen-free claim is recorded here.</p>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <span><label className={labelCls} htmlFor="dish-kcal">Nutrition kcal (optional)</label>
                  <input id="dish-kcal" className={inputCls} inputMode="decimal" value={dishForm.kcal} onChange={(e) => setDishForm({ ...dishForm, kcal: e.target.value })} /></span>
                <span><label className={labelCls} htmlFor="dish-nutrition-source">Nutrition source</label>
                  <input id="dish-nutrition-source" className={inputCls} value={dishForm.nutritionSource} onChange={(e) => setDishForm({ ...dishForm, nutritionSource: e.target.value })} placeholder="Required with kcal" /></span>
              </div>
              <button type="submit" disabled={busy} className={`${btnMain} mt-4`} style={{ backgroundColor: PURPLE }}>
                {dishForm.id ? 'Save dish' : 'Cost this dish'}
              </button>
              {dishForm.id && <button type="button" className={`${btnLink} ml-3`} onClick={() => setDishForm({ id: '', name: '', kind: 'food', section: '', price: '', target: '', sales: '', allergenStatus: 'unknown', allergens: [], lines: [{ name: '', qty: '', unit: 'oz', costPerUnit: '', yieldPct: '' }], kcal: '', nutritionSource: '' })}>Start a new dish</button>}
            </form>

            <div className="space-y-3">
              {board.dishes.length === 0 && <div className={`${panel} p-4 text-sm`}>No dishes yet. Cost your first plate on the left — yield, portion cost and food-cost % against your target.</div>}
              {board.dishes.map((d: any) => (
                <article key={d.id} className={`${ticketCls}`}>
                  <Clip />
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-lg font-bold">{d.name} <span className="text-xs font-semibold uppercase tracking-wide text-[#5c574c]">{d.kind === 'drink' ? 'pour cost' : d.section || 'menu'}</span></h3>
                    <p className="font-mono text-sm">
                      plate {money(d.plateCost)} · price {money(d.price)} ·{' '}
                      {d.foodCostPct == null ? 'food cost unknown' : `${d.foodCostPct}% vs ${d.targetFoodCostPct}% target`}
                      {d.suggestedPrice != null && <> · price at target {money(d.suggestedPrice)}</>}
                    </p>
                  </div>
                  <p className="text-xs font-semibold" style={{ color: d.costStatus === 'over-target' ? '#8c2f24' : '#3d1a5e' }}>
                    {d.costStatus === 'unknown'
                      ? `Cost unknown${d.unknownCostLines?.length ? ` — no cost recorded for ${d.unknownCostLines.join(', ')}` : d.price == null ? ' — no menu price recorded' : ''}. Never shown as on-target.`
                      : d.costStatus === 'over-target' ? 'Over your target food cost.' : 'On or under your target food cost.'}
                    {d.quadrant && <> Menu engineering: <strong>{d.quadrant}</strong> ({d.quadrantBasis})</>}
                    {!d.quadrant && d.quadrantBasis && <> {d.quadrantBasis}</>}
                  </p>
                  {d.lines?.length > 0 && (
                    <table className="mt-2 w-full text-left text-sm">
                      <thead><tr className="text-[11px] uppercase tracking-wide text-[#5c574c]"><th className="py-1">Ingredient</th><th>Qty</th><th>Cost/unit</th><th>Yield</th><th className="text-right">Line cost</th></tr></thead>
                      <tbody>
                        {d.lines.map((l: any, i: number) => (
                          <tr key={i} className="border-t border-[#e4e0d4]">
                            <td className="py-1">{l.name}</td><td>{l.qty ?? '—'} {l.unit}</td>
                            <td>{l.costPerUnit == null ? 'not recorded' : `${Number(l.costPerUnit).toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}${currency ? ` ${currency}` : ''}`}</td>
                            <td>{l.yieldPct == null ? '100% assumed in calc — enter yield to refine' : `${l.yieldPct}%`}</td>
                            <td className="text-right font-mono">{l.lineCost == null ? 'unknown' : money(l.lineCost)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  <div className="mt-2"><AllergenLine dish={d} /></div>
                  {d.nutrition && <p className="text-xs text-[#5c574c]">Nutrition: {d.nutrition.kcal} kcal — source: {d.nutrition.source}.</p>}
                  {d.salesCount != null && <p className="text-xs text-[#5c574c]">Recorded sales: {d.salesCount} ({d.salesBasis}).</p>}
                  <div className="mt-2 flex gap-3">
                    <button type="button" className={btnLink} onClick={() => editDish(d)}>Edit {d.name}</button>
                    <button type="button" className={btnLink} disabled={busy}
                      onClick={() => act('pass-dish-delete', { id: d.id }, `Dish deleted: ${d.name}.`)}>Delete {d.name}</button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {room === 'ordering' && (
          <section aria-label="Ordering and stock" className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className="space-y-4">
              <form className={`${panel} p-4`} onSubmit={(e) => { e.preventDefault(); act('pass-supplier-save', supplierForm, 'Supplier saved.').then((r) => r && setSupplierForm({ name: '', contactNote: '' })); }}>
                <h3 className="font-bold uppercase tracking-wide">Suppliers</h3>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <span><label className={labelCls} htmlFor="supplier-name">Supplier name</label>
                    <input id="supplier-name" className={inputCls} value={supplierForm.name} onChange={(e) => setSupplierForm({ ...supplierForm, name: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="supplier-contact">How you order (your note)</label>
                    <input id="supplier-contact" className={inputCls} value={supplierForm.contactNote} onChange={(e) => setSupplierForm({ ...supplierForm, contactNote: e.target.value })} placeholder="Phone, portal, rep…" /></span>
                </div>
                <button type="submit" disabled={busy} className={`${btnQuiet} mt-3`}>Add supplier</button>
                <ul className="mt-3 space-y-1 text-sm">
                  {board.suppliers.map((s: any) => <li key={s.id}><strong>{s.name}</strong>{s.contactNote && <span className="text-[#5c574c]"> · {s.contactNote}</span>}</li>)}
                  {board.suppliers.length === 0 && <li className="text-[#5c574c]">No suppliers yet.</li>}
                </ul>
              </form>

              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act('pass-stock-save', {
                  name: stockForm.name, supplierId: stockForm.supplierId || undefined,
                  qty: numOrNull(stockForm.qty), unit: stockForm.unit, par: numOrNull(stockForm.par),
                  caseSize: numOrNull(stockForm.caseSize), costPerUnit: numOrNull(stockForm.costPerUnit),
                  expiryDate: stockForm.expiryDate || undefined, storage: stockForm.storage,
                }, 'Count saved — stock value and par state come from this count.')
                  .then((r) => r && setStockForm({ name: '', supplierId: '', qty: '', unit: 'lb', par: '', caseSize: '', costPerUnit: '', expiryDate: '', storage: '' }));
              }}>
                <h3 className="font-bold uppercase tracking-wide">Count stock</h3>
                <div className="mt-3 grid grid-cols-3 gap-3">
                  <span className="col-span-2"><label className={labelCls} htmlFor="stock-name">Item</label>
                    <input id="stock-name" className={inputCls} value={stockForm.name} onChange={(e) => setStockForm({ ...stockForm, name: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="stock-supplier">Supplier</label>
                    <select id="stock-supplier" className={inputCls} value={stockForm.supplierId} onChange={(e) => setStockForm({ ...stockForm, supplierId: e.target.value })}>
                      <option value="">Unassigned</option>
                      {board.suppliers.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select></span>
                  <span><label className={labelCls} htmlFor="stock-qty">Counted qty</label>
                    <input id="stock-qty" className={inputCls} inputMode="decimal" value={stockForm.qty} onChange={(e) => setStockForm({ ...stockForm, qty: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="stock-unit">Unit</label>
                    <input id="stock-unit" className={inputCls} value={stockForm.unit} onChange={(e) => setStockForm({ ...stockForm, unit: e.target.value })} /></span>
                  <span><label className={labelCls} htmlFor="stock-par">Par level</label>
                    <input id="stock-par" className={inputCls} inputMode="decimal" value={stockForm.par} onChange={(e) => setStockForm({ ...stockForm, par: e.target.value })} /></span>
                  <span><label className={labelCls} htmlFor="stock-case">Case size</label>
                    <input id="stock-case" className={inputCls} inputMode="decimal" value={stockForm.caseSize} onChange={(e) => setStockForm({ ...stockForm, caseSize: e.target.value })} /></span>
                  <span><label className={labelCls} htmlFor="stock-cost">Cost per unit</label>
                    <input id="stock-cost" className={inputCls} inputMode="decimal" value={stockForm.costPerUnit} onChange={(e) => setStockForm({ ...stockForm, costPerUnit: e.target.value })} /></span>
                  <span><label className={labelCls} htmlFor="stock-expiry">Expiry / use-by</label>
                    <input id="stock-expiry" type="date" className={inputCls} value={stockForm.expiryDate} onChange={(e) => setStockForm({ ...stockForm, expiryDate: e.target.value })} /></span>
                  <span><label className={labelCls} htmlFor="stock-storage">Storage</label>
                    <input id="stock-storage" className={inputCls} value={stockForm.storage} onChange={(e) => setStockForm({ ...stockForm, storage: e.target.value })} placeholder="Walk-in, dry store…" /></span>
                </div>
                <button type="submit" disabled={busy} className={`${btnMain} mt-3`} style={{ backgroundColor: PURPLE }}>Save count</button>
              </form>

              <div className={`${panel} p-4`}>
                <h3 className="font-bold uppercase tracking-wide">Stock on hand</h3>
                {board.stock.length === 0 && <p className="mt-2 text-sm">Nothing counted yet. Counts drive par ordering — stale counts are labelled, never refreshed for you.</p>}
                <ul className="mt-2 space-y-2 text-sm">
                  {board.stock.map((s: any) => (
                    <li key={s.id} className="rounded border border-[#c9c5ba] bg-white px-3 py-2">
                      <strong>{s.name}</strong> · {s.qty} {s.unit}
                      {s.par != null && <> · par {s.par}</>}
                      {s.stockValue != null && <> · value {money(s.stockValue)}</>}
                      <br />
                      <span className="text-xs text-[#5c574c]">
                        {s.flags.length ? s.flags.join(' · ') : 'in stock'}
                        {s.expiryDate && <> · use by {s.expiryDate}{s.daysToExpiry != null && ` (${s.daysToExpiry < 0 ? `${-s.daysToExpiry}d past` : `${s.daysToExpiry}d left`})`}</>}
                        {' '}· counted {s.countedAt}{s.stale ? ' — stale count, recount before ordering' : ''}
                        {s.storage && <> · {s.storage}</>}
                      </span>
                    </li>
                  ))}
                </ul>
                <button type="button" disabled={busy} className={`${btnMain} mt-3`} style={{ backgroundColor: PURPLE }}
                  onClick={() => act('pass-po-generate', {})}>
                  Draft orders from par
                </button>
                <p className="mt-1 text-xs text-[#5c574c]">Drafts only, grouped by supplier and rounded up to whole cases. Concord does not contact suppliers.</p>
              </div>
            </div>

            <div className="space-y-4">
              <div className="space-y-3">
                <h3 className="font-bold uppercase tracking-wide">Purchase orders</h3>
                {board.purchaseOrders.length === 0 && <div className={`${panel} p-4 text-sm`}>No orders yet. Count stock against par, then draft orders.</div>}
                {[...board.purchaseOrders].reverse().map((po: any) => {
                  const sup = board.suppliers.find((s: any) => s.id === po.supplierId);
                  return (
                    <article key={po.id} className={ticketCls}>
                      <Clip />
                      <h4 className="font-bold">Order · {sup?.name || 'Unassigned supplier'} <span className="text-xs font-semibold uppercase tracking-wide text-[#5b2a86]">{po.status.replace('-', ' ')}</span></h4>
                      <p className="text-xs text-[#5c574c]">{po.basis} Supplier contacted by Concord: no.</p>
                      <ul className="mt-2 space-y-2 text-sm">
                        {po.lines.map((l: any) => {
                          const key = `${po.id}:${l.stockId}`;
                          const remaining = Math.round((l.qtyOrdered - l.receivedQty) * 100) / 100;
                          return (
                            <li key={l.stockId} className="rounded border border-[#e4e0d4] px-2 py-2">
                              <strong>{l.name}</strong>: order {l.qtyOrdered} {l.unit}
                              {l.cases != null && <> ({l.cases} case{l.cases === 1 ? '' : 's'} of {l.caseSize}; on hand {l.onHand}, par {l.par}, need {l.need})</>}
                              {' '}· received {l.receivedQty}
                              {remaining > 0 && po.status !== 'received' && (
                                <span className="mt-1 flex flex-wrap items-end gap-2">
                                  <span><label className={labelCls} htmlFor={`recv-${key}`}>Received qty</label>
                                    <input id={`recv-${key}`} className={`${inputCls} w-24`} inputMode="decimal"
                                      value={receiveQty[key] ?? String(remaining)}
                                      onChange={(e) => setReceiveQty({ ...receiveQty, [key]: e.target.value })} /></span>
                                  <span><label className={labelCls} htmlFor={`cost-${key}`}>New cost/unit (optional)</label>
                                    <input id={`cost-${key}`} className={`${inputCls} w-28`} inputMode="decimal"
                                      value={receiveCost[key] ?? ''}
                                      onChange={(e) => setReceiveCost({ ...receiveCost, [key]: e.target.value })} /></span>
                                  <button type="button" disabled={busy} className={btnQuiet}
                                    onClick={() => act('pass-po-receive', { poId: po.id, lines: [{ stockId: l.stockId, receivedQty: numOrNull(receiveQty[key] ?? String(remaining)), newCostPerUnit: numOrNull(receiveCost[key] ?? '') ?? undefined }] })}>
                                    Receive {l.name}
                                  </button>
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                      {po.status === 'draft' && (
                        <button type="button" disabled={busy} className={`${btnQuiet} mt-3`}
                          onClick={() => act('pass-po-mark-sent', { poId: po.id })}>
                          I sent this myself — record as sent
                        </button>
                      )}
                      {po.status === 'received' && <p className="mt-2 text-sm font-semibold text-[#3d1a5e]">Received in full and recorded — ticket spiked.</p>}
                    </article>
                  );
                })}
              </div>

              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act('pass-waste-add', { item: wasteForm.item, qty: numOrNull(wasteForm.qty), unit: wasteForm.unit, reason: wasteForm.reason, costImpact: numOrNull(wasteForm.costImpact) ?? 0, date })
                  .then((r) => r && setWasteForm({ item: '', qty: '', unit: 'kg', reason: 'spoilage', costImpact: '' }));
              }}>
                <h3 className="font-bold uppercase tracking-wide">Waste log</h3>
                <div className="mt-3 grid grid-cols-3 gap-3">
                  <span><label className={labelCls} htmlFor="waste-item">Item</label>
                    <input id="waste-item" className={inputCls} value={wasteForm.item} onChange={(e) => setWasteForm({ ...wasteForm, item: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="waste-qty">Qty</label>
                    <input id="waste-qty" className={inputCls} inputMode="decimal" value={wasteForm.qty} onChange={(e) => setWasteForm({ ...wasteForm, qty: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="waste-unit">Unit</label>
                    <input id="waste-unit" className={inputCls} value={wasteForm.unit} onChange={(e) => setWasteForm({ ...wasteForm, unit: e.target.value })} /></span>
                  <span><label className={labelCls} htmlFor="waste-reason">Reason</label>
                    <select id="waste-reason" className={inputCls} value={wasteForm.reason} onChange={(e) => setWasteForm({ ...wasteForm, reason: e.target.value })}>
                      <option value="spoilage">Spoilage</option><option value="overproduction">Overproduction</option>
                      <option value="prep_waste">Prep waste</option><option value="customer_return">Customer return</option><option value="other">Other</option>
                    </select></span>
                  <span><label className={labelCls} htmlFor="waste-cost">Cost impact (your figure)</label>
                    <input id="waste-cost" className={inputCls} inputMode="decimal" value={wasteForm.costImpact} onChange={(e) => setWasteForm({ ...wasteForm, costImpact: e.target.value })} /></span>
                </div>
                <button type="submit" disabled={busy} className={`${btnQuiet} mt-3`}>Log waste</button>
                <p className="mt-2 text-sm">
                  Totals by unit: {Object.entries(board.waste.totalsByUnit).map(([u, q]: any) => `${q} ${u}`).join(' · ') || 'none logged'}
                  {' '}· cost impact {money(board.waste.totalCostImpact)}
                </p>
                <p className="text-xs text-[#5c574c]">{board.waste.basis}</p>
              </form>

              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act('pass-temp-log', { area: tempForm.area, kind: tempForm.kind, tempF: numOrNull(tempForm.tempF), date })
                  .then((r) => r && setTempForm({ area: '', kind: 'cold', tempF: '' }));
              }}>
                <h3 className="font-bold uppercase tracking-wide">Temperature log</h3>
                <div className="mt-3 grid grid-cols-3 gap-3">
                  <span><label className={labelCls} htmlFor="temp-area">Unit / area</label>
                    <input id="temp-area" className={inputCls} value={tempForm.area} onChange={(e) => setTempForm({ ...tempForm, area: e.target.value })} placeholder="Walk-in" required /></span>
                  <span><label className={labelCls} htmlFor="temp-kind">Kind</label>
                    <select id="temp-kind" className={inputCls} value={tempForm.kind} onChange={(e) => setTempForm({ ...tempForm, kind: e.target.value })}>
                      <option value="cold">Cold (41 °F or below)</option><option value="hot">Hot hold (135 °F or above)</option>
                    </select></span>
                  <span><label className={labelCls} htmlFor="temp-value">Reading °F</label>
                    <input id="temp-value" className={inputCls} inputMode="decimal" value={tempForm.tempF} onChange={(e) => setTempForm({ ...tempForm, tempF: e.target.value })} required /></span>
                </div>
                <button type="submit" disabled={busy} className={`${btnQuiet} mt-3`}>Log reading</button>
                <ul className="mt-2 space-y-1 text-sm">
                  {[...board.temps].reverse().slice(0, 6).map((t: any) => (
                    <li key={t.id}>{t.date} · {t.area} · {t.tempF} °F · <strong>{t.flag.replaceAll('-', ' ')}</strong></li>
                  ))}
                </ul>
                <p className="mt-1 text-xs text-[#5c574c]">Reference points from the FDA Food Code. This log is your record; your health inspector has the final say — Concord does not certify food safety.</p>
              </form>
            </div>
          </section>
        )}

        {room === 'prep' && (
          <section aria-label="Prep" className="mt-4 grid gap-4 xl:grid-cols-[minmax(340px,460px)_1fr]">
            <form className={`${panel} p-4`} onSubmit={(e) => {
              e.preventDefault();
              act('pass-prep-save', {
                date: prepForm.date, covers: numOrNull(prepForm.covers),
                tasks: prepForm.tasks.filter((t: any) => t.name.trim()).map((t: any) => ({
                  name: t.name, station: t.station, qtyPerCover: numOrNull(t.qtyPerCover), unit: t.unit,
                })),
              }).then((r) => r && setPrepForm({ date, covers: '', tasks: [{ name: '', station: 'Larder', qtyPerCover: '', unit: 'portions' }] }));
            }}>
              <h3 className="font-bold uppercase tracking-wide">Prep list scaled to covers</h3>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <span><label className={labelCls} htmlFor="prep-date">Prep date</label>
                  <input id="prep-date" type="date" className={inputCls} value={prepForm.date} onChange={(e) => setPrepForm({ ...prepForm, date: e.target.value })} required /></span>
                <span><label className={labelCls} htmlFor="prep-covers">Covers to prep for</label>
                  <input id="prep-covers" className={inputCls} inputMode="numeric" value={prepForm.covers} onChange={(e) => setPrepForm({ ...prepForm, covers: e.target.value })} placeholder={`Book says ${tonight.covers} accepted`} required /></span>
              </div>
              <p className="mt-1 text-xs text-[#5c574c]">Tonight&apos;s book: {tonight.covers} accepted covers, {tonight.requestedCovers} requested. You choose the prep number — no forecast is invented.</p>
              {prepForm.tasks.map((t: any, i: number) => (
                <div key={i} className="mt-2 grid grid-cols-[1fr_110px_84px_84px] gap-1.5">
                  <input aria-label={`Prep task ${i + 1} name`} className={inputCls} value={t.name} placeholder="Portion salmon"
                    onChange={(e) => { const tasks = [...prepForm.tasks]; tasks[i] = { ...t, name: e.target.value }; setPrepForm({ ...prepForm, tasks }); }} />
                  <input aria-label={`Prep task ${i + 1} station`} className={inputCls} value={t.station} placeholder="Station"
                    onChange={(e) => { const tasks = [...prepForm.tasks]; tasks[i] = { ...t, station: e.target.value }; setPrepForm({ ...prepForm, tasks }); }} />
                  <input aria-label={`Prep task ${i + 1} quantity per cover`} className={inputCls} inputMode="decimal" value={t.qtyPerCover} placeholder="Per cover"
                    onChange={(e) => { const tasks = [...prepForm.tasks]; tasks[i] = { ...t, qtyPerCover: e.target.value }; setPrepForm({ ...prepForm, tasks }); }} />
                  <input aria-label={`Prep task ${i + 1} unit`} className={inputCls} value={t.unit} placeholder="portions"
                    onChange={(e) => { const tasks = [...prepForm.tasks]; tasks[i] = { ...t, unit: e.target.value }; setPrepForm({ ...prepForm, tasks }); }} />
                </div>
              ))}
              <button type="button" className={`${btnLink} mt-2`}
                onClick={() => setPrepForm({ ...prepForm, tasks: [...prepForm.tasks, { name: '', station: 'Hot line', qtyPerCover: '', unit: 'portions' }] })}>
                Add prep task
              </button>
              <br />
              <button type="submit" disabled={busy} className={`${btnMain} mt-3`} style={{ backgroundColor: PURPLE }}>Save prep list</button>
            </form>
            <div className="space-y-3">
              {board.prepLists.length === 0 && <div className={`${panel} p-4 text-sm`}>No prep lists yet. One list, one state — the rail ticket and this room always agree.</div>}
              {[...board.prepLists].reverse().map((p: any) => (
                <article key={p.id} className={ticketCls}>
                  <Clip />
                  <h3 className="font-bold">Prep · {p.date} · {p.covers} covers <span className="text-xs font-semibold uppercase tracking-wide text-[#5b2a86]">{p.doneCount} of {p.tasks.length} done{p.status === 'finished' ? ' — finished, spiked' : ''}</span></h3>
                  {[...new Set(p.tasks.map((t: any) => t.station))].map((station: any) => (
                    <div key={station} className="mt-2">
                      <p className="text-[11px] font-bold uppercase tracking-[0.15em] text-[#5c574c]">{station}</p>
                      <ul className="mt-1 space-y-1">
                        {p.tasks.map((t: any, i: number) => t.station !== station ? null : (
                          <li key={i}>
                            <label className="flex items-center gap-2 text-sm">
                              <input type="checkbox" checked={prepOverride[`${p.id}:${i}`] ?? t.done} className="h-5 w-5 accent-[#5b2a86]"
                                aria-label={`${t.name} done`}
                                onChange={async (e) => {
                                  const key = `${p.id}:${i}`; const want = e.target.checked;
                                  setPrepOverride((o) => ({ ...o, [key]: want }));
                                  const r = await act('pass-prep-toggle', { prepId: p.id, taskIndex: i, done: want });
                                  if (!r) setPrepOverride((o) => { const n = { ...o }; delete n[key]; return n; });
                                }} />
                              <span className={(prepOverride[`${p.id}:${i}`] ?? t.done) ? 'line-through opacity-60' : ''}>
                                {t.name}{t.scaledQty != null && <> — {t.scaledQty} {t.unit} <span className="text-xs text-[#5c574c]">({t.qtyPerCover} per cover × {p.covers})</span></>}
                              </span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </article>
              ))}
            </div>
          </section>
        )}

        {room === 'floor' && (
          <section aria-label="Floor and book" className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h3 className="font-bold uppercase tracking-wide">Floor plan · {board.tables.length} tables · {tonight.seatsTotal} seats</h3>
                {board.tables.length === 0 && <p className="mt-2 text-sm">No tables yet — the count above and the plan below always agree because they read the same records.</p>}
                <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {board.tables.map((t: any) => (
                    <li key={t.id} className={`rounded border px-3 py-3 text-sm ${t.status === 'occupied' ? 'border-[#5b2a86] bg-[#efe9f7]' : 'border-[#c9c5ba] bg-white'}`}>
                      <strong className="text-base">{t.label}</strong><br />
                      seats {t.seats} · {t.section}<br />
                      <span className="font-semibold">{t.status.replace('-', ' ')}</span>
                      {t.status === 'needs-clearing' && (
                        <button type="button" disabled={busy} className={`${btnLink} block mt-1`}
                          onClick={() => act('pass-table-save', { id: t.id, label: t.label, seats: t.seats, section: t.section, status: 'free' }, `${t.label} cleared and free.`)}>
                          Mark {t.label} cleared
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                <form className="mt-4 grid grid-cols-4 gap-2" onSubmit={(e) => {
                  e.preventDefault();
                  act('pass-table-save', { label: tableForm.label, seats: numOrNull(tableForm.seats), section: tableForm.section }, 'Table saved on the floor plan.')
                    .then((r) => r && setTableForm({ label: '', seats: '4', section: 'Main' }));
                }}>
                  <span><label className={labelCls} htmlFor="table-label">Table label</label>
                    <input id="table-label" className={inputCls} value={tableForm.label} onChange={(e) => setTableForm({ ...tableForm, label: e.target.value })} placeholder="T5" required /></span>
                  <span><label className={labelCls} htmlFor="table-seats">Seats</label>
                    <input id="table-seats" className={inputCls} inputMode="numeric" value={tableForm.seats} onChange={(e) => setTableForm({ ...tableForm, seats: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="table-section">Section</label>
                    <input id="table-section" className={inputCls} value={tableForm.section} onChange={(e) => setTableForm({ ...tableForm, section: e.target.value })} /></span>
                  <span className="flex items-end"><button type="submit" disabled={busy} className={btnQuiet}>Add table</button></span>
                </form>
              </div>

              <div className={`${panel} p-4`}>
                <h3 className="font-bold uppercase tracking-wide">Walk-in waitlist</h3>
                <form className="mt-3 grid grid-cols-4 gap-2" onSubmit={(e) => {
                  e.preventDefault();
                  act('pass-waitlist-add', { guest: waitForm.guest, partySize: numOrNull(waitForm.partySize), quotedWaitMin: numOrNull(waitForm.quoted) ?? undefined }, 'Party on the waitlist.')
                    .then((r) => r && setWaitForm({ guest: '', partySize: '2', quoted: '' }));
                }}>
                  <span><label className={labelCls} htmlFor="wait-guest">Guest</label>
                    <input id="wait-guest" className={inputCls} value={waitForm.guest} onChange={(e) => setWaitForm({ ...waitForm, guest: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="wait-party">Party size</label>
                    <input id="wait-party" className={inputCls} inputMode="numeric" value={waitForm.partySize} onChange={(e) => setWaitForm({ ...waitForm, partySize: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="wait-quoted">Wait you quoted (min, optional)</label>
                    <input id="wait-quoted" className={inputCls} inputMode="numeric" value={waitForm.quoted} onChange={(e) => setWaitForm({ ...waitForm, quoted: e.target.value })} placeholder="Blank = none quoted" /></span>
                  <span className="flex items-end"><button type="submit" disabled={busy} className={btnQuiet}>Add to waitlist</button></span>
                </form>
                <ul className="mt-3 space-y-2 text-sm">
                  {board.waitlist.map((w: any) => (
                    <li key={w.id} className="flex flex-wrap items-center gap-2 rounded border border-[#c9c5ba] bg-white px-3 py-2">
                      <strong>{w.guest}</strong> · {w.partySize} · <span className="text-[#5c574c]">{w.waitNote}</span>
                      <span className="ml-auto flex gap-2">
                        <button type="button" disabled={busy} className={btnQuiet}
                          onClick={() => act('pass-waitlist-transition', { id: w.id, to: 'seated' }, `${w.guest} seated and recorded — ticket spiked.`)}>Seat {w.guest}</button>
                        <button type="button" disabled={busy} className={btnLink}
                          onClick={() => act('pass-waitlist-transition', { id: w.id, to: 'left' }, `${w.guest} marked as left.`)}>Left</button>
                      </span>
                    </li>
                  ))}
                  {board.waitlist.length === 0 && <li className="text-[#5c574c]">Nobody waiting. Waits are only ever what the host quoted — never position × minutes.</li>}
                </ul>
              </div>
            </div>

            <div className="space-y-4">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act('pass-booking-create', {
                  guest: bookingForm.guest, partySize: numOrNull(bookingForm.partySize),
                  date: bookingForm.date, time: bookingForm.time,
                  tableId: bookingForm.tableId || undefined, notes: bookingForm.notes,
                }).then((r) => r && setBookingForm({ guest: '', partySize: '2', date, time: '19:00', tableId: '', notes: '' }));
              }}>
                <h3 className="font-bold uppercase tracking-wide">New booking request</h3>
                <div className="mt-3 grid grid-cols-3 gap-3">
                  <span><label className={labelCls} htmlFor="booking-guest">Guest name</label>
                    <input id="booking-guest" className={inputCls} value={bookingForm.guest} onChange={(e) => setBookingForm({ ...bookingForm, guest: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="booking-party">Party size</label>
                    <input id="booking-party" className={inputCls} inputMode="numeric" value={bookingForm.partySize} onChange={(e) => setBookingForm({ ...bookingForm, partySize: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="booking-table">Table (optional)</label>
                    <select id="booking-table" className={inputCls} value={bookingForm.tableId} onChange={(e) => setBookingForm({ ...bookingForm, tableId: e.target.value })}>
                      <option value="">Assign on accept</option>
                      {board.tables.map((t: any) => <option key={t.id} value={t.id}>{t.label} · seats {t.seats}</option>)}
                    </select></span>
                  <span><label className={labelCls} htmlFor="booking-date">Date</label>
                    <input id="booking-date" type="date" className={inputCls} value={bookingForm.date} onChange={(e) => setBookingForm({ ...bookingForm, date: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="booking-time">Time</label>
                    <input id="booking-time" type="time" className={inputCls} value={bookingForm.time} onChange={(e) => setBookingForm({ ...bookingForm, time: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="booking-notes">Notes</label>
                    <input id="booking-notes" className={inputCls} value={bookingForm.notes} onChange={(e) => setBookingForm({ ...bookingForm, notes: e.target.value })} placeholder="Allergy, occasion…" /></span>
                </div>
                <button type="submit" disabled={busy} className={`${btnMain} mt-3`} style={{ backgroundColor: PURPLE }}>Add booking request</button>
                <p className="mt-1 text-xs text-[#5c574c]">Lands as requested. It is only a reservation when you accept it. No deposit or payment is taken.</p>
              </form>

              <div className="space-y-3">
                <h3 className="font-bold uppercase tracking-wide">The book · {date} · {tonight.covers} accepted covers</h3>
                {board.bookings.length === 0 && <div className={`${panel} p-4 text-sm`}>No bookings for {date} yet.</div>}
                {board.bookings.map((b: any) => {
                  const table = board.tables.find((t: any) => t.id === b.tableId);
                  return (
                    <article key={b.id} className={ticketCls}>
                      <Clip />
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h4 className="font-bold">{b.time} · {b.guest} · {b.partySize} covers</h4>
                        <span className="text-xs font-bold uppercase tracking-wide text-[#5b2a86]">{b.status}</span>
                      </div>
                      <p className="text-sm text-[#3d3a31]">
                        {table ? `Table ${table.label} (seats ${table.seats})` : 'No table assigned'}
                        {b.source === 'guest-request' && ' · guest request from your page'}
                        {b.source === 'import' && ' · imported'}
                        {b.notes && <> · {b.notes}</>}
                      </p>
                      {b.status === 'requested' && <p className="text-xs font-semibold text-[#8c2f24]">Requested — not accepted yet. The guest does not have a table until you accept.</p>}
                      <div className="mt-2 flex flex-wrap items-end gap-2">
                        {b.status === 'requested' && (
                          <>
                            <span><label className={labelCls} htmlFor={`accept-table-${b.id}`}>Seat at table</label>
                              <select id={`accept-table-${b.id}`} className={`${inputCls} w-40`}
                                value={acceptTable[b.id] ?? b.tableId ?? ''}
                                onChange={(e) => setAcceptTable({ ...acceptTable, [b.id]: e.target.value })}>
                                <option value="">No table yet</option>
                                {board.tables.map((t: any) => <option key={t.id} value={t.id}>{t.label} · seats {t.seats}</option>)}
                              </select></span>
                            <button type="button" disabled={busy} className={btnMain} style={{ backgroundColor: PURPLE }}
                              onClick={() => act('pass-booking-transition', { bookingId: b.id, to: 'accepted', tableId: acceptTable[b.id] || b.tableId || undefined }, `Accepted: ${b.guest}. Now it is a reservation.`)}>
                              Accept {b.guest}
                            </button>
                          </>
                        )}
                        {b.status === 'accepted' && (
                          <>
                            <button type="button" disabled={busy} className={btnMain} style={{ backgroundColor: PURPLE }}
                              onClick={() => act('pass-booking-transition', { bookingId: b.id, to: 'seated' })}>
                              Seat {b.guest}
                            </button>
                            <button type="button" disabled={busy} className={btnQuiet}
                              onClick={() => act('pass-booking-calendar', { bookingId: b.id })}>
                              Add to Calendar
                            </button>
                            <button type="button" disabled={busy} className={btnLink}
                              onClick={() => act('pass-booking-transition', { bookingId: b.id, to: 'no-show' }, `${b.guest} marked no-show. No fee is charged here.`)}>
                              No-show
                            </button>
                          </>
                        )}
                        {b.status === 'seated' && (
                          <button type="button" disabled={busy} className={btnQuiet}
                            onClick={() => act('pass-booking-transition', { bookingId: b.id, to: 'completed' }, `${b.guest} completed — table needs clearing. Their visit can now be reviewed on your page.`)}>
                            Complete {b.guest}
                          </button>
                        )}
                        {['requested', 'accepted'].includes(b.status) && (
                          <button type="button" disabled={busy} className={btnLink}
                            onClick={() => act('pass-booking-transition', { bookingId: b.id, to: 'cancelled' }, `Booking cancelled: ${b.guest}.`)}>
                            Cancel
                          </button>
                        )}
                        {b.calendar?.confirmed && <span className="text-xs text-[#5c574c]">In Calendar (event {b.calendar.eventId}).</span>}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {room === 'schedule' && (
          <section aria-label="Schedule" className="mt-4 grid gap-4 xl:grid-cols-[minmax(340px,460px)_1fr]">
            <div className="space-y-4">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act('pass-shift-save', {
                  staffName: shiftForm.staffName, station: shiftForm.station, date: shiftForm.date,
                  start: shiftForm.start, end: shiftForm.end, ratePerHour: numOrNull(shiftForm.rate) ?? undefined,
                }).then((r) => r && setShiftForm({ ...shiftForm, staffName: '' }));
              }}>
                <h3 className="font-bold uppercase tracking-wide">Record a shift</h3>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <span><label className={labelCls} htmlFor="shift-name">Staff name</label>
                    <input id="shift-name" className={inputCls} value={shiftForm.staffName} onChange={(e) => setShiftForm({ ...shiftForm, staffName: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="shift-station">Station</label>
                    <input id="shift-station" className={inputCls} value={shiftForm.station} onChange={(e) => setShiftForm({ ...shiftForm, station: e.target.value })} /></span>
                  <span><label className={labelCls} htmlFor="shift-date">Date</label>
                    <input id="shift-date" type="date" className={inputCls} value={shiftForm.date} onChange={(e) => setShiftForm({ ...shiftForm, date: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="shift-rate">Rate per hour (optional)</label>
                    <input id="shift-rate" className={inputCls} inputMode="decimal" value={shiftForm.rate} onChange={(e) => setShiftForm({ ...shiftForm, rate: e.target.value })} placeholder="Blank = no labour cost shown" /></span>
                  <span><label className={labelCls} htmlFor="shift-start">Start</label>
                    <input id="shift-start" type="time" className={inputCls} value={shiftForm.start} onChange={(e) => setShiftForm({ ...shiftForm, start: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="shift-end">End</label>
                    <input id="shift-end" type="time" className={inputCls} value={shiftForm.end} onChange={(e) => setShiftForm({ ...shiftForm, end: e.target.value })} required /></span>
                </div>
                <button type="submit" disabled={busy} className={`${btnMain} mt-3`} style={{ backgroundColor: PURPLE }}>Save shift</button>
                <p className="mt-1 text-xs text-[#5c574c]">Recorded shifts only — not payroll, no pay is calculated for payment or sent, and no hours-law claim is made. Punches and pay live in HR.</p>
              </form>
              <div className={`${panel} p-4 text-sm`}>
                <h3 className="font-bold uppercase tracking-wide">Labour against sales</h3>
                <p className="mt-2">
                  {board.schedule.shifts} shifts · {board.schedule.hours} hours · labour cost from entered rates {money(board.schedule.labourCostKnown)}
                  {board.schedule.labourPct != null
                    ? <> · <strong>{board.schedule.labourPct}%</strong> of entered sales</>
                    : ' · labour % not shown'}
                </p>
                <p className="mt-1 text-xs text-[#5c574c]">{board.schedule.basis}</p>
                {settingsForm && (
                  <form className="mt-3 grid grid-cols-2 gap-3" onSubmit={(e) => {
                    e.preventDefault();
                    act('pass-settings-save', { weekSales: numOrNull(String(settingsForm.weekSales)) ?? 0, weekSalesBasis: settingsForm.weekSalesBasis }, 'Sales figure saved with its basis.');
                  }}>
                    <span><label className={labelCls} htmlFor="week-sales">Sales for the period</label>
                      <input id="week-sales" className={inputCls} inputMode="decimal" value={settingsForm.weekSales}
                        onChange={(e) => setSettingsForm({ ...settingsForm, weekSales: e.target.value })} placeholder="Your figure" /></span>
                    <span><label className={labelCls} htmlFor="week-sales-basis">Which period / source</label>
                      <input id="week-sales-basis" className={inputCls} value={settingsForm.weekSalesBasis}
                        onChange={(e) => setSettingsForm({ ...settingsForm, weekSalesBasis: e.target.value })} placeholder="Week of … from till report" /></span>
                    <button type="submit" disabled={busy} className={btnQuiet}>Save sales figure</button>
                  </form>
                )}
                <p className="mt-3 text-xs text-[#5c574c]">
                  Ecosystem: <Link className="underline" href="/lenses/hr">HR Punch Clock</Link> for punches and pay (link only — shifts recorded here are not sent there automatically).
                </p>
              </div>
            </div>
            <div className={`${panel} p-4`}>
              <h3 className="font-bold uppercase tracking-wide">Shifts by station</h3>
              {board.shifts.length === 0 && <p className="mt-2 text-sm">No shifts recorded. Add who is on which station, and a rate only if you want labour cost shown.</p>}
              {[...new Set(board.shifts.map((s: any) => s.station || 'Unassigned'))].map((station: any) => (
                <div key={station} className="mt-3">
                  <p className="text-[11px] font-bold uppercase tracking-[0.15em] text-[#5c574c]">{station}</p>
                  <ul className="mt-1 space-y-1 text-sm">
                    {board.shifts.filter((s: any) => (s.station || 'Unassigned') === station)
                      .sort((a: any, b: any) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`))
                      .map((s: any) => (
                        <li key={s.id} className="flex flex-wrap gap-2 rounded border border-[#e4e0d4] bg-white px-3 py-2">
                          <strong>{s.staffName}</strong> · {s.date} {s.start}–{s.end} · {s.hours}h
                          <span className="text-[#5c574c]">{s.labourCost == null ? 'no rate entered — labour cost unknown' : `labour ${money(s.labourCost)} at ${money(s.ratePerHour)}/h entered`}</span>
                          <button type="button" disabled={busy} className={`${btnLink} ml-auto`}
                            onClick={() => act('pass-shift-delete', { id: s.id }, `Shift deleted: ${s.staffName} ${s.date}.`)}>Delete</button>
                        </li>
                      ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}

        {room === 'page' && settingsForm && (
          <section aria-label="Restaurant page and reviews" className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className="space-y-4">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act('pass-settings-save', {
                  name: settingsForm.name, currency: settingsForm.currency || '',
                  hours: settingsForm.hours, address: settingsForm.address, cuisine: settingsForm.cuisine,
                  targetFoodCostPct: numOrNull(settingsForm.target) ?? undefined,
                  published: settingsForm.published,
                }, settingsForm.published ? 'Page published in this app — preview on the right is what guests see here.' : 'Page settings saved. Page stays unpublished.');
              }}>
                <h3 className="font-bold uppercase tracking-wide">Your restaurant page</h3>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <span><label className={labelCls} htmlFor="page-name">Restaurant name</label>
                    <input id="page-name" className={inputCls} value={settingsForm.name} onChange={(e) => setSettingsForm({ ...settingsForm, name: e.target.value })} placeholder="Name your restaurant" /></span>
                  <span><label className={labelCls} htmlFor="page-currency">Currency code you use</label>
                    <input id="page-currency" className={inputCls} value={settingsForm.currency} maxLength={3}
                      onChange={(e) => setSettingsForm({ ...settingsForm, currency: e.target.value.toUpperCase() })} placeholder="USD" /></span>
                  <span><label className={labelCls} htmlFor="page-cuisine">Cuisine</label>
                    <input id="page-cuisine" className={inputCls} value={settingsForm.cuisine} onChange={(e) => setSettingsForm({ ...settingsForm, cuisine: e.target.value })} /></span>
                  <span><label className={labelCls} htmlFor="page-hours">Hours (your words)</label>
                    <input id="page-hours" className={inputCls} value={settingsForm.hours} onChange={(e) => setSettingsForm({ ...settingsForm, hours: e.target.value })} placeholder="Tue–Sat 17:00–22:00" /></span>
                  <span className="col-span-2"><label className={labelCls} htmlFor="page-address">Address</label>
                    <input id="page-address" className={inputCls} value={settingsForm.address} onChange={(e) => setSettingsForm({ ...settingsForm, address: e.target.value })} /></span>
                  <span><label className={labelCls} htmlFor="page-target">Default target food cost %</label>
                    <input id="page-target" className={inputCls} inputMode="decimal" value={settingsForm.target} onChange={(e) => setSettingsForm({ ...settingsForm, target: e.target.value })} /></span>
                  <label className="flex items-end gap-2 pb-2 text-sm font-medium">
                    <input type="checkbox" className="h-5 w-5 accent-[#5b2a86]" checked={settingsForm.published}
                      onChange={(e) => setSettingsForm({ ...settingsForm, published: e.target.checked })} />
                    Publish page in this app
                  </label>
                </div>
                <button type="submit" disabled={busy} className={`${btnMain} mt-3`} style={{ backgroundColor: PURPLE }}>Save page</button>
                <p className="mt-1 text-xs text-[#5c574c]">Publishing shows the preview here and lets guest requests land in your book as requested. A signed-out public page and photo uploads are not built yet — listed below, not implied.</p>
              </form>

              <div className={`${panel} p-4`}>
                <h3 className="font-bold uppercase tracking-wide">Guest preview {board.settings.published ? '(published)' : '(not published)'}</h3>
                <p className="mt-2 text-xl font-bold">{board.settings.name || 'Your restaurant'}</p>
                <p className="text-sm text-[#3d3a31]">
                  {[board.settings.cuisine, board.settings.hours, board.settings.address].filter(Boolean).join(' · ') || 'Add cuisine, hours and address so guests see the right details.'}
                </p>
                <p className="mt-1 text-sm">
                  {board.reviewsSummary.average != null
                    ? <><strong>{board.reviewsSummary.average} of 5</strong> from {board.reviewsSummary.count} verified-visit review{board.reviewsSummary.count === 1 ? '' : 's'} on this page.</>
                    : 'No verified-visit reviews yet — no rating is shown rather than an invented one.'}
                </p>
                <ul className="mt-3 space-y-2">
                  {board.dishes.map((d: any) => (
                    <li key={d.id} className="rounded border border-[#e4e0d4] bg-white px-3 py-2 text-sm">
                      <span className="flex justify-between gap-2"><strong>{d.name}</strong><span>{d.price == null ? 'price not listed' : money(d.price)}</span></span>
                      <AllergenLine dish={d} />
                      {d.nutrition && <span className="text-xs text-[#5c574c]">{d.nutrition.kcal} kcal · source: {d.nutrition.source}</span>}
                    </li>
                  ))}
                  {board.dishes.length === 0 && <li className="text-sm text-[#5c574c]">Menu is empty — dishes you cost appear here with allergens named.</li>}
                </ul>
                <form className="mt-4 border-t border-[#d5d1c6] pt-3" onSubmit={(e) => {
                  e.preventDefault();
                  act('pass-booking-create', {
                    guest: guestForm.guest, partySize: numOrNull(guestForm.partySize),
                    date: guestForm.date, time: guestForm.time, notes: guestForm.notes, source: 'guest-request',
                  }).then((r) => r && setGuestForm({ guest: '', partySize: '2', date, time: '19:00', notes: '' }));
                }}>
                  <h4 className="font-bold">Request a table</h4>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    <span><label className={labelCls} htmlFor="guest-name">Your name</label>
                      <input id="guest-name" className={inputCls} value={guestForm.guest} onChange={(e) => setGuestForm({ ...guestForm, guest: e.target.value })} required /></span>
                    <span><label className={labelCls} htmlFor="guest-party">Party size</label>
                      <input id="guest-party" className={inputCls} inputMode="numeric" value={guestForm.partySize} onChange={(e) => setGuestForm({ ...guestForm, partySize: e.target.value })} required /></span>
                    <span><label className={labelCls} htmlFor="guest-date">Date</label>
                      <input id="guest-date" type="date" className={inputCls} value={guestForm.date} onChange={(e) => setGuestForm({ ...guestForm, date: e.target.value })} required /></span>
                    <span><label className={labelCls} htmlFor="guest-time">Time</label>
                      <input id="guest-time" type="time" className={inputCls} value={guestForm.time} onChange={(e) => setGuestForm({ ...guestForm, time: e.target.value })} required /></span>
                    <span className="col-span-2"><label className={labelCls} htmlFor="guest-notes">Notes for the kitchen</label>
                      <input id="guest-notes" className={inputCls} value={guestForm.notes} onChange={(e) => setGuestForm({ ...guestForm, notes: e.target.value })} placeholder="Allergies, occasion…" /></span>
                  </div>
                  <button type="submit" disabled={busy} className={`${btnMain} mt-3`} style={{ backgroundColor: PURPLE }}>Send table request</button>
                  <p className="mt-1 text-xs text-[#5c574c]">A request, not a reservation — the restaurant accepts it in the book. No payment or deposit is taken.</p>
                </form>
              </div>
            </div>

            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h3 className="font-bold uppercase tracking-wide">Reviews on your page</h3>
                <p className="mt-1 text-xs text-[#5c574c]">{board.reviewsSummary.basis}
                  {board.reviewsSummary.legacyUnverifiedCount > 0 && <> {board.reviewsSummary.legacyUnverifiedCount} legacy unverified review(s) shown below, excluded.</>}</p>
                <form className="mt-3 grid grid-cols-3 gap-2" onSubmit={(e) => {
                  e.preventDefault();
                  act('pass-review-create', { bookingId: reviewForm.bookingId, rating: numOrNull(reviewForm.rating), text: reviewForm.text }, 'Review recorded from a completed visit.')
                    .then((r) => r && setReviewForm({ bookingId: '', rating: '5', text: '' }));
                }}>
                  <span><label className={labelCls} htmlFor="review-booking">Completed visit</label>
                    <select id="review-booking" className={inputCls} value={reviewForm.bookingId} onChange={(e) => setReviewForm({ ...reviewForm, bookingId: e.target.value })} required>
                      <option value="">Choose a completed booking</option>
                      {board.allBookings.filter((b: any) => b.status === 'completed').map((b: any) => (
                        <option key={b.id} value={b.id}>{b.date} {b.time} · {b.guest} · {b.partySize}</option>
                      ))}
                    </select></span>
                  <span><label className={labelCls} htmlFor="review-rating">Rating 1–5</label>
                    <input id="review-rating" className={inputCls} inputMode="numeric" min={1} max={5} value={reviewForm.rating} onChange={(e) => setReviewForm({ ...reviewForm, rating: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="review-text">Review text</label>
                    <input id="review-text" className={inputCls} value={reviewForm.text} onChange={(e) => setReviewForm({ ...reviewForm, text: e.target.value })} required /></span>
                  <button type="submit" disabled={busy} className={btnQuiet}>Record review</button>
                </form>
                <div className="mt-3 space-y-3">
                  {board.reviews.length === 0 && <p className="text-sm">No reviews yet. A review can only follow a completed booking — owners cannot review themselves into a rating.</p>}
                  {[...board.reviews].reverse().map((r: any) => (
                    <article key={r.id} className={ticketCls}>
                      <Clip />
                      <p className="font-bold">{r.rating} of 5 · {r.guest}</p>
                      <p className="text-sm">{r.text}</p>
                      <p className="mt-1 text-xs text-[#5c574c]">{r.verifiedVisitBasis}</p>
                      {r.reply
                        ? <p className="mt-2 rounded bg-[#efe9f7] px-3 py-2 text-sm"><strong>Owner reply:</strong> {r.reply.text}</p>
                        : (
                          <form className="mt-2 flex gap-2" onSubmit={(e) => {
                            e.preventDefault();
                            act('pass-review-reply', { reviewId: r.id, text: replyText[r.id] || '' });
                          }}>
                            <span className="flex-1"><label className={labelCls} htmlFor={`reply-${r.id}`}>Your reply</label>
                              <input id={`reply-${r.id}`} className={inputCls} value={replyText[r.id] || ''}
                                onChange={(e) => setReplyText({ ...replyText, [r.id]: e.target.value })} required /></span>
                            <span className="flex items-end">
                              <button type="submit" disabled={busy} className={btnMain} style={{ backgroundColor: PURPLE }}>Post reply</button>
                            </span>
                          </form>
                        )}
                    </article>
                  ))}
                </div>
              </div>

              <div className={`${panel} p-4`}>
                <h3 className="font-bold uppercase tracking-wide">Your records in and out</h3>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" disabled={busy} className={btnQuiet} onClick={() => download('json')}>Export everything (JSON)</button>
                  <button type="button" disabled={busy} className={btnQuiet} onClick={() => download('csv')}>Export menu costs (CSV)</button>
                  <button type="button" disabled={busy} className={btnQuiet}
                    onClick={() => act('pass-legacy-import', {})}>
                    Bring in older Food records
                  </button>
                </div>
                <p className="mt-1 text-xs text-[#5c574c]">Older floor tables, diner bookings and page reviews copy in once and dedupe on re-run. Legacy bookings land as requested; legacy reviews stay labelled unverified. Originals are untouched.</p>
                <form className="mt-4" onSubmit={(e) => { e.preventDefault(); doImport(); }}>
                  <div className="grid grid-cols-[160px_1fr] gap-2">
                    <span><label className={labelCls} htmlFor="import-kind">Import kind</label>
                      <select id="import-kind" className={inputCls} value={importForm.kind} onChange={(e) => setImportForm({ ...importForm, kind: e.target.value })}>
                        <option value="bookings">Bookings</option><option value="dishes">Dishes</option><option value="stock">Stock</option>
                      </select></span>
                    <span><label className={labelCls} htmlFor="import-text">Rows — JSON list or CSV with header</label>
                      <textarea id="import-text" className={inputCls} rows={4} value={importForm.text}
                        onChange={(e) => setImportForm({ ...importForm, text: e.target.value })}
                        placeholder={'guest,partySize,date,time\nExample Guest,2,2026-12-31,19:00'} /></span>
                  </div>
                  <button type="submit" disabled={busy} className={`${btnQuiet} mt-2`}>Import rows</button>
                  <p className="mt-1 text-xs text-[#5c574c]">Duplicates are skipped and rejected rows are named with reasons. Imported bookings land as requested; imported dishes keep allergens unknown until you declare them.</p>
                </form>
                <h4 className="mt-4 font-bold uppercase tracking-wide text-sm">Recent recorded actions</h4>
                <ul className="mt-1 space-y-1 text-xs text-[#3d3a31]">
                  {board.audit.slice(0, 8).map((a: any) => (
                    <li key={a.id}>{a.at.slice(0, 16).replace('T', ' ')} · {a.detail}{a.spiked ? ' · spiked' : ''}</li>
                  ))}
                  {board.audit.length === 0 && <li>Nothing recorded yet.</li>}
                </ul>
              </div>
            </div>
          </section>
        )}

        <footer className="mt-8 border-t border-[#c9c5ba] pt-3 text-xs text-[#5c574c]">
          <p>
            Ecosystem: <Link className="underline" href="/lenses/calendar">Calendar</Link> (accepted bookings transfer with dedupe, verified above) ·{' '}
            <Link className="underline" href="/lenses/hr">HR Punch Clock</Link> (link only — shifts are not sent automatically) ·{' '}
            <Link className="underline" href="/lenses/food">Food Counter</Link> (link only — home cooking stays there; older records import explicitly in Page).
          </p>
          <p className="mt-1">
            Not built / unsurfaced, named: payments, deposits, POS and delivery ordering (money off); signed-out public page and photo uploads;
            public restaurant directory, rankings, tips, check-ins and collections from the old Yelp-style surface; brewery finder;
            staff roles/permissions beyond this operator account; supplier messaging (orders are your records).
            Manifest entry for /lenses/restaurant is held for the Home pass.
          </p>
        </footer>
      </div>
    </div>
  );
}
