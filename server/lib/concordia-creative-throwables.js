
// SY-04 explosives/throwables (Creative mode ONLY). Abstract game
// systems only — no real-world construction/usage content exists
// or is derived here; a throwable is a labelled Creative design
// record plus projectile/blast game math. CI-08 gate: the design
// must carry CREATIVE_LABEL ("non-physics Concordia design") and
// a licence, and must not claim an engineering verdict/physics
// verification (validateCreativeDesign reused, kind mapped to
// creative-item with the throwable subkind kept separate). Throw
// reuses the SY-C25 server projectile sim. Blast is a linear
// falloff derivation from CALLER radius/maxEffect (tuning-pending;
// no canon blast numbers in tree). Refusals: non-Creative mode,
// Court flower-law (SY-C18 courtRefusal), caller-asserted Hub
// safe zone. Gore is always off in the effect record.
// Behind cf.creative.throwables (default OFF).
import { CREATIVE_LABEL, validateCreativeDesign }
  from "./concordia-creative-bridge.js";
import { createProjectile, stepProjectile }
  from "./concordia-projectile.js";
import { courtRefusal } from "./concordia-court-refusal.js";
export const THROWABLE_SUBKINDS = Object.freeze(["throwable", "explosive"]);
export function validateThrowableDesign(design = {}) {
  const errors = [];
  if (!THROWABLE_SUBKINDS.includes(design.subkind))
    {errors.push("unknown-throwable-subkind");}
  const bridge = validateCreativeDesign({ ...design,
    kind: "creative-item" });
  errors.push(...bridge.errors);
  return { ok: errors.length === 0, errors, label: CREATIVE_LABEL,
    licence: design.licence ?? null, subkind: design.subkind ?? null };
}
export function throwGate({ design, mode, field = null,
    flowerLaw = null, inArena = false, inHubSafeZone = false } = {}) {
  const v = validateThrowableDesign(design ?? {});
  if (!v.ok) return { ok: false, reason: v.errors[0], errors: v.errors };
  if (mode !== "creative")
    {return { ok: false, reason: "creative-mode-only",
      note: "throwables exist only as Creative designs (SY-04)" };}
  const court = courtRefusal({ field, flowerLaw, inArena });
  if (court.refused) {return { ok: false, reason: court.reason,
    law: court.law };}
  if (inHubSafeZone)
    {return { ok: false, reason: "hub-safe-zone",
      note: "caller-asserted Hub safe zone; geometry not guessed here" };}
  return { ok: true, label: CREATIVE_LABEL, licence: v.licence,
    subkind: v.subkind, gore: false };
}
export function throwProjectile(gate, launch) {
  if (!gate?.ok) {return { ok: false,
    reason: gate?.reason ?? "gate-not-passed" };}
  const made = createProjectile(launch);
  return made.ok ? { ok: true, projectile: made.projectile,
    label: CREATIVE_LABEL, gore: false } : made;
}
export { stepProjectile };
export function blastEffect({ centre, radiusM, maxEffect,
    targets = [] } = {}) {
  if (!centre || !Number.isFinite(centre.x) ||
      !Number.isFinite(centre.z))
    {return { ok: false, reason: "invalid-centre" };}
  if (!Number.isFinite(radiusM) || radiusM <= 0 ||
      !Number.isFinite(maxEffect) || maxEffect < 0)
    {return { ok: false, reason: "radius-and-max-required",
      note: "no canon blast numbers in tree; caller supplies, tuning-pending" };}
  const effects = [];
  for (const t of targets ?? []) {
    if (!t?.id || !Number.isFinite(t.position?.x) ||
        !Number.isFinite(t.position?.z)) continue;
    const distanceM = Math.hypot(t.position.x - centre.x,
      t.position.z - centre.z);
    if (distanceM > radiusM) continue;
    effects.push({ targetId: t.id, distanceM,
      effect: maxEffect * (1 - distanceM / radiusM) });
  }
  effects.sort((a, b) => b.effect - a.effect);
  return { ok: true, effects, gore: false, label: CREATIVE_LABEL,
    derivation: "linear falloff maxEffect x (1 - distance/radiusM); caller numbers tuning-pending; abstract game effect only" };
}
