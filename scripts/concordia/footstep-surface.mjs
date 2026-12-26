
// AU-P03 footsteps by surface. Honest asset state: the only real
// footstep audio in tree is one generic Kenney set
// (Resources/Concordia/Footsteps/footstep00..09.ogg). Per-surface
// sets (stone/wood/grass/...) do NOT exist — plans for named
// surfaces fall back to the generic set labelled
// missing-generic-fallback with a named gap; nothing claims the
// generic clicks are surface audio. Pitch offsets per surface and
// the reduced-motion damp factor are tuning-pending proposals.
// Base volume 0.4 and stride factor 0.62 cite Footsteps.cs.
// Accessibility: volumeScale clamps 0..1 (0 = mute), reduced
// motion dampens. Behind cf.audio.footsteps (default OFF): flag
// off returns null and Footsteps.cs legacy path runs exactly.
// Surface detection (raycast/material) is editor cross-lane; the
// caller passes "unknown" until then. Mirror of FootstepSurface.cs.
export const SURFACES = ["unknown", "stone", "wood", "grass", "dirt",
  "sand", "snow", "metal", "water"];
const PITCH_PROPOSAL = { unknown: 1, stone: 1.05, wood: 0.95, grass: 0.85,
  dirt: 0.9, sand: 0.8, snow: 0.75, metal: 1.2, water: 0.7 };
export const BASE_VOLUME = 0.4;      // Footsteps.cs PlayOneShot volume
export const STRIDE_FACTOR = 0.62;   // Footsteps.cs accum rate
export const REDUCED_MOTION_VOLUME_FACTOR = 0.6; // proposal
export function footstepPlan({ surface = "unknown", speedMps = 0,
  crouched = false, reducedMotion = false, volumeScale = 1,
  flagOn = false } = {}) {
  if (!flagOn) return null;
  if (!SURFACES.includes(surface))
    return { audible: false, clipSet: null, gap: "unknown-surface" };
  const speed = Number.isFinite(speedMps) ? Math.max(0, speedMps) : 0;
  const scale = Number.isFinite(volumeScale)
    ? Math.min(1, Math.max(0, volumeScale)) : 1;
  // Speed shaping proposal: quiet at walk, full by sprint (6 m/s).
  const speedFactor = Math.min(1, 0.5 + speed / 12);
  let volume = BASE_VOLUME * speedFactor * scale;
  if (crouched) volume *= 0.45; // proposal: crouch is quiet
  if (reducedMotion) volume *= REDUCED_MOTION_VOLUME_FACTOR;
  return {
    audible: speed >= 0.5 && volume > 0, // 0.5 m/s floor cites Footsteps.cs
    clipSet: "Concordia/Footsteps",
    surfaceAudio: surface === "unknown" ? "generic" : "missing-generic-fallback",
    gap: surface === "unknown" ? null
      : `MISSING: no ${surface} footstep set in tree (generic Kenney set only)`,
    volume, pitch: PITCH_PROPOSAL[surface],
    strideFactor: STRIDE_FACTOR, tuningPending: true,
  };
}
