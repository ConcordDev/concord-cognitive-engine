'use client';

import { useLensNav } from '@/hooks/useLensNav';
import { LensShell } from '@/components/lens/LensShell';
import { LensFeedButton } from '@/components/lens/LensFeedButton';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { CoinGeckoTicker } from '@/components/crypto/CoinGeckoTicker';
import { PortfolioBalanceHero } from '@/components/crypto/PortfolioBalanceHero';
import { CryptoActionPanel } from '@/components/crypto/CryptoActionPanel';
import { AddressBookPanel } from '@/components/crypto/AddressBookPanel';
import { PipingProvider } from '@/components/panel-polish';
import { SwapRoutePanel } from '@/components/crypto-explorer/SwapRoutePanel';
import { ShellPreview } from '@/components/lens/ShellPreview';
import { ExchangeSection } from '@/components/crypto/ExchangeSection';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useTilePush } from '@/hooks/useTilePush';
import { useState, useCallback, useMemo, useEffect } from 'react';
import {
  Coins, TrendingUp, Lock, RefreshCw, ArrowRightLeft,
  Wallet, Loader2, Plus, Send, ArrowDownLeft, ArrowUpRight,
  Copy, Check, X, Settings, BarChart3, Layers,
  ShieldCheck, TrendingDown, XCircle
} from 'lucide-react';
import { useRunArtifact } from '@/lib/hooks/use-lens-artifacts';
import { AnimatePresence, motion } from 'framer-motion';
import { useLensData } from '@/lib/hooks/use-lens-data';
import { api, apiHelpers, lensRun } from '@/lib/api/client';
import { ErrorState } from '@/components/common/EmptyState';
import { DataAttribution } from '@/components/common/DataAttribution';
import { Skeleton, SkeletonTableRows } from '@/components/ui';
import { cn } from '@/lib/utils';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { LiveIndicator } from '@/components/lens/LiveIndicator';
import { useUIStore } from '@/store/ui';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';
import dynamic from 'next/dynamic';
const CandleChart = dynamic(() => import('@/components/charts/CandleChart'), { ssr: false });
import { TokenSearch, loadWatchlist, saveWatchlist } from '@/components/crypto/TokenSearch';
import { QRCodeReceive } from '@/components/crypto/QRCodeReceive';
import { SwapPanel, type SwappableToken } from '@/components/crypto/SwapPanel';
import { PriceAlerts } from '@/components/crypto/PriceAlerts';
import { COINGECKO_QUOTE_TOKENS } from '@/lib/crypto/quote-tokens';
import { ApprovalsManager } from '@/components/crypto/ApprovalsManager';
import { PortfolioWorkbench } from '@/components/crypto/PortfolioWorkbench';

// ── Types ─────────────────────────────────────────────────────────────────────

interface ChainData {
  chainId: string;
  name: string;
  symbol: string;
  balance: number;
  price: number;
}

interface TransactionData {
  type: 'earn' | 'spend' | 'transfer';
  amount: number;
  symbol: string;
  description: string;
  timestamp: string;
  to?: string;
  from?: string;
}

interface WalletData {
  name: string;
  address: string;
  chainId: string;
  isDefault: boolean;
}

// FIX-crypto-011: a stored timestamp that does not parse must never
// render as the literal words "Invalid Date", and must not poison
// the sort with NaN — undated rows say so and sort as oldest.
function txTimeMs(ts: unknown): number {
  const t = new Date(ts as string).getTime();
  return Number.isNaN(t) ? 0 : t;
}
function fmtTxTime(ts: unknown): string {
  const t = txTimeMs(ts);
  return t === 0 ? 'date not recorded' : new Date(t).toLocaleString();
}

function looksLikeChainAddress(address: string, chainId: string): boolean {
  const value = String(address || '').trim();
  if (chainId === 'bitcoin') return /^(bc1|[13])[a-zA-HJ-NP-Z0-9]{25,62}$/.test(value);
  return /^0x[a-fA-F0-9]{40}$/.test(value);
}

interface Allocation {
  token: string;
  weight: number;
}

interface TransactionCheck {
  field: string;
  valid: boolean;
}

interface GasRecommendation {
  maxFeeGwei: number;
  priorityFeeGwei: number;
  waitBlocks: number;
}

interface DetectedPattern {
  type: string;
  risk: string;
  hops?: number;
  occurrences?: number;
  count?: number;
  largest?: string;
}

interface ActionResultData extends Record<string, unknown> {
  result?: Record<string, unknown>;
  error?: string;
  message?: string;
  totalValue?: number;
  allocations?: Allocation[];
  totalUnrealizedPnl?: number;
  concentrationRisk?: string;
  hhi?: number;
  stablecoinExposure?: number;
  checks?: TransactionCheck[];
  valid?: boolean;
  network?: string;
  maxGasCostEth?: number;
  warnings?: string[];
  recommendations?: Record<string, GasRecommendation>;
  gasLimit?: number;
  networkCongestion?: string;
  baseFeeStats?: { avg: number };
  blocksAnalyzed?: number;
  patterns?: DetectedPattern[];
  riskSummary?: { high?: number; moderate?: number; informational?: number };
  totalTransactions?: number;
}

export type CryptoTab =
  | 'portfolio'
  | 'holdings'
  | 'transactions'
  | 'wallets'
  | 'chart'
  | 'swap'
  | 'alerts'
  | 'approvals'
  | 'route'
  | 'ticker'
  | 'addressbook'
  | 'tools';


const CRYPTO_TABS: { key: CryptoTab; label: string; keys: string; icon: typeof Wallet }[] = [
  { key: 'portfolio', label: 'Portfolio', keys: 'p', icon: TrendingUp },
  { key: 'holdings', label: 'Holdings', keys: '⇧H', icon: Layers },
  { key: 'chart', label: 'Chart', keys: 'c', icon: BarChart3 },
  { key: 'swap', label: 'Swap', keys: 's', icon: ArrowRightLeft },
  { key: 'transactions', label: 'Activity', keys: 't', icon: ArrowRightLeft },
  { key: 'wallets', label: 'Wallets', keys: 'w', icon: Wallet },
  { key: 'alerts', label: 'Alerts', keys: 'a', icon: ShieldCheck },
  { key: 'approvals', label: 'Approvals', keys: '⇧A', icon: Lock },
  { key: 'route', label: 'Route', keys: '⇧R', icon: RefreshCw },
  { key: 'ticker', label: 'Ticker', keys: 'm', icon: BarChart3 },
  { key: 'addressbook', label: 'Contacts', keys: 'b', icon: Wallet },
  { key: 'tools', label: 'Tools', keys: '⇧T', icon: Settings },
];

// ── Component ─────────────────────────────────────────────────────────────────

