
// SY-G04 tooltips + affixes (pure derivation). Affixes are read ONLY
// from the item's own rolled data in the shape server/lib/item-affixes.js
// rollAffixes produces ({id,slot,stat,element,value,label,tier}); this
// module never rolls, invents, or re-derives affixes from rarity — a row
// carrying no affix data reports affixes:null (unknown), which is not
// the same claim as [] (rolled, none). Invalid affix entries are dropped
// and counted by name. Weight cites RESOURCE_CATALOG via SY-G01; absent
// fields land in missing[] instead of rendering invented lines.
// SY-G02 (editor gear presentation) labelled dep. Behind
// cf.gear.tooltips (default OFF).
import { catalogWeight } from "./concordia-inventory-model.js";
const AFFIX_SLOTS = new Set(["prefix", "suffix"]);
export function validateAffix(a) {
  if (!a || typeof a !== "object") return { ok: false, reason: "not-an-object" };
  if (typeof a.id !== "string" || a.id === "") return { ok: false, reason: "missing-id" };
  if (!AFFIX_SLOTS.has(a.slot)) return { ok: false, reason: "unknown-affix-slot" };
  if (typeof a.stat !== "string" || a.stat === "") return { ok: false, reason: "missing-stat" };
  if (!Number.isFinite(a.value)) return { ok: false, reason: "invalid-value" };
  if (typeof a.label !== "string" || a.label === "") return { ok: false, reason: "missing-label" };
  return { ok: true, affix: { id: a.id, slot: a.slot, stat: a.stat,
    element: a.element ?? null, value: a.value, label: a.label,
    tier: Number.isInteger(a.tier) ? a.tier : null } };
}
export function formatAffix(a) {
  const sign = a.value > 0 ? "+" : "";
  const elem = a.element ? " " + a.element : "";
  return `${a.label}: ${sign}${a.value}${elem} ${a.stat}`;
}
export function buildTooltip(row) {
  if (!row || typeof row.item_id !== "string" || row.item_id === "")
    {return { ok: false, reason: "missing-item-id" };}
  const missing = [];
  const title = row.item_name || row.item_id;
  if (!row.item_name) missing.push("item_name");
  const lines = [title];
  if (row.item_type) lines.push(row.item_type); else missing.push("item_type");
  if (Number.isFinite(row.quality)) lines.push("Quality " + row.quality);
  else missing.push("quality");
  if (row.weapon_class) {lines.push(row.weapon_class
    + (row.handedness ? " (" + row.handedness + "-handed)" : ""));}
  const weight = catalogWeight(row.item_id);
  if (weight !== null) lines.push("Weight " + weight);
  else missing.push("weight");
  let affixes = null; const droppedAffixes = [];
  if (Array.isArray(row.affixes)) {
    affixes = [];
    for (const a of row.affixes) {
      const v = validateAffix(a);
      if (v.ok) { affixes.push(v.affix); lines.push(formatAffix(v.affix)); }
      else droppedAffixes.push({ id: a?.id ?? null, reason: v.reason });
    }
  } else missing.push("affixes");
  return { ok: true, title, lines, affixes, droppedAffixes, weight, missing };
}
