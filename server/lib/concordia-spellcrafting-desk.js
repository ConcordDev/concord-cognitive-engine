
// SY-G12 spellcrafting desk. Shapes from GameplayCore/Spellcrafting/
// SpellcraftingContracts.cs: SpellComponentSlot enum, SpellComponentDto
// {componentId, slot, compatibilityTags, contribution, quality,
// condition}, SpellEffectContributionDto fields. No component catalog
// exists in tree data: empty = honest empty panel, named. Assembled
// spell = Creative design (CI-08 label + licence). Its cast cost is
// NOT derived here by invention: caller supplies a skills.json-shaped
// cost row {resource_bar, bar_cost} (SY-C37 shape) or cost stays null
// and SY-C37 normalizeSpell refuses it — a desk cannot mint free casts.
// Behind cf.creative.spellcraftingDesk (default OFF).
import { validateCreativeDesign, CREATIVE_LABEL }
  from "./concordia-creative-bridge.js";
export const COMPONENT_SLOTS = Object.freeze(["Source", "Focus",
  "Catalyst", "Form", "Delivery", "Cost", "Augment"]);
export const REQUIRED_SLOTS = Object.freeze(["Source", "Form", "Delivery"]);
export const EFFECT_FIELDS = Object.freeze(
  ["potency", "range", "area", "duration", "control", "recovery"]);
export function buildDeskPanel({ components = [] } = {}) {
  const bySlot = {};
  for (const slot of COMPONENT_SLOTS) bySlot[slot] = [];
  let unslotted = 0;
  for (const c of components) {
    if (c && COMPONENT_SLOTS.includes(c.slot) && c.componentId)
      {bySlot[c.slot].push(c);}
    else unslotted += 1;
  }
  return { bySlot, componentCount: components.length, unslotted,
    empty: components.length === 0,
    emptyReason: components.length === 0
      ? "no-component-catalog-in-tree-honest-empty" : null,
    label: CREATIVE_LABEL };
}
export function validateSpellRecipe(selection = {}) {
  const errors = [];
  for (const slot of REQUIRED_SLOTS)
    {if (!selection[slot]?.componentId)
      {errors.push("missing-required-slot:" + slot);}}
  for (const [slot, comp] of Object.entries(selection)) {
    if (!COMPONENT_SLOTS.includes(slot)) {
      errors.push("unknown-slot:" + slot); continue; }
    if (comp.slot && comp.slot !== slot)
      {errors.push("component-slot-mismatch:" + slot);}
    if (!(comp.condition > 0))
      {errors.push("component-unusable-condition:" + slot);}
  }
  // Compatibility: if components declare tags, the Source's tags are
  // the anchor every other tagged component must share at least one of.
  const anchor = selection.Source?.compatibilityTags ?? [];
  if (anchor.length) {for (const [slot, comp] of Object.entries(selection)) {
    if (slot === "Source") continue;
    const tags = comp?.compatibilityTags ?? [];
    if (tags.length && !tags.some((t) => anchor.includes(t)))
      {errors.push("incompatible-component:" + slot);}
  }}
  return { ok: errors.length === 0, errors };
}
export function assembleSpell(selection = {},
  { designId, licence, costRow = null } = {}) {
  const v = validateSpellRecipe(selection);
  if (!v.ok) return { ok: false, reason: v.errors[0], errors: v.errors };
  const effect = {};
  for (const field of EFFECT_FIELDS) {
    let sum = null;
    for (const comp of Object.values(selection)) {
      const c = comp?.contribution?.[field];
      if (Number.isFinite(c)) sum = (sum ?? 0) + c;
    }
    effect[field] = sum;
  }
  const design = { designId, kind: "spell", label: CREATIVE_LABEL,
    licence, effect,
    componentIds: Object.values(selection).map((c) => c.componentId),
    // SY-C37 castable row only when a real cost row is supplied.
    castRow: costRow && ["mana", "stamina"].includes(costRow.resource_bar)
      && Number.isFinite(costRow.bar_cost)
      ? { id: designId, resource_bar: costRow.resource_bar,
          bar_cost: costRow.bar_cost,
          delivery: selection.Delivery?.delivery ?? "direct" }
      : null,
    costTuningPending: !costRow };
  const cv = validateCreativeDesign(design);
  if (!cv.ok) return { ok: false, reason: cv.errors[0], errors: cv.errors };
  return { ok: true, design };
}
