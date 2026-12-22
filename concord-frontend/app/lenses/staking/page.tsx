'use client';

/**
 * /lenses/staking — CC staking products. Multiple risk-reward pools,
 * auto-compound, early-exit with penalty, earnings ledger, APR history,
 * liquid-staking receipt tokens, maturity reminders.
 * Currency: CC. Yield from the treasury share of marketplace fees.
 */
// Error handling: LensErrorBoundary (auto-mounted by LensShell) catches render/effect errors.
// Empty state: handled inline per panel.

import { useEffect, useState } from 'react';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensStatePersistence } from '@/lib/lens-state-persistence';
import { lensRun } from '@/lib/api/client';
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { Coins, Layers, TrendingUp, Globe2, Lock } from 'lucide-react';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { StakingMarkets } from '@/components/staking/StakingMarkets';
import { StakingPools, type Pool } from '@/components/staking/StakingPools';
import { RewardsEstimator } from '@/components/staking/RewardsEstimator';
import { AprHistoryChart } from '@/components/staking/AprHistoryChart';
import { StakePositions } from '@/components/staking/StakePositions';
import { EarningsLedger } from '@/components/staking/EarningsLedger';
import { ReceiptTokens } from '@/components/staking/ReceiptTokens';
import { MaturityReminders } from '@/components/staking/MaturityReminders';

type StakeView = 'stake' | 'positions' | 'earnings' | 'markets';

const VIEWS: { id: StakeView; label: string; keys: string; icon: typeof Coins }[] = [
  { id: 'stake', label: 'Stake', keys: '1', icon: Coins },
  { id: 'positions', label: 'Positions', keys: '2', icon: Layers },
  { id: 'earnings', label: 'Earnings', keys: '3', icon: TrendingUp },
  { id: 'markets', label: 'Markets', keys: '4', icon: Globe2 },
];

