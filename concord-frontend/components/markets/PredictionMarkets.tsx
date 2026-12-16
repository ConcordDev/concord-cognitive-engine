'use client';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * PredictionMarkets — Polymarket / Kalshi parity surface for the markets lens.
 *
 * SPARKS-only, non-extractive event-prediction substrate. Wires the
 * `markets.*` prediction macros: market-create, market-list (categories +
 * search + trending + closing-soon), market-get, market-odds, market-history
 * (price-history chart), position-open, my-positions (mark-to-market),
 * position-cashout, order-place / order-cancel / order-book (limit orders),
 * market-resolve / market-resolution (evidence + dispute view), leaderboard.
 *
 * Every value rendered comes from a real macro response — no mock data.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  TrendingUp, Plus, Loader2, X, Trophy, BarChart3, Tag, Search, Clock,
  Flame, ListOrdered, LogOut, Gavel, ShieldCheck,
} from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import { ChartKit } from '@/components/viz';
import { Skeleton, EmptyState } from '@/components/ui';
import DepthChart from '@/components/markets/DepthChart';

// ── Types (prediction-market macro payloads) ──

interface PMMarket {
  id: string;
  question: string;
  description: string;
  category: string;
  resolutionCriteria: string;
  creatorId: string;
  poolYes: number;
  poolNo: number;
  totalPool: number;
  yesProbability: number;
  noProbability: number;
  yesPercent: number;
  noPercent: number;
  status: string;
  outcome: string | null;
  openedAt: number;
  closesAt: number | null;
  resolvedAt: number | null;
  tradeCount: number;
  resolution: PMResolution | null;
}

interface PMResolution {
  outcome: string;
  evidence: string;
  evidenceUrl: string | null;
  resolvedBy: string;
  resolvedAt: number;
}

interface PMPosition {
  id: string;
  marketId: string;
  userId: string;
  side: 'yes' | 'no';
  stakeSparks: number;
  entryPrice: number;
  openedAt: number;
  status: 'open' | 'cashed_out' | 'won' | 'lost';
  payoutSparks: number | null;
  realizedPnl: number | null;
  closedAt: number | null;
  question: string | null;
  marketStatus: string;
  currentValue: number | null;
  unrealizedPnl: number | null;
}

interface PMOrder {
  id: string;
  marketId: string;
  side: 'yes' | 'no';
  limitPrice: number;
  stakeSparks: number;
  status: 'open' | 'filled' | 'cancelled';
  createdAt: number;
}

interface PMOrderBook {
  marketId: string;
  currentYesProbability: number;
  yesBids: Array<{ price: number; size: number }>;
  noBids: Array<{ price: number; size: number }>;
  restingCount: number;
  myOrders: PMOrder[];
}

interface PMHistoryPoint {
  t: number;
  iso: string;
  yesProbability: number;
  yesPercent: number;
  poolYes: number;
  poolNo: number;
}

interface PMLeaderRow {
  rank: number;
  userId: string;
  realizedPnl: number;
  staked: number;
  wins: number;
  losses: number;
  cashouts: number;
  openPositions: number;
  total: number;
  winRate: number | null;
  roi: number | null;
}

interface PMOdds {
  yesPercent: number;
  noPercent: number;
  yesMultiple: number;
  noMultiple: number;
  yesStakePayoutIfWin: number;
  noStakePayoutIfWin: number;
}

type Tab = 'browse' | 'positions' | 'leaderboard';

async function run<T = any>(action: string, input: Record<string, unknown> = {}) {
  const r = await lensRun<T>('markets', action, input);
  return r.data;
}

// ─────────────────────────────────────────────────────────────