export function CryptoWalletWorkspace() {
  useLensNav('crypto');
  // Phase 12 (Item 8 cont.) — flash + invalidate on crypto:ticker.
  useTilePush({ lensId: 'crypto' });
  const { latestData: realtimeData, isLive, lastUpdated, insights } = useRealtimeLens('crypto');

  const [activeTab, setActiveTab] = useState<CryptoTab>('portfolio');
  const [selectedChain, setSelectedChain] = useState<string | null>(null);
  const [transacting, setTransacting] = useState(false);
  const [showBalances, setShowBalances] = useState(true);
  // ── Parity-sprint state ────────────────────────────────────────────────
  const [chartTokenId, setChartTokenId] = useState<string>('bitcoin');
  const [chartCandles, setChartCandles] = useState<Array<{ time: number; open: number; high: number; low: number; close: number; volume?: number }>>([]);
  const [chartLoading, setChartLoading] = useState(false);
  // FIX-crypto-007: a failed candle fetch speaks instead of leaving an
  // unexplained empty chart (the failure used to go only to console).
  const [chartError, setChartError] = useState<string | null>(null);
  // FIX-crypto-007: the chart fetch used to wait on the 120s axios default
  // with no retry, so a cold/slow upstream held the chart loading long past
  // any walker's patience. Bumping this re-runs the fetch (Retry button).
  const [chartRetryNonce, setChartRetryNonce] = useState(0);
  const [chartDays, setChartDays] = useState<number>(30);
  // FIX-crypto-009: wallet removal confirms first.
  const [confirmDeleteWalletId, setConfirmDeleteWalletId] = useState<string | null>(null);
  const [watchlist, setWatchlist] = useState<string[]>([]);
  const [showReceive, setShowReceive] = useState(false);
  const [receiveAddress, setReceiveAddress] = useState<string>('');
  useEffect(() => {
    // Seed instantly from the local cache, then reconcile against the
    // server-side watchlist — the backend `crypto.watchlist-*` macros are
    // the source of truth, so the list follows the user across sessions and
    // devices (localStorage alone is per-browser).
    const cached = loadWatchlist();
    setWatchlist(cached);
    let cancelled = false;
    (async () => {
      try {
        // lensRun unwraps the { ok, result } envelope — raw api.post leaves
        // watchlist-list double-wrapped (result.result.watchlist), so a direct
        // res.data.result.watchlist read is always undefined and the server list
        // never loads (cross-device sync silently no-ops).
        const res = await lensRun({
          domain: 'crypto', action: 'watchlist-list', input: {},
        });
        if (cancelled) return;
        const ids: string[] = (res?.data?.result?.watchlist || [])
          .map((w: { symbol?: string }) => w?.symbol)
          .filter((s: unknown): s is string => typeof s === 'string');
        if (ids.length > 0) {
          setWatchlist(ids);
          saveWatchlist(ids);
        } else if (cached.length > 0) {
          // First sync for this account: migrate the local watchlist up so
          // the server becomes authoritative (otherwise the backend macros
          // stay dead and the list never syncs).
          for (const id of cached) {
            api.post('/api/lens/run', {
              domain: 'crypto', action: 'watchlist-add', input: { symbol: id },
            }).catch(() => { /* offline — retry on next toggle/load */ });
          }
        }
      } catch { /* offline — keep the local cache */ }
    })();
    return () => { cancelled = true; };
  }, []);
  const toggleWatch = useCallback((id: string) => {
    setWatchlist(prev => {
      const wasWatching = prev.includes(id);
      const next = wasWatching ? prev.filter(x => x !== id) : [...prev, id];
      saveWatchlist(next);
      // Persist to the server watchlist (source of truth); the local cache
      // above keeps the toggle instant + offline-tolerant.
      api.post('/api/lens/run', {
        domain: 'crypto',
        action: wasWatching ? 'watchlist-remove' : 'watchlist-add',
        input: { symbol: id },
      }).catch(() => { /* offline — reconciles on next load */ });
      return next;
    });
  }, []);
  useEffect(() => {
    let cancelled = false;
    if (activeTab !== 'chart') return;
    setChartLoading(true);
    setChartError(null);
    (async () => {
      try {
        // FIX-crypto-007: bound the wait — 15s covers a cold feed-cache
        // fetch (10s server timeout) plus overhead. Past that the call
        // fails honestly into the error state below instead of holding
        // the chart loading until the 120s axios default.
        const res = await api.post('/api/lens/run', {
          domain: 'crypto', action: 'token-candles',
          input: { id: chartTokenId, days: chartDays },
        }, { timeout: 15_000 });
        if (!cancelled) setChartCandles(res?.data?.result?.candles || []);
      } catch (e) {
        console.error('[Crypto] candles failed', e);
        if (!cancelled) { setChartCandles([]); setChartError('Price history is unavailable right now (the market source did not respond). Your holdings and cost basis are unaffected.'); }
      } finally {
        if (!cancelled) setChartLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [activeTab, chartTokenId, chartDays, chartRetryNonce]);

  // Lens-scoped keyboard commands. keyboard idiom: single-
  // letter tab jumps and a balance-blur toggle (privacy hotkey).
  useLensCommand(
    [
      { id: 'goto-portfolio', keys: 'p', description: 'Portfolio', category: 'navigation', action: () => setActiveTab('portfolio') },
      { id: 'goto-holdings', keys: 'shift+h', description: 'Holdings workbench', category: 'navigation', action: () => setActiveTab('holdings') },
      { id: 'goto-transactions', keys: 't', description: 'Transactions', category: 'navigation', action: () => setActiveTab('transactions') },
      { id: 'goto-wallets', keys: 'w', description: 'Wallets', category: 'navigation', action: () => setActiveTab('wallets') },
      { id: 'goto-chart', keys: 'c', description: 'Chart', category: 'navigation', action: () => setActiveTab('chart') },
      { id: 'goto-swap', keys: 's', description: 'Swap', category: 'navigation', action: () => setActiveTab('swap') },
      { id: 'goto-alerts', keys: 'a', description: 'Alerts', category: 'navigation', action: () => setActiveTab('alerts') },
      { id: 'goto-approvals', keys: 'shift+a', description: 'Approvals', category: 'navigation', action: () => setActiveTab('approvals') },
      { id: 'goto-route', keys: 'shift+r', description: 'Swap route', category: 'navigation', action: () => setActiveTab('route') },
      { id: 'goto-ticker', keys: 'm', description: 'Market ticker', category: 'navigation', action: () => setActiveTab('ticker') },
      { id: 'goto-addressbook', keys: 'b', description: 'Address book', category: 'navigation', action: () => setActiveTab('addressbook') },
      { id: 'goto-tools', keys: 'shift+t', description: 'Workbench', category: 'navigation', action: () => setActiveTab('tools') },
      { id: 'receive', keys: 'r', description: 'Receive — show a wallet address and QR', category: 'actions', action: () => openReceive() },
      { id: 'toggle-balances', keys: 'h', description: 'Hide / show balances', category: 'view', action: () => setShowBalances((v) => !v) },
    ],
    { lensId: 'crypto' }
  );
  const [copiedAddress, setCopiedAddress] = useState<string | null>(null);
  const [txFilter, setTxFilter] = useState<'all' | 'earn' | 'spend' | 'transfer'>('all');
  const [showSendModal, setShowSendModal] = useState(false);
  const [showAddWallet, setShowAddWallet] = useState(false);
  // FIX-crypto-004: Escape closes the Add Wallet dialog. Focus stays on the
  // trigger after a click, so a handler on the modal alone never sees the
  // key — listen on the document while the dialog is open.
  useEffect(() => {
    if (!showAddWallet) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowAddWallet(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showAddWallet]);
  const [showAddChain, setShowAddChain] = useState(false);

  // ── Backend action state ───────────────────────────────────────────────────
  const runAction = useRunArtifact('crypto');
  const [actionResult, setActionResult] = useState<ActionResultData | null>(null);
  const [isRunningAction, setIsRunningAction] = useState(false);

  const handleRunAction = async (action: string) => {
    const targetId = chainItems[0]?.id ?? 'crypto-default';
    setIsRunningAction(true);
    setActionResult(null);
    try {
      const result = await runAction.mutateAsync({ id: targetId, action });
      setActionResult(result as ActionResultData);
    } catch (err) {
      setActionResult({ error: err instanceof Error ? err.message : 'Action failed' });
    } finally {
      setIsRunningAction(false);
    }
  };

  // Send form
  const [sendAmount, setSendAmount] = useState('');
  const [sendTo, setSendTo] = useState('');
  const [sendDescription, setSendDescription] = useState('');

  // Add wallet form
  const [walletName, setWalletName] = useState('');
  const [walletAddress, setWalletAddress] = useState('');
  const [walletChainId, setWalletChainId] = useState('');

  // Add chain form
  const [chainName, setChainName] = useState('');
  const [chainSymbol, setChainSymbol] = useState('');

  // ── Data hooks ────────────────────────────────────────────────────────────

  const {
    items: chainItems,
    isLoading: chainsLoading,
    isError,
    error,
    refetch,
    create: createChain,
    update: updateChain,
  } = useLensData<ChainData>('crypto', 'chain', { seed: [] });

  const {
    items: txItems,
    isLoading: txLoading,
    isError: isError2,
    error: error2,
    refetch: refetch2,
    create: createTransaction,
  } = useLensData<TransactionData>('crypto', 'transaction', { seed: [] });

  const {
    items: walletItems,
    isLoading: walletsLoading,
    isError: isError3,
    error: error3,
    refetch: refetch3,
    create: createWallet,
    remove: removeWallet,
  } = useLensData<WalletData>('crypto', 'wallet', { seed: [] });

  // FIX-crypto-011: the Activity surfaces used to read the lens-data
  // 'transaction' store while the Recent activity rail (ShellPreview →
  // CryptoPreview) reads the server ledger via crypto.transactions-list —
  // two stores, so the count said 0 while the rail listed five dated
  // entries. The Activity surfaces now read the SAME server ledger.
  // ledgerTxs is null until the first fetch lands; while null the
  // lens-data mapping below stands in, so a slow ledger never flashes 0.
  const [ledgerTxs, setLedgerTxs] = useState<Array<{ id: string; kind: string; ticker: string; symbol: string; qty: number; totalUsd: number; at: string; counterparty: string }> | null>(null);
  const refetchLedger = useCallback(async () => {
    try {
      const res = await lensRun('crypto', 'transactions-list', { limit: 100 });
      const rows = (res.data?.result?.transactions || []) as Array<{ id?: string; kind?: string; ticker?: string; symbol?: string; qty?: number; totalUsd?: number; at?: string; counterparty?: string }>;
      setLedgerTxs(rows.map(r => ({
        id: String(r.id || ''),
        kind: String(r.kind || ''),
        ticker: String(r.ticker || r.symbol || '').toUpperCase(),
        symbol: String(r.symbol || '').toUpperCase(),
        qty: Number(r.qty) || 0,
        totalUsd: Number(r.totalUsd) || 0,
        at: String(r.at || ''),
        counterparty: String(r.counterparty || ''),
      })));
    } catch {
      // The ledger is unreachable: keep the lens-data mapping as the
      // source (an empty ledger then agrees with an empty rail, which
      // reads the same macro and fails the same way).
      setLedgerTxs([]);
    }
  }, []);
  useEffect(() => { void refetchLedger(); }, [refetchLedger]);

  // ── Derived data ──────────────────────────────────────────────────────────

  // Live coin quotes (CoinGecko free API: BTC/ETH/SOL/ADA/DOT) folded
  // into the chains list so the wallet view shows real prices instead
  // of only user-deposited tokens. realtimeData arrives via the
  // useRealtimeLens('crypto') hook above; the price field updates
  // every ~75s, the dashboard reactively re-totals.
  const userChains = chainItems.map(item => ({
    id: item.data.chainId || item.id,
    name: item.data.name || item.title,
    symbol: item.data.symbol || '??',
    balance: item.data.balance ?? 0,
    price: item.data.price ?? 0,
    _lensId: item.id,
    change24h: 0,
    marketCap: 0,
  }));

  const liveCoinMap = useMemo(() => {
    const m = new Map<string, { price: number; change24h: number; marketCap: number }>();
    const coins = ((realtimeData as { coins?: Array<{ id: string; price: number; change24h: string; marketCap: number }> } | null)?.coins) || [];
    const SYM: Record<string, string> = { bitcoin: 'BTC', ethereum: 'ETH', solana: 'SOL', cardano: 'ADA', polkadot: 'DOT' };
    for (const c of coins) {
      const sym = SYM[c.id] || c.id.toUpperCase().slice(0, 5);
      m.set(sym, { price: Number(c.price) || 0, change24h: Number(c.change24h) || 0, marketCap: Number(c.marketCap) || 0 });
      m.set(c.id, m.get(sym)!);
    }
    return m;
  }, [realtimeData]);

  const chains = useMemo(() => {
    // Patch user holdings with live prices when we have them.
    const patched = userChains.map(c => {
      const live = liveCoinMap.get((c.symbol || '').toUpperCase()) || liveCoinMap.get(c.id);
      return live
        ? { ...c, price: live.price, change24h: live.change24h, marketCap: live.marketCap }
        : c;
    });
    // Append live coins the user doesn't hold yet (balance=0) so the
    // market overview still shows them. Dedup by symbol.
    const heldSymbols = new Set(patched.map(c => (c.symbol || '').toUpperCase()));
    const SYM: Record<string, string> = { bitcoin: 'BTC', ethereum: 'ETH', solana: 'SOL', cardano: 'ADA', polkadot: 'DOT' };
    const NAME: Record<string, string> = { bitcoin: 'Bitcoin', ethereum: 'Ethereum', solana: 'Solana', cardano: 'Cardano', polkadot: 'Polkadot' };
    const liveCoins = ((realtimeData as { coins?: Array<{ id: string; price: number; change24h: string; marketCap: number }> } | null)?.coins) || [];
    const liveExtra = liveCoins
      .filter(c => !heldSymbols.has(SYM[c.id] || c.id.toUpperCase()))
      .map(c => ({
        id: `live-${c.id}`,
        name: NAME[c.id] || c.id,
        symbol: SYM[c.id] || c.id.toUpperCase(),
        balance: 0,
        price: Number(c.price) || 0,
        _lensId: `live-${c.id}`,
        change24h: Number(c.change24h) || 0,
        marketCap: Number(c.marketCap) || 0,
      }));
    return [...patched, ...liveExtra];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chainItems, liveCoinMap, realtimeData]);

  // Server ledger kinds (transactions-record) mapped onto this tab's
  // earn/spend/transfer vocabulary, so the count, the list and the quick
  // stats all agree with the Recent activity rail.
  const LEDGER_TYPE: Record<string, 'earn' | 'spend' | 'transfer'> = {
    buy: 'earn', receive: 'earn', reward: 'earn', unstake: 'earn',
    sell: 'spend', send: 'spend', fee: 'spend', stake: 'spend',
    swap: 'transfer',
  };
  const transactions = ledgerTxs === null
    ? txItems.map(item => ({
      id: item.id,
      type: item.data.type || 'earn',
      amount: item.data.amount ?? 0,
      symbol: item.data.symbol || 'CC',
      description: item.data.description || item.title,
      timestamp: item.data.timestamp || item.createdAt,
      to: item.data.to,
      from: item.data.from,
    }))
    : ledgerTxs.map(r => ({
      id: r.id,
      type: LEDGER_TYPE[r.kind] || 'transfer',
      amount: r.qty,
      symbol: r.ticker || r.symbol || 'CC',
      description: `${r.kind} ${r.ticker || r.symbol || ''}`.trim(),
      timestamp: r.at,
      to: r.counterparty || undefined,
      from: undefined,
    }));

  const wallets = walletItems.map(item => ({
    id: item.id,
    name: item.data.name || item.title,
    address: item.data.address || '',
    chainId: item.data.chainId || '',
    isDefault: item.data.isDefault ?? false,
  }));

  const selectedChainData = chains.find(c => c.id === selectedChain) || chains[0] || null;

  // Receive: show the default (or first) wallet's real address + QR; with no
  // wallet yet, route to the Wallets tab where one is added.
  const openReceive = () => {
    const w = wallets.find(x => x.isDefault && x.address) || wallets.find(x => x.address);
    if (w) {
      setReceiveAddress(w.address);
      setShowReceive(true);
    } else {
      setActiveTab('wallets');
      useUIStore.getState().addToast({ type: 'info', message: 'Add a wallet first, then Receive shows its address.' });
    }
  };

  const totalPortfolioValue = chains.reduce((sum, c) => sum + c.balance * c.price, 0);

  const filteredTransactions = transactions
    .filter(tx => txFilter === 'all' || tx.type === txFilter)
    .sort((a, b) => txTimeMs(b.timestamp) - txTimeMs(a.timestamp));

  const isLoading = chainsLoading || txLoading || walletsLoading;

  // ── Quick stats (transactions tab) ───────────────────────────────────────
  const totalEarned = transactions
    .filter(tx => tx.type === 'earn')
    .reduce((sum, tx) => sum + tx.amount, 0);
  const totalSpent = transactions
    .filter(tx => tx.type === 'spend')
    .reduce((sum, tx) => sum + tx.amount, 0);
  const totalTransferred = transactions
    .filter(tx => tx.type === 'transfer')
    .reduce((sum, tx) => sum + tx.amount, 0);
  const netFlow = totalEarned - totalSpent;

  // ── Chain sparkline data (last 5 transactions per chain) ─────────────────
  const chainSparklines: Record<string, typeof transactions> = {};
  for (const chain of chains) {
    chainSparklines[chain.symbol] = transactions
      .filter(tx => tx.symbol === chain.symbol)
      .sort((a, b) => txTimeMs(b.timestamp) - txTimeMs(a.timestamp))
      .slice(0, 5);
  }

  // ── Allocation bar colors ─────────────────────────────────────────────────
  const ALLOC_COLORS = [
    { bg: 'bg-neon-green', text: 'text-neon-green', hex: '#00ff88' },
    { bg: 'bg-neon-blue',  text: 'text-neon-blue',  hex: '#00c8ff' },
    { bg: 'bg-neon-pink',  text: 'text-neon-pink',  hex: '#ff0080' },
    { bg: 'bg-neon-purple',text: 'text-neon-purple', hex: '#a855f7' },
  ];

  // ── Handlers ──────────────────────────────────────────────────────────────

  const handleEarn = useCallback(async () => {
    if (!selectedChainData) return;
    setTransacting(true);
    try {
      await apiHelpers.credits.earn('default', 10, 'manual-earn');
      await createTransaction({
        title: `Earned 10 ${selectedChainData.symbol}`,
        data: {
          type: 'earn',
          amount: 10,
          symbol: selectedChainData.symbol,
          description: 'Manual earn',
          timestamp: new Date().toISOString(),
        } as unknown as Partial<TransactionData>,
        meta: { tags: ['earn', selectedChainData.symbol], status: 'completed' },
      });
      await updateChain(selectedChainData._lensId, {
        data: {
          ...chainItems.find(c => c.id === selectedChainData._lensId)?.data,
          balance: selectedChainData.balance + 10,
        } as unknown as Partial<ChainData>,
      });
      // FIX-crypto-011: record the earn in the server ledger too, so the
      // Activity surfaces (which read the ledger) show it — the lens-data
      // item alone would leave the count behind. Best-effort: the
      // lens-data item stands if the ledger write fails.
      await lensRun('crypto', 'transactions-record', { kind: 'reward', symbol: selectedChainData.symbol.toLowerCase(), qty: 10, totalUsd: 10 * (selectedChainData.price || 0), at: new Date().toISOString() }).catch(() => {});
      refetch(); refetch2(); void refetchLedger();
    } catch {
      refetch(); // Reconcile with actual backend state
    } finally {
      setTransacting(false);
    }
  }, [selectedChainData, chainItems, createTransaction, updateChain, refetch, refetch2, refetchLedger]);

  const handleSpend = useCallback(async () => {
    if (!selectedChainData || selectedChainData.balance < 5) return;
    setTransacting(true);
    try {
      await apiHelpers.credits.spend('default', 5, 'manual-spend');
      await createTransaction({
        title: `Spent 5 ${selectedChainData.symbol}`,
        data: {
          type: 'spend',
          amount: 5,
          symbol: selectedChainData.symbol,
          description: 'Manual spend',
          timestamp: new Date().toISOString(),
        } as unknown as Partial<TransactionData>,
        meta: { tags: ['spend', selectedChainData.symbol], status: 'completed' },
      });
      await updateChain(selectedChainData._lensId, {
        data: {
          ...chainItems.find(c => c.id === selectedChainData._lensId)?.data,
          balance: selectedChainData.balance - 5,
        } as unknown as Partial<ChainData>,
      });
      // FIX-crypto-011: record the spend in the server ledger too (see handleEarn).
      await lensRun('crypto', 'transactions-record', { kind: 'send', symbol: selectedChainData.symbol.toLowerCase(), qty: 5, totalUsd: 5 * (selectedChainData.price || 0), at: new Date().toISOString() }).catch(() => {});
      refetch(); refetch2(); void refetchLedger();
    } catch {
      refetch(); // Reconcile with actual backend state
    } finally {
      setTransacting(false);
    }
  }, [selectedChainData, chainItems, createTransaction, updateChain, refetch, refetch2, refetchLedger]);

  const handleSend = useCallback(async () => {
    if (!selectedChainData || !sendAmount || !sendTo) return;
    const amount = parseFloat(sendAmount);
    if (isNaN(amount) || amount <= 0 || amount > selectedChainData.balance) return;
    setTransacting(true);
    try {
      await createTransaction({
        title: `Sent ${amount} ${selectedChainData.symbol} to ${sendTo}`,
        data: {
          type: 'transfer',
          amount,
          symbol: selectedChainData.symbol,
          description: sendDescription || `Transfer to ${sendTo}`,
          timestamp: new Date().toISOString(),
          to: sendTo,
        } as unknown as Partial<TransactionData>,
        meta: { tags: ['transfer', selectedChainData.symbol], status: 'completed' },
      });
      await updateChain(selectedChainData._lensId, {
        data: {
          ...chainItems.find(c => c.id === selectedChainData._lensId)?.data,
          balance: selectedChainData.balance - amount,
        } as unknown as Partial<ChainData>,
      });
      // FIX-crypto-011: record the send in the server ledger too (see handleEarn).
      await lensRun('crypto', 'transactions-record', { kind: 'send', symbol: selectedChainData.symbol.toLowerCase(), qty: amount, totalUsd: amount * (selectedChainData.price || 0), at: new Date().toISOString(), counterparty: sendTo }).catch(() => {});
      void refetchLedger();
      setSendAmount('');
      setSendTo('');
      setSendDescription('');
      setShowSendModal(false);
    } catch (e) {
      console.error('Send transaction failed:', e);
      useUIStore.getState().addToast({ type: 'error', message: 'Transaction failed' });
    } finally {
      setTransacting(false);
    }
  }, [selectedChainData, sendAmount, sendTo, sendDescription, chainItems, createTransaction, updateChain, refetchLedger]);

  const handleAddWallet = useCallback(async () => {
    if (!walletName || !walletAddress) return;
    if (!looksLikeChainAddress(walletAddress, walletChainId || 'concord')) {
      useUIStore.getState().addToast({ type: 'error', message: 'That address does not match the selected chain' });
      return;
    }
    try {
      await createWallet({
        title: walletName,
        data: {
          name: walletName,
          address: walletAddress,
          chainId: walletChainId || 'concord',
          isDefault: wallets.length === 0,
        } as unknown as Partial<WalletData>,
        meta: { tags: ['wallet'], status: 'active' },
      });
      setWalletName('');
      setWalletAddress('');
      setWalletChainId('');
      setShowAddWallet(false);
    } catch (e) {
      console.error('Add wallet failed:', e);
      useUIStore.getState().addToast({ type: 'error', message: 'Failed to add wallet' });
    }
  }, [walletName, walletAddress, walletChainId, wallets.length, createWallet]);

  const handleAddChain = useCallback(async () => {
    if (!chainName || !chainSymbol) return;
    try {
      const chainId = chainName.toLowerCase().replace(/\s+/g, '-');
      await createChain({
        title: chainName,
        data: {
          chainId,
          name: chainName,
          symbol: chainSymbol.toUpperCase(),
          balance: 0,
          price: 1,
        } as unknown as Partial<ChainData>,
        meta: { tags: ['chain'], status: 'active' },
      });
      setChainName('');
      setChainSymbol('');
      setShowAddChain(false);
    } catch (e) {
      console.error('Add chain failed:', e);
      useUIStore.getState().addToast({ type: 'error', message: 'Failed to add chain' });
    }
  }, [chainName, chainSymbol, createChain]);

  const handleCopyAddress = useCallback((address: string) => {
    navigator.clipboard.writeText(address);
    setCopiedAddress(address);
    setTimeout(() => setCopiedAddress(null), 2000);
  }, []);

  const handleDeleteWallet = useCallback(async (id: string) => {
    // FIX-crypto-009: first click arms, second click removes.
    if (confirmDeleteWalletId !== id) { setConfirmDeleteWalletId(id); return; }
    setConfirmDeleteWalletId(null);
    try {
      await removeWallet(id);
    } catch (e) {
      console.error('Delete wallet failed:', e);
      useUIStore.getState().addToast({ type: 'error', message: 'Failed to delete wallet' });
    }
  }, [removeWallet, confirmDeleteWalletId]);

  // ── Error / Loading ───────────────────────────────────────────────────────

  if (isError || isError2 || isError3) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <ErrorState
          error={error?.message || error2?.message || error3?.message}
          onRetry={() => { refetch(); refetch2(); refetch3(); void refetchLedger(); }}
        />
      </div>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <LensShell lensId="crypto" asMain={false}>
<DepthBadge lensId="crypto" size="sm" className="ml-2" />
      <ShellPreview lensId="crypto" defaultOpen={true} />
      <div className="px-4 mt-3">
        <ExchangeSection />
      </div>
    <div data-lens-theme="crypto" className="relative min-h-full space-y-6 px-8 pb-28 pt-6">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-vault mb-1 mt-1 text-[2.25rem] leading-tight text-zinc-100 sm:text-5xl">Crypto</h1>
        </div>
        <div className="flex shrink-0 items-center gap-3 pt-2">
          <LiveIndicator isLive={isLive} lastUpdated={lastUpdated} compact />
        </div>
      </div>
      {/* Portfolio hero — the Coinbase/WalletShell "big balance up top"
          tell. Replaces the generic icon+title lens header: this is the
          one number a wallet app leads with, computed from the same real
          chains/price data as the rest of the page (never a second,
          re-fabricated figure). Extracted to its own component so the
          flash-on-real-change interaction is independently testable. */}
      <PortfolioBalanceHero
        totalValue={totalPortfolioValue}
        netFlow={netFlow}
        totalEarned={totalEarned}
        chainCount={chains.length}
        walletCount={wallets.length}
        showBalances={showBalances}
        onToggleBalances={() => setShowBalances(!showBalances)}
        onRefresh={() => { refetch(); refetch2(); refetch3(); void refetchLedger(); }}
        isLoading={isLoading}
        isLive={isLive}
        lastUpdated={lastUpdated}
      />


      <RealtimeDataPanel domain="crypto" data={realtimeData} isLive={isLive} lastUpdated={lastUpdated} insights={insights} compact />

      {/* AI Actions */}
      {isLoading ? (
        <div className="space-y-6" aria-busy="true">
          {/* Summary tiles skeleton — matches the 3-up KPI grid below */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="lens-card space-y-2">
                <Skeleton variant="avatar" width={20} height={20} />
                <Skeleton width="70%" height="1.75rem" />
                <Skeleton width="45%" height="0.75rem" />
              </div>
            ))}
          </div>
          {/* Holdings table skeleton — matches the Price Overview rail */}
          <div className="panel p-4">
            <Skeleton width="180px" height="1rem" className="mb-4" />
            <SkeletonTableRows rows={6} columns={4} />
          </div>
        </div>
      ) : (
        <>
          {/* Secondary stats — the total-value figure now lives once, in
              the hero above; this row doesn't repeat it. Three real
              counts, no decorative always-on glow tied to nothing. */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="lens-card">
              <BarChart3 className="w-5 h-5 text-neon-blue mb-2" />
              <p className="text-2xl font-bold font-mono tabular-nums">{chains.length}</p>
              <p className="text-sm text-gray-400">Chains</p>
            </div>
            <div className="lens-card">
              <ArrowRightLeft className="w-5 h-5 text-neon-purple mb-2" />
              {/* FIX-crypto-011: while the ledger is still loading the count
                  shows an ellipsis, never the lens-data fallback's stale 0. */}
              <p className="text-2xl font-bold font-mono tabular-nums">{ledgerTxs === null ? '…' : transactions.length}</p>
              <p className="text-sm text-gray-400">Transactions</p>
            </div>
            <div className="lens-card">
              <Lock className="w-5 h-5 text-neon-cyan mb-2" />
              <p className="text-2xl font-bold font-mono tabular-nums">{wallets.length}</p>
              <p className="text-sm text-gray-400">Wallets</p>
            </div>
          </div>

          {/* Portfolio Allocation Bar */}
          {chains.length > 0 && totalPortfolioValue > 0 && (
            <div className="panel p-4">
              <h2 className="font-semibold mb-3 flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-neon-blue" />
                Portfolio Allocation
              </h2>
              <div className="flex rounded-full overflow-hidden h-4 w-full gap-px">
                {chains.map((chain, idx) => {
                  const pct = totalPortfolioValue > 0
                    ? ((chain.balance * chain.price) / totalPortfolioValue) * 100
                    : 0;
                  const color = ALLOC_COLORS[idx % ALLOC_COLORS.length];
                  return (
                    <div
                      key={chain.id}
                      className={`${color.bg} opacity-80 hover:opacity-100 transition-opacity`}
                      style={{ width: `${pct}%`, minWidth: pct > 0 ? '4px' : '0' }}
                      title={`${chain.symbol}: ${pct.toFixed(1)}%`}
                    />
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2">
                {chains.map((chain, idx) => {
                  const pct = totalPortfolioValue > 0
                    ? ((chain.balance * chain.price) / totalPortfolioValue) * 100
                    : 0;
                  const color = ALLOC_COLORS[idx % ALLOC_COLORS.length];
                  return (
                    <div key={chain.id} className="flex items-center gap-1.5 text-xs">
                      <span className={`w-2 h-2 rounded-full ${color.bg}`} />
                      <span className={`${color.text} font-mono font-semibold`}>{chain.symbol}</span>
                      <span className="text-gray-400 font-mono tabular-nums">{pct.toFixed(1)}%</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Tabs */}
          <nav className="mb-2 inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-white/10 bg-white/[0.03] p-1" aria-label="Crypto views">
            {CRYPTO_TABS.map(tab => {
              const Icon = tab.icon;
              const on = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  aria-current={on ? 'page' : undefined}
                  title={`${tab.label} (${tab.keys})`}
                  className={cn(
                    'inline-flex items-center gap-2 whitespace-nowrap rounded-full px-4 py-1.5 text-[14px] transition-colors',
                    on ? 'bg-white/10 text-zinc-50' : 'text-lattice-muted hover:text-zinc-200',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                  <kbd aria-hidden="true" className="hidden rounded border border-white/10 bg-white/5 px-1 py-0.5 font-mono text-[10px] text-white/30 sm:inline-block">{tab.keys}</kbd>
                </button>
              );
            })}
          </nav>

          {/* Tab Content */}
          {activeTab === 'portfolio' && (
            <div className="space-y-4">
              {/* Chain Selector & Actions */}
              <div className="panel p-4">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-semibold flex items-center gap-2">
                    <Coins className="w-4 h-4 text-neon-green" />
                    Chain Holdings
                  </h2>
                  <button
                    onClick={() => setShowAddChain(true)}
                    className="flex items-center gap-1 text-sm text-gray-400 hover:text-white transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    Add Chain
                  </button>
                </div>
                {chains.length === 0 ? (
                  <div className="text-center py-8">
                    <Coins className="w-12 h-12 mx-auto mb-3 text-lattice-muted" />
                    <p className="text-gray-400">No chains configured.</p>
                    <p className="text-sm text-lattice-muted mt-1">Add a chain to start tracking your portfolio.</p>
                    <button
                      onClick={() => setShowAddChain(true)}
                      className="mt-3 btn-neon green text-sm"
                    >
                      <Plus className="w-4 h-4 inline mr-1" />
                      Add Your First Chain
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {chains.map(chain => (
                        <button
                          key={chain.id}
                          onClick={() => setSelectedChain(chain.id)}
                          className={cn(
                            'lens-card text-left transition-all',
                            selectedChain === chain.id || (!selectedChain && chain === chains[0])
                              ? 'border-neon-green ring-1 ring-neon-green'
                              : ''
                          )}
                        >
                          <div className="flex items-center justify-between mb-2">
                            <p className="font-semibold">{chain.name}</p>
                            <span className="text-xs px-2 py-0.5 rounded bg-lattice-surface text-gray-400">
                              {chain.symbol}
                            </span>
                          </div>
                          <p className="text-2xl font-bold font-mono tabular-nums text-neon-green">
                            {showBalances ? `${chain.balance.toLocaleString()} ${chain.symbol}` : '••••'}
                          </p>
                          <p className="text-xs text-gray-400 mt-1 font-mono tabular-nums">
                            {showBalances
                              ? `$${(chain.balance * chain.price).toLocaleString(undefined, { minimumFractionDigits: 2 })} @ $${chain.price}`
                              : '••••'}
                          </p>
                          {/* Transaction sparkline dots */}
                          {chainSparklines[chain.symbol]?.length > 0 && (
                            <div className="flex items-center gap-1 mt-2">
                              {chainSparklines[chain.symbol].map((tx, ti) => (
                                <span
                                  key={`${tx.id}-${ti}`}
                                  title={`${tx.type}: ${tx.amount} ${tx.symbol}`}
                                  className={cn(
                                    'w-2 h-2 rounded-full flex-shrink-0',
                                    tx.type === 'earn'
                                      ? 'bg-neon-green shadow-[0_0_4px_rgba(0,255,136,0.8)]'
                                      : tx.type === 'spend'
                                      ? 'bg-neon-pink shadow-[0_0_4px_rgba(255,0,128,0.8)]'
                                      : 'bg-neon-blue shadow-[0_0_4px_rgba(0,200,255,0.8)]'
                                  )}
                                />
                              ))}
                              <span className="text-xs text-gray-400 ml-1">
                                {chainSparklines[chain.symbol].length} recent
                              </span>
                            </div>
                          )}
                        </button>
                      ))}
                    </div>

                    {/* Quick Actions */}
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button
                        onClick={handleEarn}
                        disabled={transacting || !selectedChainData}
                        className="btn-neon green flex items-center gap-2 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-amber-500"
                      >
                        {transacting ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowDownLeft className="w-4 h-4" />}
                        Earn 10 {selectedChainData?.symbol || 'CC'}
                      </button>
                      <button
                        onClick={handleSpend}
                        disabled={transacting || !selectedChainData || (selectedChainData?.balance ?? 0) < 5}
                        className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm bg-neon-pink/20 text-neon-pink-bright border border-neon-pink/30 hover:bg-neon-pink/30 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                      >
                        <ArrowUpRight className="w-4 h-4" />
                        Spend 5 {selectedChainData?.symbol || 'CC'}
                      </button>
                      <button
                        onClick={() => setShowSendModal(true)}
                        disabled={!selectedChainData || (selectedChainData?.balance ?? 0) <= 0}
                        className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm bg-neon-blue/20 text-neon-blue border border-neon-blue/30 hover:bg-neon-blue/30 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                      >
                        <Send className="w-4 h-4" />
                        Send
                      </button>
                    </div>
                  </>
                )}
              </div>

              {/* Price Display */}
              {chains.length > 0 ? (
                <div className="panel p-4">
                  <h2 className="font-semibold mb-4 flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-neon-blue" />
                    Price Overview
                  </h2>
                  <div className="space-y-3">
                    {chains.map(chain => (
                      <div key={chain.id} className="flex items-center justify-between p-3 bg-lattice-deep rounded-lg">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full bg-neon-green/20 flex items-center justify-center">
                            <span className="text-xs font-bold text-neon-green">{chain.symbol.slice(0, 2)}</span>
                          </div>
                          <div>
                            <p className="font-medium">{chain.name}</p>
                            <p className="text-xs text-gray-400">{chain.symbol}</p>
                          </div>
                        </div>
                        <div className="text-right">
                          <p className="font-mono tabular-nums font-bold">${chain.price.toLocaleString()}</p>
                          <p className="text-xs text-gray-400 font-mono tabular-nums">
                            Holdings: {showBalances ? `$${(chain.balance * chain.price).toLocaleString(undefined, { minimumFractionDigits: 2 })}` : '••••'}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="text-center py-6 text-gray-400 text-sm border border-dashed border-white/10 rounded-lg">
                  <p>No blockchain data yet. Add chains to see network analytics.</p>
                </div>
              )}
            </div>
          )}

          {activeTab === 'holdings' && (
            <PortfolioWorkbench />
          )}

          {activeTab === 'transactions' && (
            <div className="space-y-4">
              {/* Quick Stats Row */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="panel p-3 flex flex-col gap-0.5">
                  <div className="flex items-center gap-1.5 text-xs text-gray-400 mb-1">
                    <ArrowDownLeft className="w-3.5 h-3.5 text-neon-green" />
                    Total Earned
                  </div>
                  <p className="font-mono tabular-nums font-bold text-neon-green text-lg">+{totalEarned.toLocaleString()}</p>
                </div>
                <div className="panel p-3 flex flex-col gap-0.5">
                  <div className="flex items-center gap-1.5 text-xs text-gray-400 mb-1">
                    <ArrowUpRight className="w-3.5 h-3.5 text-neon-pink" />
                    Total Spent
                  </div>
                  <p className="font-mono tabular-nums font-bold text-neon-pink text-lg">-{totalSpent.toLocaleString()}</p>
                </div>
                <div className="panel p-3 flex flex-col gap-0.5">
                  <div className="flex items-center gap-1.5 text-xs text-gray-400 mb-1">
                    <Send className="w-3.5 h-3.5 text-neon-blue" />
                    Transferred
                  </div>
                  <p className="font-mono tabular-nums font-bold text-neon-blue text-lg">{totalTransferred.toLocaleString()}</p>
                </div>
                <div className="panel p-3 flex flex-col gap-0.5">
                  <div className="flex items-center gap-1.5 text-xs text-gray-400 mb-1">
                    {netFlow >= 0
                      ? <TrendingUp className="w-3.5 h-3.5 text-neon-green" />
                      : <TrendingDown className="w-3.5 h-3.5 text-neon-pink" />
                    }
                    Net Flow
                  </div>
                  <p className={cn('font-mono tabular-nums font-bold text-lg', netFlow >= 0 ? 'text-neon-green' : 'text-neon-pink')}>
                    {netFlow >= 0 ? '+' : ''}{netFlow.toLocaleString()}
                  </p>
                </div>
              </div>

              {/* Transaction Filters */}
              <div className="flex gap-2">
                {(['all', 'earn', 'spend', 'transfer'] as const).map(f => (
                  <button
                    key={f}
                    onClick={() => setTxFilter(f)}
                    className={cn(
                      'px-4 py-2 rounded-lg text-sm capitalize transition-colors',
                      txFilter === f
                        ? 'bg-neon-blue/20 text-neon-blue border border-neon-blue/30'
                        : 'bg-lattice-surface text-gray-400 hover:text-white'
                    )}
                  >
                    {f}
                  </button>
                ))}
              </div>

              {/* Transaction History */}
              <div className="panel p-4">
                <h2 className="font-semibold mb-4 flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 text-neon-blue" />
                  Transaction History
                  <span className="text-xs text-gray-400 font-normal">({filteredTransactions.length})</span>
                </h2>
                {filteredTransactions.length === 0 ? (
                  <div className="text-center py-8">
                    <ArrowRightLeft className="w-12 h-12 mx-auto mb-3 text-lattice-muted" />
                    <p className="text-gray-400">No transactions found.</p>
                    <p className="text-sm text-lattice-muted mt-1">
                      {txFilter !== 'all' ? 'Try changing the filter or ' : ''}Start by earning some tokens.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {filteredTransactions.map(tx => (
                      <div key={tx.id} className="flex items-center justify-between p-3 bg-lattice-deep rounded-lg">
                        <div className="flex items-center gap-3">
                          <div className={cn(
                            'w-8 h-8 rounded-full flex items-center justify-center',
                            tx.type === 'earn' ? 'bg-neon-green/20' : tx.type === 'spend' ? 'bg-neon-pink/20' : 'bg-neon-blue/20'
                          )}>
                            {tx.type === 'earn' && <ArrowDownLeft className="w-4 h-4 text-neon-green" />}
                            {tx.type === 'spend' && <ArrowUpRight className="w-4 h-4 text-neon-pink" />}
                            {tx.type === 'transfer' && <Send className="w-4 h-4 text-neon-blue" />}
                          </div>
                          <div>
                            <p className="text-sm font-medium">{tx.description}</p>
                            <div className="flex items-center gap-2 text-xs text-gray-400">
                              <span>{fmtTxTime(tx.timestamp)}</span>
                              {tx.to && <span>To: {tx.to}</span>}
                            </div>
                          </div>
                        </div>
                        <span className={cn(
                          'font-mono tabular-nums font-semibold',
                          tx.type === 'earn' ? 'text-neon-green' : tx.type === 'spend' ? 'text-neon-pink' : 'text-neon-blue'
                        )}>
                          {tx.type === 'earn' ? '+' : '-'}{tx.amount} {tx.symbol}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'wallets' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold flex items-center gap-2">
                  <Settings className="w-4 h-4 text-neon-purple" />
                  Wallet Management
                </h2>
                <button
                  onClick={() => setShowAddWallet(true)}
                  className="flex items-center gap-1 px-3 py-1.5 text-sm bg-neon-green/20 text-neon-green rounded-lg hover:bg-neon-green/30 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  Add Wallet
                </button>
              </div>

              {wallets.length === 0 ? (
                <div className="panel p-8 text-center">
                  <Wallet className="w-12 h-12 mx-auto mb-3 text-lattice-muted" />
                  <p className="text-gray-400">No wallets configured.</p>
                  <p className="text-sm text-lattice-muted mt-1">Add a wallet to manage your addresses.</p>
                  <button
                    onClick={() => setShowAddWallet(true)}
                    className="mt-3 btn-neon green text-sm"
                  >
                    <Plus className="w-4 h-4 inline mr-1" />
                    Add Wallet
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {wallets.map((wallet, widx) => {
                    const chainColor = ALLOC_COLORS[widx % ALLOC_COLORS.length];
                    const address = wallet.address || '';
                    const shortAddr = address.length > 12
                      ? `${address.slice(0, 6)}…${address.slice(-4)}`
                      : address;
                    const addressOk = looksLikeChainAddress(address, wallet.chainId || '');
                    return (
                      <div key={wallet.id} className="panel p-4 flex items-center justify-between group">
                        <div className="flex items-center gap-4">
                          {/* Chain-colored icon badge */}
                          <div className={cn('w-10 h-10 rounded-lg flex items-center justify-center', `bg-${chainColor.bg.replace('bg-', '')}/20`)}>
                            <Wallet className={cn('w-5 h-5', chainColor.text)} />
                          </div>
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <h3 className="font-semibold">{wallet.name}</h3>
                              {wallet.isDefault && addressOk && (
                                <span className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-neon-green/15 text-neon-green border border-neon-green/30">
                                  <ShieldCheck className="w-3 h-3" />
                                  Verified
                                </span>
                              )}
                              <span className={cn('text-xs px-2 py-0.5 rounded-full border font-mono', `${chainColor.bg}/10 ${chainColor.text} border-${chainColor.bg.replace('bg-','')}/30`)}>
                                {wallet.chainId || 'unknown'}
                              </span>
                            </div>
                            {/* Address with copy-on-hover effect */}
                            <button
                              onClick={() => handleCopyAddress(wallet.address)}
                              type="button"
                              aria-label={`Copy address ${shortAddr}`}
                              className="flex items-center gap-1.5 mt-0.5 group/addr"
                              title="Click to copy full address"
                            >
                              <p className="text-xs text-gray-400 font-mono tracking-wide group-hover/addr:text-white transition-colors">
                                {copiedAddress === wallet.address ? wallet.address : shortAddr}
                              </p>
                              <span className="opacity-0 group-hover/addr:opacity-100 transition-opacity">
                                {copiedAddress === wallet.address
                                  ? <Check className="w-3 h-3 text-neon-green" />
                                  : <Copy className="w-3 h-3 text-gray-400" />
                                }
                              </span>
                            </button>
                            <p className="text-xs text-gray-400 mt-0.5">
                              Added {new Date().toLocaleDateString()}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => { setReceiveAddress(wallet.address); setShowReceive(true); }}
                            className="p-2 text-gray-400 hover:text-cyan-300 transition-colors rounded-lg hover:bg-cyan-500/10"
                            type="button"
                            aria-label="Receive to this wallet (QR code)"
                            title="Receive (QR)"
                          >
                            <ArrowDownLeft className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleCopyAddress(wallet.address)}
                            className="p-2 text-gray-400 hover:text-white transition-colors rounded-lg hover:bg-white/5"
                            type="button"
                            aria-label="Copy wallet address"
                            title="Copy address"
                          >
                            {copiedAddress === wallet.address ? <Check className="w-4 h-4 text-neon-green" /> : <Copy className="w-4 h-4" />}
                          </button>
                          <button
                            onClick={() => handleDeleteWallet(wallet.id)}
                            className={`p-2 transition-colors rounded-lg ${confirmDeleteWalletId === wallet.id ? 'text-rose-200 bg-rose-500/25' : 'text-gray-400 hover:text-neon-pink-bright hover:bg-neon-pink/10'}`}
                            type="button"
                            aria-label={confirmDeleteWalletId === wallet.id ? 'Confirm remove wallet' : 'Remove wallet'}
                            title={confirmDeleteWalletId === wallet.id ? 'Click again to confirm removal' : 'Remove wallet'}
                          >
                            {confirmDeleteWalletId === wallet.id ? <span className="text-[10px] font-semibold px-0.5">Sure?</span> : <X className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ─── Chart tab: TradingView Lightweight Charts + token picker ─── */}
          {activeTab === 'chart' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 space-y-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <select
                    value={chartTokenId}
                    onChange={(e) => setChartTokenId(e.target.value)}
                    className="px-3 py-1.5 bg-lattice-deep border border-lattice-border rounded text-sm text-white"
                  >
                    {COINGECKO_QUOTE_TOKENS.map((t) => t.id)
                      .concat(watchlist.filter((w) => !COINGECKO_QUOTE_TOKENS.some((t) => t.id === w)))
                      .map(id => <option key={id} value={id}>{id.toUpperCase()}</option>)}
                  </select>
                  <div className="flex items-center gap-1">
                    {[1, 7, 30, 90, 365].map(d => (
                      <button
                        key={d}
                        onClick={() => setChartDays(d)}
                        className={cn('px-2 py-1 text-xs rounded', chartDays === d ? 'bg-cyan-500 text-black font-bold' : 'border border-white/10 text-gray-300 hover:text-white')}
                      >
                        {d === 1 ? '24h' : d === 365 ? '1Y' : `${d}d`}
                      </button>
                    ))}
                  </div>
                  <span className="ml-auto text-[10px] text-gray-400">Powered by TradingView Lightweight Charts · <DataAttribution provider="coingecko" /></span>
                </div>
                {chartError && !chartLoading && (
                  <div role="alert" className="rounded border border-amber-500/30 bg-amber-500/[0.04] px-3 py-2 text-[11px] text-amber-300 flex items-center justify-between gap-3">
                    <span>{chartError}</span>
                    <button
                      type="button"
                      onClick={() => setChartRetryNonce((n) => n + 1)}
                      className="shrink-0 px-2 py-1 text-[11px] rounded bg-cyan-500 text-black font-bold hover:bg-cyan-400"
                    >
                      Retry
                    </button>
                  </div>
                )}
                <CandleChart
                  candles={chartCandles}
                  loading={chartLoading}
                  symbol={chartTokenId.toUpperCase()}
                  height={420}
                  emaPeriod={20}
                  showVolume
                />
              </div>
              <div className="space-y-3">
                <TokenSearch
                  watchlist={watchlist}
                  onToggleWatch={toggleWatch}
                  onSelect={(t) => { setChartTokenId(t.id); }}
                  className="h-[420px]"
                />
              </div>
            </div>
          )}

          {/* ─── Swap tab: Uniswap-style ─── */}
          {activeTab === 'swap' && (
            <div className="flex flex-col lg:flex-row items-start gap-6">
              {(() => {
                const fromWallet: SwappableToken[] = chains.map(c => ({
                  id: c.id, symbol: c.symbol, name: c.name,
                  priceUsd: c.price, balance: c.balance, iconUrl: undefined,
                }));
                const swappableTokens: SwappableToken[] = fromWallet.length
                  ? fromWallet
                  : COINGECKO_QUOTE_TOKENS.map((t) => ({ id: t.id, symbol: t.symbol, name: t.name, priceUsd: 0 }));
                return (
                  <SwapPanel
                    key={fromWallet.length ? 'wallet' : 'catalog'}
                    tokens={swappableTokens}
                    defaultFromSymbol={fromWallet[0]?.symbol || 'BTC'}
                    defaultToSymbol={fromWallet[1]?.symbol || 'ETH'}
                  />
                );
              })()}
              <div className="flex-1 lens-card">
                <h3 className="text-sm font-bold mb-3 text-gray-200">About this quote</h3>
                <ul className="text-xs text-gray-400 space-y-1.5">
                  <li>• Spot rate from live CoinGecko prices</li>
                  <li>• 0.3% LP fee model and your slippage floor (minimum received)</li>
                  <li>• Price impact and gas need pool depth and a gas oracle, so they show as &quot;not estimated&quot;</li>
                </ul>
                <p className="mt-4 text-[10px] text-amber-300/90">
                  Executing swaps isn&apos;t supported yet. No wallet or DEX router is connected; nothing is traded or written to your ledger.
                </p>
              </div>
            </div>
          )}

          {/* ─── Alerts tab ─── */}
          {activeTab === 'alerts' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <PriceAlerts
                tokenOptions={chains.length
                  ? chains.map(c => ({ id: c.id, symbol: c.symbol, priceUsd: c.price }))
                  : COINGECKO_QUOTE_TOKENS.map((t) => ({ id: t.id, symbol: t.symbol }))}
              />
              <div className="lens-card space-y-2 text-xs text-gray-400">
                <h3 className="text-sm font-bold text-gray-200">How alerts work</h3>
                <p>Alerts poll CoinGecko for the latest USD price every few minutes. When the configured threshold is crossed, the alert is marked triggered and surfaces in the activity feed.</p>
                <p>Tip: pair an alert with the swap tab — when BTC drops to your target, the swap panel preloads with that token selected.</p>
              </div>
            </div>
          )}

          {/* ─── Approvals tab ─── */}
          {activeTab === 'approvals' && (
            <ApprovalsManager walletAddress={wallets[0]?.address || ''} />
          )}
          {activeTab === 'route' && (
            <section className="rounded-xl border border-lattice-border bg-lattice-surface/40 p-4">
              <SwapRoutePanel />
            </section>
          )}
          {activeTab === 'ticker' && (
            <section className="rounded-xl border border-lattice-border bg-lattice-surface/40 p-4">
              <CoinGeckoTicker />
            </section>
          )}
          {activeTab === 'addressbook' && (
            <AddressBookPanel className="mt-1" />
          )}
          {activeTab === 'tools' && (
            <PipingProvider>
              <CryptoActionPanel />
            </PipingProvider>
          )}
        </>
      )}

      {/* Receive Modal — global modal triggered from any wallet card */}
      <AnimatePresence>
        {showReceive && receiveAddress && (
          <motion.div
            key="receive-modal-backdrop"
            className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowReceive(false)}
          >
            <motion.div
              className="bg-lattice-elevated border border-cyan-500/30 rounded-xl p-4 max-w-md w-full mx-4"
              onClick={(e) => e.stopPropagation()}
              initial={{ y: -12, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: -12, opacity: 0 }}
            >
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-bold text-cyan-300">Receive</h2>
                <button onClick={() => setShowReceive(false)} aria-label="Close receive panel" className="p-1 text-gray-400 hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <QRCodeReceive address={receiveAddress} symbol={selectedChainData?.symbol} />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Send Modal */}
      <AnimatePresence>
        {showSendModal && selectedChainData && (
          <motion.div
            key="send-modal-backdrop"
            className="fixed inset-0 bg-black/50 flex items-center justify-center z-50"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setShowSendModal(false)}
          >
            <motion.div
              key="send-modal-panel"
              className="bg-lattice-elevated border border-lattice-border rounded-lg p-6 w-full max-w-md space-y-4"
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.92 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold">Send {selectedChainData.symbol}</h2>
                <button onClick={() => setShowSendModal(false)} className="text-gray-400 hover:text-white" aria-label="Close"><X className="w-5 h-5" /></button>
              </div>
              <p data-testid="send-ledger-only" className="text-[11px] text-amber-300/90">
                This records the transfer in your Concord ledger and lowers the tracked balance.
                Broadcasting to a blockchain isn&apos;t supported yet: no wallet keys are connected.
              </p>
              <p className="text-sm text-gray-400">
                Available: <span className="font-mono tabular-nums">{showBalances ? `${selectedChainData.balance} ${selectedChainData.symbol}` : '••••'}</span>
              </p>
              <input
                type="text"
                placeholder="Recipient address or name"
                value={sendTo}
                onChange={e => setSendTo(e.target.value)}
                className="w-full px-3 py-2 bg-lattice-surface border border-lattice-border rounded text-sm"
              />
              <input
                type="number"
                placeholder="Amount"
                value={sendAmount}
                onChange={e => setSendAmount(e.target.value)}
                max={selectedChainData.balance}
                min={0}
                step="any"
                className="w-full px-3 py-2 bg-lattice-surface border border-lattice-border rounded text-sm"
              />
              <input
                type="text"
                placeholder="Description (optional)"
                value={sendDescription}
                onChange={e => setSendDescription(e.target.value)}
                className="w-full px-3 py-2 bg-lattice-surface border border-lattice-border rounded text-sm"
              />
              <div className="flex gap-3 justify-end">
                <button onClick={() => setShowSendModal(false)} className="px-4 py-2 rounded-lg text-sm text-gray-400 hover:text-white bg-lattice-surface">Cancel</button>
                <button
                  onClick={handleSend}
                  disabled={transacting || !sendTo || !sendAmount || parseFloat(sendAmount) <= 0 || parseFloat(sendAmount) > selectedChainData.balance}
                  className="px-4 py-2 rounded-lg text-sm bg-neon-blue text-white hover:bg-neon-blue/80 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                >
                  {transacting && <Loader2 className="w-4 h-4 animate-spin" />}
                  Record send
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Add Wallet Modal */}
      <AnimatePresence>
        {showAddWallet && (
          <motion.div
            key="add-wallet-backdrop"
            className="fixed inset-0 bg-black/50 flex items-center justify-center z-50"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setShowAddWallet(false)}
          >
            <motion.div
              key="add-wallet-panel"
              className="bg-lattice-elevated border border-lattice-border rounded-lg p-6 w-full max-w-md space-y-4"
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.92 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold">Add Wallet</h2>
                <button onClick={() => setShowAddWallet(false)} className="text-gray-400 hover:text-white" aria-label="Close"><X className="w-5 h-5" /></button>
              </div>
              <input
                type="text"
                placeholder="Wallet Name"
                value={walletName}
                onChange={e => setWalletName(e.target.value)}
                className="w-full px-3 py-2 bg-lattice-surface border border-lattice-border rounded text-sm"
              />
              <input
                type="text"
                placeholder="Wallet Address"
                value={walletAddress}
                onChange={e => setWalletAddress(e.target.value)}
                className="w-full px-3 py-2 bg-lattice-surface border border-lattice-border rounded text-sm"
              />
              <input
                type="text"
                placeholder="Chain ID (e.g., concord)"
                value={walletChainId}
                onChange={e => setWalletChainId(e.target.value)}
                className="w-full px-3 py-2 bg-lattice-surface border border-lattice-border rounded text-sm"
              />
              <div className="flex gap-3 justify-end">
                <button onClick={() => setShowAddWallet(false)} className="px-4 py-2 rounded-lg text-sm text-gray-400 hover:text-white bg-lattice-surface">Cancel</button>
                <button
                  onClick={handleAddWallet}
                  disabled={!walletName || !walletAddress}
                  className="px-4 py-2 rounded-lg text-sm bg-neon-green text-white hover:bg-neon-green/80 disabled:opacity-50"
                >
                  Add Wallet
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Add Chain Modal */}
      <AnimatePresence>
        {showAddChain && (
          <motion.div
            key="add-chain-backdrop"
            className="fixed inset-0 bg-black/50 flex items-center justify-center z-50"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setShowAddChain(false)}
          >
            <motion.div
              key="add-chain-panel"
              className="bg-lattice-elevated border border-lattice-border rounded-lg p-6 w-full max-w-md space-y-4"
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.92 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold">Add Chain</h2>
                <button onClick={() => setShowAddChain(false)} className="text-gray-400 hover:text-white" aria-label="Close"><X className="w-5 h-5" /></button>
              </div>
              <input
                type="text"
                placeholder="Chain Name (e.g., Concord Credits)"
                value={chainName}
                onChange={e => setChainName(e.target.value)}
                className="w-full px-3 py-2 bg-lattice-surface border border-lattice-border rounded text-sm"
              />
              <input
                type="text"
                placeholder="Symbol (e.g., CC)"
                value={chainSymbol}
                onChange={e => setChainSymbol(e.target.value)}
                className="w-full px-3 py-2 bg-lattice-surface border border-lattice-border rounded text-sm"
              />
              <div className="flex gap-3 justify-end">
                <button onClick={() => setShowAddChain(false)} className="px-4 py-2 rounded-lg text-sm text-gray-400 hover:text-white bg-lattice-surface">Cancel</button>
                <button
                  onClick={handleAddChain}
                  disabled={!chainName || !chainSymbol}
                  className="px-4 py-2 rounded-lg text-sm bg-neon-green text-white hover:bg-neon-green/80 disabled:opacity-50"
                >
                  Add Chain
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Backend Actions Panel */}
      <div className="panel p-4 space-y-4">
        <h3 className="font-semibold flex items-center gap-2 text-sm text-gray-300 uppercase tracking-wider">
          <BarChart3 className="w-4 h-4 text-neon-green" />
          Crypto Actions
        </h3>
        <div className="flex flex-wrap gap-2">
          {[
            { action: 'portfolioAnalysis', label: 'Analyze Portfolio' },
            { action: 'verifyTransaction', label: 'Verify Transaction' },
            { action: 'estimateGas', label: 'Estimate Gas Fees' },
            { action: 'detectPatterns', label: 'Detect Patterns' },
          ].map(({ action, label }) => (
            <button
              key={action}
              onClick={() => handleRunAction(action)}
              disabled={isRunningAction}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm bg-neon-green/10 text-neon-green border border-neon-green/30 hover:bg-neon-green/20 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {isRunningAction ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <TrendingUp className="w-3.5 h-3.5" />}
              {label}
            </button>
          ))}
        </div>
        {actionResult && (
          <div className="relative rounded-lg bg-lattice-deep border border-lattice-border p-4">
            <button
              onClick={() => setActionResult(null)}
              className="absolute top-2 right-2 text-gray-400 hover:text-white transition-colors"
              aria-label="Dismiss result"
            >
              <XCircle className="w-4 h-4" />
            </button>
            <p className="text-xs text-gray-400 uppercase tracking-wider mb-2">Result</p>
            {(() => {
              const r: ActionResultData = (actionResult?.result as ActionResultData) ?? actionResult;
              if (!r) return null;
              return (
                <div className="text-xs space-y-3 max-h-72 overflow-y-auto">
                  {/* Error */}
                  {actionResult?.error && (
                    <p className="text-red-400">{actionResult.error}</p>
                  )}
                  {r?.message && !r?.error && (
                    <p className="text-gray-300">{r.message}</p>
                  )}

                  {/* portfolioAnalysis */}
                  {r?.totalValue !== undefined && r?.allocations !== undefined && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <div className="p-2 bg-lattice-deep rounded text-center">
                          <p className="text-sm font-bold font-mono tabular-nums text-neon-green">${r.totalValue.toLocaleString()}</p>
                          <p className="text-[10px] text-gray-400">Total Value</p>
                        </div>
                        <div className="p-2 bg-lattice-deep rounded text-center">
                          <p className={`text-sm font-bold font-mono tabular-nums ${(r.totalUnrealizedPnl ?? 0) >= 0 ? 'text-neon-green' : 'text-red-400'}`}>
                            {r.totalUnrealizedPnl != null ? `${r.totalUnrealizedPnl >= 0 ? '+' : ''}$${r.totalUnrealizedPnl.toLocaleString()}` : '—'}
                          </p>
                          <p className="text-[10px] text-gray-400">Unrealized P&L</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-gray-400">Concentration:</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${r.concentrationRisk === 'low' ? 'bg-neon-green/20 text-neon-green' : r.concentrationRisk === 'moderate' ? 'bg-yellow-500/20 text-yellow-400' : r.concentrationRisk === 'high' ? 'bg-orange-500/20 text-orange-400' : 'bg-red-500/20 text-red-400'}`}>
                          {r.concentrationRisk}
                        </span>
                        <span className="ml-auto text-gray-400">HHI: {r.hhi}</span>
                      </div>
                      <div className="space-y-1">
                        {(r.allocations as Allocation[]).map((h: Allocation) => (
                          <div key={h.token} className="flex items-center gap-2">
                            <span className="text-gray-300 w-12 font-mono">{h.token}</span>
                            <div className="flex-1 bg-lattice-deep rounded-full h-1.5">
                              <div className="bg-neon-green h-1.5 rounded-full" style={{ width: `${h.weight}%` }} />
                            </div>
                            <span className="text-gray-400 w-10 text-right">{h.weight}%</span>
                          </div>
                        ))}
                      </div>
                      {(r.stablecoinExposure ?? 0) > 0 && (
                        <p className="text-[10px] text-gray-400">Stablecoin exposure: {r.stablecoinExposure}%</p>
                      )}
                    </div>
                  )}

                  {/* verifyTransaction */}
                  {r?.checks !== undefined && (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${r.valid ? 'bg-neon-green/20 text-neon-green' : 'bg-red-500/20 text-red-400'}`}>
                          {r.valid ? 'VALID' : 'INVALID'}
                        </span>
                        <span className="text-gray-400">{r.network}</span>
                        <span className="ml-auto text-gray-400">Gas: {r.maxGasCostEth} ETH</span>
                      </div>
                      {(r.warnings?.length ?? 0) > 0 && (
                        <div className="space-y-1">
                          {(r.warnings as string[]).map((w: string, i: number) => (
                            <div key={i} className="flex items-center gap-1.5 text-yellow-400 bg-yellow-500/10 px-2 py-1 rounded">
                              <span className="text-[10px]">{w}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="space-y-1">
                        {(r.checks as TransactionCheck[]).map((c: TransactionCheck) => (
                          <div key={c.field} className="flex items-center justify-between text-[10px]">
                            <span className="text-gray-400 font-mono">{c.field}</span>
                            <span className={c.valid ? 'text-neon-green' : 'text-red-400'}>{c.valid ? 'OK' : 'FAIL'}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* estimateGas */}
                  {r?.recommendations !== undefined && r?.gasLimit !== undefined && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <div className="p-2 bg-lattice-deep rounded text-center">
                          <p className="font-bold text-neon-green">{r.gasLimit.toLocaleString()}</p>
                          <p className="text-[10px] text-gray-400">Gas Limit</p>
                        </div>
                        <div className="p-2 bg-lattice-deep rounded text-center">
                          <p className={`font-bold ${r.networkCongestion === 'low' ? 'text-neon-green' : r.networkCongestion === 'moderate' ? 'text-yellow-400' : 'text-red-400'}`}>{r.networkCongestion ?? 'N/A'}</p>
                          <p className="text-[10px] text-gray-400">Congestion</p>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                        {(['slow', 'standard', 'fast'] as const).map(speed => (
                          <div key={speed} className="p-2 bg-lattice-deep rounded text-center space-y-0.5">
                            <p className="text-[10px] text-gray-400 capitalize">{speed}</p>
                            <p className="font-bold text-neon-green text-sm">{(r.recommendations as Record<string, GasRecommendation>)[speed].maxFeeGwei} Gwei</p>
                            <p className="text-[10px] text-gray-400">+{(r.recommendations as Record<string, GasRecommendation>)[speed].priorityFeeGwei} tip</p>
                            <p className="text-[10px] text-gray-400">{(r.recommendations as Record<string, GasRecommendation>)[speed].waitBlocks} blocks</p>
                          </div>
                        ))}
                      </div>
                      {r.baseFeeStats && (
                        <p className="text-[10px] text-gray-400">Avg base fee: {r.baseFeeStats.avg} Gwei · {r.blocksAnalyzed ?? 0} blocks</p>
                      )}
                    </div>
                  )}

                  {/* detectPatterns */}
                  {r?.patterns !== undefined && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                        <div className="p-2 bg-lattice-deep rounded text-center">
                          <p className="font-bold text-red-400">{r.riskSummary?.high ?? 0}</p>
                          <p className="text-[10px] text-gray-400">High Risk</p>
                        </div>
                        <div className="p-2 bg-lattice-deep rounded text-center">
                          <p className="font-bold text-yellow-400">{r.riskSummary?.moderate ?? 0}</p>
                          <p className="text-[10px] text-gray-400">Moderate</p>
                        </div>
                        <div className="p-2 bg-lattice-deep rounded text-center">
                          <p className="font-bold text-neon-green">{r.riskSummary?.informational ?? 0}</p>
                          <p className="text-[10px] text-gray-400">Info</p>
                        </div>
                      </div>
                      <p className="text-gray-400">Scanned {r.totalTransactions} transactions</p>
                      {r.patterns.length === 0 && (
                        <p className="text-neon-green text-[11px]">No suspicious patterns detected.</p>
                      )}
                      <div className="space-y-1">
                        {(r.patterns as DetectedPattern[]).map((p: DetectedPattern, i: number) => (
                          <div key={i} className="p-2 bg-lattice-deep rounded space-y-0.5">
                            <div className="flex items-center justify-between">
                              <span className="text-gray-200 font-mono text-[10px]">{p.type.replace(/_/g, ' ')}</span>
                              <span className={`px-1.5 py-0.5 rounded text-[9px] font-medium ${p.risk === 'high' ? 'bg-red-500/20 text-red-400' : p.risk === 'moderate' ? 'bg-yellow-500/20 text-yellow-400' : 'bg-gray-500/20 text-gray-400'}`}>
                                {p.risk}
                              </span>
                            </div>
                            {p.hops && <p className="text-[10px] text-gray-400">{p.hops} hops</p>}
                            {p.occurrences && <p className="text-[10px] text-gray-400">{p.occurrences} occurrences</p>}
                            {p.count && p.type === 'whale_movement' && <p className="text-[10px] text-gray-400">{p.count} whale txs · largest: {p.largest}</p>}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}
      </div>
      <section className="mt-6"><LensFeedButton domain="crypto" /></section>
      <CrossLensRecentsPanel lensId="crypto" sinceDays={7} limit={6} hideWhenEmpty className="mt-3" />
      <button
        type="button"
        onClick={openReceive}
        title="Receive (R)"
        className="fixed bottom-8 right-8 z-30 inline-flex items-center gap-2 rounded-full bg-teal-400 px-6 py-3.5 text-[15px] font-medium text-black shadow-[0_8px_32px_rgba(45,212,191,0.25)] transition-colors hover:bg-teal-300"
      >
        <ArrowDownLeft className="h-4 w-4" />
        Receive
      </button>
    </div>
    </LensShell>
  );
}
