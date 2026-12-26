
// SY-03 Tunya Golden Slice runtime re-verify (headless harness).
// Verifies what headless can verify: the canonical slice ids in
// GameplayCore/GoldenSlice/GoldenSliceRuntime.cs (settlement,
// region, forge, mine, ore, container, recipe, horse), that the
// tunya world data the slice stands on exists in content/world/
// tunya, and id-shape consistency (every id under tunya/). It does
// NOT claim runtime play proof: walking mine->forge->equipment in
// the editor is proof-blocked-editor, labelled on every report.
// Behind cf.core.tunyaSliceVerify (default OFF).
export const SLICE_IDS = Object.freeze({
  SettlementId: "settlement/tunya/sandrun_sanguire",
  RegionId: "tunya/region/sangree",
  ForgeBuildingId: "building/tunya/sandrun_sanguire/forge_quarter/workshop",
  MineBuildingId: "building/tunya/sandrun_sanguire/forge_quarter/ore_source",
  OreObjectId: "object/tunya/sandrun_sanguire/forge_quarter/iron_ore_vein",
  OreSourceId: "source/tunya/sandrun_sanguire/iron_ore_vein",
  OutputContainerId: "container/tunya/sandrun_sanguire/forge_output",
  RecipeId: "recipe/tunya/sandrun_sanguire/iron_ingot",
  HorseAvailabilityId: "vehicle-asset/tunya/pack-horse/available" });
export const TUNYA_DATA_FILES = Object.freeze(["npcs.json",
  "factions.json", "lore.json", "industries.json"]);
/** sourceText: GoldenSliceRuntime.cs; exists: (relPath)=>bool. */
export function verifySlice({ sourceText = "", exists = () => false } = {}) {
  const checks = [];
  for (const [name, id] of Object.entries(SLICE_IDS)) {
    const declared = sourceText.includes('"' + id + '"');
    checks.push({ check: "id-declared:" + name, ok: declared,
      detail: declared ? id : "id not found in GoldenSliceRuntime.cs" });
    checks.push({ check: "id-under-tunya:" + name,
      ok: id.includes("tunya/"), detail: id });
  }
  for (const f of TUNYA_DATA_FILES) {
    const rel = "content/world/tunya/" + f;
    checks.push({ check: "data-present:" + rel, ok: exists(rel),
      detail: exists(rel) ? rel : "missing-honest:" + rel });
  }
  checks.push({ check: "recipe-is-iron-ingot",
    ok: SLICE_IDS.RecipeId.endsWith("/iron_ingot"),
    detail: SLICE_IDS.RecipeId });
  const failed = checks.filter((c) => !c.ok);
  return { ok: failed.length === 0, checks, failed,
    passed: checks.length - failed.length, total: checks.length,
    runtimeProof: "proof-blocked-editor",
    note: "headless id/data verification only; no runtime play claim" };
}