export default function PredictionMarkets() {
  const [tab, setTab] = useState<Tab>('browse');
  const [markets, setMarkets] = useState<PMMarket[]>([]);
  const [facets, setFacets] = useState<Record<string, number>>({});
  const [categories, setCategories] = useState<string[]>([]);
  const [positions, setPositions] = useState<PMPosition[]>([]);
  const [leaderboard, setLeaderboard] = useState<PMLeaderRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  // browse filters
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>('');
  const [sort, setSort] = useState('newest');

  const flash = useCallback((msg: string) => {
    setStatus(msg);
    window.setTimeout(() => setStatus(null), 4200);
  }, []);

  const loadMarkets = useCallback(async () => {
    setLoading(true);
    const d = await run('market-list', {
      search: search || undefined,
      category: category || undefined,
      sort,
      limit: 100,
    });
    if (d.ok && d.result) {
      const res = d.result as { markets: PMMarket[]; facets: Record<string, number>; categories: string[] };
      setMarkets(res.markets || []);
      setFacets(res.facets || {});
      setCategories(res.categories || []);
    }
    setLoading(false);
  }, [search, category, sort]);

  const loadPositions = useCallback(async () => {
    const d = await run('my-positions', {});
    if (d.ok && d.result) setPositions((d.result as { positions: PMPosition[] }).positions || []);
  }, []);

  const loadLeaderboard = useCallback(async () => {
    const d = await run('leaderboard', { limit: 50 });
    if (d.ok && d.result) setLeaderboard((d.result as { leaderboard: PMLeaderRow[] }).leaderboard || []);
  }, []);

  // initial load
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void loadMarkets(); void loadPositions(); void loadLeaderboard(); }, []);
  useEffect(() => {
    const handle = window.setTimeout(() => { void loadMarkets(); }, 250);
    return () => window.clearTimeout(handle);
  }, [loadMarkets]);
  useEffect(() => {
    if (selected) document.getElementById('market-detail')?.scrollIntoView({ block: 'start' });
  }, [selected]);

  // Escape closes the market detail, matching the Share dialog
  // (FIX-markets-007: the detail previously closed only via its
  // Close button).
  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelected(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selected]);

  useEffect(() => {
    if (tab === 'positions') void loadPositions();
    if (tab === 'leaderboard') void loadLeaderboard();
  }, [tab, loadPositions, loadLeaderboard]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadMarkets(), loadPositions(), loadLeaderboard()]);
  }, [loadMarkets, loadPositions, loadLeaderboard]);

  return (
    <section className="rounded-xl border border-indigo-800/40 bg-indigo-950/20 p-4">
      <header className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-indigo-400" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-indigo-200 [.light_&]:text-indigo-700">Prediction Markets</h2>
          <span className="text-[10px] text-indigo-500 [.light_&]:text-indigo-700">Polymarket-style · SPARKS · non-extractive</span>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-xs text-indigo-100 [.light_&]:text-indigo-700 hover:bg-indigo-500/25"
        >
          <Plus className="h-3 w-3" /> Propose market
        </button>
      </header>

      {status && (
        <div className="mb-3 rounded-lg border border-indigo-700/50 bg-indigo-950/60 px-3 py-2 text-xs text-indigo-200 [.light_&]:text-indigo-700">
          {status}
        </div>
      )}

      {showCreate && (
        <CreateMarketForm
          categories={categories}
          onClose={() => setShowCreate(false)}
          onCreated={async (q) => { setShowCreate(false); flash(`✓ Market created: "${q}"`); await loadMarkets(); }}
        />
      )}

      <nav className="mb-3 flex items-center gap-1">
        {([
          { id: 'browse', label: 'Browse', icon: BarChart3 },
          { id: 'positions', label: 'My Positions', icon: ListOrdered },
          { id: 'leaderboard', label: 'Leaderboard', icon: Trophy },
        ] as const).map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs transition ${
                active
                  ? 'border border-indigo-500/40 bg-indigo-500/15 text-indigo-200 [.light_&]:text-indigo-700'
                  : 'border border-transparent text-lattice-text/70 hover:text-lattice-text'
              }`}
            >
              <Icon className="h-3 w-3" /> {t.label}
            </button>
          );
        })}
      </nav>

      {tab === 'browse' && (
        <BrowseTab
          markets={markets}
          facets={facets}
          categories={categories}
          loading={loading}
          search={search}
          setSearch={setSearch}
          category={category}
          setCategory={setCategory}
          sort={sort}
          setSort={setSort}
          onApply={loadMarkets}
          onOpen={setSelected}
        />
      )}
      {tab === 'positions' && <PositionsTab positions={positions} onChanged={refreshAll} flash={flash} />}
      {tab === 'leaderboard' && <LeaderboardTab rows={leaderboard} />}

      {selected && (
        <div id="market-detail">
        <MarketDetail
          marketId={selected}
          onClose={() => setSelected(null)}
          onChanged={refreshAll}
          flash={flash}
        />
        </div>
      )}
    </section>
  );
}

// ── Create market ──

function CreateMarketForm({
  categories, onClose, onCreated,
}: {
  categories: string[];
  onClose: () => void;
  onCreated: (question: string) => void;
}) {
  const [question, setQuestion] = useState('');
  const [resolutionCriteria, setCriteria] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('other');
  const [closesIn, setClosesIn] = useState('7');
  const [seedSparks, setSeed] = useState('10');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const formRef = useRef<HTMLDivElement>(null);

  // FIX-markets-008: Tab and Shift+Tab wrap inside the dialog instead
  // of leaving for the page controls behind it.
  const trapTab = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab') return;
    const root = formRef.current;
    if (!root) return;
    const focusables = Array.from(
      root.querySelectorAll<HTMLElement>('button, input, textarea, select, [tabindex]:not([tabindex="-1"])'),
    ).filter((el) => !el.hasAttribute('disabled'));
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const submit = async () => {
    setBusy(true);
    setErr(null);
    const closesAt = Number(closesIn) > 0 ? Date.now() + Number(closesIn) * 86_400_000 : null;
    const d = await run('market-create', {
      question,
      resolutionCriteria,
      description,
      category,
      closesAt,
      seedSparks: Number(seedSparks) || 10,
    });
    setBusy(false);
    if (d.ok) onCreated(question);
    else setErr(d.error || 'create failed');
  };

  return (
    <div ref={formRef} role="dialog" aria-label="Propose a new market" onKeyDown={trapTab} className="mb-3 rounded-lg border border-indigo-500/30 bg-indigo-950/40 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-semibold text-indigo-200 [.light_&]:text-indigo-700">Propose a new market</span>
        <button type="button" onClick={onClose} className="text-lattice-text/70 hover:text-lattice-text" aria-label="Close">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="space-y-2">
        <input
          type="text" value={question} onChange={(e) => setQuestion(e.target.value)}
          placeholder="Question (e.g. Will the raid succeed tonight?)" maxLength={240}
          className="w-full rounded border border-lattice-border bg-lattice-void px-2 py-1.5 text-xs text-lattice-text"
        />
        <textarea
          value={resolutionCriteria} onChange={(e) => setCriteria(e.target.value)}
          placeholder="Resolution criteria — exactly how this resolves YES vs NO" rows={2}
          className="w-full rounded border border-lattice-border bg-lattice-void px-2 py-1.5 text-xs text-lattice-text"
        />
        <textarea
          value={description} onChange={(e) => setDescription(e.target.value)}
          placeholder="Description / context (optional)" rows={2}
          className="w-full rounded border border-lattice-border bg-lattice-void px-2 py-1.5 text-xs text-lattice-text"
        />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <select
            value={category} onChange={(e) => setCategory(e.target.value)}
            className="rounded border border-lattice-border bg-lattice-void px-2 py-1.5 text-xs text-lattice-text"
          >
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <input
            type="number" min={0} value={closesIn} onChange={(e) => setClosesIn(e.target.value)}
            placeholder="Closes in (days)"
            className="rounded border border-lattice-border bg-lattice-void px-2 py-1.5 text-xs text-lattice-text"
            title="Days until the market closes (0 = no close)"
          />
          <input
            type="number" min={2} max={200} value={seedSparks} onChange={(e) => setSeed(e.target.value)}
            placeholder="Seed ⚡"
            className="rounded border border-lattice-border bg-lattice-void px-2 py-1.5 text-xs text-lattice-text"
            title="Creator-funded seed liquidity (SPARKS)"
          />
        </div>
        {err && <p className="text-[11px] text-rose-400 [.light_&]:text-rose-700">{err}</p>}
        <button
          type="button" onClick={submit} disabled={busy}
          className="rounded-md border border-indigo-500/40 bg-indigo-500/20 px-3 py-1.5 text-xs text-indigo-100 [.light_&]:text-indigo-700 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Create market'}
        </button>
      </div>
    </div>
  );
}

// ── Browse tab — categories, search, trending, closing-soon ──

function BrowseTab({
  markets, facets, categories, loading, search, setSearch, category, setCategory,
  sort, setSort, onApply, onOpen,
}: {
  markets: PMMarket[];
  facets: Record<string, number>;
  categories: string[];
  loading: boolean;
  search: string;
  setSearch: (v: string) => void;
  category: string;
  setCategory: (v: string) => void;
  sort: string;
  setSort: (v: string) => void;
  onApply: () => void;
  onOpen: (id: string) => void;
}) {
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[160px]">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-lattice-text/70" />
          <input
            type="text" value={search} onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') onApply(); }}
            placeholder="Search markets…"
            className="w-full rounded border border-lattice-border bg-lattice-void py-1.5 pl-7 pr-2 text-xs text-lattice-text"
          />
        </div>
        <select
          value={sort} onChange={(e) => setSort(e.target.value)}
          className="rounded border border-lattice-border bg-lattice-void px-2 py-1.5 text-xs text-lattice-text"
        >
          <option value="newest">Newest</option>
          <option value="trending">Trending</option>
          <option value="volume">Volume</option>
          <option value="closing">Closing soon</option>
        </select>
        <button
          type="button" onClick={onApply}
          className="rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1.5 text-xs text-indigo-100 [.light_&]:text-indigo-700"
        >
          Apply
        </button>
      </div>

      <div className="mb-3 flex flex-wrap gap-1">
        <button
          type="button" onClick={() => { setCategory(''); onApply(); }}
          className={`min-h-11 rounded-full px-3 text-[10px] ${
            category === '' ? 'bg-indigo-500/25 text-indigo-100 [.light_&]:text-indigo-700' : 'bg-lattice-elevated/60 text-lattice-text/70'
          }`}
        >
          all
        </button>
        {categories.map((c) => (
          <button
            key={c} type="button" onClick={() => { setCategory(c); onApply(); }}
            className={`inline-flex min-h-11 items-center gap-1 rounded-full px-3 text-[10px] ${
              category === c ? 'bg-indigo-500/25 text-indigo-100 [.light_&]:text-indigo-700' : 'bg-lattice-elevated/60 text-lattice-text/70'
            }`}
          >
            <Tag className="h-2.5 w-2.5" />{c}
            <span className="text-lattice-text/70">{facets[c] ?? 0}</span>
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} variant="block" height="4.75rem" />
          ))}
        </div>
      ) : markets.length === 0 ? (
        <EmptyState
          compact
          title="No markets match."
          description="Propose one to start the book, or clear your search and category filters."
          ariaLabel="No prediction markets"
        />
      ) : (
        <ul className="space-y-2">
          {markets.map((m) => (
            <li key={m.id}>
              <button
                type="button" onClick={() => onOpen(m.id)}
                className="w-full rounded-lg border border-lattice-border/50 bg-lattice-surface/70 p-3 text-left hover:border-indigo-600/50"
              >
                <div className="mb-1 flex items-start justify-between gap-2">
                  <span className="text-sm font-semibold text-lattice-text">{m.question}</span>
                  <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
                    m.status === 'open' ? 'bg-emerald-900/50 text-emerald-300 [.light_&]:text-emerald-700'
                      : m.status === 'resolved' ? 'bg-indigo-900/50 text-indigo-300'
                        : 'bg-lattice-elevated text-lattice-text/70'
                  }`}>{m.status}</span>
                </div>
                <ProbabilityBar yesPercent={m.yesPercent} />
                <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono tabular-nums text-[10px] text-lattice-text/70">
                  <span className="inline-flex items-center gap-1"><Tag className="h-2.5 w-2.5" />{m.category}</span>
                  <span>pool {m.totalPool} ⚡</span>
                  <span>{m.tradeCount} trades</span>
                  {m.closesAt && (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-2.5 w-2.5" />
                      {m.closesAt > Date.now()
                        ? `closes ${new Date(m.closesAt).toLocaleDateString()}`
                        : 'past close'}
                    </span>
                  )}
                  {sort === 'trending' && m.tradeCount > 0 && (
                    <span className="inline-flex items-center gap-1 text-amber-400 [.light_&]:text-amber-700"><Flame className="h-2.5 w-2.5" />hot</span>
                  )}
                </p>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ProbabilityBar({ yesPercent }: { yesPercent: number }) {
  return (
    <div>
      <div className="flex h-2 overflow-hidden rounded-full bg-lattice-elevated">
        <div className="bg-emerald-600" style={{ width: `${yesPercent}%` }} />
        <div className="bg-rose-600" style={{ width: `${100 - yesPercent}%` }} />
      </div>
      <div className="mt-0.5 flex justify-between text-[10px] font-mono tabular-nums">
        <span className="text-emerald-400 [.light_&]:text-emerald-700">YES {yesPercent}%</span>
        <span className="text-rose-400 [.light_&]:text-rose-700">NO {100 - yesPercent}%</span>
      </div>
    </div>
  );
}

// ── Market detail — odds, history chart, bet, order book, resolution ──

function MarketDetail({
  marketId, onClose, onChanged, flash,
}: {
  marketId: string;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
  flash: (m: string) => void;
}) {
  const [market, setMarket] = useState<PMMarket | null>(null);
  const [history, setHistory] = useState<PMHistoryPoint[]>([]);
  const [odds, setOdds] = useState<PMOdds | null>(null);
  const [book, setBook] = useState<PMOrderBook | null>(null);
  const [resolution, setResolution] = useState<any | null>(null);
  const [stake, setStake] = useState(10);
  const [side, setSide] = useState<'yes' | 'no'>('yes');
  const [limitPrice, setLimitPrice] = useState('0.50');
  const [busy, setBusy] = useState(false);
  const [confirmTrade, setConfirmTrade] = useState<null | 'bet' | 'order'>(null);
  const { user, isLoading: authLoading } = useAuth();
  const me = user?.id ?? null;
  const isCreator = !!market && !!me && market.creatorId === me;
  const [editDescription, setEditDescription] = useState('');
  const [resolveOutcome, setResolveOutcome] = useState<'yes' | 'no'>('yes');
  const [evidence, setEvidence] = useState('');
  const [evidenceUrl, setEvidenceUrl] = useState('');

  const refresh = useCallback(async () => {
    const [g, h, b, r] = await Promise.all([
      run('market-get', { marketId }),
      run('market-history', { marketId }),
      run('order-book', { marketId }),
      run('market-resolution', { marketId }),
    ]);
    if (g.ok && g.result) setMarket((g.result as { market: PMMarket }).market);
    if (h.ok && h.result) setHistory((h.result as { points: PMHistoryPoint[] }).points || []);
    if (b.ok && b.result) setBook(b.result as PMOrderBook);
    if (r.ok && r.result) setResolution(r.result);
  }, [marketId]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void refresh(); }, [marketId]);
  useEffect(() => { setEditDescription(market?.description || ''); }, [market?.id]);

  // live odds preview reacts to stake changes
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const d = await run('market-odds', { marketId, stake });
      if (!cancelled && d.ok && d.result) setOdds(d.result as PMOdds);
    })();
    return () => { cancelled = true; };
  }, [marketId, stake, market]);

  const placeBet = async () => {
    if (confirmTrade !== 'bet') { setConfirmTrade('bet'); return; }
    setConfirmTrade(null);
    setBusy(true);
    const d = await run('position-open', { marketId, side, stakeSparks: stake });
    setBusy(false);
    if (d.ok) { flash(`✓ Staked ${stake} ⚡ ${side.toUpperCase()}`); await refresh(); await onChanged(); }
    else flash(`Failed: ${d.error}`);
  };

  const placeOrder = async () => {
    if (confirmTrade !== 'order') { setConfirmTrade('order'); return; }
    setConfirmTrade(null);
    setBusy(true);
    const d = await run('order-place', { marketId, side, limitPrice: Number(limitPrice), stakeSparks: stake });
    setBusy(false);
    if (d.ok) {
      const res = d.result as { immediatelyFilled: boolean };
      flash(res.immediatelyFilled ? '✓ Limit order filled immediately' : '✓ Limit order resting in book');
      await refresh(); await onChanged();
    } else flash(`Failed: ${d.error}`);
  };

  const cancelOrder = async (orderId: string) => {
    const d = await run('order-cancel', { orderId });
    if (d.ok) { flash('✓ Order cancelled'); await refresh(); }
    else flash(`Failed: ${d.error}`);
  };

  const resolve = async () => {
    setBusy(true);
    const d = await run('market-resolve', {
      marketId, outcome: resolveOutcome, evidence, evidenceUrl: evidenceUrl || undefined,
    });
    setBusy(false);
    if (d.ok) {
      const s = (d.result as { settlement: { winners: number; totalPaidSparks: number } }).settlement;
      flash(`✓ Resolved ${resolveOutcome.toUpperCase()} · ${s.winners} winners paid ${s.totalPaidSparks} ⚡`);
      await refresh(); await onChanged();
    } else flash(`Failed: ${d.error}`);
  };

  const saveDescription = async () => {
    setBusy(true);
    const d = await run('market-update', { marketId, description: editDescription });
    setBusy(false);
    if (d.ok) { flash('Description saved'); await refresh(); await onChanged(); }
    else flash(`Failed: ${d.error}`);
  };

  const cancelMarket = async () => {
    setBusy(true);
    const d = await run('market-cancel', { marketId });
    setBusy(false);
    if (d.ok) {
      flash('✓ Market cancelled');
      await refresh(); await onChanged();
    } else flash(`Failed: ${d.error}`);
  };

  const chartData = useMemo(
    () => history.map((p) => ({ time: new Date(p.t).toLocaleString(), yes: p.yesPercent })),
    [history],
  );

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4">
      <div className="my-8 w-full max-w-2xl rounded-xl border border-indigo-700/50 bg-lattice-deep p-5">
        <div className="mb-3 flex items-start justify-between gap-3">
          <h3 className="text-base font-bold text-lattice-text">{market?.question || 'Loading…'}</h3>
          <button type="button" onClick={onClose} className="shrink-0 text-lattice-text/70 hover:text-lattice-text" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        {!market ? (
          <div className="flex items-center justify-center py-10 text-xs text-lattice-text/70">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading market…
          </div>
        ) : (
          <div className="space-y-4">
            <ProbabilityBar yesPercent={market.yesPercent} />
            <p className="text-[11px] text-lattice-text/70">
              <span className="font-semibold text-lattice-text">Resolution criteria: </span>
              {market.resolutionCriteria}
            </p>
            {market.description && <p className="text-[11px] text-lattice-text/70">{market.description}</p>}
            <p className="font-mono tabular-nums text-[10px] text-lattice-text/70">
              {market.category} · pool {market.totalPool} ⚡ · {market.tradeCount} trades · status {market.status}
            </p>

            {/* Price-history chart */}
            <div>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-lattice-text/70">
                Odds over time (YES %)
              </p>
              <ChartKit
                kind="area"
                data={chartData}
                xKey="time"
                series={[{ key: 'yes', label: 'YES %', color: '#22c55e' }]}
                height={160}
                showLegend={false}
              />
            </div>

            {market.status === 'open' && (
              <>
                {/* Live odds + bet */}
                <div className="rounded-lg border border-lattice-border bg-lattice-void/40 p-3">
                  <div className="mb-2 flex items-center gap-2">
                    <button
                      type="button" onClick={() => setSide('yes')}
                      className={`flex-1 min-h-11 rounded py-1.5 text-xs font-medium ${
                        side === 'yes' ? 'bg-emerald-700 text-white' : 'bg-lattice-elevated text-lattice-text/70'
                      }`}
                    >
                      YES {odds ? `· ${odds.yesMultiple}×` : ''}
                    </button>
                    <button
                      type="button" onClick={() => setSide('no')}
                      className={`flex-1 min-h-11 rounded py-1.5 text-xs font-medium ${
                        side === 'no' ? 'bg-rose-700 text-white' : 'bg-lattice-elevated text-lattice-text/70'
                      }`}
                    >
                      NO {odds ? `· ${odds.noMultiple}×` : ''}
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="text-[10px] text-lattice-text/70">Stake ⚡</label>
                    <input
                      type="number" min={1} value={stake}
                      onChange={(e) => setStake(Math.max(1, Number(e.target.value) || 1))}
                      className="w-20 rounded border border-lattice-border bg-lattice-void px-2 py-1 text-xs text-lattice-text font-mono tabular-nums text-right"
                    />
                    {odds && (
                      <span className="text-[10px] text-lattice-text/70">
                        payout if win:{' '}
                        <span className="text-amber-400 [.light_&]:text-amber-700">
                          {side === 'yes' ? odds.yesStakePayoutIfWin : odds.noStakePayoutIfWin} ⚡
                        </span>
                      </span>
                    )}
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <button
                      type="button" onClick={placeBet} disabled={busy}
                      className="rounded bg-indigo-600 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      {confirmTrade === 'bet' ? `Confirm ${stake} ⚡ ${side.toUpperCase()}` : 'Place pooled bet'}
                    </button>
                    <div className="flex items-center gap-1">
                      <input
                        type="number" min={0.01} max={0.99} step={0.01} value={limitPrice}
                        onChange={(e) => setLimitPrice(e.target.value)}
                        className="w-16 rounded border border-lattice-border bg-lattice-void px-1.5 py-1 text-xs text-lattice-text font-mono tabular-nums text-right"
                        title="Limit price (probability 0-1)"
                      />
                      <button
                        type="button" onClick={placeOrder} disabled={busy}
                        className="flex-1 rounded border border-cyan-500/40 bg-cyan-500/15 py-1.5 text-xs text-cyan-100 disabled:opacity-50"
                      >
                        {confirmTrade === 'order' ? 'Confirm limit' : 'Limit order'}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Order book depth */}
                {book && (
                  <div>
                    <p className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-lattice-text/70">
                      <ListOrdered className="h-3 w-3" /> Order book depth · {book.restingCount} resting
                    </p>
                    <DepthChart yesBids={book.yesBids} noBids={book.noBids} midProbability={book.currentYesProbability} />
                    {book.myOrders.filter((o) => o.status === 'open').length > 0 && (
                      <div className="mt-2 space-y-1">
                        <p className="text-[10px] uppercase text-lattice-text/70">My resting orders</p>
                        {book.myOrders.filter((o) => o.status === 'open').map((o) => (
                          <div key={o.id} className="flex items-center justify-between rounded border border-lattice-border bg-lattice-void px-2 py-1 text-[11px]">
                            <span className="font-mono text-lattice-text">
                              {o.side.toUpperCase()} {o.stakeSparks} ⚡ @ {o.limitPrice}
                            </span>
                            <button
                              type="button" onClick={() => cancelOrder(o.id)}
                              className="text-lattice-text/70 hover:text-rose-400 [.light_&]:text-rose-700"
                            >
                              cancel
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {authLoading ? null : isCreator ? (
                  <div className="rounded-lg border border-lattice-border bg-lattice-void/40 p-3">
                    <p className="text-[11px] text-lattice-text">
                      A neutral resolver settles this market. You can edit the description while it is open. Cancel stays available until someone holds a position.
                    </p>
                    <label className="mt-2 block text-[10px] uppercase text-lattice-text/70">
                      Description
                      <textarea
                        value={editDescription}
                        onChange={(e) => setEditDescription(e.target.value)}
                        rows={2}
                        className="mt-1 w-full rounded border border-lattice-border bg-lattice-void px-2 py-1 text-xs normal-case text-lattice-text"
                      />
                    </label>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button" onClick={saveDescription} disabled={busy}
                        className="rounded-md border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-lattice-text disabled:opacity-50"
                      >
                        Save description
                      </button>
                      <button
                        type="button" onClick={cancelMarket} disabled={busy}
                        className="rounded-md border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs text-rose-100 [.light_&]:text-rose-800 disabled:opacity-50"
                      >
                        Cancel market
                      </button>
                    </div>
                  </div>
                ) : me ? (
                <details className="rounded-lg border border-lattice-border bg-lattice-void/40 p-3">
                  <summary className="flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-lattice-text">
                    <Gavel className="h-3 w-3" /> Resolve market
                  </summary>
                  <div className="mt-2 space-y-2">
                    <div className="flex gap-2">
                      <button
                        type="button" onClick={() => setResolveOutcome('yes')}
                        className={`min-h-11 flex-1 rounded py-1 text-xs ${resolveOutcome === 'yes' ? 'bg-emerald-700 text-white' : 'bg-lattice-elevated text-lattice-text/70'}`}
                      >
                        YES
                      </button>
                      <button
                        type="button" onClick={() => setResolveOutcome('no')}
                        className={`min-h-11 flex-1 rounded py-1 text-xs ${resolveOutcome === 'no' ? 'bg-rose-700 text-white' : 'bg-lattice-elevated text-lattice-text/70'}`}
                      >
                        NO
                      </button>
                    </div>
                    <textarea
                      value={evidence} onChange={(e) => setEvidence(e.target.value)}
                      placeholder="Evidence — how was this verified? (>= 8 chars)" rows={2}
                      className="w-full rounded border border-lattice-border bg-lattice-void px-2 py-1.5 text-xs text-lattice-text"
                    />
                    <input
                      type="text" value={evidenceUrl} onChange={(e) => setEvidenceUrl(e.target.value)}
                      placeholder="Evidence URL (optional)"
                      className="w-full rounded border border-lattice-border bg-lattice-void px-2 py-1.5 text-xs text-lattice-text"
                    />
                    <button
                      type="button" onClick={resolve} disabled={busy}
                      className="rounded-md border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs text-amber-100 [.light_&]:text-amber-800 disabled:opacity-50"
                    >
                      Resolve &amp; settle
                    </button>
                  </div>
                </details>
                ) : (
                  <p className="text-[11px] text-lattice-text/70">Sign in to resolve this market.</p>
                )}
              </>
            )}

            {/* Resolution / dispute view */}
            {resolution?.resolved && (
              <div className="rounded-lg border border-indigo-700/40 bg-indigo-950/40 p-3">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-200 [.light_&]:text-indigo-700">
                  <ShieldCheck className="h-3.5 w-3.5" /> Resolved {resolution.resolution.outcome?.toUpperCase()}
                </p>
                <p className="mt-1 text-[11px] text-lattice-text">{resolution.resolution.evidence}</p>
                {resolution.resolution.evidenceUrl && (
                  <a
                    href={resolution.resolution.evidenceUrl} target="_blank" rel="noreferrer"
                    className="mt-1 inline-block text-[10px] text-cyan-400 underline"
                  >
                    evidence source
                  </a>
                )}
                <p className="mt-1 font-mono tabular-nums text-[10px] text-lattice-text/70">
                  {resolution.winners} winners · {resolution.losers} losers · settled {resolution.settledPositions}
                  {' · '}final YES {Math.round((resolution.finalYesProbability || 0) * 100)}%
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Positions tab — mark-to-market + cash out ──

function PositionsTab({
  positions, onChanged, flash,
}: {
  positions: PMPosition[];
  onChanged: () => Promise<void> | void;
  flash: (m: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);

  const cashOut = async (positionId: string) => {
    setBusy(positionId);
    const d = await run('position-cashout', { positionId });
    setBusy(null);
    if (d.ok) {
      const r = d.result as { cashoutSparks: number; realizedPnl: number };
      flash(`✓ Cashed out for ${r.cashoutSparks} ⚡ (P&L ${r.realizedPnl >= 0 ? '+' : ''}${r.realizedPnl})`);
      await onChanged();
    } else flash(`Failed: ${d.error}`);
  };

  if (positions.length === 0) {
    return (
      <EmptyState
        compact
        title="No positions yet."
        description="Open a position from the Browse tab and it will appear here, marked to market."
        ariaLabel="No prediction-market positions"
      />
    );
  }

  return (
    <ul className="space-y-2">
      {positions.map((p) => (
        <li key={p.id} className="rounded-lg border border-lattice-border bg-lattice-surface/60 p-3">
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs text-lattice-text">{p.question || `Market ${p.marketId}`}</span>
            <span className={`shrink-0 text-xs font-semibold ${p.side === 'yes' ? 'text-emerald-400 [.light_&]:text-emerald-700' : 'text-rose-400 [.light_&]:text-rose-700'}`}>
              {p.side.toUpperCase()} · {p.stakeSparks} ⚡
            </span>
          </div>
          <p className="mt-1 font-mono tabular-nums text-[10px] text-lattice-text/70">
            entry {Math.round(p.entryPrice * 100)}% · status {p.status}
            {p.status === 'open' && p.currentValue != null && (
              <>
                {' · mkt value '}
                <span className="text-lattice-text">{p.currentValue} ⚡</span>
                {' · uPnL '}
                <span className={(p.unrealizedPnl ?? 0) >= 0 ? 'text-emerald-400 [.light_&]:text-emerald-700' : 'text-rose-400 [.light_&]:text-rose-700'}>
                  {(p.unrealizedPnl ?? 0) >= 0 ? '+' : ''}{p.unrealizedPnl}
                </span>
              </>
            )}
            {p.status !== 'open' && p.realizedPnl != null && (
              <>
                {' · realized '}
                <span className={p.realizedPnl >= 0 ? 'text-emerald-400 [.light_&]:text-emerald-700' : 'text-rose-400 [.light_&]:text-rose-700'}>
                  {p.realizedPnl >= 0 ? '+' : ''}{p.realizedPnl} ⚡
                </span>
                {p.payoutSparks != null && p.payoutSparks > 0 && (
                  <span className="text-amber-400 [.light_&]:text-amber-700"> · paid {p.payoutSparks} ⚡</span>
                )}
              </>
            )}
          </p>
          {p.status === 'open' && p.marketStatus === 'open' && (
            <button
              type="button" onClick={() => cashOut(p.id)} disabled={busy === p.id}
              className="mt-2 inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[11px] text-amber-100 [.light_&]:text-amber-800 disabled:opacity-50"
            >
              {busy === p.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <LogOut className="h-3 w-3" />}
              Cash out
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

// ── Leaderboard tab ──

function LeaderboardTab({ rows }: { rows: PMLeaderRow[] }) {
  if (rows.length === 0) {
    return (
      <EmptyState
        compact
        icon={<Trophy className="h-5 w-5" aria-hidden="true" />}
        title="No forecasters ranked yet."
        description="P&L appears on the leaderboard after positions settle."
        ariaLabel="No leaderboard entries"
      />
    );
  }
  return (
    <div className="overflow-hidden rounded-lg border border-lattice-border">
      <table className="w-full text-xs">
        <thead className="bg-lattice-void text-[10px] uppercase text-lattice-text/70">
          <tr>
            <th className="px-2 py-1.5 text-left">#</th>
            <th className="px-2 py-1.5 text-left">Forecaster</th>
            <th className="px-2 py-1.5 text-right">Realized P&amp;L</th>
            <th className="px-2 py-1.5 text-right">Win rate</th>
            <th className="px-2 py-1.5 text-right">ROI</th>
            <th className="px-2 py-1.5 text-right">W/L</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.userId} className="border-t border-lattice-border">
              <td className="px-2 py-1.5 font-mono tabular-nums text-lattice-text/70">{r.rank}</td>
              <td className="px-2 py-1.5 font-mono tabular-nums text-lattice-text">{r.userId}</td>
              <td className={`px-2 py-1.5 text-right font-mono tabular-nums ${r.realizedPnl >= 0 ? 'text-emerald-400 [.light_&]:text-emerald-700' : 'text-rose-400 [.light_&]:text-rose-700'}`}>
                {r.realizedPnl >= 0 ? '+' : ''}{r.realizedPnl} ⚡
              </td>
              <td className="px-2 py-1.5 text-right font-mono tabular-nums text-lattice-text/70">
                {r.winRate != null ? `${Math.round(r.winRate * 100)}%` : '—'}
              </td>
              <td className="px-2 py-1.5 text-right font-mono tabular-nums text-lattice-text/70">
                {r.roi != null ? `${r.roi >= 0 ? '+' : ''}${Math.round(r.roi * 100)}%` : '—'}
              </td>
              <td className="px-2 py-1.5 text-right font-mono tabular-nums text-lattice-text/70">{r.wins}/{r.losses}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
