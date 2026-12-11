'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bitcoin, Loader2, TrendingUp, TrendingDown } from 'lucide-react';
import { SaveAsDtuButton } from '@/components/dtu/SaveAsDtuButton';
import { DataAttribution } from '@/components/common/DataAttribution';
import { lensRun } from '@/lib/api/client';

interface Coin {
  id: string;
  symbol: string;
  name: string;
  image: string;
  current_price: number;
  market_cap: number;
  market_cap_rank: number;
  total_volume: number;
  price_change_percentage_24h: number;
  price_change_percentage_7d_in_currency?: number;
  circulating_supply: number;
  ath: number;
  ath_change_percentage: number;
}

const VS = [
  { id: 'usd', label: 'USD' },
  { id: 'eur', label: 'EUR' },
  { id: 'btc', label: 'BTC' },
  { id: 'eth', label: 'ETH' },
];

export function CoinGeckoTicker() {
  const [vs, setVs] = useState('usd');
  const [tick, setTick] = useState(0);
  useEffect(() => { const id = setInterval(() => setTick((t) => t + 1), 60000); return () => clearInterval(id); }, []);
  useEffect(() => { void tick; }, [tick]);

  const coins = useQuery({
    queryKey: ['coingecko-markets', vs],
    queryFn: async () => {
      // FIX-crypto-007: the ticker used to wait on the 120s axios default
      // with unbounded retries, so a cold/slow upstream held "Pulling live
      // ticker…" long past any walker's patience. Bound the wait: 15s covers
      // a cold feed-cache fill on the server (10s timeout) plus overhead; past that
      // the query fails honestly into the error state below, and the Retry
      // button re-runs it.
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15_000);
      try {
        const r = await lensRun<{ coins?: Coin[]; stale?: boolean; fetchedAt?: number }>({ domain: 'crypto', action: 'coingecko-markets', input: { vs, perPage: 30, changes: true }, signal: ctrl.signal });
        const out = r.data?.result;
        if (!r.data?.ok || !out) throw new Error(r.data?.error || 'coingecko unavailable');
        return { items: out.coins || [], stale: !!out.stale, fetchedAt: out.fetchedAt ?? null };
      } finally {
        clearTimeout(timer);
      }
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: 1,
  });

  const list = coins.data?.items || [];
  const meta = coins.data;
  const sym = vs === 'usd' ? '$' : vs === 'eur' ? '€' : vs === 'btc' ? '₿' : 'Ξ';
  const fmt = (n: number) => n >= 1 ? n.toLocaleString(undefined, { maximumFractionDigits: 2 }) : n.toLocaleString(undefined, { maximumSignificantDigits: 4 });

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-cyan-500/15 pb-3">
        <div className="flex items-center gap-2">
          <Bitcoin className="h-5 w-5 text-amber-400" />
          <h2 className="text-sm font-semibold text-white">Live crypto markets</h2>
          <span className="rounded bg-lattice-elevated px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-gray-400">CoinGecko · via Concord server · 60s poll · top 30 by mcap</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-md border border-lattice-border bg-lattice-surface p-0.5 text-[10px]">
            {VS.map((v) => (
              <button key={v.id} onClick={() => setVs(v.id)} className={`rounded px-2 py-0.5 font-mono uppercase ${vs === v.id ? 'bg-cyan-500/20 text-cyan-200' : 'text-gray-400 hover:text-gray-300'}`}>{v.label}</button>
            ))}
          </div>
          {list.length > 0 && (
            <SaveAsDtuButton
              defaultContentClass="dataset"
              compact
              apiSource="coingecko"
              apiUrl="https://www.coingecko.com/"
              title={`Crypto markets (${vs.toUpperCase()}) — ${list.length} coins`}
              content={list.slice(0, 20).map((c) => `#${c.market_cap_rank} ${c.symbol.toUpperCase()} ${c.name} · ${sym}${fmt(c.current_price)} · 24h ${c.price_change_percentage_24h?.toFixed(2)}% · mcap ${sym}${(c.market_cap / 1e9).toFixed(2)}B`).join('\n')}
              extraTags={['crypto', 'markets', 'coingecko', vs]}
              rawData={{ vs, coins: list }}
            />
          )}
        </div>
      </header>
      {coins.isError && <div className="rounded border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-red-300 flex items-center justify-between gap-3"><span>CoinGecko is unavailable right now — nothing is being shown in its place.</span><button type="button" onClick={() => coins.refetch()} className="shrink-0 px-2 py-1 text-[11px] rounded bg-cyan-500 text-black font-bold hover:bg-cyan-400">Retry</button></div>}
      {meta?.stale && <div className="rounded border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-300">Showing cached CoinGecko data{meta.fetchedAt ? ` from ${new Date(meta.fetchedAt).toLocaleString()}` : ''} — live source unavailable.</div>}
      {coins.isPending && <div className="flex items-center gap-2 text-xs text-gray-400"><Loader2 className="h-4 w-4 animate-spin" /> Pulling live ticker…</div>}
      <div className="space-y-1 max-h-[500px] overflow-y-auto">
        {list.map((c) => {
          const ch24 = c.price_change_percentage_24h ?? 0;
          const ch7 = c.price_change_percentage_7d_in_currency ?? 0;
          return (
            <a key={c.id} href={`https://www.coingecko.com/en/coins/${c.id}`} target="_blank" rel="noopener noreferrer" className="block rounded border border-lattice-border bg-lattice-surface p-2 hover:border-cyan-500/30">
              <div className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={c.image} alt={c.symbol} className="h-6 w-6" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono tabular-nums text-[10px] text-gray-400">#{c.market_cap_rank}</span>
                    <span className="font-mono text-sm font-semibold uppercase text-white">{c.symbol}</span>
                    <span className="line-clamp-1 text-[11px] text-gray-400">{c.name}</span>
                  </div>
                  <div className="font-mono tabular-nums text-[10px] text-gray-400">mcap {sym}{(c.market_cap / 1e9).toFixed(2)}B · vol {sym}{(c.total_volume / 1e9).toFixed(2)}B</div>
                </div>
                <div className="text-right">
                  <div className="font-mono tabular-nums text-sm text-cyan-300">{sym}{fmt(c.current_price)}</div>
                  <div className="flex items-center gap-1 font-mono tabular-nums text-[10px]">
                    {ch24 >= 0 ? <TrendingUp className="h-2.5 w-2.5 text-emerald-300" /> : <TrendingDown className="h-2.5 w-2.5 text-red-300" />}
                    <span className={ch24 >= 0 ? 'text-emerald-300' : 'text-red-300'}>{ch24 >= 0 ? '+' : ''}{ch24.toFixed(2)}%</span>
                    <span className={`text-[9px] ${ch7 >= 0 ? 'text-emerald-300/70' : 'text-red-300/70'}`}>(7d {ch7 >= 0 ? '+' : ''}{ch7.toFixed(1)}%)</span>
                  </div>
                </div>
              </div>
            </a>
          );
        })}
      </div>
      <DataAttribution provider="coingecko" />
    </div>
  );
}
