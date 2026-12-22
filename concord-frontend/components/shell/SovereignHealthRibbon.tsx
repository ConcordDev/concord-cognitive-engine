'use client';

/**
 * SovereignHealthRibbon — the "metabolic status" strip pinned in the header.
 *
 * Honest by construction: every value is read straight from GET
 * /api/system/health. That payload is viewer-scoped — a non-operator gets
 * brains only, no uptime/heartbeat/substrate — so absent fields read as
 * "not reported to this account", never as a boot state. (The old ribbon
 * read the missing uptime as 0 and sat on "Starting" forever while the
 * brains were online.) Derivation lives in lib/conkay/health-badge and is
 * pinned by tests/conkay-queue-health-viewport.test.ts.
 */

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { shellPoll, shellRetry } from '@/lib/shell-poll';
import { deriveHealthBadge, type HealthPayload, type HealthTone } from '@/lib/conkay/health-badge';

const dot: Record<HealthTone, string> = {
  live: 'bg-emerald-400',
  warn: 'bg-amber-400',
  dim: 'bg-zinc-500',
};
const text: Record<HealthTone, string> = {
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

  const badge = deriveHealthBadge(data, isError);

  return (
    <button
      type="button"
      role="status"
      aria-label={`System health: ${badge.label}. Show details`}
      onClick={() => window.dispatchEvent(new Event('concord:system-status-open'))}
      className="hidden sm:flex h-8 items-center gap-1.5 rounded-md px-2 hover:bg-white/[0.04]"
      title={[badge.brainTitle, badge.hbTitle, badge.subTitle].join('\n')}
    >
      <span className="relative flex h-1.5 w-1.5">
        {badge.tone === 'live' && (
          <span className={`absolute inline-flex h-full w-full rounded-full opacity-60 animate-ping ${dot[badge.tone]}`} />
        )}
        <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${dot[badge.tone]}`} />
      </span>
      <span className={`hidden xl:inline text-[12px] ${text[badge.tone]}`}>{badge.label}</span>
      <span className="sr-only">{badge.brainLabel} · {badge.hbLabel} · {badge.subLabel}</span>
    </button>
  );
}

export default SovereignHealthRibbon;
