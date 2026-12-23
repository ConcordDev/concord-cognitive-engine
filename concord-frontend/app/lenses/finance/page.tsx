'use client';

/**
 * Finance — one Bloomberg/terminal app.
 *
 * Single view union (overview | positions | cashflow | accounts | planning |
 * bills | macro | assistant). Inline chart/modal helpers extracted to panels.
 * KPI strip stays on the shell (real dashboard-summary). No Coinbase, no
 * securities trading books.
 */

import { useState, useRef, useEffect, useCallback, useMemo, type ComponentType } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import {
  RefreshCw,
  Plus,
  Briefcase,
  ArrowLeftRight,
  Building2,
  Target,
  Receipt,
  Globe2,
  Sparkles,
  PieChart,
} from 'lucide-react';
import { LensShell } from '@/components/lens/LensShell';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import {
  StatTile,
  ErrorState,
  Skeleton,
  StatusDot,
} from '@/components/ui';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { PriceFeedProvider, priceFeedLabel, useSharedPriceFeed, type PriceFeedStatus } from '@/lib/finance/price-feed';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { passbookSkin } from '@/components/lens/skins/passbook';
import { SnapshotModal } from '@/components/finance/SnapshotModal';
import { SnapshotHistory } from '@/components/finance/SnapshotHistory';
import {
  OverviewPanel,
  type IndexQuote,
  type MonthlyTrend,
  type NetWorthSnapshot,
} from '@/components/finance/OverviewPanel';
import {
  PositionsGroupPanel,
  CashflowGroupPanel,
  AccountsGroupPanel,
  PlanningGroupPanel,
  BillsBudgetGroupPanel,
  MacroGroupPanel,
  AssistantGroupPanel,
} from '@/components/finance/FinanceGroupPanels';

interface DashboardSummary {
  netWorth: number;
  delta: number;
  deltaPct: number;
  breakdown: { cash: number; investments: number; credit: number; loans: number };
  buyingPower: number;
  budgetUsedPct: number;
  activeGoalCount: number;
  accountCount: number;
  positionCount: number;
}

type GroupId =
  | 'overview'
  | 'positions'
  | 'cashflow'
  | 'accounts'
  | 'planning'
  | 'bills'
  | 'macro'
  | 'assistant';

const GROUPS: { id: GroupId; label: string; hotkey: string; icon: typeof PieChart }[] = [
  { id: 'overview', label: 'Overview', hotkey: '1', icon: PieChart },
  { id: 'positions', label: 'Positions', hotkey: '2', icon: Briefcase },
  { id: 'cashflow', label: 'Cash-flow', hotkey: '3', icon: ArrowLeftRight },
  { id: 'accounts', label: 'Accounts', hotkey: '4', icon: Building2 },
  { id: 'planning', label: 'Planning', hotkey: '5', icon: Target },
  { id: 'bills', label: 'Bills & Budget', hotkey: '6', icon: Receipt },
  { id: 'macro', label: 'Macro data', hotkey: '7', icon: Globe2 },
  { id: 'assistant', label: 'Assistant', hotkey: '8', icon: Sparkles },
];

const INDEX_NAMES: Record<string, string> = {
  GSPC: 'S&P 500',
  DJI: 'Dow Jones',
  IXIC: 'NASDAQ Composite',
  RUT: 'Russell 2000',
  VIX: 'CBOE VIX',
};

const fmtUsd = (v: number, opts: Intl.NumberFormatOptions = {}) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    ...opts,
  }).format(v);

export default function FinanceTerminalPage() {
  return (
    <PriceFeedProvider>
      <FinanceTerminal />
    </PriceFeedProvider>
  );
}

function feedDot(status: PriceFeedStatus): 'live' | 'warning' | 'offline' | 'connecting' {
  if (status === 'live') return 'live';
  if (status === 'stale') return 'warning';
  if (status === 'unavailable') return 'offline';
  return 'connecting';
}

