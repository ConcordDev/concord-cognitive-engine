'use client';

/**
 * Fashion — The Cleaner's Rail (approved look 2026-12-22 17:28 ET).
 * Garment bags on a chrome rail, paper tags, periwinkle sole action.
 * Rooms once: Closet · Today · Log · Plans · Pass on · Friends.
 * Honesty: one state per piece in words (Clean / Dirty / At cleaner /
 * Lent out / Worn today), derived once server-side so tag and label
 * always agree. The bag lifts only on recorded wear; same piece + date
 * never double-counts. At-cleaner and lent pieces cannot be worn or
 * suggested. Today's pick is rule-based from clean pieces with basis
 * and exclusions named — not AI, not a forecast; weather is Open-Meteo
 * with source/coords/fetched-at or a temperature you entered,
 * labelled. Costs are operator-currency records; cost-per-wear is
 * arithmetic, no value judgement. Resale is a record of asking
 * elsewhere — Concord sells nothing, no estimate invented. Sharing an
 * outfit posts it to the Concord feed; lending/borrowing records
 * notify nobody. No motorised rail or auto-stop is claimed — the rail
 * is a picture of your records. The earlier tools are in the Studio
 * room (FashionTools.tsx).
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import Link from 'next/link';
import { lensRun } from '@/lib/api/client';
import { FashionTools } from './FashionTools';
import './cleanersrail.css';

type Room = 'closet' | 'today' | 'log' | 'plans' | 'passon' | 'friends' | 'tools';
const ROOMS: { id: Room; label: string }[] = [
  { id: 'closet', label: 'Closet' }, { id: 'today', label: 'Today' },
  { id: 'log', label: 'Log' }, { id: 'plans', label: 'Plans' },
  { id: 'passon', label: 'Pass on' }, { id: 'friends', label: 'Friends' },
  { id: 'tools', label: 'Studio' },
];
const PERI = 'var(--cr-peri)';
const panel = 'rounded-xl border border-[color:var(--cr-line)] bg-[color:var(--cr-card)] shadow-[0_2px_10px_var(--cr-lift)]';
const inputCls = 'w-full rounded-lg border border-[color:var(--cr-line-2)] bg-[color:var(--cr-card)] px-2.5 py-2 text-sm text-[color:var(--cr-ink)] placeholder:text-[color:var(--cr-faint)] focus:outline-none focus:ring-2 focus:ring-[color:color-mix(in_srgb,var(--cr-peri)_30%,transparent)]';
const labelCls = 'block text-[11px] font-bold uppercase tracking-[0.13em] text-[color:var(--cr-muted)]';
const btnMain = 'min-h-[40px] rounded-lg px-4 py-2 text-sm font-bold text-[color:var(--cr-on-peri)] disabled:opacity-50';
const btnQuiet = 'min-h-[40px] rounded-lg border border-[color:var(--cr-muted)] bg-[color:var(--cr-card)] px-3 py-1.5 text-sm font-medium text-[color:var(--cr-ink)] hover:bg-[color:var(--cr-wash)] disabled:opacity-50';
const btnLink = 'text-xs font-medium text-[color:var(--cr-muted)] underline-offset-2 hover:underline disabled:opacity-50';
const chip = 'rounded-full border border-[color:var(--cr-line)] bg-[color:var(--cr-wash)] px-2 py-0.5 text-[11px] font-bold text-[color:var(--cr-ink-2)]';
const CATEGORIES = ['top', 'bottom', 'dress', 'outerwear', 'shoes', 'accessory', 'bag', 'activewear', 'underwear'];
const GARMENT: Record<string, string> = {
  navy: '#26355e', black: '#26262b', cream: '#efe6d4', white: '#f7f7f5', denim: '#3d5a80',
  blue: '#4a6fa5', grey: '#8b8f98', gray: '#8b8f98', charcoal: '#3c3f45', olive: '#6b7248',
  brown: '#7a5c42', camel: '#c8a87e', beige: '#e3d5bd', red: '#a63d40', green: '#4f772d',
  pink: '#e8b4c8', blush: '#ecc9c0', lavender: '#c5b8e0', yellow: '#e3c878', rust: '#b65c38',
  khaki: '#a89a72', burgundy: '#6e2b3a', teal: '#2a7f7f', orange: '#d97b36',
};
const garmentColor = (item: any) => GARMENT[String(item.color || '').toLowerCase()] || 'var(--cr-line-3)';
const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function railWords(message: string): string {
  if (/STATE unavailable/i.test(message)) return 'The rail could not reach its records just now — nothing was changed. Try again in a moment.';
  if (/item not found/i.test(message)) return 'That piece is no longer on your rail — nothing was changed.';
  if (/outfit not found/i.test(message)) return 'That outfit is no longer here — nothing was changed.';
  return message;
}

async function runRaw(action: string, input: Record<string, unknown> = {}) {
  const r: any = await lensRun({ domain: 'fashion', action, input, inlineError: true });
  const macro = r?.data?.result ?? r?.data ?? r;
  if (r?.data?.ok === false) throw new Error(railWords(r.data.error || `${action} failed`));
  if (macro?.ok === false) throw new Error(railWords(macro.error || `${action} failed`));
  const data = macro?.result ?? macro;
  return { data, note: (macro?.note || data?.note) as string | undefined };
}

// Asks on the rail, in place, before anything is deleted. No browser dialog.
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

export default function CleanersRail() {
  const [room, setRoom] = useState<Room>('closet');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [board, setBoard] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [selectedId, setSelectedId] = useState('');
  const [pieceForm, setPieceForm] = useState({ name: '', category: 'top', color: '', season: 'all', cost: '', brand: '', photo: '' });
  const [lendForm, setLendForm] = useState({ person: '', returnDate: '' });
  const [weatherForm, setWeatherForm] = useState({ lat: '', lon: '', temp: '', kind: 'clear', occasion: 'casual' });
  const [weather, setWeather] = useState<any>(null);
  const [pick, setPick] = useState<any>(null);
  const [outfitForm, setOutfitForm] = useState({ name: '', occasion: 'casual', pieceIds: [] as string[] });
  const [reminderDate, setReminderDate] = useState('');
  const [logMonth, setLogMonth] = useState(todayLocal().slice(0, 7));
  const [planForms, setPlanForms] = useState({ packing: '', destination: '', capsule: '', capsuleTarget: '', lookbook: '', wish: '', wishPrice: '' });
  const [resaleForm, setResaleForm] = useState({ itemId: '', askingPrice: '', channel: 'local', condition: 'good' });
  const [borrowForm, setBorrowForm] = useState({ name: '', from: '', returnDate: '' });
  const [shareForm, setShareForm] = useState({ outfitId: '', caption: '' });
  const [feed, setFeed] = useState<any[]>([]);
  const [currencyForm, setCurrencyForm] = useState('');

  const load = useCallback(async () => {
    const { data } = await runRaw('rail-board', { today: todayLocal() });
    setBoard(data);
    setCurrencyForm(data.settings?.currency || '');
    setSelectedId((prev) => (data.items?.some((i: any) => i.id === prev) ? prev : data.items?.[0]?.id || ''));
    return data;
  }, []);
  const loadFeed = useCallback(async () => {
    const { data } = await runRaw('social-feed', { limit: 30 });
    setFeed(data.posts || []);
  }, []);

  useEffect(() => {
    load().catch((e) => setLoadError(String(e.message || e))).finally(() => setLoading(false));
  }, [load]);
  useEffect(() => { if (room === 'friends') loadFeed().catch(() => {}); }, [room, loadFeed]);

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

  const items: any[] = board?.items || [];
  const selected = items.find((i) => i.id === selectedId) || null;
  const currency = board?.settings?.currency || '';
  const money = (n: number) => currency ? `${currency} ${Number(n).toFixed(2)}` : Number(n).toFixed(2);
  const visible = useMemo(() => items.filter((i) => {
    if (category !== 'all' && i.category !== category) return false;
    const q = search.trim().toLowerCase();
    return !q || i.name.toLowerCase().includes(q) || (i.color || '').includes(q)
      || i.category.includes(q) || i.stateLabel.toLowerCase().includes(q);
  }), [items, category, search]);
  const wornThisWeek = useMemo(() => {
    const cutoff = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
    return (board?.wearLog || []).filter((w: any) => w.date >= cutoff).length;
  }, [board]);

  if (loading) return <div role="status" className="min-h-full bg-[color:var(--cr-wash-2)] p-6 text-sm">Rolling the rail in…</div>;
  if (loadError) {
    return (
      <div className="min-h-full bg-[color:var(--cr-wash-2)] p-6">
        <p role="alert" className="rounded border border-[#8c2f24] bg-[#fbeae7] px-3 py-2 text-sm font-medium text-[#6e2118]">
          The rail could not load: {loadError}
        </p>
        <button type="button" className={`${btnMain} mt-3`} style={{ backgroundColor: PERI }}
          onClick={() => { setLoading(true); setLoadError(''); load().catch((e) => setLoadError(String(e.message || e))).finally(() => setLoading(false)); }}>
          Retry
        </button>
      </div>
    );
  }

  const agg = board.aggregate;
  const bagCard = (item: any) => {
    const lifted = item.displayState === 'worn_today';
    const away = item.displayState === 'at_cleaner' || item.displayState === 'lent_out';
    return (
      <button key={item.id} type="button" onClick={() => setSelectedId(item.id)}
        aria-label={`Open ${item.name}, ${item.stateLabel}`}
        className={`group relative w-[168px] shrink-0 text-left transition-transform ${lifted ? '-translate-y-3 -rotate-2' : ''} ${selected?.id === item.id ? 'z-10' : ''}`}>
        <span aria-hidden="true" className="mx-auto block h-5 w-px bg-[color:var(--cr-faint)]" />
        <span aria-hidden="true" className="mx-auto -mt-1 block h-3 w-8 rounded-t-full border-2 border-b-0 border-[color:var(--cr-faint)]" />
        <span className={`relative block overflow-hidden rounded-t-[72px] rounded-b-lg border bg-[color:var(--cr-card)] backdrop-blur-[1px] ${selected?.id === item.id ? 'border-[color:var(--cr-ink)] outline outline-1 outline-[color:var(--cr-ink)]' : 'border-[color:var(--cr-line-2)]'} ${away ? 'opacity-60' : ''}`}>
          {item.photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={item.photo} alt="" className="h-52 w-full object-cover" />
          ) : (
            <span className="relative block h-52 bg-gradient-to-b from-[color:var(--cr-card)] via-[color:var(--cr-wash)] to-[color:var(--cr-wash-3)] px-4 pt-5">
              <span aria-hidden="true" className="mx-auto block h-36 rounded-t-[56px] rounded-b-md shadow-inner" style={{ background: `linear-gradient(180deg, ${garmentColor(item)} 0%, ${garmentColor(item)}d9 72%, ${garmentColor(item)}a6 100%)` }} />
              <span aria-hidden="true" className="absolute inset-x-0 top-0 h-full bg-gradient-to-r from-white/50 via-transparent to-white/40" />
              <span className="absolute left-1/2 top-9 -translate-x-1/2 rotate-[-2deg] rounded-sm bg-[#e8dcc0] px-2 py-2.5 text-center text-[11px] font-bold leading-tight text-[#5c5138] shadow">
                {item.stateLabel}
                <span className="block font-normal capitalize">{item.category}</span>
              </span>
              <span aria-hidden="true" className="absolute bottom-2 left-1/2 h-1 w-10 -translate-x-1/2 rounded bg-[color:var(--cr-line-2)]" />
            </span>
          )}
          {item.photo && (
            <span className="absolute left-1/2 top-8 -translate-x-1/2 rounded-sm bg-[#e8dcc0] px-2 py-2 text-center text-[11px] font-bold text-[#5c5138] shadow">
              {item.stateLabel}
            </span>
          )}
          <span className="block bg-[color:var(--cr-card)] px-2.5 py-2">
            <span className="flex items-center gap-1.5 text-[11px] font-bold">
              <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: lifted ? PERI : away ? 'var(--cr-line-3)' : item.displayState === 'dirty' ? '#c98a3d' : 'var(--cr-ink)' }} />
              {item.stateLabel}
            </span>
            <span className="block truncate text-sm font-extrabold">{item.name}</span>
            <span className="block text-[11px] capitalize text-[color:var(--cr-muted)]">
              {item.color ? `${item.color} · ` : ''}{item.category} · {item.timesWorn} {item.timesWorn === 1 ? 'wear' : 'wears'}
              {item.costPerWear != null ? ` · ${money(item.costPerWear)}/wear` : ''}
            </span>
            {item.railLend && <span className="block text-[11px] text-[color:var(--cr-muted)]">To {item.railLend.person}{item.railLend.returnDate ? ` · back ${item.railLend.returnDate}` : ''}</span>}
          </span>
        </span>
      </button>
    );
  };

  const pieceRow = (item: any) => (
    <p key={item.id} className="mt-1.5 flex flex-wrap items-center gap-2 border-b border-[color:var(--cr-bg)] pb-1.5 text-sm">
      <span aria-hidden="true" className="h-4 w-4 rounded" style={{ backgroundColor: garmentColor(item) }} />
      <strong>{item.name}</strong>
      <span className={chip}>{item.stateLabel}</span>
      <span className="text-xs capitalize text-[color:var(--cr-muted)]">{item.category} · {item.timesWorn} {item.timesWorn === 1 ? 'wear' : 'wears'}{item.lastWorn ? ` · last ${item.lastWorn}` : ' · never worn'}</span>
    </p>
  );

  return (
    <div className="min-h-full bg-[color:var(--cr-wash-2)] text-[color:var(--cr-ink)]">
      <div className="mx-auto max-w-[1500px] px-3 pb-10 pt-3 sm:px-5">
        <nav aria-label="Fashion rooms" className="no-scrollbar flex flex-nowrap gap-1.5 overflow-x-auto whitespace-nowrap border-b border-[color:var(--cr-line)]">
          {ROOMS.map((r) => (
            <button key={r.id} type="button" onClick={() => setRoom(r.id)}
              aria-current={room === r.id ? 'page' : undefined}
              className={`relative inline-flex min-h-11 shrink-0 items-center px-3 py-2 text-base transition-colors ${room === r.id ? 'font-bold' : 'text-[color:var(--cr-muted)] hover:text-[color:var(--cr-ink)]'}`}
              style={room === r.id ? { color: PERI } : undefined}>
              {r.label}
              {/* The rail's tag slides along to the open room. */}
              {room === r.id && (
                <motion.span layoutId="cr-room-tag" aria-hidden className="absolute inset-x-2 bottom-0 h-[3px] rounded-full bg-[color:var(--cr-peri)]"
                  transition={{ type: 'spring', stiffness: 500, damping: 40 }} />
              )}
            </button>
          ))}
          <span className="ml-auto hidden items-center text-xs text-[color:var(--cr-muted)] sm:flex">
            {agg.pieces} {agg.pieces === 1 ? 'piece' : 'pieces'} · {agg.byState.clean} clean · {agg.wornToday} worn today
          </span>
        </nav>
        {error && <p role="alert" className="mt-3 rounded border border-[#8c2f24] bg-[#fbeae7] px-3 py-2 text-sm font-medium text-[#6e2118]">{error}</p>}
        {notice && !error && <p role="status" className="mt-3 rounded border border-[color:color-mix(in_srgb,var(--cr-peri)_40%,transparent)] bg-[color:var(--cr-card)] px-3 py-2 text-sm font-medium text-[color:var(--cr-notice-ink)]">{notice}</p>}

        <AnimatePresence mode="wait" initial={false}>
        <motion.div key={room} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
        {room === 'closet' && (
          <section aria-label="Closet" className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
            <div className="min-w-0">
              <div className="flex flex-wrap items-end gap-3">
                <h2 className="text-3xl font-extrabold">
                  {agg.pieces} {agg.pieces === 1 ? 'piece' : 'pieces'} <span className="text-[color:var(--cr-muted)]">·</span> {agg.byState.clean} clean{' '}
                  <span className="text-[color:var(--cr-muted)]">·</span> {wornThisWeek} {wornThisWeek === 1 ? 'wear' : 'wears'} this week
                </h2>
                <span className="ml-auto w-full sm:w-72">
                  <label className={labelCls} htmlFor="rail-search">Search pieces, tags, state</label>
                  <input id="rail-search" className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)}
                    placeholder="Narrow this rail…" />
                </span>
              </div>
              <p className="mt-1 text-sm text-[color:var(--cr-muted)]">
                Showing {Math.min(visible.length, 24)} of {visible.length}
                {visible.length > 24 ? ` — ${visible.length - 24} more, search to narrow` : ''} · {agg.pieces} total ·{' '}
                {agg.byState.worn_today} worn today · {agg.byState.at_cleaner} at cleaner · {agg.byState.lent_out} lent out · {agg.byState.dirty} dirty
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Category filter">
                {['all', ...CATEGORIES].map((cat) => (
                  <button key={cat} type="button" onClick={() => setCategory(cat)}
                    className={`min-h-11 rounded-full border px-3 py-1.5 text-sm capitalize ${category === cat ? 'border-[color:var(--cr-ink)] bg-[color:var(--cr-ink)] font-bold text-white' : 'border-[color:var(--cr-line-2)] bg-[color:var(--cr-card)]'}`}>
                    {cat === 'all' ? 'All' : `${cat}${board.aggregate.byCategory[cat] ? ` ${board.aggregate.byCategory[cat]}` : ''}`}
                  </button>
                ))}
              </div>

              <div className={`${panel} mt-3 overflow-hidden`}>
                <div className="relative bg-gradient-to-b from-[color:var(--cr-bg)] to-white px-4 pb-4 pt-6">
                  <div aria-hidden="true" className="absolute left-4 right-4 top-6 h-2.5 rounded-full bg-gradient-to-b from-[#d7dae8] via-[color:var(--cr-faint)] to-[#6e7194] shadow" />
                  {visible.length === 0 ? (
                    <div className="relative py-14 text-center">
                      <p className="text-lg font-extrabold">The rail is empty</p>
                      <p className="mx-auto mt-1 max-w-md text-sm text-[color:var(--cr-muted)]">
                        Add a piece below and it hangs here in its bag with a state tag. Nothing moves until a wear is recorded — no motor, no auto-stop, just your records.
                      </p>
                    </div>
                  ) : (
                    <div className="relative flex gap-3 overflow-x-auto pb-2 pt-1">
                      {visible.slice(0, 24).map(bagCard)}
                    </div>
                  )}
                  <p className="relative mt-2 border-l-2 pl-3 text-sm text-[color:var(--cr-ink-2)]" style={{ borderColor: PERI }}>
                    The bag comes off only when a wear is recorded — nothing moves until confirmed.
                    Worn-today bags lift; at-cleaner and lent bags hang muted with their state in words.
                  </p>
                </div>
              </div>

              {selected && (
                <div className={`${panel} mt-4 p-4`}>
                  <span className="flex flex-wrap items-baseline gap-2">
                    <h3 className="text-xl font-extrabold">{selected.name}</h3>
                    <span className={chip}>{selected.stateLabel}</span>
                    <span className="text-sm capitalize text-[color:var(--cr-muted)]">
                      {selected.brand ? `${selected.brand} · ` : ''}{selected.color || 'colour not stated'} · {selected.category} · {selected.season}
                    </span>
                  </span>
                  <p className="mt-1 text-sm">
                    {selected.timesWorn} {selected.timesWorn === 1 ? 'wear' : 'wears'}{selected.lastWorn ? ` · last worn ${selected.lastWorn}` : ' · never worn'}
                    {selected.cost > 0 ? ` · cost ${money(selected.cost)}` : ' · cost not stated'}
                    {selected.costPerWear != null ? ` · ${money(selected.costPerWear)} per wear (cost ÷ wears)` : ''}
                    {selected.railLend ? ` · lent to ${selected.railLend.person} since ${selected.railLend.since}${selected.railLend.returnDate ? `, back by ${selected.railLend.returnDate}` : ''}` : ''}
                  </p>
                  <span className="mt-3 flex flex-wrap gap-2">
                    <button type="button" disabled={busy || selected.displayState === 'worn_today'} className={btnQuiet}
                      onClick={() => act(() => runRaw('rail-wear', { itemId: selected.id, date: todayLocal(), today: todayLocal() }))}>
                      {selected.displayState === 'worn_today' ? 'Worn today ✓' : 'Record wear today'}
                    </button>
                    {(['clean', 'dirty', 'at_cleaner'] as const).map((status) => (
                      <button key={status} type="button" disabled={busy || selected.laundryStatus === status} className={btnQuiet}
                        onClick={() => act(() => runRaw('rail-state', { itemId: selected.id, status, today: todayLocal() }))}>
                        Mark {status === 'at_cleaner' ? 'at cleaner' : status}
                      </button>
                    ))}
                    <button type="button" disabled={busy} className={btnLink}
                      onClick={() => act(() => runRaw('item-update', { id: selected.id, archived: true }))
                        .then((r) => r && setNotice(`${selected.name} archived off the rail. Wear history stays in the log.`))}>
                      Archive piece
                    </button>
                    <ConfirmButton disabled={busy} className={btnLink} question={`Delete ${selected.name} and its wear log?`}
                      onConfirm={() => act(() => runRaw('item-delete', { id: selected.id }))
                        .then((r) => { if (r) { setNotice(`Piece deleted: ${selected.name}, with its wear-log entries.`); setSelectedId(''); } })}>
                      Delete piece
                    </ConfirmButton>
                  </span>
                  <form className="mt-3 grid gap-2 sm:grid-cols-[1fr_170px_auto]" onSubmit={(e) => {
                    e.preventDefault();
                    act(() => runRaw('rail-state', {
                      itemId: selected.id, status: 'lent_out',
                      person: lendForm.person, returnDate: lendForm.returnDate || undefined, today: todayLocal(),
                    })).then((r) => { if (r) setLendForm({ person: '', returnDate: '' }); });
                  }}>
                    <span>
                      <label className={labelCls} htmlFor="lend-person">Lend to</label>
                      <input id="lend-person" className={inputCls} value={lendForm.person} required
                        onChange={(e) => setLendForm({ ...lendForm, person: e.target.value })} placeholder="e.g. Priya" />
                    </span>
                    <span>
                      <label className={labelCls} htmlFor="lend-return">Back by</label>
                      <input id="lend-return" type="date" className={inputCls} value={lendForm.returnDate}
                        onChange={(e) => setLendForm({ ...lendForm, returnDate: e.target.value })} />
                    </span>
                    <button type="submit" disabled={busy} className={`${btnQuiet} self-end`}>Mark lent out</button>
                  </form>
                </div>
              )}

              <form className={`${panel} mt-4 p-4`} onSubmit={(e) => {
                e.preventDefault();
                act(() => runRaw('item-add', {
                  name: pieceForm.name, category: pieceForm.category,
                  color: pieceForm.color || undefined, season: pieceForm.season,
                  cost: pieceForm.cost ? Number(pieceForm.cost) : 0,
                  brand: pieceForm.brand || undefined,
                  photo: pieceForm.photo || undefined,
                })).then((r) => {
                  if (r) {
                    setNotice(`On the rail: ${pieceForm.name} (Clean). Record a wear and the bag lifts.`);
                    setPieceForm({ name: '', category: 'top', color: '', season: 'all', cost: '', brand: '', photo: '' });
                  }
                });
              }}>
                <h3 className="text-lg font-extrabold">Add piece</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <span>
                    <label className={labelCls} htmlFor="piece-name">Name</label>
                    <input id="piece-name" required className={inputCls} value={pieceForm.name}
                      onChange={(e) => setPieceForm({ ...pieceForm, name: e.target.value })} placeholder="e.g. Cream knit" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="piece-category">Category</label>
                    <select id="piece-category" aria-label="Piece category" className={`${inputCls} min-h-11 capitalize`} value={pieceForm.category}
                      onChange={(e) => setPieceForm({ ...pieceForm, category: e.target.value })}>
                      {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="piece-color">Colour</label>
                    <input id="piece-color" className={inputCls} value={pieceForm.color}
                      onChange={(e) => setPieceForm({ ...pieceForm, color: e.target.value })} placeholder="e.g. cream" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="piece-season">Season</label>
                    <select id="piece-season" aria-label="Piece season" className={`${inputCls} min-h-11 capitalize`} value={pieceForm.season}
                      onChange={(e) => setPieceForm({ ...pieceForm, season: e.target.value })}>
                      {['all', 'spring', 'summer', 'fall', 'winter'].map((season) => <option key={season} value={season}>{season}</option>)}
                    </select>
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="piece-cost">Cost ({currency || 'your currency'})</label>
                    <input id="piece-cost" type="number" min="0" step="any" className={inputCls} value={pieceForm.cost}
                      onChange={(e) => setPieceForm({ ...pieceForm, cost: e.target.value })} placeholder="optional" />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="piece-brand">Brand</label>
                    <input id="piece-brand" className={inputCls} value={pieceForm.brand}
                      onChange={(e) => setPieceForm({ ...pieceForm, brand: e.target.value })} placeholder="optional" />
                  </span>
                </div>
                <label className={`${labelCls} mt-3`} htmlFor="piece-photo">Photo URL (optional, https)</label>
                <input id="piece-photo" className={inputCls} value={pieceForm.photo}
                  onChange={(e) => setPieceForm({ ...pieceForm, photo: e.target.value })} placeholder="https://… — no photo means a colour bag, never a stock garment" />
                <button type="submit" disabled={busy} className={`${btnMain} mt-4`} style={{ backgroundColor: PERI }}>+ Add piece</button>
              </form>
            </div>

            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Today's outfit</h3>
                {pick ? (
                  <div className="mt-2">
                    {pick.pieces.map(pieceRow)}
                    <p className="mt-2 text-xs text-[color:var(--cr-muted)]">{pick.basis}</p>
                    {pick.missing.length > 0 && <p className="mt-1 text-sm">Missing clean: {pick.missing.join(', ')}.</p>}
                  </div>
                ) : <p className="mt-1 text-sm text-[color:var(--cr-muted)]">No pick yet. Today builds one from clean pieces only, with the basis stated.</p>}
                <button type="button" className={`${btnLink} mt-2`} onClick={() => setRoom('today')}>Open Today</button>
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Log · Recent wears</h3>
                {board.recentWears.slice(0, 5).map((w: any) => (
                  <p key={w.id} className="mt-1.5 flex justify-between gap-2 text-sm">
                    <span>{w.label}</span>
                    <span className="text-xs text-[color:var(--cr-muted)]">{w.date === todayLocal() ? 'Today' : w.date}</span>
                  </p>
                ))}
                {board.recentWears.length === 0 && <p className="mt-1 text-sm text-[color:var(--cr-muted)]">No wears recorded yet. The log starts when a bag lifts.</p>}
                <button type="button" className={`${btnLink} mt-2`} onClick={() => setRoom('log')}>View all</button>
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Plans · Capsule / Trip</h3>
                {board.packing.slice(0, 2).map((p: any) => (
                  <p key={p.id} className="mt-1.5 text-sm"><strong>{p.name}</strong>{p.destination ? ` — ${p.destination}` : ''} · {p.pieces.length} {p.pieces.length === 1 ? 'piece' : 'pieces'} listed</p>
                ))}
                {board.capsules.slice(0, 2).map((c: any) => (
                  <p key={c.id} className="mt-1.5 text-sm"><strong>{c.name}</strong> · {c.pieces.length}{c.targetSize ? ` of ${c.targetSize}` : ''} {(c.targetSize || c.pieces.length) === 1 ? 'piece' : 'pieces'}</p>
                ))}
                {board.packing.length === 0 && board.capsules.length === 0 && <p className="mt-1 text-sm text-[color:var(--cr-muted)]">No capsule or trip list yet.</p>}
                <button type="button" className={`${btnLink} mt-2`} onClick={() => setRoom('plans')}>Open Plans</button>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
                <div className={`${panel} p-4`}>
                  <h3 className="font-extrabold">Pass on</h3>
                  <p className="mt-1 text-sm text-[color:var(--cr-muted)]">Pieces that don't earn their place, reasons stated.</p>
                  {board.declutter.slice(0, 3).map((d: any) => (
                    <p key={d.id} className="mt-1.5 text-sm"><strong>{d.name}</strong><span className="block text-xs text-[color:var(--cr-muted)]">{d.timesWorn} {d.timesWorn === 1 ? 'wear' : 'wears'} · {d.reasons.join('; ')}</span></p>
                  ))}
                  <p className="mt-1 text-sm">{board.declutter.length} {board.declutter.length === 1 ? 'piece' : 'pieces'} to review</p>
                  <button type="button" className={btnLink} onClick={() => setRoom('passon')}>Review</button>
                </div>
                <div className={`${panel} p-4`}>
                  <h3 className="font-extrabold">Friends</h3>
                  <p className="mt-1 text-sm">Borrowed <strong>{agg.borrowedOut}</strong> · Lent out <strong>{agg.lentOut}</strong></p>
                  {items.filter((i) => i.displayState === 'lent_out').slice(0, 3).map((i) => (
                    <p key={i.id} className="mt-1 text-sm">{i.name} → {i.railLend?.person}{i.railLend?.returnDate ? ` · back ${i.railLend.returnDate}` : ''}</p>
                  ))}
                  <button type="button" className={`${btnLink} mt-1`} onClick={() => setRoom('friends')}>All friends</button>
                </div>
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Rail export</h3>
                <span className="mt-2 flex flex-wrap gap-2">
                  <button type="button" disabled={busy} className={btnQuiet} onClick={async () => {
                    const r = await act(() => runRaw('rail-export'), false);
                    if (!r?.data?.content) return;
                    const blob = new Blob([r.data.content], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url; a.download = r.data.filename || 'cleaners-rail.json'; a.click();
                    URL.revokeObjectURL(url);
                  }}>Download rail export</button>
                  <label className={`${btnQuiet} cursor-pointer focus-within:ring-2 focus-within:ring-[color:var(--cr-peri)]`}>
                    Import rail
                    <input type="file" accept="application/json" className="sr-only" aria-label="Import rail file" disabled={busy}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        try {
                          const parsed = JSON.parse(await file.text());
                          await act(() => runRaw('rail-import', { items: parsed.items || parsed, outfits: parsed.outfits }));
                        } catch { setError('That file is not a Cleaners Rail export (JSON with an items array).'); }
                      }} />
                  </label>
                </span>
                <form className="mt-3 flex gap-2" onSubmit={(e) => {
                  e.preventDefault();
                  act(() => runRaw('rail-settings', { currency: currencyForm }));
                }}>
                  <input aria-label="Cost currency code" className={inputCls} maxLength={3} value={currencyForm}
                    onChange={(e) => setCurrencyForm(e.target.value.toUpperCase())} placeholder="USD" />
                  <button type="submit" disabled={busy} className={btnQuiet}>Set currency</button>
                </form>
                <p className="mt-1.5 text-[11px] text-[color:var(--cr-muted)]">Closet cost total {money(agg.totalCost)} · {agg.neverWorn} never worn. Totals are entered costs, not a valuation.</p>
              </div>
            </div>
          </section>
        )}

        {room === 'today' && (
          <section aria-label="Today" className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className={`${panel} p-4`}>
              <h2 className="text-xl font-extrabold">Today's outfit</h2>
              <p className="mt-1 text-sm text-[color:var(--cr-muted)]">
                Rule-based pick from clean pieces only. Weather from Open-Meteo for coordinates you give,
                or a temperature you enter — the basis says which. At-cleaner, lent and dirty pieces are
                excluded and named, never suggested.
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <span>
                  <label className={labelCls} htmlFor="wx-lat">Latitude</label>
                  <input id="wx-lat" className={inputCls} value={weatherForm.lat} inputMode="decimal"
                    onChange={(e) => setWeatherForm({ ...weatherForm, lat: e.target.value })} placeholder="e.g. 41.70" />
                </span>
                <span>
                  <label className={labelCls} htmlFor="wx-lon">Longitude</label>
                  <input id="wx-lon" className={inputCls} value={weatherForm.lon} inputMode="decimal"
                    onChange={(e) => setWeatherForm({ ...weatherForm, lon: e.target.value })} placeholder="e.g. -73.93" />
                </span>
              </div>
              <span className="mt-2 flex flex-wrap gap-2">
                <button type="button" disabled={busy} className={btnQuiet} onClick={() => {
                  act(() => runRaw('rail-weather', { lat: Number(weatherForm.lat), lon: Number(weatherForm.lon) }), false)
                    .then((r) => {
                      if (r) {
                        setWeather(r.data);
                        setWeatherForm((f) => ({ ...f, temp: r.data.current.temp != null ? String(r.data.current.temp) : f.temp, kind: r.data.current.kind || f.kind }));
                      }
                    });
                }}>Fetch Open-Meteo weather</button>
                <button type="button" className={btnQuiet} onClick={() => {
                  if (!navigator.geolocation) { setError('This browser has no geolocation. Enter coordinates or temperature yourself.'); return; }
                  navigator.geolocation.getCurrentPosition(
                    (pos) => setWeatherForm((f) => ({ ...f, lat: pos.coords.latitude.toFixed(4), lon: pos.coords.longitude.toFixed(4) })),
                    () => setError('Location refused. Enter coordinates or temperature yourself — nothing was sent.'),
                  );
                }}>Use my location</button>
              </span>
              {weather && (
                <p className="mt-2 rounded bg-[color:var(--cr-wash)] px-3 py-2 text-sm">
                  {weather.current.temp}°C · {weather.current.kind} · {weather.source} for {weather.coordinates.lat}, {weather.coordinates.lon},
                  fetched {new Date(weather.fetchedAt).toLocaleTimeString()}. Forecast, not a guarantee.
                  <span className="block text-xs text-[color:var(--cr-muted)]">
                    {weather.days.slice(0, 3).map((d: any) => `${d.date}: ${d.tempMin}–${d.tempMax}°C ${d.kind}${d.precipChance != null ? `, rain ${d.precipChance}%` : ''}`).join(' · ')}
                  </span>
                </p>
              )}
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <span>
                  <label className={labelCls} htmlFor="wx-temp">Temperature °C</label>
                  <input id="wx-temp" type="number" className={inputCls} value={weatherForm.temp}
                    onChange={(e) => setWeatherForm({ ...weatherForm, temp: e.target.value })} placeholder="entered or fetched" />
                </span>
                <span>
                  <label className={labelCls} htmlFor="wx-kind">Conditions</label>
                  <select id="wx-kind" aria-label="Weather conditions" className={`${inputCls} min-h-11 capitalize`} value={weatherForm.kind}
                    onChange={(e) => setWeatherForm({ ...weatherForm, kind: e.target.value })}>
                    {['clear', 'cloudy', 'rain', 'snow', 'fog'].map((k) => <option key={k} value={k}>{k}</option>)}
                  </select>
                </span>
                <span>
                  <label className={labelCls} htmlFor="wx-occasion">Occasion</label>
                  <select id="wx-occasion" aria-label="Occasion" className={`${inputCls} min-h-11 capitalize`} value={weatherForm.occasion}
                    onChange={(e) => setWeatherForm({ ...weatherForm, occasion: e.target.value })}>
                    {['casual', 'work', 'formal', 'date', 'travel', 'workout'].map((o) => <option key={o} value={o}>{o}</option>)}
                  </select>
                </span>
              </div>
              <button type="button" disabled={busy} className={`${btnQuiet} mt-3`} onClick={() => {
                act(() => runRaw('rail-today', {
                  temp: weatherForm.temp === '' ? undefined : Number(weatherForm.temp),
                  weatherKind: weatherForm.kind, occasion: weatherForm.occasion,
                  source: weather ? `Open-Meteo fetched ${weather.fetchedAt}` : 'entered by you',
                  today: todayLocal(),
                }), false).then((r) => r && setPick(r.data));
              }}>Pick from clean pieces</button>
              {pick && (
                <div className="mt-4">
                  <div className="grid gap-3 sm:grid-cols-3">
                    {pick.pieces.map((p: any) => (
                      <div key={p.id} className="rounded-lg border border-[color:var(--cr-line)] bg-[color:var(--cr-card-2)] p-3">
                        <span aria-hidden="true" className="relative block h-24 overflow-hidden rounded-t-[44px] rounded-b-md bg-gradient-to-b from-white to-[color:var(--cr-wash-3)] px-3 pt-3">
                          <span className="block h-16 rounded-t-[36px] rounded-b-sm" style={{ backgroundColor: garmentColor(p) }} />
                          <span className="absolute left-1/2 top-4 -translate-x-1/2 rotate-[-2deg] rounded-sm bg-[#e8dcc0] px-1.5 py-1 text-[10px] font-bold text-[#5c5138] shadow">{p.stateLabel}</span>
                        </span>
                        <p className="mt-2 font-extrabold">{p.name}</p>
                        <p className="text-xs capitalize text-[color:var(--cr-muted)]">{p.stateLabel} · {p.category}</p>
                      </div>
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-[color:var(--cr-muted)]">{pick.basis}</p>
                  <p className="mt-1 text-sm">
                    Excluded: {pick.excluded.at_cleaner} at cleaner · {pick.excluded.lent_out} lent out · {pick.excluded.dirty} dirty
                    {pick.excluded.resaleListed ? ` · ${pick.excluded.resaleListed} pass-on listed` : ''}
                    {pick.missing.length ? ` · Missing clean: ${pick.missing.join(', ')}` : ' · Complete pick'}
                  </p>
                  <button type="button" disabled={busy || pick.pieces.length === 0} className={`${btnMain} mt-3 w-full`} style={{ backgroundColor: PERI }}
                    onClick={async () => {
                      setBusy(true); setError('');
                      try {
                        let recorded = 0; let deduped = 0;
                        for (const p of pick.pieces) {
                          const r = await runRaw('rail-wear', { itemId: p.id, date: todayLocal(), today: todayLocal() });
                          if (r.data.deduped) deduped++; else recorded++;
                        }
                        await load();
                        // Refresh the pick so its tags agree with the rail
                        // after the wear — a stale Clean tag would lie.
                        const refreshed = await runRaw('rail-today', {
                          temp: weatherForm.temp === '' ? undefined : Number(weatherForm.temp),
                          weatherKind: weatherForm.kind, occasion: weatherForm.occasion,
                          source: weather ? `Open-Meteo fetched ${weather.fetchedAt}` : 'entered by you',
                          today: todayLocal(),
                        });
                        setPick(refreshed.data);
                        setNotice(`Wear this today recorded: ${recorded} piece${recorded === 1 ? '' : 's'} lifted off the rail${deduped ? `, ${deduped} already logged today` : ''}. Rail tags updated.`);
                      } catch (e: any) { setError(String(e.message || e)); } finally { setBusy(false); }
                    }}>
                    Wear this today →
                  </button>
                  <p className="mt-1 text-center text-xs text-[color:var(--cr-muted)]">Records {pick.pieces.length} {pick.pieces.length === 1 ? 'wear' : 'wears'} · updates rail tags · already-logged pieces never double-count</p>
                </div>
              )}
            </div>

            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Outfits</h3>
                {board.outfits.map((o: any) => (
                  <div key={o.id} className="mt-2 border-b border-[color:var(--cr-bg)] pb-2">
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                      <strong>{o.name}</strong>
                      <span className={chip}>{o.occasion}</span>
                      <span className="text-xs text-[color:var(--cr-muted)]">{o.timesWorn} {o.timesWorn === 1 ? 'wear' : 'wears'}{o.lastWorn ? ` · last ${o.lastWorn}` : ''}</span>
                    </p>
                    <p className="mt-0.5 text-sm text-[color:var(--cr-ink-2)]">
                      {o.pieces.map((p: any) => `${p.name} (${p.stateLabel})`).join(' · ') || 'No pieces left on the rail'}
                      {o.missingPieces ? ` · ${o.missingPieces} deleted piece${o.missingPieces === 1 ? '' : 's'} named missing` : ''}
                    </p>
                    <p className="mt-1 flex flex-wrap gap-3">
                      <button type="button" disabled={busy} className={btnLink}
                        onClick={() => act(() => runRaw('rail-wear', { outfitId: o.id, date: todayLocal(), today: todayLocal() }))}>
                        Wear outfit today
                      </button>
                      <button type="button" disabled={busy || !reminderDate} className={btnLink}
                        onClick={() => act(() => runRaw('rail-calendar', { title: `Wear ${o.name}`, date: reminderDate }), false)}>
                        Calendar reminder {reminderDate || '(pick date below)'}
                      </button>
                      <ConfirmButton disabled={busy} className={btnLink} question={`Delete the outfit ${o.name}?`}
                        onConfirm={() => act(() => runRaw('outfit-delete', { id: o.id }))
                          .then((r) => r && setNotice(`Outfit deleted: ${o.name}, with its wear-log entries. Pieces stay.`))}>
                        Delete outfit
                      </ConfirmButton>
                    </p>
                  </div>
                ))}
                {board.outfits.length === 0 && <p className="mt-1 text-sm text-[color:var(--cr-muted)]">No outfits yet. Build one from clean pieces below.</p>}
                <label className={`${labelCls} mt-3`} htmlFor="reminder-date">Outfit reminder date</label>
                <input id="reminder-date" type="date" className={inputCls} value={reminderDate}
                  onChange={(e) => setReminderDate(e.target.value)} />
                <form className="mt-4" onSubmit={(e) => {
                  e.preventDefault();
                  act(() => runRaw('outfit-create', { name: outfitForm.name, occasion: outfitForm.occasion, itemIds: outfitForm.pieceIds }))
                    .then((r) => { if (r) { setNotice(`Outfit saved: ${outfitForm.name} (${outfitForm.pieceIds.length} pieces).`); setOutfitForm({ name: '', occasion: 'casual', pieceIds: [] }); } });
                }}>
                  <h4 className="font-extrabold">Build outfit</h4>
                  <div className="mt-2 grid gap-3 sm:grid-cols-2">
                    <span>
                      <label className={labelCls} htmlFor="outfit-name">Outfit name</label>
                      <input id="outfit-name" required className={inputCls} value={outfitForm.name}
                        onChange={(e) => setOutfitForm({ ...outfitForm, name: e.target.value })} placeholder="e.g. Rail uniform" />
                    </span>
                    <span>
                      <label className={labelCls} htmlFor="outfit-occasion">Occasion</label>
                      <select id="outfit-occasion" aria-label="Outfit occasion" className={`${inputCls} min-h-11 capitalize`} value={outfitForm.occasion}
                        onChange={(e) => setOutfitForm({ ...outfitForm, occasion: e.target.value })}>
                        {['casual', 'work', 'formal', 'date', 'travel', 'workout'].map((o) => <option key={o} value={o}>{o}</option>)}
                      </select>
                    </span>
                  </div>
                  <fieldset className="mt-2">
                    <legend className={labelCls}>Pieces</legend>
                    <div className="grid max-h-44 gap-1 overflow-y-auto sm:grid-cols-2">
                      {items.map((i) => (
                        <label key={i.id} className="flex min-h-11 items-center gap-2 text-sm">
                          <input type="checkbox" className="h-5 w-5 accent-[color:var(--cr-peri)]"
                            checked={outfitForm.pieceIds.includes(i.id)}
                            onChange={(e) => setOutfitForm({
                              ...outfitForm,
                              pieceIds: e.target.checked
                                ? [...outfitForm.pieceIds, i.id]
                                : outfitForm.pieceIds.filter((id) => id !== i.id),
                            })} />
                          {i.name} <span className={chip}>{i.stateLabel}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <button type="submit" disabled={busy || outfitForm.pieceIds.length === 0} className={`${btnQuiet} mt-3`}>Save outfit</button>
                </form>
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Recent wears</h3>
                {board.recentWears.slice(0, 6).map((w: any) => (
                  <p key={w.id} className="mt-1.5 flex justify-between text-sm"><span>{w.label}</span><span className="text-xs text-[color:var(--cr-muted)]">{w.date}</span></p>
                ))}
                {board.recentWears.length === 0 && <p className="mt-1 text-sm text-[color:var(--cr-muted)]">Nothing worn yet on record.</p>}
              </div>
            </div>
          </section>
        )}

        {room === 'log' && (
          <section aria-label="Log" className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
            <div className={`${panel} p-4`}>
              <span className="flex flex-wrap items-center gap-3">
                <h2 className="text-xl font-extrabold">Wear log</h2>
                <span>
                  <label className={labelCls} htmlFor="log-month">Month</label>
                  <input id="log-month" type="month" className={inputCls} value={logMonth}
                    onChange={(e) => setLogMonth(e.target.value)} />
                </span>
              </span>
              {(() => {
                const rows = board.wearLog.filter((w: any) => w.date.startsWith(logMonth));
                const days = new Set(rows.map((w: any) => w.date)).size;
                return (
                  <>
                    <p className="mt-1 text-sm text-[color:var(--cr-muted)]">{rows.length} wear records · {days} days logged in {logMonth}. Counts come from this log; deleting a line is not offered because wear counts would stop agreeing.</p>
                    {rows.map((w: any) => (
                      <div key={w.id} className="mt-2 flex flex-wrap items-center gap-2 border-b border-[color:var(--cr-bg)] pb-2 text-sm">
                        <span className="font-mono font-bold">{w.date}</span>
                        <strong>{w.label}</strong>
                        <span className={chip}>{w.kind}</span>
                        <span className="ml-auto flex items-center gap-2">
                          <input type="date" aria-label={`Move ${w.label} wear date`} className="rounded border border-[color:var(--cr-line-2)] px-2 py-1 text-sm"
                            defaultValue={w.date} id={`log-date-${w.id}`} />
                          <button type="button" disabled={busy} className={btnLink} onClick={() => {
                            const el = document.getElementById(`log-date-${w.id}`) as HTMLInputElement | null;
                            if (el?.value) {
                              act(() => runRaw('calendar-update', { id: w.id, date: el.value }))
                                .then((r) => r && setNotice(`Wear date moved to ${el.value}. Last-worn recomputed from the log.`));
                            }
                          }}>Move date</button>
                        </span>
                      </div>
                    ))}
                    {rows.length === 0 && <p className="mt-3 text-sm text-[color:var(--cr-muted)]">No wears logged in {logMonth}. Empty means unrecorded, not unworn — the rail only knows what was recorded.</p>}
                  </>
                );
              })()}
            </div>
            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Most worn</h3>
                {[...items].sort((a, b) => b.timesWorn - a.timesWorn).slice(0, 5).map((i) => (
                  <p key={i.id} className="mt-1.5 flex justify-between text-sm"><span>{i.name}</span><span>{i.timesWorn} {i.timesWorn === 1 ? 'wear' : 'wears'}</span></p>
                ))}
                {items.length === 0 && <p className="mt-1 text-sm text-[color:var(--cr-muted)]">No pieces yet.</p>}
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Cost per wear</h3>
                <p className="mt-1 text-xs text-[color:var(--cr-muted)]">Entered cost ÷ recorded wears. Arithmetic only — no excellent/poor judgement, no valuation.</p>
                {items.filter((i) => i.costPerWear != null).sort((a, b) => a.costPerWear - b.costPerWear).slice(0, 6).map((i) => (
                  <p key={i.id} className="mt-1.5 flex justify-between text-sm">
                    <span>{i.name}</span><span>{money(i.costPerWear)}/wear · {i.timesWorn} {i.timesWorn === 1 ? 'wear' : 'wears'}</span>
                  </p>
                ))}
                {items.every((i) => i.costPerWear == null) && <p className="mt-1 text-sm text-[color:var(--cr-muted)]">Needs a stated cost and at least one recorded wear.</p>}
                <h4 className="mt-4 font-extrabold">Never worn · {agg.neverWorn}</h4>
                {items.filter((i) => i.timesWorn === 0).slice(0, 6).map((i) => (
                  <p key={i.id} className="mt-1 text-sm">{i.name} <span className="text-xs text-[color:var(--cr-muted)]">{i.stateLabel}</span></p>
                ))}
              </div>
            </div>
          </section>
        )}

        {room === 'plans' && (
          <section aria-label="Plans" className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h2 className="text-xl font-extrabold">Trip packing</h2>
                <p className="mt-1 text-sm text-[color:var(--cr-muted)]">Pieces listed for a trip, with live rail state — an at-cleaner piece in the list is flagged, never counted as packed. No packed tick exists in the record, so none is claimed.</p>
                {board.packing.map((p: any) => (
                  <div key={p.id} className="mt-3 border-b border-[color:var(--cr-bg)] pb-3">
                    <p className="flex flex-wrap gap-2 text-sm">
                      <strong>{p.name}</strong>{p.destination && <span>— {p.destination}</span>}
                      <span className={chip}>{p.pieces.length} pieces listed</span>
                      {p.pieces.some((x: any) => x.displayState === 'at_cleaner' || x.displayState === 'lent_out') && (
                        <span className={chip}>⚠ some pieces away</span>
                      )}
                      <span className="ml-auto"><ConfirmButton disabled={busy} className={btnLink} question={`Delete the packing list ${p.name}?`}
                        onConfirm={() => act(() => runRaw('packing-delete', { id: p.id }))
                          .then((r) => r && setNotice(`Packing list deleted: ${p.name}. Pieces stay on the rail.`))}>
                        Delete list
                      </ConfirmButton></span>
                    </p>
                    {p.pieces.map((x: any) => (
                      <p key={x.id} className="mt-1 flex items-center gap-2 text-sm">
                        {x.name} <span className={chip}>{x.stateLabel}</span>
                        <button type="button" disabled={busy} className={btnLink}
                          onClick={() => act(() => runRaw('packing-add-item', { packingId: p.id, itemId: x.id, remove: true }))
                            .then((r) => r && setNotice(`${x.name} removed from ${p.name}.`))}>
                          Remove
                        </button>
                      </p>
                    ))}
                    <form className="mt-2 flex gap-2" onSubmit={(e) => {
                      e.preventDefault();
                      const sel = (e.currentTarget.elements.namedItem('piece') as HTMLSelectElement)?.value;
                      if (sel) act(() => runRaw('packing-add-item', { packingId: p.id, itemId: sel }))
                        .then((r) => r && setNotice(`Piece added to ${p.name} with its current rail state.`));
                    }}>
                      <select name="piece" aria-label={`Add piece to ${p.name}`} className={`${inputCls} min-h-11`}>
                        {items.filter((i) => !p.pieces.some((x: any) => x.id === i.id)).map((i) => (
                          <option key={i.id} value={i.id}>{i.name} ({i.stateLabel})</option>
                        ))}
                      </select>
                      <button type="submit" disabled={busy} className={btnQuiet}>Add piece</button>
                    </form>
                  </div>
                ))}
                <form className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => {
                  e.preventDefault();
                  act(() => runRaw('packing-create', { name: planForms.packing, destination: planForms.destination || undefined }))
                    .then((r) => { if (r) { setNotice(`Packing list created: ${planForms.packing}.`); setPlanForms({ ...planForms, packing: '', destination: '' }); } });
                }}>
                  <input aria-label="Packing list name" required className={inputCls} value={planForms.packing}
                    onChange={(e) => setPlanForms({ ...planForms, packing: e.target.value })} placeholder="e.g. Lisbon trip" />
                  <input aria-label="Destination" className={inputCls} value={planForms.destination}
                    onChange={(e) => setPlanForms({ ...planForms, destination: e.target.value })} placeholder="Destination (optional)" />
                  <button type="submit" disabled={busy} className={btnMain} style={{ backgroundColor: PERI }}>Create list</button>
                </form>
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Capsules</h3>
                {board.capsules.map((c: any) => (
                  <div key={c.id} className="mt-2 border-b border-[color:var(--cr-bg)] pb-2">
                    <p className="text-sm"><strong>{c.name}</strong> · {c.pieces.length}{c.targetSize ? ` of ${c.targetSize}` : ''} pieces</p>
                    {c.targetSize ? (
                      <span className="mt-1 block h-2 overflow-hidden rounded bg-[color:var(--cr-bg)]">
                        <span className="block h-full" style={{ width: `${Math.min(100, (c.pieces.length / c.targetSize) * 100)}%`, backgroundColor: PERI }} />
                      </span>
                    ) : null}
                    <p className="mt-1 flex flex-wrap gap-1.5">
                      {c.pieces.map((x: any) => (
                        <button key={x.id} type="button" disabled={busy} className={chip}
                          aria-label={`Remove ${x.name} from capsule ${c.name}`}
                          onClick={() => act(() => runRaw('capsule-toggle-item', { capsuleId: c.id, itemId: x.id }))
                            .then((r) => r && setNotice(`${x.name} toggled out of ${c.name}.`))}>
                          {x.name} ×
                        </button>
                      ))}
                    </p>
                    <form className="mt-2 flex gap-2" onSubmit={(e) => {
                      e.preventDefault();
                      const sel = (e.currentTarget.elements.namedItem('piece') as HTMLSelectElement)?.value;
                      if (sel) act(() => runRaw('capsule-toggle-item', { capsuleId: c.id, itemId: sel }))
                        .then((r) => r && setNotice(`Capsule ${c.name} updated.`));
                    }}>
                      <select name="piece" aria-label={`Add piece to capsule ${c.name}`} className={`${inputCls} min-h-11`}>
                        {items.filter((i) => !c.pieces.some((x: any) => x.id === i.id)).map((i) => (
                          <option key={i.id} value={i.id}>{i.name} ({i.stateLabel})</option>
                        ))}
                      </select>
                      <button type="submit" disabled={busy} className={btnQuiet}>Add to capsule</button>
                    </form>
                  </div>
                ))}
                <form className="mt-3 grid gap-2 sm:grid-cols-[1fr_120px_auto]" onSubmit={(e) => {
                  e.preventDefault();
                  act(() => runRaw('capsule-create', {
                    name: planForms.capsule,
                    targetSize: planForms.capsuleTarget ? Number(planForms.capsuleTarget) : undefined,
                  })).then((r) => { if (r) { setNotice(`Capsule created: ${planForms.capsule}.`); setPlanForms({ ...planForms, capsule: '', capsuleTarget: '' }); } });
                }}>
                  <input aria-label="Capsule name" required className={inputCls} value={planForms.capsule}
                    onChange={(e) => setPlanForms({ ...planForms, capsule: e.target.value })} placeholder="e.g. Lisbon capsule" />
                  <input aria-label="Capsule target size" type="number" min="1" className={inputCls} value={planForms.capsuleTarget}
                    onChange={(e) => setPlanForms({ ...planForms, capsuleTarget: e.target.value })} placeholder="target" />
                  <button type="submit" disabled={busy} className={btnQuiet}>Create capsule</button>
                </form>
              </div>
            </div>
            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Lookbooks</h3>
                {board.lookbooks.map((l: any) => (
                  <p key={l.id} className="mt-1.5 text-sm"><strong>{l.name}</strong> · {l.outfits.length} outfits{l.outfits.length ? `: ${l.outfits.join(', ')}` : ''}</p>
                ))}
                {board.lookbooks.length === 0 && <p className="mt-1 text-sm text-[color:var(--cr-muted)]">No lookbooks yet.</p>}
                <form className="mt-3 flex gap-2" onSubmit={(e) => {
                  e.preventDefault();
                  act(() => runRaw('lookbook-create', { name: planForms.lookbook, outfitIds: board.outfits[0] ? [board.outfits[0].id] : [] }))
                    .then((r) => { if (r) { setNotice(`Lookbook created: ${planForms.lookbook}${board.outfits[0] ? ` with ${board.outfits[0].name}` : ''}.`); setPlanForms({ ...planForms, lookbook: '' }); } });
                }}>
                  <input aria-label="Lookbook name" required className={inputCls} value={planForms.lookbook}
                    onChange={(e) => setPlanForms({ ...planForms, lookbook: e.target.value })} placeholder="Lookbook name" />
                  <button type="submit" disabled={busy} className={btnQuiet}>Create lookbook</button>
                </form>
                {board.moodboards.length > 0 && (
                  <p className="mt-3 text-sm text-[color:var(--cr-muted)]">Moodboards on record: {board.moodboards.map((m: any) => `${m.name} (${m.pinCount} pins)`).join(' · ')} — editing stays in the old panel, named unbuilt here.</p>
                )}
                {board.challenges.length > 0 && (
                  <p className="mt-1 text-sm text-[color:var(--cr-muted)]">{board.challenges.length} wear challenge enrolment(s) on record — challenge surface named unbuilt here.</p>
                )}
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Wishlist — record only</h3>
                <p className="mt-1 text-sm text-[color:var(--cr-muted)]">Things you might buy, with your target price. Concord sells nothing and links nowhere; converting means you bought it elsewhere and it joins the rail.</p>
                {board.wishlist.map((w: any) => (
                  <p key={w.id} className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
                    <strong>{w.name}</strong>
                    {w.price != null && <span>target {money(w.price)}</span>}
                    <button type="button" disabled={busy} className={btnLink}
                      onClick={() => act(() => runRaw('wishlist-convert-to-item', { id: w.id }))
                        .then((r) => r && setNotice(`${w.name} joined the rail as Clean. Wishlist entry removed.`))}>
                      Bought it — add to rail
                    </button>
                    <ConfirmButton disabled={busy} className={btnLink} question={`Remove ${w.name} from your wishlist?`}
                      onConfirm={() => act(() => runRaw('wishlist-remove', { id: w.id }))
                        .then((r) => r && setNotice(`Wishlist entry removed: ${w.name}.`))}>
                      Remove
                    </ConfirmButton>
                  </p>
                ))}
                <form className="mt-3 grid gap-2 sm:grid-cols-[1fr_140px_auto]" onSubmit={(e) => {
                  e.preventDefault();
                  act(() => runRaw('wishlist-add', {
                    name: planForms.wish,
                    price: planForms.wishPrice ? Number(planForms.wishPrice) : undefined,
                  })).then((r) => { if (r) { setNotice(`Wishlist record added: ${planForms.wish}. Nothing was bought.`); setPlanForms({ ...planForms, wish: '', wishPrice: '' }); } });
                }}>
                  <input aria-label="Wishlist piece name" required className={inputCls} value={planForms.wish}
                    onChange={(e) => setPlanForms({ ...planForms, wish: e.target.value })} placeholder="e.g. Wool overshirt" />
                  <input aria-label="Wishlist target price" type="number" min="0" step="any" className={inputCls} value={planForms.wishPrice}
                    onChange={(e) => setPlanForms({ ...planForms, wishPrice: e.target.value })} placeholder="target price" />
                  <button type="submit" disabled={busy} className={btnQuiet}>Record wish</button>
                </form>
              </div>
              {board.styleProfile && (
                <div className={`${panel} p-4`}>
                  <h3 className="font-extrabold">Style profile on record</h3>
                  <p className="mt-1 text-sm capitalize">
                    {board.styleProfile.style || board.styleProfile.vibe || 'profile'} · palette {board.styleProfile.palette || 'not stated'}
                    {board.styleProfile.colors?.length ? ` · colours ${board.styleProfile.colors.join(', ')}` : ''}
                  </p>
                  <p className="mt-1 text-xs text-[color:var(--cr-muted)]">From the old style quiz. Today picks favour these colours and say so in the basis. Re-quiz surface named unbuilt here.</p>
                </div>
              )}
            </div>
          </section>
        )}

        {room === 'passon' && (
          <section aria-label="Pass on" className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className={`${panel} p-4`}>
              <h2 className="text-xl font-extrabold">Pass on — review</h2>
              <p className="mt-1 text-sm text-[color:var(--cr-muted)]">
                Candidates by stated reasons only: never worn, not worn in 180 days, or cost-per-wear at least 30 after 180 days on the rail.
                No resale estimate is invented — what a piece fetches is the market's business, not a formula's.
              </p>
              {board.declutter.map((d: any) => (
                <div key={d.id} className="mt-2 border-b border-[color:var(--cr-bg)] pb-2 text-sm">
                  <p><strong>{d.name}</strong> <span className="capitalize text-[color:var(--cr-muted)]">{d.category}</span></p>
                  <p className="text-xs text-[color:var(--cr-muted)]">{d.timesWorn} {d.timesWorn === 1 ? 'wear' : 'wears'}{d.lastWorn ? ` · last ${d.lastWorn}` : ''} · {d.reasons.join('; ')}</p>
                  <button type="button" className={btnLink} onClick={() => setResaleForm({ ...resaleForm, itemId: d.id })}>
                    Record a pass-on listing
                  </button>
                </div>
              ))}
              {board.declutter.length === 0 && <p className="mt-2 text-sm text-[color:var(--cr-muted)]">Nothing flagged. Every piece is earning its hanger on the stated rules.</p>}
            </div>
            <div className="space-y-4">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act(() => runRaw('resale-list-item', {
                  id: resaleForm.itemId, askingPrice: Number(resaleForm.askingPrice),
                  channel: resaleForm.channel, condition: resaleForm.condition,
                })).then((r) => { if (r) { setResaleForm({ itemId: '', askingPrice: '', channel: 'local', condition: 'good' }); setNotice('Pass-on listing recorded. Concord listed and sold nothing — the asking price is your record for selling elsewhere.'); } });
              }}>
                <h3 className="text-lg font-extrabold">Record a pass-on listing</h3>
                <p className="mt-1 rounded bg-[#fdf3d7] px-3 py-2 text-sm text-[rgb(35,35,58)]">Selling is not open here — this is a record of asking elsewhere, no money moves in Concord.</p>
                <label className={`${labelCls} mt-3`} htmlFor="resale-piece">Piece</label>
                <select id="resale-piece" aria-label="Pass-on piece" required className={`${inputCls} min-h-11`} value={resaleForm.itemId}
                  onChange={(e) => setResaleForm({ ...resaleForm, itemId: e.target.value })}>
                  <option value="">Choose piece</option>
                  {items.filter((i) => !i.resaleListed).map((i) => (
                    <option key={i.id} value={i.id}>{i.name} ({i.timesWorn} {i.timesWorn === 1 ? 'wear' : 'wears'})</option>
                  ))}
                </select>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <span>
                    <label className={labelCls} htmlFor="resale-price">Asking price ({currency || 'your currency'})</label>
                    <input id="resale-price" required type="number" min="0" step="any" className={inputCls} value={resaleForm.askingPrice}
                      onChange={(e) => setResaleForm({ ...resaleForm, askingPrice: e.target.value })} />
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="resale-channel">Where you'll ask</label>
                    <select id="resale-channel" aria-label="Pass-on channel" className={`${inputCls} min-h-11 capitalize`} value={resaleForm.channel}
                      onChange={(e) => setResaleForm({ ...resaleForm, channel: e.target.value })}>
                      {['local', 'depop', 'vinted', 'poshmark', 'ebay'].map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="resale-condition">Condition you state</label>
                    <input id="resale-condition" className={inputCls} value={resaleForm.condition}
                      onChange={(e) => setResaleForm({ ...resaleForm, condition: e.target.value })} placeholder="good" />
                  </span>
                </div>
                <button type="submit" disabled={busy} className={`${btnMain} mt-4`} style={{ backgroundColor: PERI }}>Record listing</button>
              </form>
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Pass-on records · {board.resale.length}</h3>
                {board.resale.map((r: any) => (
                  <p key={r.id} className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
                    <strong>{r.name}</strong>
                    <span>asking {money(r.askingPrice)} on {r.channel} · {r.condition} · {r.timesWorn} {r.timesWorn === 1 ? 'wear' : 'wears'}</span>
                    <button type="button" disabled={busy} className={btnLink}
                      onClick={() => act(() => runRaw('resale-unlist-item', { id: r.id }))
                        .then((res) => res && setNotice(`${r.name} pass-on record removed. It stays on your rail.`))}>
                      Remove record
                    </button>
                  </p>
                ))}
                {board.resale.length === 0 && <p className="mt-1 text-sm text-[color:var(--cr-muted)]">No pass-on records. Total asking is never summed into a balance — it is not money you have.</p>}
              </div>
            </div>
          </section>
        )}

        {room === 'tools' && <FashionTools />}
        {room === 'friends' && (
          <section aria-label="Friends" className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h2 className="text-xl font-extrabold">Lent out · {agg.lentOut}</h2>
                {items.filter((i) => i.displayState === 'lent_out').map((i) => (
                  <p key={i.id} className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
                    <strong>{i.name}</strong> → {i.railLend?.person}
                    <span className="text-xs text-[color:var(--cr-muted)]">since {i.railLend?.since}{i.railLend?.returnDate ? ` · back by ${i.railLend.returnDate}` : ''}</span>
                    <button type="button" disabled={busy} className={btnLink}
                      onClick={() => act(() => runRaw('rail-state', { itemId: i.id, status: 'clean', today: todayLocal() }))}>
                      Mark back
                    </button>
                  </p>
                ))}
                {agg.lentOut === 0 && <p className="mt-1 text-sm text-[color:var(--cr-muted)]">Nothing lent out. Lend from a piece in Closet — record only, nobody notified.</p>}
                <h3 className="mt-4 font-extrabold">Borrowed · {agg.borrowedOut} out</h3>
                {board.borrowed.map((b: any) => (
                  <p key={b.id} className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
                    <strong>{b.name}</strong> from {b.from}
                    <span className="text-xs text-[color:var(--cr-muted)]">
                      {b.returnedAt ? `returned ${b.returnedAt}` : b.returnDate ? `back by ${b.returnDate}` : 'no return date stated'}
                    </span>
                    {!b.returnedAt && (
                      <button type="button" disabled={busy} className={btnLink}
                        onClick={() => act(() => runRaw('rail-borrow-return', { id: b.id }))}>
                        Mark returned
                      </button>
                    )}
                  </p>
                ))}
                <form className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_150px_auto]" onSubmit={(e) => {
                  e.preventDefault();
                  act(() => runRaw('rail-borrow-add', {
                    name: borrowForm.name, from: borrowForm.from,
                    returnDate: borrowForm.returnDate || undefined,
                  })).then((r) => { if (r) setBorrowForm({ name: '', from: '', returnDate: '' }); });
                }}>
                  <input aria-label="Borrowed piece name" required className={inputCls} value={borrowForm.name}
                    onChange={(e) => setBorrowForm({ ...borrowForm, name: e.target.value })} placeholder="Borrowed piece" />
                  <input aria-label="Borrowed from" required className={inputCls} value={borrowForm.from}
                    onChange={(e) => setBorrowForm({ ...borrowForm, from: e.target.value })} placeholder="From whom" />
                  <input aria-label="Borrowed return date" type="date" className={inputCls} value={borrowForm.returnDate}
                    onChange={(e) => setBorrowForm({ ...borrowForm, returnDate: e.target.value })} />
                  <button type="submit" disabled={busy} className={btnQuiet}>Record borrowed</button>
                </form>
                <p className="mt-1.5 text-[11px] text-[color:var(--cr-muted)]">Borrowed pieces are not counted in your closet total.</p>
              </div>
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act(() => runRaw('social-share-outfit', { outfitId: shareForm.outfitId, caption: shareForm.caption || undefined }), false)
                  .then(async (r) => {
                    if (r) {
                      setNotice('Outfit posted to the Concord fashion feed. Piece names are visible to signed-in members; your closet itself stays private.');
                      setShareForm({ outfitId: '', caption: '' });
                      await loadFeed();
                    }
                  });
              }}>
                <h3 className="text-lg font-extrabold">Share an outfit</h3>
                <label className={`${labelCls} mt-3`} htmlFor="share-outfit">Outfit</label>
                <select id="share-outfit" aria-label="Outfit to share" required className={`${inputCls} min-h-11`} value={shareForm.outfitId}
                  onChange={(e) => setShareForm({ ...shareForm, outfitId: e.target.value })}>
                  <option value="">Choose outfit</option>
                  {board.outfits.map((o: any) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
                <label className={`${labelCls} mt-3`} htmlFor="share-caption">Caption</label>
                <input id="share-caption" className={inputCls} value={shareForm.caption}
                  onChange={(e) => setShareForm({ ...shareForm, caption: e.target.value })} placeholder="What you wore it for" />
                <button type="submit" disabled={busy || board.outfits.length === 0} className={`${btnMain} mt-3`} style={{ backgroundColor: PERI }}>
                  Post to feed
                </button>
              </form>
            </div>
            <div className={`${panel} p-4`}>
              <h3 className="text-lg font-extrabold">Friends feed</h3>
              <p className="mt-1 text-sm text-[color:var(--cr-muted)]">Shared outfits from Concord members. Likes and saves are counts on the post; cloning copies a piece record into your closet, labelled as cloned.</p>
              {feed.map((post: any) => (
                <article key={post.id} className="mt-3 border-b border-[color:var(--cr-bg)] pb-3">
                  <p className="flex flex-wrap gap-2 text-sm">
                    <strong>{post.ownerLabel}</strong>
                    <span className={chip}>{post.occasion}</span>
                    <span className="text-xs text-[color:var(--cr-muted)]">{new Date(post.createdAt).toLocaleDateString()}</span>
                  </p>
                  <p className="mt-0.5 text-sm">{post.caption}</p>
                  <p className="mt-1 flex flex-wrap gap-1.5">
                    {(post.itemNames || []).map((name: string, idx: number) => (
                      <span key={idx} className={chip}>
                        {name}
                        {!post.mine && post.itemIds?.[idx] && (
                          <button type="button" disabled={busy} className="ml-1 underline"
                            aria-label={`Clone ${name} into my closet`}
                            onClick={() => act(() => runRaw('social-clone-item', { postId: post.id, itemId: post.itemIds[idx] }))
                              .then((r) => r && setNotice(`${name} cloned into your closet as a record, marked cloned. It is not the friend's actual garment.`))}>
                            clone
                          </button>
                        )}
                      </span>
                    ))}
                  </p>
                  <p className="mt-1.5 flex flex-wrap gap-3 text-sm">
                    <button type="button" disabled={busy} className={btnLink}
                      onClick={() => act(() => runRaw('social-like', { id: post.id }), false).then(() => loadFeed())}>
                      {post.likedByMe ? 'Liked' : 'Like'} · {post.likes}
                    </button>
                    <button type="button" disabled={busy} className={btnLink}
                      onClick={() => act(() => runRaw('social-save', { id: post.id }), false).then(() => loadFeed())}>
                      {post.savedByMe ? 'Saved' : 'Save'} · {post.saves}
                    </button>
                    {post.mine && (
                      <ConfirmButton disabled={busy} className={btnLink} question={`Delete this feed post?`}
                        onConfirm={() => act(() => runRaw('social-delete', { id: post.id }), false)
                          .then(async (r) => { if (r) { setNotice('Feed post deleted. The outfit stays in Today.'); await loadFeed(); } })}>
                        Delete post
                      </ConfirmButton>
                    )}
                  </p>
                </article>
              ))}
              {feed.length === 0 && <p className="mt-2 text-sm text-[color:var(--cr-muted)]">No shared outfits yet. Yours could be the first — piece names only, closet stays private.</p>}
            </div>
          </section>
        )}
        </motion.div>
        </AnimatePresence>

        <footer className="mt-8 border-t border-[color:var(--cr-line)] pt-3 text-xs text-[color:var(--cr-muted)]">
          <p>
            Elsewhere: <strong>Calendar</strong> outfit reminders (Today, confirmed + deduped) ·{' '}
            <Link className="underline" href="/lenses/forecast">Forecast</Link> (link only — weather here is Open-Meteo or entered) ·{' '}
            <Link className="underline" href="/lenses/travel">Travel</Link> (link only — packing lists live here) ·{' '}
            <Link className="underline" href="/lenses/photos">Darkroom</Link> (link only — photo URLs only) ·{' '}
            <Link className="underline" href="/lenses/marketplace">Marketplace</Link> (link only — selling is not open here) ·{' '}
            <strong>Files</strong> via rail export download.
          </p>
          <p className="mt-1">Nothing is bought or sold here. Resale notes are records only.</p>
        </footer>
      </div>
    </div>
  );
}
