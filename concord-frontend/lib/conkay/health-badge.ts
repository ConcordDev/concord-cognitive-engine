/**
 * health-badge — state derivation for the SovereignHealthRibbon.
 *
 * GET /api/system/health is viewer-scoped: a non-operator gets
 * `{ status, brains }` only — no uptime, heartbeat or substrate. The old
 * ribbon read the missing uptime as 0, so `warming` was true forever and
 * the badge sat on "Starting" while the brains were online. Here, absent
 * fields are "not reported to this viewer", never a boot state: warming
 * requires a real uptime under 90s AND a heartbeat block with no tick yet.
 * Pure and pinned by tests/conkay-queue-health-viewport.test.ts.
 */

export interface HealthPayload {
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

export type HealthTone = 'live' | 'warn' | 'dim';

export interface HealthBadge {
  tone: HealthTone;
  /** Visible label: brains online and heartbeat age, as reported. */
  label: string;
  brainLabel: string;
  brainTitle: string;
  hbLabel: string;
  hbTitle: string;
  subLabel: string;
  subTitle: string;
}

/** Server rule: the 15s governor tick is alive within 3 missed intervals. */
export const HEARTBEAT_ALIVE_MS = 48_000;
/** The governor loop starts ~50s after boot; before that, no tick is warming. */
export const WARMING_UPTIME_S = 90;

function fmtUptime(s?: number): string {
  if (!s || s < 0) return '—';
  if (s < 90) return `${Math.round(s)}s`;
  if (s < 5400) return `${Math.round(s / 60)}m`;
  if (s < 172800) return `${(s / 3600).toFixed(1)}h`;
  return `${Math.round(s / 86400)}d`;
}

export function deriveHealthBadge(data: HealthPayload | undefined, isError: boolean): HealthBadge {
  const h = data?.health;
  // A payload with no brains block says nothing about the brains, so claim nothing.
  const reachable = !isError && !!h?.brains;
  if (!reachable || !h) {
    return {
      tone: 'dim', label: 'Status unknown',
      brainLabel: '—', brainTitle: 'Brain status unavailable',
      hbLabel: '—', hbTitle: 'Heartbeat status unavailable',
      subLabel: '—', subTitle: 'Substrate status unavailable',
    };
  }

  // Brains — always reported, every viewer.
  const mode = h.brains?.mode;
  const online = h.brains?.onlineCount ?? 0;
  const brainsFull = mode === 'five_brain';
  const consciousMs = h.brains?.brains?.conscious?.avgResponseMs;
  const brainLabel = `${online} brain${online === 1 ? '' : 's'}`;
  const brainTitle = `${online}/5 cognitive brains online (${mode ?? 'unknown'})` +
    (consciousMs ? ` · conscious avg ${(consciousMs / 1000).toFixed(1)}s` : '');

  // Heartbeat — operator-only in the payload. Absent is unreported, and an
  // unreported heartbeat neither warms nor degrades the badge.
  const hb = h.heartbeat;
  const hbReported = !!hb && typeof hb === 'object';
  const ageMs = hbReported && typeof hb.lastTickAgoMs === 'number' && Number.isFinite(hb.lastTickAgoMs)
    ? hb.lastTickAgoMs : null;
  // Age is the truth when present; the alive flag is the fallback.
  const hbAlive = ageMs != null ? ageMs < HEARTBEAT_ALIVE_MS : !!hb?.alive;
  const warming = hbReported && !hbAlive && ageMs == null
    && typeof h.uptime === 'number' && h.uptime < WARMING_UPTIME_S;
  const ageS = ageMs != null ? Math.round(ageMs / 1000) : null;
  const hbLabel = !hbReported ? 'heartbeat unreported'
    : hbAlive ? `tick ${ageS != null ? `${ageS}s ago` : (hb.tick ?? 0)}`
      : warming ? 'warming'
        : ageS != null ? `tick ${ageS}s ago` : 'stalled';
  const hbTitle = !hbReported
    ? 'Heartbeat is not reported to this account'
    : hbAlive
      ? `governorTick alive — tick ${hb.tick ?? 0}${ageS != null ? `, ${ageS}s ago` : ''}`
      : warming
        ? 'Heartbeat loop starting (boot + ~50s)'
        : `Heartbeat stale${ageS != null ? ` (last tick ${ageS}s ago)` : ''}`;

  // Substrate — also operator-only.
  const sub = h.substrate;
  const subReported = !!sub && typeof sub === 'object';
  const subLabel = subReported ? `${sub.total ?? 0} DTU` : 'substrate unreported';
  const subTitle = subReported
    ? `${sub.total ?? 0} DTUs in the substrate · ${sub.compacted ?? 0} consolidated into MEGA/HYPER · up ${fmtUptime(h.uptime)}`
    : 'Substrate counts are not reported to this account';

  const hbStale = hbReported && !hbAlive && !warming;
  const tone: HealthTone = online === 0 ? 'dim'
    : !brainsFull || hbStale ? 'warn'
      : warming ? 'dim'
        : 'live';

  // Name what is actually known: brains always, heartbeat age when reported.
  const hbPart = hbReported ? ` · ${hbLabel}` : '';
  const label = online === 0 ? `Brains offline${hbPart}`
    : warming ? `Starting · ${brainLabel} online`
      : hbStale ? `Degraded · ${brainLabel} online${hbPart}`
        : !brainsFull ? `${brainLabel} online${hbPart}`
          : `${brainLabel} online${hbPart}`;

  return { tone, label, brainLabel, brainTitle, hbLabel, hbTitle, subLabel, subTitle };
}
