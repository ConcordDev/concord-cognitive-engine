'use client';

/**
 * SovereignHealthRibbon — the "metabolic status" strip pinned in the header.
 *
 * Honest by construction: every value is read straight from GET
 * /api/system/health (public). Nothing is fabricated — if the fetch fails
 * the chips go gray/"—", they never invent a green "all systems go".
 *
 * States per chip:
 *   green + pulse  — live / healthy
 *   amber          — degraded (partial brains, stale heartbeat)
 *   zinc           — unreachable / unknown
 *
 * The server sends uptime, heartbeat and substrate to operators only. For
 * everyone else those readings are WITHHELD, not zero: they are left out of
 * the verdict and the tooltip. Reading them as zero showed every visitor
 * "Starting" for as long as the server ran.
 */

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { shellPoll, shellRetry } from '@/lib/shell-poll';

interface HealthPayload {
  ok?: boolean;
  health?: {
    uptime?: number;
    brains?: {
      mode?: 'five_brain' | 'partial' | 'fallback';
      onlineCount?: number;
      brains?: Record<string, { enabled?: boolean; model?: string; provider?: string; avgResponseMs?: number }>;
    };
    heartbeat?: { tick?: number; lastTickAgoMs?: number | null; alive?: boolean };
    substrate?: { total?: number; compacted?: number };
  };
}

function fmtUptime(s?: number): string {
  if (!s || s < 0) return '—';
  if (s < 90) return `${Math.round(s)}s`;
  if (s < 5400) return `${Math.round(s / 60)}m`;
  if (s < 172800) return `${(s / 3600).toFixed(1)}h`;
  return `${Math.round(s / 86400)}d`;
}

type Tone = 'live' | 'warn' | 'dim';
const dot: Record<Tone, string> = {
  live: 'bg-emerald-400',
  warn: 'bg-amber-400',
  dim: 'bg-zinc-500',
};
const text: Record<Tone, string> = {
  live: 'text-emerald-300/90',
  warn: 'text-amber-300/90',
  dim: 'text-zinc-500',
};

export function SovereignHealthRibbon() {
  const { data, isError } = useQuery<HealthPayload>({
    queryKey: ['sovereign-health'],
    queryFn: () => api.get('/api/system/health').then((r) => r.data),
    refetchInterval: shellPoll(12_000, { authRequired: false }),
    staleTime: 12_000,
    retry: shellRetry,
    refetchOnWindowFocus: false,
  });

  const h = data?.health;
  const reachable = !isError && !!h;
  const detailed = !!h?.heartbeat;

  // Brain
  const mode = h?.brains?.mode;
  const online = h?.brains?.onlineCount ?? 0;
  const brainTone: Tone = !reachable ? 'dim' : mode === 'five_brain' ? 'live' : online > 0 ? 'warn' : 'dim';
  const consciousMs = h?.brains?.brains?.conscious?.avgResponseMs;
  const brainLabel = !reachable ? '—' : `${online} brain${online === 1 ? '' : 's'}`;
  const brainTitle = !reachable
    ? 'Brain status unavailable'
    : `${online}/5 cognitive brains online (${mode})` +
      (consciousMs ? ` · conscious avg ${(consciousMs / 1000).toFixed(1)}s` : '');

  // Heartbeat — the governorTick loop only starts ~50s after boot, so a
  // fresh process legitimately has no tick yet: that's "warming", not "stalled".
  const hb = h?.heartbeat;
  const hbAlive = !!hb?.alive;
  const warming = (h?.uptime ?? 0) < 90;
  const hbTone: Tone = !reachable ? 'dim' : hbAlive ? 'live' : warming ? 'dim' : 'warn';
  const hbLabel = !reachable ? '—' : hbAlive ? `tick ${hb?.tick ?? 0}` : warming ? 'warming' : 'stalled';
  const hbTitle = !reachable
    ? 'Heartbeat status unavailable'
    : hbAlive
      ? `governorTick alive — tick ${hb?.tick ?? 0}, ${Math.round((hb?.lastTickAgoMs ?? 0) / 1000)}s ago`
      : warming
        ? 'Heartbeat loop starting (boot + ~50s)'
        : `Heartbeat stale (last tick ${Math.round((hb?.lastTickAgoMs ?? 0) / 1000)}s ago)`;

  // Substrate
  const sub = h?.substrate;
  const subTone: Tone = !reachable ? 'dim' : 'live';
  const subLabel = !reachable ? '—' : `${sub?.total ?? 0} DTU`;
  const subTitle = !reachable
    ? 'Substrate status unavailable'
    : `${sub?.total ?? 0} DTUs in the substrate · ${sub?.compacted ?? 0} consolidated into MEGA/HYPER · up ${fmtUptime(h?.uptime)}`;

  // One indicator, worst-of-three tone. The full readout is in the tooltip —
  // the header used to carry three always-on chips for this.
  const tones: Tone[] = detailed ? [brainTone, hbTone, subTone] : [brainTone];
  const overall: Tone = !reachable ? 'dim' : tones.includes('warn') ? 'warn' : tones.every((x) => x === 'live') ? 'live' : 'dim';
  // Name the actual state — "Starting" only while the heartbeat is genuinely
  // warming up; a box with no brains online says so instead of looking idle.
  const overallLabel = !reachable
    ? 'Status unknown'
    : !detailed
      ? brainTone === 'live'
        ? 'Online'
        : online > 0
          ? 'Partly online'
          : h?.brains
            ? 'AI offline'
            : 'Status unknown'
    : overall === 'live'
      ? 'All systems live'
      : overall === 'warn'
        ? 'Degraded'
        : online === 0
          ? 'Brains offline'
          : warming
            ? 'Starting'
            : 'Partial';

  return (
    <button
      type="button"
      role="status"
      aria-label={`System health: ${overallLabel}. Show details`}
      onClick={() => window.dispatchEvent(new Event('concord:system-status-open'))}
      className="hidden sm:flex h-8 items-center gap-1.5 rounded-md px-2 hover:bg-white/[0.04]"
      title={(detailed ? [brainTitle, hbTitle, subTitle] : [brainLabel === '—' ? brainTitle : `${online} of 5 AI models online`]).join('\n')}
    >
      <span className="relative flex h-1.5 w-1.5">
        {overall === 'live' && (
          <span className={`absolute inline-flex h-full w-full rounded-full opacity-60 animate-ping ${dot[overall]}`} />
        )}
        <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${dot[overall]}`} />
      </span>
      <span className={`hidden xl:inline text-[12px] ${text[overall]}`}>{overallLabel}</span>
      <span className="sr-only">{(detailed ? [brainLabel, hbLabel, subLabel] : [brainLabel]).join(' · ')}</span>
    </button>
  );
}

export default SovereignHealthRibbon;
