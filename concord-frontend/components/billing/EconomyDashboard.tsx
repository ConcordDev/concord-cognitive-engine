'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Coins, Loader2, TrendingUp, Wallet, Percent } from 'lucide-react';
import { api, apiHelpers } from '@/lib/api/client';
import { SaveAsDtuButton } from '@/components/dtu/SaveAsDtuButton';

interface Balance { balance?: number; currency?: string; pendingHold?: number; [k: string]: unknown }
interface EconomyStatus { status?: string; totalSupply?: number; circulatingSupply?: number; [k: string]: unknown }
interface FeeRates { TOKEN_PURCHASE?: number; TRANSFER?: number; WITHDRAWAL?: number; MARKETPLACE_PURCHASE?: number; EMERGENT_TRANSFER?: number; ROYALTY_PAYOUT?: number; musicDistribution?: number; artDistribution?: number; [k: string]: unknown }
interface AllocationStage { id?: string; treasury?: number; operating?: number; payroll?: number; enterAtReserveMonths?: number }
interface FeePolicy { version?: string; allocation?: { basis?: string; stages?: AllocationStage[] }; cashOut?: { rate?: number; feeCap?: number; minimum?: number; holdHours?: number } }
interface FeeSchedule { fees?: FeeRates; policy?: FeePolicy; policyVersion?: string; [k: string]: unknown }
interface EconCurrent { period?: string; gmv?: number; royaltiesPaid?: number; tokensMinted?: number; activeBuyers?: number; [k: string]: unknown }