export default function StakingPage() {
  // FIX-staking-014: the stake form restores through the shared lens
  // UI-state store — it used to reset to the Core (Medium) pool and
  // blank defaults on every reload, losing the pool/amount/lock the
  // user had set up.
  const { restore, persist } = useLensStatePersistence('staking');
  const [initialUi] = useState(() => restore() ?? {});
  const [view, setViewState] = useState<StakeView>(
    (['stake', 'positions', 'earnings', 'markets'] as const).includes(initialUi.view as StakeView) ? (initialUi.view as StakeView) : 'stake',
  );
  const setView = (v: StakeView) => {
    setViewState(v);
    persist({ ...(restore() ?? {}), view: v });
  };
  useLensCommand(
    [
      {
        id: 'staking-help',
        keys: '?',
        description: 'Lens help',
        category: 'navigation',
        action: () => {
          /* surfaced via tooltip */
        },
      },
    ],
    { lensId: 'staking' },
  );

  const [poolId, setPoolIdState] = useState(typeof initialUi.poolId === 'string' ? initialUi.poolId : 'core');
  const [principalText, setPrincipalTextState] = useState(typeof initialUi.principalText === 'string' ? initialUi.principalText : '');
  const [monthsText, setMonthsTextState] = useState(typeof initialUi.monthsText === 'string' ? initialUi.monthsText : '6');
  const principalCc = Number(principalText);
  const months = Number(monthsText);
  const [autoCompound, setAutoCompoundState] = useState(initialUi.autoCompound === true);
  const [liquidReceipt, setLiquidReceiptState] = useState(initialUi.liquidReceipt === true);
  const persistForm = (patch: Record<string, unknown>) => persist({ ...(restore() ?? {}), ...patch });
  const setPoolId = (v: string) => { setPoolIdState(v); persistForm({ poolId: v }); };
  const setPrincipalText = (v: string) => { setPrincipalTextState(v); persistForm({ principalText: v }); };
  const setMonthsText = (v: string) => { setMonthsTextState(v); persistForm({ monthsText: v }); };
  const setAutoCompound = (v: boolean) => { setAutoCompoundState(v); persistForm({ autoCompound: v }); };
  const setLiquidReceipt = (v: boolean) => { setLiquidReceiptState(v); persistForm({ liquidReceipt: v }); };
  const [status, setStatus] = useState<string | null>(null);
  const [ccBalance, setCcBalance] = useState<number | null>(null);
  const [ccBalanceNote, setCcBalanceNote] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    fetch('/api/economy/balance', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('unavailable'))))
      .then((data: { balance?: number; concordCoins?: number }) => {
        if (!alive) return;
        const n = data.balance ?? data.concordCoins;
        if (typeof n === 'number' && Number.isFinite(n)) setCcBalance(n);
        else setCcBalanceNote('CC balance is unavailable.');
      })
      .catch(() => { if (alive) setCcBalanceNote('CC balance is unavailable.'); });
    return () => { alive = false; };
  }, []);
  const [refreshKey, setRefreshKey] = useState(0);

  const bumpRefresh = () => setRefreshKey((k) => k + 1);

  const stakeProblem = () => {
    if (!Number.isFinite(principalCc) || principalCc < 10 || principalCc > 1e9) return 'Principal must be a number from 10 to 1,000,000,000 CC.';
    if (!Number.isInteger(months) || months < 1 || months > 60) return 'Lock must be a whole number of months from 1 to 60.';
    return null;
  };

  const openStake = async () => {
    if (stakeProblem()) return;
    setStatus('Locking…');
    const r = await lensRun('staking', 'open_stake', {
      poolId,
      principalCc,
      months,
      autoCompound,
      liquidReceipt,
    });
    if (r.data?.ok) {
      const res = r.data.result as { receiptTokenId?: string | null } | null;
      setStatus(
        `Locked ${principalCc} CC for ${months}mo${
          res?.receiptTokenId ? ' — liquid receipt minted' : ''
        }.`,
      );
      bumpRefresh();
    } else {
      // Name the refusal: the server returns { ok:false, error } (e.g. insufficient_balance)
      // and only sometimes a message — never collapse a named reason into a generic line.
      const code = typeof r.data?.error === 'string' && r.data.error ? r.data.error.replace(/_/g, ' ') : null;
      setStatus(r.data?.message || (code ? `Failed: ${code}` : 'That stake was not opened.'));
    }
    window.setTimeout(() => setStatus(null), 5000);
  };

  return (
    <LensShell lensId="staking">

      <DepthBadge lensId="staking" size="sm" className="ml-2" />
      <NorthStarFrame
        lensId="staking"
        crumb="Staking"
        subtitle="Lock Concord Coin and earn yield from the treasury share of marketplace fees. APR is honestly variable, based on real marketplace activity. Currency: CC."
        tabs={VIEWS.map((v) => ({ id: v.id, label: v.label, icon: v.icon, keys: v.keys }))}
        activeTab={view}
        onTab={(id) => setView(id as StakeView)}
        tabsLabel="Staking views"
        cta={{ label: `Lock ${principalCc} CC`, icon: Lock, onClick: () => { setView('stake'); void openStake(); }, title: 'Open a stake with the current pool, amount and lock' }}
      >
        <div className="space-y-5">
          {status && (
            <div role="status" className="rounded-2xl border border-amber-700/50 bg-amber-950/50 px-4 py-2.5 text-sm text-amber-200">
              {status}
            </div>
          )}

          {view === 'stake' && (
            <div className="grid gap-5 xl:grid-cols-2">
              <section className="space-y-3 rounded-2xl border border-white/10 bg-[#111] p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="text-sm font-bold text-amber-300">New stake</h2>
                  <p className="text-sm font-medium text-amber-100" aria-live="polite">
                    {ccBalanceNote ?? (ccBalance == null ? 'Reading CC balance…' : `${ccBalance} CC available`)}
                  </p>
                </div>
                <StakingPools
                  selectedPoolId={poolId}
                  months={months}
                  onSelect={(p: Pool) => setPoolId(p.id)}
                />
                <div className="flex flex-wrap gap-2">
                  <div className="min-w-[120px] flex-1">
                    <label className="block text-xs text-zinc-400" htmlFor="stk-principal">Principal (CC)</label>
                    <input
                      id="stk-principal"
                      type="number"
                      min={10}
                      value={principalText}
                      placeholder="10"
                      onChange={(e) => setPrincipalText(e.target.value)}
                      className="min-h-[44px] w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
                    />
                  </div>
                  <div className="min-w-[120px] flex-1">
                    <label className="block text-xs text-zinc-400" htmlFor="stk-months">Lock (months)</label>
                    <input
                      id="stk-months"
                      type="number"
                      min={1}
                      max={60}
                      value={monthsText}
                      onChange={(e) => setMonthsText(e.target.value)}
                      className="min-h-[44px] w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-4 text-xs text-zinc-300">
                  <label className="flex min-h-[40px] items-center gap-2 py-2">
                    <input type="checkbox" checked={autoCompound} onChange={(e) => setAutoCompound(e.target.checked)} className="h-11 w-11 accent-amber-500" />
                    Auto-compound at maturity
                  </label>
                  <label className="flex min-h-[40px] items-center gap-2 py-2">
                    <input type="checkbox" checked={liquidReceipt} onChange={(e) => setLiquidReceipt(e.target.checked)} className="h-11 w-11 accent-cyan-500" />
                    Mint liquid-staking receipt
                  </label>
                </div>
                <button
                  type="button"
                  onClick={openStake}
                  className="min-h-[44px] w-full rounded-lg bg-amber-700 py-2 text-sm text-white hover:bg-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  Lock {principalText || '…'} CC
                </button>
                {stakeProblem() && <p role="alert" className="text-xs text-amber-200">{stakeProblem()}</p>}
              </section>

              <div className="space-y-5">
                <section className="space-y-2 rounded-2xl border border-white/10 bg-[#111] p-4">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-300">Estimated rewards</h2>
                  {stakeProblem() == null
                    ? <RewardsEstimator poolId={poolId} principalCc={principalCc} months={months} />
                    : <p className="text-xs text-zinc-400">Enter a principal of at least 10 CC and a lock of 1 to 60 months to estimate rewards.</p>}
                </section>
                <section className="space-y-2 rounded-2xl border border-white/10 bg-[#111] p-4">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-300">APR history — {poolId} pool</h2>
                  <AprHistoryChart poolId={poolId} months={months} />
                </section>
              </div>
            </div>
          )}

          {view === 'positions' && (
            <>
              <section className="space-y-2 rounded-2xl border border-white/10 bg-[#111] p-4">
                <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-300">Maturity reminders</h2>
                <MaturityReminders refreshKey={refreshKey} />
              </section>
              <section className="space-y-2">
                <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-300">Your positions</h2>
                <StakePositions refreshKey={refreshKey} onChange={bumpRefresh} />
              </section>
              <section className="space-y-2 rounded-2xl border border-cyan-900/40 bg-[#111] p-4">
                <h2 className="text-sm font-bold uppercase tracking-wider text-cyan-300">Liquid-staking receipts</h2>
                <ReceiptTokens refreshKey={refreshKey} onChange={bumpRefresh} />
              </section>
            </>
          )}

          {view === 'earnings' && (
            <section className="space-y-2 rounded-2xl border border-white/10 bg-[#111] p-4">
              <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-300">Earnings ledger</h2>
              <EarningsLedger refreshKey={refreshKey} />
            </section>
          )}

          {view === 'markets' && (
            <section className="rounded-2xl border border-white/10 bg-[#111] p-4">
              <StakingMarkets />
            </section>
          )}
        </div>
      </NorthStarFrame>
    </LensShell>
  );
}
