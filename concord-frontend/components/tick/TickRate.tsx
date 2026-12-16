'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, Loader2, Zap, Clock } from 'lucide-react';
import { api, lensRun } from '@/lib/api/client';
import { SaveAsDtuButton } from '@/components/dtu/SaveAsDtuButton';

// TK-F1: this view used to read ticks / tickDurationMs / uptimeSec /
// heartbeatsOk straight off /api/perf/metrics — fields that endpoint
// never carried (it returns memory/uptime/dtus/cache/graph), so every
// tile read "—" under a "live" label while the stream ran. The tiles
// now read the substrate's real sources, the same ones MonitorPanel
// uses: the governor's tick counter from /api/heartbeat/history,
// uptime from /api/perf/metrics, the latest governor duration from
// the tick stream macro, and module health from heartbeatList.
interface PerfMetrics { uptime?: number; }
interface HeartbeatHistory { currentTick?: number; }

export function TickRate() {
  const [tick, setTick] = useState(0);
  useEffect(() => { const id = setInterval(() => setTick((t) => t + 1), 15000); return () => clearInterval(id); }, []);
  useEffect(() => { void tick; }, [tick]);

  const perf = useQuery({
    queryKey: ['tick-rate-perf'],
    queryFn: async () => {
      const r = await api.get('/api/perf/metrics');
      return (r.data || {}) as PerfMetrics;
    },
    refetchInterval: 15000,
  });
  const hb = useQuery({
    queryKey: ['tick-rate-heartbeat-history'],
    queryFn: async () => {
      const r = await api.get('/api/heartbeat/history');
      return (r.data || {}) as HeartbeatHistory;
    },
    refetchInterval: 15000,
  });
  const stream = useQuery({
    queryKey: ['tick-rate-stream'],
    queryFn: async () => {
      const r = await lensRun('tick', 'stream', { windowMs: 900000 });
      const result = r.data?.result as {
        samples?: Array<{ tickDurationMs?: number; rateHz?: number }>;
        latestTickDurationMs?: number | null;
      } | undefined;
      const samples = result?.samples || [];
      const last = samples.length > 0 ? samples[samples.length - 1] : null;
      // TK-F1 remainder: recorded samples carry a client-supplied
      // duration (default 0), so the latest sample alone left TICK
      // MS at "—". The stream macro now surfaces the latest real
      // duration (recorded positive sample, else the heartbeat
      // registry's pooled block timings); fall back to the last
      // positive sample duration for older payloads.
      const lastPositive = [...samples].reverse().find((s) => (s.tickDurationMs ?? 0) > 0);
      const latestTickDurationMs = result?.latestTickDurationMs != null
        ? result.latestTickDurationMs
        : lastPositive?.tickDurationMs ?? null;
      return last ? { ...last, latestTickDurationMs } : { latestTickDurationMs };
    },
    refetchInterval: 15000,
  });
  const modules = useQuery({
    queryKey: ['tick-rate-modules'],
    queryFn: async () => {
      const r = await lensRun('tick', 'heartbeatList', {});
      const result = r.data?.result as { modules?: Array<{ status?: string }> } | undefined;
      return result?.modules || [];
    },
    refetchInterval: 15000,
  });

  const totalTicks = typeof hb.data?.currentTick === 'number' ? hb.data.currentTick : null;
  const uptimeSec = typeof perf.data?.uptime === 'number' ? perf.data.uptime : null;
  const uptimeHrs = uptimeSec ? (uptimeSec / 3600).toFixed(1) : '—';
  const tickRate = totalTicks != null && uptimeSec
    ? (totalTicks / uptimeSec).toFixed(3)
    : stream.data?.rateHz != null ? stream.data.rateHz.toFixed(3) : '—';
  const tickMs = stream.data?.latestTickDurationMs != null ? stream.data.latestTickDurationMs : null;
  const moduleRows = modules.data || [];
  const erroring = moduleRows.filter((mod) => mod.status === 'erroring').length;
  const heartbeatsOk = moduleRows.length > 0 && erroring === 0;
  const feedError = perf.isError && hb.isError;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-cyan-500/15 pb-3">
        <div className="flex items-center gap-2"><Activity className="h-5 w-5 text-emerald-400" /><h2 className="text-sm font-semibold text-white">Heartbeat tick rate</h2><span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-zinc-400">heartbeat history · perf metrics · live</span></div>
        {totalTicks != null && <SaveAsDtuButton compact apiSource="concord-tick" title={`Tick rate — ${tickRate} ticks/sec · ${totalTicks.toLocaleString()} total`} content={`Ticks: ${totalTicks}\nTick duration: ${tickMs ?? '—'} ms\nUptime: ${uptimeHrs}h\nTicks/sec: ${tickRate}\nHeartbeats: ${heartbeatsOk ? 'OK' : erroring > 0 ? `${erroring} erroring` : '—'}`} extraTags={['tick', 'heartbeat', 'concord']} rawData={{ ticks: totalTicks, tickDurationMs: tickMs, uptimeSec, heartbeatsOk }} />}
      </header>
      {feedError && <div className="rounded border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-red-300">Tick metrics feed unreachable.</div>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"><div className="text-[10px] uppercase tracking-wider text-zinc-400">Total ticks</div><div className="mt-0.5 font-mono text-lg text-emerald-300">{totalTicks?.toLocaleString() ?? '—'}</div></div>
        <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"><div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-zinc-400"><Clock className="h-2.5 w-2.5" />Tick ms</div><div className="mt-0.5 font-mono text-lg text-emerald-300">{tickMs ?? '—'}</div></div>
        <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"><div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-zinc-400"><Zap className="h-2.5 w-2.5" />Rate (Hz)</div><div className="mt-0.5 font-mono text-lg text-emerald-300">{tickRate}</div></div>
        <div className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"><div className="text-[10px] uppercase tracking-wider text-zinc-400">Heartbeats</div><div className={`mt-0.5 font-mono text-lg ${erroring > 0 ? 'text-red-300' : 'text-emerald-300'}`}>{moduleRows.length === 0 ? '—' : heartbeatsOk ? '✓' : `${erroring} erroring`}</div></div>
      </div>
      {(perf.isPending && hb.isPending) && <div className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" /> Polling…</div>}
    </div>
  );
}
