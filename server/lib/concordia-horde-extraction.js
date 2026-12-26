
// AD-A30 horde / extraction runs. Pure server run state: caller
// supplies duration + extraction zone (no canon run length/zone in
// tree; none invented). Wave clears count ONLY as server events —
// a client claim is refused by name. Extraction validates derived
// distance to the zone centre and the deadline; late or outside
// is refused with the measured distance. Rewards never move here:
// a successful extract returns a Sparks INTENT classified through
// CI-01 currencyForProvenance, settleable only via the existing
// CI-15 awardRewardSparks path (flag-gated); Concord Coin
// provenance is refused record-only, ccMoved always 0, amount is
// caller-supplied tuning-pending. Behind cf.play.hordeExtraction.
import { currencyForProvenance } from "./currency-map.js";
const finite = (v) => Number.isFinite(v);
export function createRun({ durationMs, extractionZone,
    nowMs = 0 } = {}) {
  if (!finite(durationMs) || durationMs <= 0)
    {return { ok: false, reason: "duration-required",
      note: "no canon run duration in tree; caller supplies it" };}
  const z = extractionZone;
  if (!z || !finite(z.x) || !finite(z.z) ||
      !finite(z.radiusM) || z.radiusM <= 0)
    {return { ok: false, reason: "extraction-zone-required" };}
  if (!finite(nowMs)) return { ok: false, reason: "invalid-clock" };
  return { ok: true, run: { status: "active", startedAtMs: nowMs,
    deadlineMs: nowMs + durationMs, durationMs,
    extractionZone: { x: z.x, z: z.z, radiusM: z.radiusM },
    wavesCleared: 0 } };
}
export function tickRun(run, nowMs) {
  if (!run || run.status !== "active")
    {return { ok: false, reason: "run-not-active",
      status: run?.status ?? null };}
  if (!finite(nowMs)) return { ok: false, reason: "invalid-clock" };
  if (nowMs > run.deadlineMs) run.status = "failed-timeout";
  return { ok: true, status: run.status,
    remainingMs: Math.max(0, run.deadlineMs - nowMs) };
}
export function recordWaveClear(run, { serverEvent = false } = {}) {
  if (!run || run.status !== "active")
    {return { ok: false, reason: "run-not-active" };}
  if (serverEvent !== true)
    {return { ok: false, reason: "client-claim-refused",
      note: "wave clears are server events only" };}
  run.wavesCleared++;
  return { ok: true, wavesCleared: run.wavesCleared };
}
export function extractRun(run, { position, nowMs,
    rewardOrigin = "gameplay", rewardSparks = null } = {}) {
  if (!run || run.status !== "active")
    {return { ok: false, reason: "run-not-active",
      status: run?.status ?? null };}
  if (!position || !finite(position.x) || !finite(position.z) ||
      !finite(nowMs))
    {return { ok: false, reason: "invalid-position-or-clock" };}
  if (nowMs > run.deadlineMs) {
    run.status = "failed-timeout";
    return { ok: false, reason: "deadline-passed",
      status: run.status, deadlineMs: run.deadlineMs };
  }
  const distanceM = Math.hypot(position.x - run.extractionZone.x,
    position.z - run.extractionZone.z);
  if (distanceM > run.extractionZone.radiusM)
    {return { ok: false, reason: "outside-extraction-zone",
      distanceM, radiusM: run.extractionZone.radiusM };}
  const currency = currencyForProvenance(rewardOrigin);
  if (currency !== "sparks")
    {return { ok: false, reason: currency
        ? "concord-coin-territory-record-only-money-off"
        : "unknown-provenance-never-guessed",
      currency, ccMoved: 0, status: run.status };}
  run.status = "extracted";
  return { ok: true, status: run.status, distanceM,
    wavesCleared: run.wavesCleared,
    rewardIntent: { currency: "sparks", origin: rewardOrigin,
      amountSparks: Number.isInteger(rewardSparks) && rewardSparks > 0
        ? rewardSparks : null,
      amountBasis: "caller-supplied, tuning-pending; null = no amount authored",
      settleVia: "CI-15 awardRewardSparks (flag-gated) only",
      sparksMoved: 0, ccMoved: 0 } };
}