function FinanceTerminal() {
  useLensNav('finance');
  useLensIdentity('finance');
  const priceFeed = useSharedPriceFeed();
  const feedStatus: PriceFeedStatus = priceFeed?.status ?? 'loading';

  const [group, setGroup] = useState<GroupId>('overview');
  const [showSnapshot, setShowSnapshot] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreToggleRef = useRef<HTMLButtonElement>(null);

  // Escape closes the More panel and returns focus to its toggle
  // (W1-17's sidebar mechanism does not reach in-lens panels).
  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMoreOpen(false);
        moreToggleRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [moreOpen]);

  const { latestData } = useRealtimeLens('finance');
  const indices: IndexQuote[] = useMemo(() => {
    const quotes = ((latestData as { quotes?: Array<Record<string, unknown>> } | null)?.quotes) || [];
    return quotes.map((q) => {
      const symbol = String(q.symbol || '').replace('^', '');
      return {
        symbol,
        name: INDEX_NAMES[symbol] || symbol,
        price: Number(q.price) || 0,
        change: Number(q.change) || 0,
        changePercent: Number(q.changePercent) || 0,
      };
    });
  }, [latestData]);

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [history, setHistory] = useState<NetWorthSnapshot[]>([]);
  const [trend, setTrend] = useState<MonthlyTrend | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const loadDashboard = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setLoadError(null);
    try {
      const [sumRes, histRes, trendRes] = await Promise.all([
        lensRun<DashboardSummary>('finance', 'dashboard-summary', {}),
        lensRun<{ snapshots: NetWorthSnapshot[] }>('finance', 'net-worth-history', { range: 'ALL' }),
        lensRun<MonthlyTrend>('finance', 'monthly-trend', { months: 12 }),
      ]);
      if (!mounted.current) return;
      if (sumRes.data.ok && sumRes.data.result) setSummary(sumRes.data.result);
      else if (!sumRes.data.ok) setLoadError(sumRes.data.error || 'Failed to load dashboard summary.');
      setHistory(histRes.data.result?.snapshots || []);
      setTrend(trendRes.data.result || null);
    } catch (e) {
      if (mounted.current) setLoadError(e instanceof Error ? e.message : 'Failed to load finance data.');
    } finally {
      if (mounted.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    loadDashboard(false);
  }, [loadDashboard]);

  useLensCommand(
    [
      ...GROUPS.map((g) => ({
        id: `group-${g.id}`,
        keys: g.hotkey,
        description: `Go to ${g.label}`,
        category: 'navigation' as const,
        action: () => setGroup(g.id),
      })),
      { id: 'refresh', keys: 'r', description: 'Refresh dashboard', category: 'actions', action: () => { priceFeed?.reload(); void loadDashboard(true); } },
      { id: 'snapshot', keys: 's', description: 'Record net-worth snapshot', category: 'actions', action: () => setShowSnapshot(true) },
    ],
    { lensId: 'finance' },
  );


  const GroupBody: ComponentType = useMemo(() => {
    switch (group) {
      case 'overview':
        return function OverviewBody() {
          return <OverviewPanel indices={indices} feedStatus={feedStatus} history={history} trend={trend} hideMarketMonitor />;
        };
      case 'positions':
        return PositionsGroupPanel;
      case 'cashflow':
        return CashflowGroupPanel;
      case 'accounts':
        return AccountsGroupPanel;
      case 'planning':
        return PlanningGroupPanel;
      case 'bills':
        return BillsBudgetGroupPanel;
      case 'macro':
        return MacroGroupPanel;
      case 'assistant':
        return AssistantGroupPanel;
      default:
        return function Empty() { return null; };
    }
  }, [group, indices, feedStatus, history, trend]);

  return (
    <LensShell lensId="finance" asMain={false}>
      <div className={passbookSkin}>
      <div data-lens-theme="finance" className="relative min-h-full space-y-5 px-4 pb-36 sm:px-8 md:pb-28 pt-6 text-gray-200">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="mt-1 font-vault text-[2.25rem] leading-tight text-zinc-100 sm:text-5xl">Finance</h1>
            <div className="mt-2 flex items-center gap-2 text-[12px] text-zinc-500">
              <StatusDot state={feedDot(feedStatus)} size="xs" />
              <span>{priceFeedLabel(feedStatus)}</span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowSnapshot(true)}
              title="Record a net-worth snapshot (S)"
              className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-4 py-1.5 text-[14px] text-zinc-300 transition-colors hover:text-white"
            >
              <Plus className="h-4 w-4" /> Snapshot
            </button>
          </div>
        </div>

        <nav className="flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-white/10 bg-white/[0.03] p-1 text-[13px]" aria-label="Books">
          <span className="inline-flex min-h-11 items-center rounded-full bg-white/10 px-3 text-zinc-50" aria-current="page">Finance</span>
          <Link href="/lenses/markets" className="inline-flex min-h-11 items-center rounded-full px-3 text-zinc-500 hover:text-zinc-200">Markets</Link>
          <Link href="/lenses/wallet" className="inline-flex min-h-11 items-center rounded-full px-3 text-zinc-500 hover:text-zinc-200">Wallet</Link>
          <button
            ref={moreToggleRef}
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            aria-expanded={moreOpen}
            className="inline-flex min-h-11 items-center rounded-full px-3 text-zinc-500 hover:text-zinc-200"
          >
            More
          </button>
        </nav>
        {moreOpen && (
          <div className="flex flex-wrap items-center gap-2">
            {GROUPS.filter((g) => g.id !== 'overview').map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => { setGroup(g.id); setMoreOpen(false); }}
                className="inline-flex min-h-11 items-center rounded-full border border-white/10 px-3 text-[13px] text-zinc-400 hover:text-zinc-100"
              >
                {g.label}
              </button>
            ))}
            <DTUExportButton domain="finance" data={{ summary, history, trend }} compact />
          </div>
        )}

        {loading ? (
          <div className="max-w-xs rounded-md border border-white/10 bg-black/40 p-3">
            <Skeleton variant="line" lines={2} />
          </div>
        ) : loadError ? (
          <ErrorState message={loadError} onRetry={() => loadDashboard(false)} retrying={refreshing} />
        ) : summary ? (
          <div className="max-w-xs">
            <StatTile
              label="Net worth"
              value={fmtUsd(summary.netWorth)}
              deltaPct={summary.deltaPct || undefined}
              deltaLabel={summary.delta ? `${summary.delta >= 0 ? '+' : ''}${fmtUsd(summary.delta)}` : 'no prior snapshot'}
            />
          </div>
        ) : (
          <p className="font-vault text-2xl text-zinc-500">—</p>
        )}

        {!loading && !loadError && <SnapshotHistory snapshots={history} onDeleted={() => loadDashboard(true)} />}


        {group !== 'overview' && (
          <button type="button" onClick={() => setGroup('overview')} className="inline-flex min-h-11 items-center text-[13px] text-zinc-400 hover:text-zinc-100">
            Back to what you hold
          </button>
        )}

        <AnimatePresence mode="wait">
          <motion.div
            key={group}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.15 }}
          >
            <GroupBody />
          </motion.div>
        </AnimatePresence>

        <button
          type="button"
          onClick={() => { priceFeed?.reload(); void loadDashboard(true); }}
          disabled={refreshing}
          title="Refresh dashboard (R)"
          className="fixed bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] right-[4.75rem] z-30 inline-flex min-h-11 items-center md:bottom-8 lg:right-8 gap-2 rounded-full bg-teal-400 px-6 py-3.5 text-[15px] font-medium text-black shadow-[0_8px_32px_rgba(45,212,191,0.25)] transition-colors hover:bg-teal-300 disabled:opacity-60"
        >
          <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      <AnimatePresence>
        {showSnapshot && (
          <SnapshotModal onClose={() => setShowSnapshot(false)} onRecorded={() => loadDashboard(true)} />
        )}
      </AnimatePresence>
      </div>
    </LensShell>
  );
}
