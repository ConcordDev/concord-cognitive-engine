'use client';

/**
 * Crypto — The Coin Cabinet (approved look, Ramaj 2026-12-22 18:24 ET).
 * Money is OFF. Trading is not open: no buy/sell/swap/send/bridge/stake,
 * no yield, no prediction, no advice. A holding card appears only from a
 * recorded or synced balance — a typed price moves nothing. Fiat value
 * only from a sourced, timestamped price observation; stale is labelled,
 * missing price = unvalued (never $0). Wallets are watch-only public
 * addresses; seed/private-key input is refused server-side and keys are
 * never shown here. Legacy trading panels stay unmounted — do not rewire
 * while money is off.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  LayoutGrid, LineChart, Wallet, Bell, ShieldAlert, History, Search,
  Plus, Trash2, Download, RefreshCw, Eye, EyeOff, ArrowRightLeft,
  Loader2, AlertTriangle, Check, Landmark, FolderOpen, MessageSquare,
} from 'lucide-react';
import { lensRun } from '@/lib/api/client';

type Room = 'portfolio' | 'chart' | 'wallets' | 'alerts' | 'approvals' | 'activity';
const ROOMS: { id: Room; label: string; icon: typeof LayoutGrid }[] = [
  { id: 'portfolio', label: 'Portfolio', icon: LayoutGrid },
  { id: 'chart', label: 'Chart', icon: LineChart },
  { id: 'wallets', label: 'Wallets', icon: Wallet },
  { id: 'alerts', label: 'Alerts', icon: Bell },
  { id: 'approvals', label: 'Approvals', icon: ShieldAlert },
  { id: 'activity', label: 'Activity', icon: History },
];
const NETWORKS = ['ethereum', 'solana', 'bitcoin', 'polygon', 'base', 'arbitrum', 'optimism', 'sui', 'avalanche'];
const CAB = '#101623'; const TRAY = '#1b2438'; const TRAY2 = '#232f47';
const BRASS = '#b08d4f'; const CREAM = '#f6efdd'; const PAPER = '#fffaf0';
const MINT = '#7fd1ae'; const INK = '#1c2434'; const MUT = '#a8b2c6';
type Rec = Record<string, any>;
const money = (n: unknown) => n == null ? 'Unvalued' : `$${Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qtyFmt = (n: unknown) => Number(n).toLocaleString(undefined, { maximumFractionDigits: 8 });

async function run<T = any>(action: string, input: Rec = {}): Promise<T> {
  const res = await lensRun<T>('crypto', action, input);
  const d = res.data as any;
  if (!d?.ok) throw new Error(d?.message || d?.error || `${action} failed`);
  return d.result as T;
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider" style={{ color: BRASS }}>{label}</span>
      {children}
    </label>
  );
}
const inputCls = 'w-full min-w-0 rounded-lg border border-[#3a4763] bg-[#0d1322] px-3 py-2 text-sm text-[#f6efdd] outline-none transition-shadow placeholder:text-[#6b7794] focus:border-[#7fd1ae] focus:ring-2 focus:ring-[#7fd1ae]/25';
const btnMint = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-bold text-[#0c1a13] shadow-sm transition hover:brightness-110 active:scale-[0.99] disabled:opacity-50 motion-reduce:transition-none';
const btnGhost = 'inline-flex min-h-11 items-center justify-center gap-1 rounded-lg border border-[#3a4763] px-2.5 py-1.5 text-xs font-medium text-[#dbe2f0] bg-[#1b2438] transition hover:bg-[#232f47] active:scale-[0.99] disabled:opacity-50 motion-reduce:transition-none';
function Tray({ title, sub, children, right }: { title: string; sub?: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="min-w-0 rounded-2xl border p-4 shadow-[inset_0_1px_0_rgba(176,141,79,0.25),0_18px_40px_-24px_rgba(0,0,0,0.8)]"
      style={{ background: `linear-gradient(160deg, ${TRAY2}, ${TRAY})`, borderColor: '#33415e' }}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-bold" style={{ color: CREAM }}>{title}</h2>
          {sub && <p className="mt-0.5 text-xs leading-relaxed" style={{ color: MUT }}>{sub}</p>}
        </div>{right}
      </div>{children}
    </section>
  );
}
function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed border-[#3a4763] bg-[#141c2e] px-3 py-4 text-sm leading-relaxed" style={{ color: MUT }}>{children}</p>;
}
const ALLOC_COLORS = ['#7fd1ae', '#b08d4f', '#8fb4e8', '#d9a0b6', '#a5c48a', '#c9b8e8', '#e0c084', '#7fc4c9'];

export default function CoinCabinet() {
  const [room, setRoom] = useState<Room>('portfolio');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [st, setSt] = useState<Rec | null>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'value' | 'ticker' | 'qty'>('value');
  const [showAll, setShowAll] = useState(false);
  const [chartSymbol, setChartSymbol] = useState('');
  const [chartRange, setChartRange] = useState<'7' | '30' | 'all'>('all');
  const [actGroup, setActGroup] = useState('All');
  const [actSearch, setActSearch] = useState('');
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [fullExport, setFullExport] = useState(false);
  // forms
  const [hold, setHold] = useState({ symbol: '', ticker: '', chain: 'ethereum', qty: '', sourceLabel: '', costBasisUsd: '' });
  const [price, setPrice] = useState({ symbol: '', ticker: '', priceUsd: '', source: '', observedAt: '' });
  const [csv, setCsv] = useState('');
  const [wal, setWal] = useState({ name: '', network: 'ethereum', address: '' });
  const [alert, setAlert] = useState({ symbol: '', ticker: '', direction: 'above', thresholdUsd: '' });
  const [appr, setAppr] = useState({ token: '', spender: '', network: 'ethereum', allowance: '', sourceLabel: '' });
  const [revoke, setRevoke] = useState<Record<string, { txHash: string; source: string; recordedAt: string }>>({});

  const load = useCallback(async () => {
    const r = await run('cabinet-state');
    setSt(r);
    if (!chartSymbol && r.series?.length) setChartSymbol(r.series[0].symbol);
  }, [chartSymbol]);
  useEffect(() => { load().catch(e => setError(String(e.message || e))).finally(() => setLoading(false)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function act(fn: () => Promise<string>) {
    setBusy(true); setError(''); setNotice('');
    try { const msg = await fn(); await load(); if (msg) setNotice(msg); }
    catch (e: any) { setError(String(e?.message || e)); }
    finally { setBusy(false); }
  }
  const holdings: Rec[] = st?.holdings || [];
  const shown = useMemo(() => {
    let list = holdings.filter(h => !search || `${h.ticker} ${h.symbol} ${h.chains.join(' ')}`.toLowerCase().includes(search.toLowerCase()));
    if (sort === 'ticker') list = [...list].sort((a, b) => a.ticker.localeCompare(b.ticker));
    if (sort === 'qty') list = [...list].sort((a, b) => b.qty - a.qty);
    return list;
  }, [holdings, search, sort]);
  const visible = showAll ? shown : shown.slice(0, 6);
  const series: Rec[] = st?.series || [];
  const chart = series.find(s => s.symbol === chartSymbol) || series[0];
  const chartPoints = useMemo(() => {
    if (!chart) return [];
    if (chartRange === 'all') return chart.points;
    const cutoff = Date.now() - Number(chartRange) * 24 * 3600 * 1000;
    return chart.points.filter((p: Rec) => new Date(p.at).getTime() >= cutoff);
  }, [chart, chartRange]);

  function download(filename: string, content: string) {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  async function exportCab(format: 'json' | 'csv') {
    await act(async () => {
      const r = await run('cabinet-export', { format, includeFullAddresses: fullExport });
      download(r.filename, r.content);
      return `Export downloaded (${r.filename}). ${r.provenance}`;
    });
  }
  async function syncWallet(w: Rec) {
    await act(async () => {
      const prep = await run('cabinet-wallet-sync', { id: w.id });
      if (!prep.needsMacro) return prep.note;
      const synced = await run('onchain-sync', { address: prep.address, chain: prep.chain, walletId: prep.walletId });
      const marked = await run('cabinet-wallet-synced-mark', { id: w.id });
      return `Synced ${marked.nativeTicker} balance ${marked.balance} from the public chain (${synced.syncedAt}). Recorded as a synced holding; nothing was signed or sent.`;
    });
  }

  if (loading) return (
    <div className="flex min-h-[60vh] items-center justify-center gap-2 text-sm" style={{ background: CAB, color: MUT }} aria-live="polite">
      <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" /> Opening the cabinet…
    </div>
  );

  return (
    <div className="min-h-full px-3 py-4 sm:px-5" style={{ background: `radial-gradient(1200px 500px at 50% -10%, #1e2a44, ${CAB})`, color: CREAM }}>
      <div className="mx-auto max-w-6xl">
        {/* Honesty strip — no masthead, the cabinet is the hero */}
        <div className="rounded-2xl border px-4 py-3" style={{ borderColor: BRASS, background: 'rgba(176,141,79,0.08)' }} role="note">
          <p className="text-sm font-semibold leading-relaxed">{st?.honesty || 'Trading is not open yet — this is a record of what you hold. Prices can fall as well as rise; this is not financial advice.'}</p>
          <p className="mt-1 text-xs leading-relaxed" style={{ color: MUT }}>
            A holding card appears only from a recorded or synced balance — a typed price moves nothing.
            Fiat values come only from sourced, timestamped prices; older than {st?.staleThresholdHours ?? 24}h is labelled stale, and a holding with no sourced price is unvalued, never $0.
          </p>
        </div>

        {/* Valued total + allocation */}
        <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.4fr]">
          <Tray title="Valued holdings" sub={st?.allocationBasis}>
            <p className="text-3xl font-bold tabular-nums">{st?.valuedTotalUsd != null ? money(st.valuedTotalUsd) : 'No sourced value yet'}</p>
            <p className="mt-1 text-xs" style={{ color: MUT }}>
              {holdings.length} holding{holdings.length === 1 ? '' : 's'} recorded
              {st?.unvaluedSymbols?.length ? ` · unvalued (no sourced price): ${st.unvaluedSymbols.join(', ')}` : ''}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className={btnMint} style={{ background: MINT }} disabled={busy || !holdings.length}
                onClick={() => act(async () => { const r = await run('cabinet-finance-handoff'); return `${r.note} Finance balance ${money(r.account.balance)}${r.account.unvaluedSymbols?.length ? `, unvalued excluded: ${r.account.unvaluedSymbols.join(', ')}` : ''}.`; })}>
                <ArrowRightLeft className="h-4 w-4" /> Send snapshot to Finance
              </button>
              <button type="button" className={btnGhost} disabled={busy || !holdings.length}
                onClick={() => act(async () => { const r = await run('cabinet-price-refresh'); return r.note; })}>
                <RefreshCw className="h-4 w-4" /> Refresh prices (CoinGecko)
              </button>
            </div>
          </Tray>
          <Tray title="Allocation" sub="Shares of valued holdings only — bar and legend in the same order, summing to 100%.">
            {st?.allocation?.length ? (<>
              <div className="flex h-5 w-full overflow-hidden rounded-lg border border-[#33415e]" role="img"
                aria-label={`Allocation: ${st.allocation.map((a: Rec) => `${a.ticker} ${a.pct}%`).join(', ')}`}>
                {st.allocation.map((a: Rec, i: number) => (
                  <div key={a.symbol} style={{ width: `${a.pct}%`, background: ALLOC_COLORS[i % ALLOC_COLORS.length] }} title={`${a.ticker} ${a.pct}%`} />
                ))}
              </div>
              <ul className="mt-3 grid gap-1.5 text-sm sm:grid-cols-2">
                {st.allocation.map((a: Rec, i: number) => (
                  <li key={a.symbol} className="flex items-center gap-2">
                    <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: ALLOC_COLORS[i % ALLOC_COLORS.length] }} />
                    <span className="font-semibold">{a.ticker}</span>
                    <span className="tabular-nums" style={{ color: MUT }}>{a.pct}% · {money(a.valueUsd)}</span>
                  </li>
                ))}
              </ul>
            </>) : <Empty>No allocation yet — record a holding and a sourced price, and shares will be computed from those records only.</Empty>}
          </Tray>
        </div>

        {/* Rooms once */}
        <nav className="sticky top-0 z-10 mt-4 flex gap-1 overflow-x-auto rounded-2xl border border-[#33415e] p-1.5" style={{ background: 'rgba(16,22,35,0.94)' }} aria-label="Coin Cabinet rooms">
          {ROOMS.map(r => (
            <button key={r.id} type="button" aria-pressed={room === r.id} onClick={() => setRoom(r.id)}
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold transition motion-reduce:transition-none"
              style={room === r.id ? { background: MINT, color: '#0c1a13' } : { color: MUT }}>
              <r.icon className="h-4 w-4" /> {r.label}
              {r.id === 'alerts' && st?.alerts?.some((a: Rec) => a.status === 'triggered') ? <span className="rounded-full bg-[#b45309] px-1.5 text-[11px] font-bold text-white">!</span> : null}
            </button>
          ))}
        </nav>

        {notice && <p className="mt-3 flex items-start gap-2 rounded-xl border border-[#2f5d47] bg-[#12291d] px-3 py-2.5 text-sm" role="status"><Check className="mt-0.5 h-4 w-4 shrink-0" style={{ color: MINT }} />{notice}</p>}
        {error && <p className="mt-3 flex items-start gap-2 rounded-xl border border-[#7a3b2e] bg-[#2c1712] px-3 py-2.5 text-sm" role="alert"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#f0a58a]" />{error}</p>}
        {busy && <p className="mt-2 text-xs" style={{ color: MUT }} aria-live="polite">Working — nothing is shown as saved until the server confirms.</p>}

        {room === 'portfolio' && (
          <div className="mt-4 grid gap-4">
            <Tray title="Holdings tray" sub={`${holdings.length} recorded holding${holdings.length === 1 ? '' : 's'}${search ? ` · showing ${shown.length} matching` : ''}. Cards are cream catalogue cards in velvet trays; status is in words.`}
              right={<div className="flex flex-wrap items-center gap-2">
                <label className="relative min-w-56 flex-1 sm:flex-none">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: MUT }} />
                  <input aria-label="Search holdings" className={`${inputCls} pl-8`} placeholder="Search ticker, coin, network" value={search} onChange={e => setSearch(e.target.value)} />
                </label>
                <select aria-label="Sort holdings" className={inputCls} style={{ width: 150 }} value={sort} onChange={e => setSort(e.target.value as any)}>
                  <option value="value">Sort: value</option><option value="ticker">Sort: ticker</option><option value="qty">Sort: quantity</option>
                </select>
              </div>}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#33415e] bg-[#0d1322] px-3 py-2">
                <span className="rounded border px-2 py-0.5 text-[11px] font-bold tracking-widest" style={{ borderColor: BRASS, color: '#e6cf9a' }}>TRAY — RECORDED HOLDINGS</span>
                <span className="text-xs" style={{ color: MUT }}>Velvet tray · showing {visible.length} of {shown.length}{search ? ' matching' : ''} · cards only from recorded/synced balances</span>
              </div>
              {visible.length ? (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {visible.map((h: Rec) => (
                    <article key={h.symbol} className="rounded-xl border p-3.5 shadow-[0_10px_24px_-14px_rgba(0,0,0,0.7)]" style={{ background: PAPER, borderColor: '#d8c9a8', color: INK }}>
                      <div className="mx-auto -mt-3.5 mb-2 w-fit rounded-b-md border border-t-0 px-3 py-0.5 text-[10px] font-bold tracking-widest" style={{ borderColor: BRASS, background: '#e9d9ae', color: '#6d5320' }}>{h.chains.join(' · ').toUpperCase()}</div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-lg font-extrabold tracking-tight">{h.ticker}</p>
                          <p className="text-xs capitalize" style={{ color: '#6b5636' }}>{h.symbol} · {h.chains.join(', ')}</p>
                        </div>
                        <span className="rounded-md border px-2 py-0.5 text-[11px] font-bold" style={{ borderColor: BRASS, color: '#7a5c22', background: '#f3e7c8' }}>{h.statusWords}</span>
                      </div>
                      <p className="mt-2 text-xl font-bold tabular-nums">{qtyFmt(h.qty)} {h.ticker}</p>
                      <p className="text-sm tabular-nums">{h.valueUsd != null ? `${money(h.valueUsd)}${h.sharePct != null ? ` · ${h.sharePct}% of valued` : ''}` : 'Unvalued — no sourced price yet'}</p>
                      {h.priceUsd != null
                        ? <p className="mt-1 text-xs leading-relaxed" style={{ color: '#6b5636' }}>Price {money(h.priceUsd)} · source: {h.priceSource} · {String(h.priceObservedAt).replace('T', ' ').slice(0, 16)} UTC{h.priceStale ? ` · STALE (older than ${st.staleThresholdHours}h)` : ''}</p>
                        : <p className="mt-1 text-xs" style={{ color: '#6b5636' }}>Record a sourced price below or refresh from CoinGecko.</p>}
                      {h.sharePct != null && (
                        <div className="mt-2">
                          <div className="h-1.5 overflow-hidden rounded-full bg-[#e8dcc0]" role="img" aria-label={`${h.ticker} ${h.sharePct}% of valued holdings`}>
                            <div className="h-full rounded-full" style={{ width: `${h.sharePct}%`, background: '#8a6d2f' }} />
                          </div>
                          <p className="mt-1 text-[11px]" style={{ color: '#6b5636' }}>{h.sharePct}% of valued holdings</p>
                        </div>
                      )}
                      {(() => { const s = series.find((x: Rec) => x.symbol === h.symbol); return s && s.points.length > 1 ? (() => {
                        const vals = s.points.map((pt: Rec) => pt.priceUsd); const mn = Math.min(...vals), mx = Math.max(...vals), sp = mx - mn || 1;
                        const pts = s.points.map((pt: Rec, i: number) => `${(i / (s.points.length - 1)) * 100},${18 - ((pt.priceUsd - mn) / sp) * 15}`).join(' ');
                        return <svg viewBox="0 0 100 20" className="mt-2 h-9 w-full" role="img" aria-label={`${h.ticker} recorded price sparkline, ${s.points.length} sourced points`}><polyline points={pts} fill="none" stroke="#5b7fa6" strokeWidth="1.6" vectorEffect="non-scaling-stroke" /></svg>;
                      })() : <p className="mt-2 text-[11px]" style={{ color: '#6b5636' }}>No price series yet — sparkline draws only from recorded points.</p>; })()}
                      <p className="mt-1 text-xs" style={{ color: '#6b5636' }}>{h.lotCount} record{h.lotCount === 1 ? '' : 's'} · {h.sources.join('; ')}</p>
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {h.lots.map((l: Rec) => (
                          <span key={l.id} className="inline-flex items-center gap-1 rounded-full border border-[#d8c9a8] bg-[#f7efe0] px-2 py-1 text-[11px]">
                            {qtyFmt(l.qty)} · {l.chain}
                            <button type="button" aria-label={`Delete ${h.ticker} record ${qtyFmt(l.qty)}`} className="rounded p-0.5 hover:bg-[#eadfc4]" disabled={busy}
                              onClick={() => act(async () => { await run('cabinet-holding-delete', { id: l.id }); return `${h.ticker} record deleted. Record only — nothing moved on-chain.`; })}>
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </span>
                        ))}
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <article className="rounded-xl border-2 border-dashed p-4" style={{ borderColor: BRASS, background: 'rgba(246,239,221,0.06)' }}>
                    <p className="font-bold" style={{ color: CREAM }}>An empty slot in the tray</p>
                    <p className="mt-1 text-sm leading-relaxed" style={{ color: MUT }}>A holding card appears only from a recorded or synced balance — a typed price moves nothing. Record a balance you hold, import a statement CSV, or sync a watch-only wallet.</p>
                  </article>
                  <Empty>{search ? `No holdings match “${search}”.` : 'No holdings recorded yet. Nothing here is invented to fill the tray.'}</Empty>
                </div>
              )}
              {shown.length > 6 && (
                <button type="button" className={`${btnGhost} mt-3`} onClick={() => setShowAll(v => !v)}>
                  {showAll ? 'Show fewer' : `+${shown.length - 6} more — search to narrow, or show all`}
                </button>
              )}
            </Tray>

            <div className="grid gap-4 lg:grid-cols-2">
              <Tray title="Record a holding" sub="A balance you state from your own records. Nothing is bought or moved; cost basis only if you state it.">
                <form className="grid gap-3 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); act(async () => {
                  const r = await run('cabinet-holding-record', { ...hold, qty: Number(hold.qty), costBasisUsd: hold.costBasisUsd === '' ? undefined : Number(hold.costBasisUsd) });
                  setHold({ symbol: '', ticker: '', chain: 'ethereum', qty: '', sourceLabel: '', costBasisUsd: '' });
                  return r.note;
                }); }}>
                  <Field label="Coin id (e.g. bitcoin)"><input required className={inputCls} value={hold.symbol} onChange={e => setHold({ ...hold, symbol: e.target.value })} placeholder="bitcoin" /></Field>
                  <Field label="Ticker"><input className={inputCls} value={hold.ticker} onChange={e => setHold({ ...hold, ticker: e.target.value })} placeholder="BTC" /></Field>
                  <Field label="Network"><select className={inputCls} value={hold.chain} onChange={e => setHold({ ...hold, chain: e.target.value })}>{NETWORKS.map(n => <option key={n} value={n}>{n}</option>)}</select></Field>
                  <Field label="Quantity you hold"><input required inputMode="decimal" className={inputCls} value={hold.qty} onChange={e => setHold({ ...hold, qty: e.target.value })} placeholder="0.5" /></Field>
                  <Field label="Source of this record"><input className={inputCls} value={hold.sourceLabel} onChange={e => setHold({ ...hold, sourceLabel: e.target.value })} placeholder="Exchange statement, Jan" /></Field>
                  <Field label="Cost basis USD (optional, only if known)"><input inputMode="decimal" className={inputCls} value={hold.costBasisUsd} onChange={e => setHold({ ...hold, costBasisUsd: e.target.value })} placeholder="Leave blank if unknown" /></Field>
                  <button type="submit" className={`${btnMint} sm:col-span-2`} style={{ background: MINT }} disabled={busy}><Plus className="h-4 w-4" /> Record holding</button>
                </form>
                <details className="mt-4">
                  <summary className="cursor-pointer text-sm font-semibold" style={{ color: MINT }}>Import holdings CSV</summary>
                  <p className="mt-1 text-xs leading-relaxed" style={{ color: MUT }}>Columns: symbol,ticker,chain,qty,source. Duplicates are skipped, bad rows rejected with reasons, and any price column is ignored — imported prices never value a holding.</p>
                  <Field label="CSV text"><textarea className={`${inputCls} mt-2 min-h-24 font-mono text-xs`} value={csv} onChange={e => setCsv(e.target.value)} placeholder={'symbol,ticker,chain,qty,source\nbitcoin,BTC,bitcoin,0.25,My statement'} /></Field>
                  <button type="button" className={`${btnGhost} mt-2`} disabled={busy || !csv.trim()}
                    onClick={() => act(async () => { const r = await run('cabinet-import', { csv }); return `Import: ${r.added} added, ${r.deduped} duplicate(s) skipped, ${r.rejected.length} rejected${r.rejected.length ? ` (${r.rejected.map((x: Rec) => `row ${x.row}: ${x.reason}`).join('; ')})` : ''}. ${r.note}`; })}>
                    Import CSV records
                  </button>
                </details>
              </Tray>

              <Tray title="Record a sourced price" sub="Values existing holdings only. Source and time are required — an unsourced typed price values nothing, and a price alone creates no holding.">
                <form className="grid gap-3 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); act(async () => {
                  const r = await run('cabinet-price-record', { ...price, priceUsd: Number(price.priceUsd), observedAt: new Date(price.observedAt).toISOString() });
                  setPrice({ symbol: '', ticker: '', priceUsd: '', source: '', observedAt: '' });
                  return r.note;
                }); }}>
                  <Field label="Coin id"><input required className={inputCls} value={price.symbol} onChange={e => setPrice({ ...price, symbol: e.target.value })} placeholder="bitcoin" /></Field>
                  <Field label="Ticker"><input className={inputCls} value={price.ticker} onChange={e => setPrice({ ...price, ticker: e.target.value })} placeholder="BTC" /></Field>
                  <Field label="Price USD"><input required inputMode="decimal" className={inputCls} value={price.priceUsd} onChange={e => setPrice({ ...price, priceUsd: e.target.value })} placeholder="60000" /></Field>
                  <Field label="Price source"><input required className={inputCls} value={price.source} onChange={e => setPrice({ ...price, source: e.target.value })} placeholder="Exchange statement / feed name" /></Field>
                  <Field label="Observed at"><input required type="datetime-local" className={inputCls} value={price.observedAt} onChange={e => setPrice({ ...price, observedAt: e.target.value })} /></Field>
                  <div className="flex items-end"><button type="submit" className={`${btnMint} w-full`} style={{ background: MINT }} disabled={busy}>Record sourced price</button></div>
                </form>
                <p className="mt-3 text-xs leading-relaxed" style={{ color: MUT }}>Or use “Refresh prices (CoinGecko)” above — fetched prices are stored with source and fetch time, and symbols CoinGecko cannot price stay unvalued.</p>
              </Tray>
            </div>
          </div>
        )}

        {room === 'chart' && (
          <div className="mt-4">
            <Tray title="Recorded price chart" sub="Only recorded or CoinGecko-fetched price points are plotted — no synthetic line, no prediction. One point cannot make a trend."
              right={<div className="flex flex-wrap gap-2">
                <select aria-label="Chart coin" className={inputCls} style={{ width: 170 }} value={chart?.symbol || ''} onChange={e => setChartSymbol(e.target.value)}>
                  {series.map((s: Rec) => <option key={s.symbol} value={s.symbol}>{s.ticker} ({s.points.length} pts)</option>)}
                </select>
                <select aria-label="Chart range" className={inputCls} style={{ width: 150 }} value={chartRange} onChange={e => setChartRange(e.target.value as any)}>
                  <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="all">All recorded</option>
                </select>
              </div>}>
              {chart && chartPoints.length ? (<>
                <p className="text-sm"><span className="font-bold">{chart.ticker}</span> · latest {money(chartPoints[chartPoints.length - 1].priceUsd)} · source: {chart.source} · updated {String(chart.updatedAt).replace('T', ' ').slice(0, 16)} UTC</p>
                <p className="mt-1 text-sm" style={{ color: MUT }}>{chart.changeWords}</p>
                {chartPoints.length > 1 ? (() => {
                  const vals = chartPoints.map((p: Rec) => p.priceUsd);
                  const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
                  const pts = chartPoints.map((p: Rec, i: number) => `${(i / (chartPoints.length - 1)) * 100},${36 - ((p.priceUsd - min) / span) * 32}`).join(' ');
                  return (
                    <svg viewBox="0 0 100 40" className="mt-3 h-44 w-full rounded-xl border border-[#33415e] bg-[#0d1322]" role="img"
                      aria-label={`${chart.ticker} recorded price line, ${chartPoints.length} points from ${money(vals[0])} to ${money(vals[vals.length - 1])}, source ${chart.source}`}>
                      <polyline points={pts} fill="none" stroke={MINT} strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
                      {chartPoints.map((p: Rec, i: number) => (
                        <circle key={i} cx={(i / (chartPoints.length - 1)) * 100} cy={36 - ((p.priceUsd - min) / span) * 32} r="1.1" fill={BRASS} />
                      ))}
                    </svg>
                  );
                })() : <Empty>One recorded price point for {chart.ticker} — record another sourced price or refresh from CoinGecko to draw a line from real points.</Empty>}
                <ul className="mt-3 grid gap-1 text-xs sm:grid-cols-2" style={{ color: MUT }}>
                  {chartPoints.map((p: Rec, i: number) => <li key={i} className="tabular-nums">{String(p.at).replace('T', ' ').slice(0, 16)} UTC · {money(p.priceUsd)} · {p.source}</li>)}
                </ul>
              </>) : <Empty>No price points recorded yet. Record a sourced price in Portfolio or refresh from CoinGecko — the chart will only ever draw points that exist.</Empty>}
            </Tray>
          </div>
        )}

        {room === 'wallets' && (
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Tray title="Watch-only wallets" sub="Public addresses only, grouped by network. Keys are never shown here — never enter a seed phrase or private key; the server refuses them.">
              {st?.wallets?.length ? (
                <ul className="grid gap-3">
                  {st.wallets.map((w: Rec) => (
                    <li key={w.id} className="rounded-xl border border-[#33415e] bg-[#141c2e] p-3.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-bold">{w.name} <span className="text-xs font-medium capitalize" style={{ color: MUT }}>· {w.network}</span></p>
                          <p className="break-all font-mono text-xs" style={{ color: MUT }}>{revealed[w.id] || w.addressDisplay}</p>
                          <p className="mt-1 text-xs" style={{ color: MUT }}>{w.syncStatus === 'synced' ? `Synced ${String(w.lastSyncedAt).replace('T', ' ').slice(0, 16)} UTC` : 'Recorded by you — not synced'} · watch-only</p>
                        </div>
                        <span className="rounded-md border px-2 py-0.5 text-[11px] font-bold" style={{ borderColor: BRASS, color: '#e6cf9a' }}>{w.syncStatus === 'synced' ? 'Synced' : 'Recorded by you'}</span>
                      </div>
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        <button type="button" className={btnGhost} disabled={busy} onClick={() => act(async () => {
                          if (revealed[w.id]) { setRevealed(r => ({ ...r, [w.id]: '' })); return 'Address masked again.'; }
                          const r = await run('cabinet-wallet-update', { id: w.id, reveal: true });
                          setRevealed(prev => ({ ...prev, [w.id]: r.wallet.addressDisplay }));
                          return 'Full public address shown at your request. Exports stay masked unless you choose otherwise.';
                        })}>{revealed[w.id] ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />} {revealed[w.id] ? 'Mask address' : 'Reveal address'}</button>
                        <button type="button" className={btnGhost} disabled={busy} onClick={() => syncWallet(w)}><RefreshCw className="h-4 w-4" /> Sync balance</button>
                        <button type="button" className={btnGhost} disabled={busy} aria-label={`Delete wallet record ${w.name}`}
                          onClick={() => act(async () => { await run('cabinet-wallet-delete', { id: w.id }); return 'Wallet record deleted. Record only — the wallet itself is untouched.'; })}>
                          <Trash2 className="h-4 w-4" /> Delete record</button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : <Empty>No watch-only wallets recorded. Add a public address to keep it in the cabinet; sync reads the public chain balance for EVM networks and signs nothing.</Empty>}
            </Tray>
            <Tray title="Record a watch-only wallet" sub="Label, network, public address. Address format is checked for the network; mixed-case EIP-55 checksum is not verified by Concord and the result says so.">
              <form className="grid gap-3" onSubmit={e => { e.preventDefault(); act(async () => {
                const r = await run('cabinet-wallet-record', wal);
                setWal({ name: '', network: 'ethereum', address: '' });
                return `${r.note} ${r.checksumNote}`;
              }); }}>
                <Field label="Wallet label"><input required className={inputCls} value={wal.name} onChange={e => setWal({ ...wal, name: e.target.value })} placeholder="Cold storage watch" /></Field>
                <Field label="Network"><select className={inputCls} value={wal.network} onChange={e => setWal({ ...wal, network: e.target.value })}>{NETWORKS.map(n => <option key={n} value={n}>{n}</option>)}</select></Field>
                <Field label="Public address (watch-only)"><input required className={`${inputCls} font-mono`} value={wal.address} onChange={e => setWal({ ...wal, address: e.target.value })} placeholder="0x…" autoComplete="off" /></Field>
                <p className="text-xs leading-relaxed" style={{ color: MUT }}>Never paste a seed phrase or private key anywhere in Concord. This cabinet cannot sign, send, or spend.</p>
                <button type="submit" className={btnMint} style={{ background: MINT }} disabled={busy}><Plus className="h-4 w-4" /> Record watch-only wallet</button>
              </form>
            </Tray>
          </div>
        )}

        {room === 'alerts' && (
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Tray title="Price alerts" sub="Thresholds in words, checked only against sourced, timestamped prices when you press Check. Triggered is an in-cabinet state — nothing is delivered anywhere."
              right={<button type="button" className={btnMint} style={{ background: MINT }} disabled={busy}
                onClick={() => act(async () => { const r = await run('cabinet-alert-evaluate'); return `${r.note} Triggered: ${r.triggered.length}. Still watching: ${r.watching.length}. Unevaluated (no sourced price): ${r.unevaluated.length}.`; })}>
                <Bell className="h-4 w-4" /> Check alerts</button>}>
              {st?.alerts?.length ? (
                <ul className="grid gap-3">
                  {st.alerts.map((a: Rec) => (
                    <li key={a.id} className="rounded-xl border border-[#33415e] bg-[#141c2e] p-3.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="font-semibold">{a.words}</p>
                        <span className="rounded-md px-2 py-0.5 text-[11px] font-bold" style={a.status === 'triggered' ? { background: '#b45309', color: '#fff' } : { border: `1px solid ${BRASS}`, color: '#e6cf9a' }}>
                          {a.status === 'triggered' ? 'Triggered' : 'Watching'}
                        </span>
                      </div>
                      {a.basis && <p className="mt-1 text-xs leading-relaxed" style={{ color: MUT }}>
                        Basis: sourced price {money(a.basis.priceUsd)} from {a.basis.source}, observed {String(a.basis.observedAt).replace('T', ' ').slice(0, 16)} UTC. In-cabinet only — not delivered.
                      </p>}
                      <button type="button" className={`${btnGhost} mt-2`} disabled={busy} aria-label={`Delete alert ${a.ticker}`}
                        onClick={() => act(async () => { await run('cabinet-alert-delete', { id: a.id }); return 'Alert deleted.'; })}>
                        <Trash2 className="h-4 w-4" /> Delete alert</button>
                    </li>
                  ))}
                </ul>
              ) : <Empty>No alerts set. Set a threshold below; it will only ever trigger on a sourced price you can see the basis for.</Empty>}
            </Tray>
            <Tray title="Set an alert" sub="Example in words: alert me in this cabinet if BTC goes above $55,000 on a sourced price check.">
              <form className="grid gap-3 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); act(async () => {
                const r = await run('cabinet-alert-create', { ...alert, thresholdUsd: Number(alert.thresholdUsd) });
                setAlert({ symbol: '', ticker: '', direction: 'above', thresholdUsd: '' });
                return r.note;
              }); }}>
                <Field label="Coin id"><input required className={inputCls} value={alert.symbol} onChange={e => setAlert({ ...alert, symbol: e.target.value })} placeholder="bitcoin" /></Field>
                <Field label="Ticker"><input className={inputCls} value={alert.ticker} onChange={e => setAlert({ ...alert, ticker: e.target.value })} placeholder="BTC" /></Field>
                <Field label="Direction"><select className={inputCls} value={alert.direction} onChange={e => setAlert({ ...alert, direction: e.target.value })}><option value="above">goes above</option><option value="below">goes below</option></select></Field>
                <Field label="Threshold USD"><input required inputMode="decimal" className={inputCls} value={alert.thresholdUsd} onChange={e => setAlert({ ...alert, thresholdUsd: e.target.value })} placeholder="55000" /></Field>
                <button type="submit" className={`${btnMint} sm:col-span-2`} style={{ background: MINT }} disabled={busy}><Plus className="h-4 w-4" /> Set alert</button>
              </form>
            </Tray>
          </div>
        )}

        {room === 'approvals' && (
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Tray title="Token approvals you recorded" sub="Concord does not scan allowances without a provider key, so these are your records with their source — risk in plain words, no safety guarantee.">
              {st?.approvals?.length ? (
                <ul className="grid gap-3">
                  {st.approvals.map((a: Rec) => (
                    <li key={a.id} className="rounded-xl border border-[#33415e] bg-[#141c2e] p-3.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="font-bold">{a.token} → {a.spender} <span className="text-xs font-medium capitalize" style={{ color: MUT }}>· {a.network} · allowance: {a.allowance}</span></p>
                        <span className="rounded-md px-2 py-0.5 text-[11px] font-bold" style={a.status === 'revoke-recorded' ? { background: MINT, color: '#0c1a13' } : { border: `1px solid ${BRASS}`, color: '#e6cf9a' }}>
                          {a.status === 'revoke-recorded' ? 'Revoke recorded' : 'Recorded'}
                        </span>
                      </div>
                      <p className="mt-1 text-sm leading-relaxed" style={{ color: MUT }}>{a.riskWords}</p>
                      <p className="mt-1 text-xs" style={{ color: MUT }}>Source: {a.sourceLabel} · recorded {String(a.recordedAt).slice(0, 10)} · not verified on-chain by Concord.</p>
                      {a.revokeRecord
                        ? <p className="mt-1 break-all text-xs" style={{ color: MUT }}>Revoke tx {a.revokeRecord.txHash} · seen via {a.revokeRecord.source} · {String(a.revokeRecord.recordedAt).slice(0, 10)}. Concord did not submit or verify it.</p>
                        : (
                          <form className="mt-2.5 grid gap-2" onSubmit={e => { e.preventDefault(); act(async () => {
                            const rv = revoke[a.id] || { txHash: '', source: '', recordedAt: '' };
                            const r = await run('cabinet-approval-revoke-record', { id: a.id, ...rv, recordedAt: rv.recordedAt ? new Date(rv.recordedAt).toISOString() : '' });
                            return r.note;
                          }); }}>
                            <p className="text-xs font-semibold" style={{ color: CREAM }}>Revoking takes you to your wallet to confirm. Nothing is spent here.</p>
                            <Field label="Revoke transaction hash (after you revoke in your wallet)">
                              <input className={`${inputCls} font-mono`} value={revoke[a.id]?.txHash || ''} onChange={e => setRevoke(r => ({ ...r, [a.id]: { txHash: e.target.value, source: r[a.id]?.source || '', recordedAt: r[a.id]?.recordedAt || '' } }))} placeholder="0x…" /></Field>
                            <div className="grid gap-2 sm:grid-cols-2">
                              <Field label="Where you saw it"><input className={inputCls} value={revoke[a.id]?.source || ''} onChange={e => setRevoke(r => ({ ...r, [a.id]: { txHash: r[a.id]?.txHash || '', source: e.target.value, recordedAt: r[a.id]?.recordedAt || '' } }))} placeholder="Block explorer" /></Field>
                              <Field label="When"><input type="datetime-local" className={inputCls} value={revoke[a.id]?.recordedAt || ''} onChange={e => setRevoke(r => ({ ...r, [a.id]: { txHash: r[a.id]?.txHash || '', source: r[a.id]?.source || '', recordedAt: e.target.value } }))} /></Field>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              <button type="submit" className={btnMint} style={{ background: MINT }} disabled={busy}>Record revoke</button>
                              <button type="button" className={btnGhost} disabled={busy} aria-label={`Delete approval record ${a.token}`}
                                onClick={() => act(async () => { const r = await run('cabinet-approval-delete', { id: a.id }); return r.note; })}>
                                <Trash2 className="h-4 w-4" /> Delete record</button>
                            </div>
                          </form>
                        )}
                    </li>
                  ))}
                </ul>
              ) : <Empty>No approvals recorded. If your wallet shows a token allowance, record it here with where you saw it — unlimited allowances deserve a second look in your wallet.</Empty>}
            </Tray>
            <Tray title="Record an approval" sub="Token, spender, network, allowance as shown to you, and the source you saw it in.">
              <form className="grid gap-3 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); act(async () => {
                const r = await run('cabinet-approval-record', appr);
                setAppr({ token: '', spender: '', network: 'ethereum', allowance: '', sourceLabel: '' });
                return r.note;
              }); }}>
                <Field label="Token"><input required className={inputCls} value={appr.token} onChange={e => setAppr({ ...appr, token: e.target.value })} placeholder="USDC" /></Field>
                <Field label="Spender (who was approved)"><input required className={inputCls} value={appr.spender} onChange={e => setAppr({ ...appr, spender: e.target.value })} placeholder="App / contract name as shown" /></Field>
                <Field label="Network"><select className={inputCls} value={appr.network} onChange={e => setAppr({ ...appr, network: e.target.value })}>{NETWORKS.map(n => <option key={n} value={n}>{n}</option>)}</select></Field>
                <Field label="Allowance as recorded"><input required className={inputCls} value={appr.allowance} onChange={e => setAppr({ ...appr, allowance: e.target.value })} placeholder="unlimited, or an amount" /></Field>
                <div className="sm:col-span-2"><Field label="Source (where you saw it)"><input required className={inputCls} value={appr.sourceLabel} onChange={e => setAppr({ ...appr, sourceLabel: e.target.value })} placeholder="Wallet approvals screen" /></Field></div>
                <button type="submit" className={`${btnMint} sm:col-span-2`} style={{ background: MINT }} disabled={busy}><Plus className="h-4 w-4" /> Record approval</button>
              </form>
            </Tray>
          </div>
        )}

        {room === 'activity' && (
          <div className="mt-4">
            <Tray title="Activity" sub="Grouped Synced · Recorded · Approvals, each with provenance. Legacy transaction records are labelled as such."
              right={<div className="flex flex-wrap gap-2">
                <select aria-label="Activity group" className={inputCls} style={{ width: 140 }} value={actGroup} onChange={e => setActGroup(e.target.value)}>
                  {['All', 'Synced', 'Recorded', 'Approvals'].map(g => <option key={g} value={g}>{g}</option>)}
                </select>
                <input aria-label="Search activity" className={inputCls} placeholder="Search activity" value={actSearch} onChange={e => setActSearch(e.target.value)} />
              </div>}>
              {(() => {
                const list = (st?.activity || []).filter((a: Rec) =>
                  (actGroup === 'All' || a.group === actGroup) &&
                  (!actSearch || `${a.text} ${a.provenance}`.toLowerCase().includes(actSearch.toLowerCase())));
                return list.length ? (
                  <ul className="grid gap-2">
                    {list.slice(0, 80).map((a: Rec) => (
                      <li key={a.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 rounded-xl border border-[#33415e] bg-[#141c2e] px-3.5 py-2.5">
                        <span className="rounded-md border px-1.5 py-0.5 text-[11px] font-bold" style={{ borderColor: BRASS, color: '#e6cf9a' }}>{a.group}</span>
                        <span className="min-w-0 flex-1 text-sm">{a.text}</span>
                        <span className="text-xs" style={{ color: MUT }}>{a.provenance} · {String(a.at).replace('T', ' ').slice(0, 16)}</span>
                      </li>
                    ))}
                  </ul>
                ) : <Empty>No activity matches. Recordings, syncs, and approval records will appear here with where they came from.</Empty>;
              })()}
            </Tray>
          </div>
        )}

        {/* Export + ecosystem */}
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Tray title="Export cabinet records" sub="JSON or CSV with provenance. Wallet addresses are masked unless you explicitly include them; there are no keys or secrets in this cabinet to export.">
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-[#7fd1ae]" checked={fullExport} onChange={e => setFullExport(e.target.checked)} />
              Include full wallet addresses in export
            </label>
            <div className="mt-1 flex flex-wrap gap-2">
              <button type="button" className={btnGhost} disabled={busy} onClick={() => exportCab('json')}><Download className="h-4 w-4" /> Export JSON</button>
              <button type="button" className={btnGhost} disabled={busy} onClick={() => exportCab('csv')}><Download className="h-4 w-4" /> Export CSV</button>
            </div>
          </Tray>
          <Tray title="Elsewhere in Concord" sub="Finance receives a real snapshot handoff from the button above (one record, updated in place). The rest are links only — no data moves through them.">
            <div className="flex flex-wrap gap-2">
              <Link href="/lenses/finance" className={btnGhost}><Landmark className="h-4 w-4" /> Finance record</Link>
              <Link href="/lenses/wallet" className={btnGhost}><Wallet className="h-4 w-4" /> Wallet record (link only)</Link>
              <Link href="/lenses/docs" className={btnGhost}><FolderOpen className="h-4 w-4" /> Files in Docs (link only)</Link>
              <Link href="/lenses/message" className={btnGhost}><MessageSquare className="h-4 w-4" /> Messages (link only)</Link>
            </div>
            <p className="mt-3 text-xs leading-relaxed" style={{ color: MUT }}>
              Not surfaced while trading is not open: buy/sell/swap/send/bridge/stake, limit orders, recurring buys,
              yield or APY figures, price prediction, AI portfolio advice, rebalance buy/sell suggestions, NFT and
              tax-report panels, and allowance scanning (needs a provider key — approvals here are your records).
            </p>
          </Tray>
        </div>
      </div>
    </div>
  );
}
