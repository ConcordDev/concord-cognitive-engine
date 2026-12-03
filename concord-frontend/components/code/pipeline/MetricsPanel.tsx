'use client';

/**
 * CC-UI-09: the metrics panel, rendering computeMetrics() output (server lib: metrics.js, CC-MET-01).
 * A null from the server renders as "—" with its reason, never as 0. Device minutes are shown as
 * time on the member's device, with no price: Concord does not pay for them.
 */

export interface Metrics {
  verified: number; fpv: number; reopenRate: number | null;
  throughputPer5h: { verified: number | null; fpv: number | null };
  lagMs: { median: number | null; p90: number | null; n: number };
  costPerVerified: { usd: number | null; unpricedTiers: string[]; reason: string | null };
  deviceMinutes: number;
}

const dash = '—';
export function fmtDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return dash;
  const m = Math.round(ms / 60000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
export function fmtCost(c: Metrics['costPerVerified']): { text: string; note?: string } {
  if (c.usd !== null) return { text: `$${c.usd.toFixed(4)}` };
  if (c.reason === 'unpriced_tiers') return { text: dash, note: `No price set for ${c.unpricedTiers.join(', ')}.` };
  if (c.reason === 'no_verified_fixes') return { text: dash, note: 'No verified fixes yet.' };
  return { text: dash };
}

export function MetricsPanel({ metrics }: { metrics: Metrics | null }) {
  if (!metrics) return <p className="p-2 text-[12px] pf-faint" data-testid="pf-metrics-none">Metrics are not connected.</p>;
  const cost = fmtCost(metrics.costPerVerified);
  const rows: [string, string, string?][] = [
    ['Verified fixes', String(metrics.verified)],
    ['Fixed, not verified', String(metrics.fpv)],
    ['Reopen rate', metrics.reopenRate === null ? dash : `${(metrics.reopenRate * 100).toFixed(1)}%`],
    ['Per 5 hours (verified / fixed)', `${metrics.throughputPer5h.verified ?? dash} / ${metrics.throughputPer5h.fpv ?? dash}`],
    ['Fixed → verified (median / p90)', `${fmtDuration(metrics.lagMs.median)} / ${fmtDuration(metrics.lagMs.p90)}`, metrics.lagMs.n ? `${metrics.lagMs.n} fixes` : undefined],
    ['Model cost per verified fix', cost.text, cost.note],
    ['Time on your device', `${metrics.deviceMinutes} min`, 'Not billed by Concord'],
  ];
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 p-2 text-[12px]" data-testid="pf-metrics">
      {rows.map(([k, v, note]) => (
        <div key={k} className="contents">
          <dt className="pf-faint">{k}</dt>
          <dd className="text-right tabular-nums" data-testid={`pf-metric-${k}`}>{v}{note && <span className="block text-[10px] pf-faint">{note}</span>}</dd>
        </div>
      ))}
    </dl>
  );
}