export function EconomyDashboard() {
  const [tick, setTick] = useState(0);
  useEffect(() => { const id = setInterval(() => setTick((t) => t + 1), 10000); return () => clearInterval(id); }, []);
  useEffect(() => { void tick; }, [tick]);

  const balance = useQuery({
    queryKey: ['economy-balance'],
    queryFn: async () => (await api.get('/api/economy/balance')).data as Balance,
    refetchInterval: 10000,
  });
  const status = useQuery({
    queryKey: ['economy-status'],
    queryFn: async () => (await api.get('/api/economy/status')).data as EconomyStatus,
    refetchInterval: 30000,
  });
  const fees = useQuery({
    queryKey: ['economy-fees'],
    queryFn: async () => (await api.get('/api/economy/fees')).data as FeeSchedule,
    staleTime: 5 * 60 * 1000,
  });
  const current = useQuery({
    queryKey: ['economics-current'],
    queryFn: async () => (await apiHelpers.economics.current(24)).data as EconCurrent,
    refetchInterval: 30000,
  });

  const b = balance.data || {};
  const s = status.data || {};
  const f = fees.data || {};
  const feeRates: FeeRates = f.fees || {};
  const stages: AllocationStage[] = f.policy?.allocation?.stages || [];
  const bootstrap = stages[0] || {};
  const c = current.data || {};
  const fmtPct = (v?: number) => v != null ? `${(v * 100).toFixed(2)}%` : '—';

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between gap-3 border-b border-cyan-500/15 pb-3">
        <div className="flex items-center gap-2">
          <Coins className="h-5 w-5 text-cyan-400" />
          <h2 className="text-sm font-semibold text-white">Live economy</h2>
          <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-zinc-400">/api/economy + /api/economics · 10-30s poll</span>
        </div>
        {balance.data && (
          <SaveAsDtuButton
            compact
            apiSource="concord-economy"
            title={`Economy snapshot — ${new Date().toISOString().slice(0, 10)}`}
            content={`Wallet:\n  Balance: ${b.balance ?? '—'} ${b.currency || 'CC'}\n  Pending hold: ${b.pendingHold ?? '—'}\n\nEconomy:\n  Status: ${s.status || '—'}\n  Total supply: ${s.totalSupply ?? '—'}\n  Circulating: ${s.circulatingSupply ?? '—'}\n\nFees:\n  Marketplace purchase: ${fmtPct(feeRates.MARKETPLACE_PURCHASE)} flat total\n  Cash-out: ${fmtPct(feeRates.WITHDRAWAL)} capped $${f.policy?.cashOut?.feeCap ?? '—'}, $${f.policy?.cashOut?.minimum ?? '—'} minimum\n  Royalty payout: ${fmtPct(feeRates.ROYALTY_PAYOUT)}\n  Allocation (distributable fee profit only, bootstrap stage): treasury ${fmtPct(bootstrap.treasury)} / operating ${fmtPct(bootstrap.operating)} / payroll ${fmtPct(bootstrap.payroll)}\n\n24h Economics:\n  GMV: ${c.gmv ?? '—'}\n  Royalties paid: ${c.royaltiesPaid ?? '—'}\n  Tokens minted: ${c.tokensMinted ?? '—'}\n  Active buyers: ${c.activeBuyers ?? '—'}`}
            extraTags={['billing', 'economy', 'concord']}
            rawData={{ balance: b, status: s, fees: f, current: c }}
          />
        )}
      </header>
      {(balance.isError || status.isError) && <div className="rounded border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-red-300">Economy backend unreachable.</div>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Cell label="Balance" value={b.balance != null ? `${b.balance.toLocaleString()} ${b.currency || 'CC'}` : '—'} icon={Wallet} />
        {/* FIX-billing-015: the economy model tracks no per-wallet hold
            figure, so the cell names that absence instead of a bare dash;
            GMV / royalties now arrive from the ledger-backed endpoint and
            a real zero renders as 0, not a dash. */}
        <Cell label="Pending hold" value={b.pendingHold != null ? `${b.pendingHold.toLocaleString()}` : 'not tracked'} />
        <Cell label="24h GMV" value={c.gmv != null ? c.gmv.toLocaleString() : 'not tracked'} icon={TrendingUp} />
        <Cell label="Royalties paid" value={c.royaltiesPaid != null ? c.royaltiesPaid.toLocaleString() : 'not tracked'} />
      </div>
      <div className="rounded-md border border-zinc-800 bg-zinc-950/40 p-3">
        <div className="mb-2 flex items-center gap-1 text-xs font-semibold text-zinc-200"><Percent className="h-3.5 w-3.5 text-cyan-400" /> Fee schedule (constitutional invariant)</div>
        {fees.isError ? (
          <p className="text-xs text-red-300">Fee schedule unavailable — the fees request failed, so no rates are shown rather than blanks.</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Cell label="Marketplace purchase" value={fmtPct(feeRates.MARKETPLACE_PURCHASE)} />
              <Cell label="Cash-out (1% cap $25)" value={fmtPct(feeRates.WITHDRAWAL)} />
              <Cell label="Royalty payout" value={fmtPct(feeRates.ROYALTY_PAYOUT)} />
              <Cell label="Distribution (music/art)" value={fmtPct(feeRates.musicDistribution)} />
            </div>
            <div className="mb-1 mt-3 text-[10px] uppercase tracking-wider text-zinc-400">Allocation of distributable fee profit — bootstrap stage (staged by reserve)</div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Cell label="Treasury" value={fmtPct(bootstrap.treasury)} />
              <Cell label="Operating" value={fmtPct(bootstrap.operating)} />
              <Cell label="Payroll" value={fmtPct(bootstrap.payroll)} />
            </div>
          </>
        )}
        <p className="mt-2 text-[10px] text-zinc-400">Ruled parameters (policy registry{f.policyVersion ? ` ${f.policyVersion}` : ''}); allocation applies only to distributable fee profit, staged by reserve position.</p>
      </div>
      <div className="rounded-md border border-zinc-800 bg-zinc-950/40 p-3">
        <div className="mb-2 text-xs font-semibold text-zinc-200">Supply</div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Cell label="Status" value={s.status || '—'} />
          {/* FIX-billing-015: the coin has no capped total supply in the
              economy model (issued 1:1 against deposits), so the cell
              names that instead of dashing; circulating is served by the
              status endpoint in this vocabulary. */}
          <Cell label="Total supply" value={s.totalSupply != null ? s.totalSupply.toLocaleString() : 'uncapped · 1:1 backed'} />
          <Cell label="Circulating" value={s.circulatingSupply != null ? s.circulatingSupply.toLocaleString() : '—'} />
        </div>
      </div>
      {(balance.isPending || status.isPending) && <div className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" /> Polling…</div>}
    </div>
  );
}

function Cell({ label, value, icon: Icon }: { label: string; value: string; icon?: React.ComponentType<{ className?: string }> }) {
  return (
    <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5">
      <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-zinc-400">{Icon && <Icon className="h-3 w-3" />}{label}</div>
      <div className="mt-0.5 font-mono text-lg text-cyan-300">{value}</div>
    </div>
  );
}
