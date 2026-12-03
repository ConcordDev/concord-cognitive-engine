// CC-MET-01: Concord Code metrics, folded from ledger events.
//
// Input: events in the cc_ticket_events shape the ledger writes (CC-PL-02), each
//   { ticketId, kind, at: ms, data }
// where the kinds read here are
//   status  data.status ∈ OPEN | FIXED_PENDING_VERIFY | VERIFIED | REOPENED | NEEDS_HUMAN
//   usage   data.tier, data.tokensIn, data.tokensOut   (one model call)
//   receipt data.execution === "DEVICE_EXECUTED", data.durationMs   (one device run)
// Everything else is ignored.
//
// Outputs (all exact, from the events alone):
//   verified       tickets that reached VERIFIED at least once
//   fpv            tickets that reached FIXED_PENDING_VERIFY at least once
//   reopenRate     tickets with a REOPENED event / tickets that reached FPV or VERIFIED
//   throughputPer5h { verified, fpv } per 5 hours of observed span (first→last event)
//   lagMs          FPV→VERIFIED per ticket (last FPV before its first VERIFIED): median, p90, n
//   tokens         { byTier: { tier: { in, out } }, total }
//   costPerVerified { usd | null, unpricedTiers[] } tokens × the caller's price table
//   deviceMinutes  device-run minutes. Under Dutch's model these cost Concord $0
//                  (they ran on the member's device), so they are reported, never priced.
//
// No price is built in. The caller passes { tier: { inPerM, outPerM } } in USD per
// million tokens. A tier with tokens but no price makes costPerVerified.usd null and
// lists the tier, instead of guessing. Under BYO the member pays their provider.

const H5 = 5 * 60 * 60 * 1000;
const round = (n, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

function quantile(sorted, q) {
  if (!sorted.length) return null;
  const i = Math.ceil(q * sorted.length) - 1; // nearest-rank
  return sorted[Math.max(0, Math.min(sorted.length - 1, i))];
}

export function computeMetrics(events, { prices = {} } = {}) {
  const evs = [...(events || [])].filter((e) => e && e.ticketId && Number.isFinite(e.at)).sort((a, b) => a.at - b.at);
  const reachedFpv = new Set(), reachedVerified = new Set(), reopened = new Set();
  const lastFpvAt = new Map(), lag = new Map();
  const byTier = {};
  let deviceMs = 0;

  for (const e of evs) {
    const d = e.data || {};
    if (e.kind === "status") {
      if (d.status === "FIXED_PENDING_VERIFY") { reachedFpv.add(e.ticketId); lastFpvAt.set(e.ticketId, e.at); }
      else if (d.status === "VERIFIED") {
        reachedVerified.add(e.ticketId);
        if (!lag.has(e.ticketId) && lastFpvAt.has(e.ticketId)) lag.set(e.ticketId, e.at - lastFpvAt.get(e.ticketId));
      } else if (d.status === "REOPENED") reopened.add(e.ticketId);
    } else if (e.kind === "usage") {
      const t = String(d.tier || "unknown");
      byTier[t] ||= { in: 0, out: 0 };
      byTier[t].in += Math.max(0, Number(d.tokensIn) || 0);
      byTier[t].out += Math.max(0, Number(d.tokensOut) || 0);
    } else if (e.kind === "receipt" && d.execution === "DEVICE_EXECUTED") {
      deviceMs += Math.max(0, Number(d.durationMs) || 0);
    }
  }

  const touched = new Set([...reachedFpv, ...reachedVerified]);
  const spanMs = evs.length > 1 ? evs[evs.length - 1].at - evs[0].at : 0;
  const per5h = (n) => (spanMs > 0 ? round((n * H5) / spanMs, 3) : null);
  const lags = [...lag.values()].sort((a, b) => a - b);

  let usd = 0;
  const unpricedTiers = [];
  let total = 0;
  for (const [tier, t] of Object.entries(byTier)) {
    total += t.in + t.out;
    const p = prices[tier];
    if (!p || !Number.isFinite(p.inPerM) || !Number.isFinite(p.outPerM)) { if (t.in + t.out > 0) unpricedTiers.push(tier); continue; }
    usd += (t.in * p.inPerM + t.out * p.outPerM) / 1e6;
  }
  const verified = reachedVerified.size;

  return {
    verified,
    fpv: reachedFpv.size,
    reopenRate: touched.size ? round(reopened.size / touched.size) : null,
    throughputPer5h: { verified: per5h(verified), fpv: per5h(reachedFpv.size) },
    lagMs: { median: quantile(lags, 0.5), p90: quantile(lags, 0.9), n: lags.length },
    tokens: { byTier, total },
    costPerVerified: {
      usd: verified && !unpricedTiers.length ? round(usd / verified, 6) : null,
      unpricedTiers: unpricedTiers.sort(),
      reason: !verified ? "no_verified_fixes" : unpricedTiers.length ? "unpriced_tiers" : null,
    },
    deviceMinutes: round(deviceMs / 60000, 3),
    spanMs,
  };
}
