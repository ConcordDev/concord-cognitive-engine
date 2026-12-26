
// AR-P02 weapon trails. Derivation math only; the rendered look is
// editor work (proof-blocked-editor) and depends on SY-C04 swing
// presentation (labelled, not assumed landed). Input samples are
// real weapon tip/base positions over a swing; the ribbon is the
// quad strip between consecutive samples with alpha fading by age.
// Degenerate input (one sample, zero-length segments, non-finite
// points) yields an honest empty/short trail, never NaN geometry.
// Reduced motion (ConcordiaSettings.ReducedMotion) disables the
// animated trail entirely — accessibility wins over flourish.
// Width/lifetime numbers are tuningPending proposals.
// Behind cf.combat.weaponTrails (default OFF).
export const TRAIL_TUNING = Object.freeze({
  lifetimeMs: 180, maxAlpha: 0.6, tuningPending: true });
const finite = (v) => v && [v.x, v.y, v.z].every(Number.isFinite);
export function deriveTrail(samples = [], { nowMs = 0,
  reducedMotion = false, tuning = TRAIL_TUNING } = {}) {
  if (reducedMotion)
    {return { ok: true, quads: [], suppressed: "reduced-motion",
      note: "ConcordiaSettings.ReducedMotion on: no animated trail" };}
  const live = samples.filter((s) => s && finite(s.tip) && finite(s.base)
    && Number.isFinite(s.atMs) && nowMs - s.atMs <= tuning.lifetimeMs
    && nowMs >= s.atMs);
  const quads = [];
  for (let i = 1; i < live.length; i++) {
    const a = live[i - 1], b = live[i];
    const segLen = Math.hypot(b.tip.x - a.tip.x, b.tip.y - a.tip.y,
      b.tip.z - a.tip.z);
    if (segLen <= 0) continue; // degenerate: dropped, not faked
    const ageFrac = (nowMs - b.atMs) / tuning.lifetimeMs;
    quads.push({ corners: [{ ...a.base }, { ...a.tip },
        { ...b.tip }, { ...b.base }],
      alpha: tuning.maxAlpha * Math.max(0, 1 - ageFrac) });
  }
  return { ok: true, quads, suppressed: null,
    empty: quads.length === 0,
    emptyReason: quads.length === 0
      ? "insufficient-live-samples-honest-empty" : null,
    syC04: "swing presentation dependency labelled",
    editorLook: "proof-blocked-editor" };
}
