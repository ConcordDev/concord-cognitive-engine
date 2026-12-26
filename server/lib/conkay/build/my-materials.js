// server/lib/conkay/build/my-materials.js
//
// A person's own materials, saved once and used by any of their builds: a
// blend they mixed, a filament they measured, stock from a supplier's
// datasheet. Each value carries where it came from ("stated by the person",
// a datasheet, a lab sheet), exactly as a material defined inside one design
// must (compileCustomMaterial), and is checked by those same rules every time
// it is saved or read. A saved material never replaces a library material:
// an id the library already carries is refused, so "steel-a36" always means
// the library's A36. Rows live in conkay_saved_materials (migration 555).

import { compileCustomMaterial } from "../compiler/design-ir.js";
import { canonicalMaterial } from "../compiler/soften-ir.js";
import { MATERIAL_CATEGORIES } from "./planner.js";

export const MAX_SAVED_MATERIALS = 200;
const TEXT_KEYS = ["label", "category", "source", "note", "description"];
const VALUE_KEYS = ["density", "youngsModulus", "yield", "ultimate", "allowableStress", "poisson", "specificHeat", "conductivity", "costPerKg", "solidus", "meltingPoint"];

const has = (db) => { try { return !!db?.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='conkay_saved_materials'").get(); } catch { return false; } };
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

/** Only the keys a material can carry, values kept as the person wrote them (text clipped). */
function cleanSpec(spec) {
  const out = {};
  for (const k of TEXT_KEYS) if (spec[k] != null && String(spec[k]).trim()) out[k] = String(spec[k]).slice(0, k === "source" ? 400 : 200);
  for (const k of VALUE_KEYS) {
    const v = spec[k];
    if (v == null || v === "") continue;
    out[k] = typeof v === "object" && !Array.isArray(v)
      ? { value: String(v.value ?? "").slice(0, 80), ...(v.source ? { source: String(v.source).slice(0, 400) } : {}) }
      : String(v).slice(0, 80);
  }
  return out;
}

/** The checks a saved material passes: a free id, a known category, sourced values. */
export function checkSavedMaterial(id, spec) {
  const mid = String(id || "").trim();
  if (!mid) return { ok: false, errors: ["give the material an id (letters, digits, dots, dashes or underscores)"] };
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) return { ok: false, errors: ["give its values and where they came from"] };
  if (canonicalMaterial(mid)) return { ok: false, errors: [`"${mid}" is already a library material; save yours under its own name`] };
  const unknown = Object.keys(spec).filter((k) => !TEXT_KEYS.includes(k) && !VALUE_KEYS.includes(k));
  if (unknown.length) return { ok: false, errors: unknown.map((k) => `${k}: not a material property ConKay uses (${VALUE_KEYS.join(", ")})`) };
  const clean = cleanSpec(spec);
  const errors = [];
  if (!clean.category) errors.push(`category: say what kind of material it is (${[...MATERIAL_CATEGORIES].join(", ")}), so its scatter is known when a build is checked for uncertainty`);
  else if (!MATERIAL_CATEGORIES.has(clean.category.toLowerCase())) errors.push(`category: "${clean.category}" is not one ConKay knows (${[...MATERIAL_CATEGORIES].join(", ")})`);
  else clean.category = clean.category.toLowerCase();
  const compiled = compileCustomMaterial(mid, clean);
  if (compiled.errors?.length) errors.push(...compiled.errors);
  if (errors.length) return { ok: false, errors };
  return { ok: true, id: mid, spec: clean, material: compiled.material };
}

const view = (id, spec, row) => {
  const r = compileCustomMaterial(id, spec);
  const m = r.material || {};
  return {
    id, label: m.label || spec.label || id, category: spec.category || null,
    values: Object.fromEntries(Object.entries({ densityKgM3: m.densityKgM3, youngsModulusPa: m.youngsModulusPa, yieldPa: m.yieldPa, ultimatePa: m.ultimatePa,
      allowableStressPa: m.allowableStressPa, poisson: m.poisson, specificHeatJkgK: m.specificHeatJkgK, conductivityWmK: m.conductivityWmK,
      costPerKgUsd: m.costPerKgUsd, solidusC: m.solidusC }).filter(([, v]) => v != null)),
    sources: m.sources || {}, spec,
    // a row saved under older rules that no longer passes is shown with why, and builds skip it
    usable: !r.errors?.length, ...(r.errors?.length ? { problems: r.errors } : {}),
    ...(row ? { createdAt: row.created_at, updatedAt: row.updated_at } : {}),
  };
};

export function saveMaterial(db, { userId, id, spec }) {
  if (!userId) return { ok: false, error: "sign in to save materials" };
  if (!has(db)) return { ok: false, error: "saved materials are not set up on this server yet" };
  const checked = checkSavedMaterial(id, spec);
  if (!checked.ok) return { ok: false, error: "not saved", errors: checked.errors };
  const exists = db.prepare("SELECT 1 FROM conkay_saved_materials WHERE user_id = ? AND material_id = ?").get(String(userId), checked.id);
  if (!exists) {
    const n = db.prepare("SELECT COUNT(*) AS n FROM conkay_saved_materials WHERE user_id = ?").get(String(userId)).n;
    if (n >= MAX_SAVED_MATERIALS) return { ok: false, error: `you have ${MAX_SAVED_MATERIALS} saved materials; delete one first` };
  }
  db.prepare(`INSERT INTO conkay_saved_materials (user_id, material_id, spec_json) VALUES (?, ?, ?)
    ON CONFLICT(user_id, material_id) DO UPDATE SET spec_json = excluded.spec_json, updated_at = unixepoch()`)
    .run(String(userId), checked.id, JSON.stringify(checked.spec));
  return { ok: true, replaced: !!exists, material: view(checked.id, checked.spec, null) };
}

export function listMaterials(db, userId) {
  if (!has(db) || !userId) return [];
  return db.prepare("SELECT material_id, spec_json, created_at, updated_at FROM conkay_saved_materials WHERE user_id = ? ORDER BY material_id")
    .all(String(userId)).map((row) => view(row.material_id, parse(row.spec_json) || {}, row));
}

export function deleteMaterial(db, { userId, id }) {
  if (!has(db) || !userId) return { ok: false, error: "sign in to manage saved materials" };
  const r = db.prepare("DELETE FROM conkay_saved_materials WHERE user_id = ? AND material_id = ?").run(String(userId), String(id || ""));
  return r.changes ? { ok: true, deleted: String(id) } : { ok: false, error: "no saved material with that id" };
}

/** id → spec for every saved material that still passes, ready to drop into a design's materials. */
export function savedMaterialSpecs(db, userId) {
  const out = {};
  for (const m of listMaterials(db, userId)) if (m.usable) out[m.id] = m.spec;
  return out;
}
