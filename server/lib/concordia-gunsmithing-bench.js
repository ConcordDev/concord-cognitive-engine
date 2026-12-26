
// SY-G11 gunsmithing bench (Creative mode). Panel + recipe validation
// over the real contract shapes in GameplayCore/Gunsmithing/
// GunsmithingContracts.cs: GunsmithingPartSlot enum, WeaponPartDto
// {partId, slot?, caliberId, actionId, compatibilityTags, quality,
// condition}, WeaponStatContributionDto fields. No part catalog
// exists in tree data, so an empty catalog is an honest empty panel
// (named), never a fabricated parts list. An assembled design is a
// Creative design: it must pass CI-08 label+licence validation, and
// SY-C36 re-validates before it can fire. Stats sum only
// contributions actually present on parts; a stat no part supplies
// stays null (tuning-pending), not zero-filled as if measured.
// Behind cf.creative.gunsmithingBench (default OFF).
import { validateCreativeDesign, CREATIVE_LABEL }
  from "./concordia-creative-bridge.js";
export const PART_SLOTS = Object.freeze(["Receiver", "Barrel",
  "ChamberCaliber", "Action", "Magazine", "Ammunition", "Optic",
  "Stock", "Grip", "MuzzleDevice", "Attachment"]);
export const REQUIRED_SLOTS = Object.freeze(
  ["Receiver", "Barrel", "ChamberCaliber", "Action", "Magazine"]);
export const STAT_FIELDS = Object.freeze(["damage", "muzzleVelocity",
  "penetration", "effectiveRange", "accuracy", "recoil", "handling",
  "heatPerShot", "noise", "reliability", "magazineCapacity",
  "rateOfFire", "reloadTime", "maintenance"]);
export function buildBenchPanel({ parts = [] } = {}) {
  const bySlot = {};
  for (const slot of PART_SLOTS) bySlot[slot] = [];
  let unslotted = 0;
  for (const p of parts) {
    if (p && PART_SLOTS.includes(p.slot) && p.partId) bySlot[p.slot].push(p);
    else unslotted += 1;
  }
  return { bySlot, partCount: parts.length, unslotted,
    empty: parts.length === 0,
    emptyReason: parts.length === 0
      ? "no-parts-catalog-in-tree-honest-empty" : null,
    label: CREATIVE_LABEL };
}
/** selection: {slot: part}. Validates a bench recipe. */
export function validateRecipe(selection = {}) {
  const errors = [];
  for (const slot of REQUIRED_SLOTS)
    {if (!selection[slot]?.partId) errors.push("missing-required-slot:" + slot);}
  for (const [slot, part] of Object.entries(selection)) {
    if (!PART_SLOTS.includes(slot)) { errors.push("unknown-slot:" + slot); continue; }
    if (part.slot && part.slot !== slot)
      {errors.push("part-slot-mismatch:" + slot);}
    if (!(part.condition > 0)) errors.push("part-unusable-condition:" + slot);
  }
  const calibers = new Set(Object.values(selection)
    .map((p) => p?.caliberId).filter(Boolean));
  if (calibers.size > 1) errors.push("caliber-mismatch:" + [...calibers].join(","));
  const actions = new Set(Object.values(selection)
    .map((p) => p?.actionId).filter(Boolean));
  if (actions.size > 1) errors.push("action-mismatch:" + [...actions].join(","));
  return { ok: errors.length === 0, errors };
}
export function assembleDesign(selection = {}, { designId, licence } = {}) {
  const v = validateRecipe(selection);
  if (!v.ok) return { ok: false, reason: v.errors[0], errors: v.errors };
  const stats = {};
  for (const field of STAT_FIELDS) {
    let sum = null;
    for (const part of Object.values(selection)) {
      const c = part?.contribution?.[field];
      if (Number.isFinite(c)) sum = (sum ?? 0) + c;
    }
    stats[field] = sum; // null = no part supplies it, tuning-pending
  }
  const design = { designId, kind: "firearm", label: CREATIVE_LABEL,
    licence, stats,
    partIds: Object.values(selection).map((p) => p.partId) };
  const cv = validateCreativeDesign(design);
  if (!cv.ok) return { ok: false, reason: cv.errors[0], errors: cv.errors };
  return { ok: true, design };
}
