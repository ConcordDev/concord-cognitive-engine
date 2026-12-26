import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { buildBenchPanel, validateRecipe, assembleDesign, PART_SLOTS }
  from "../../server/lib/concordia-gunsmithing-bench.js";
const part = (slot, extra = {}) => ({ partId: "p-" + slot, slot,
  caliberId: "cal-1", actionId: "act-1", condition: 1, ...extra });
const full = Object.fromEntries(["Receiver","Barrel","ChamberCaliber",
  "Action","Magazine"].map((s) => [s, part(s)]));
describe("SY-G11 gunsmithing bench", () => {
  it("slot list matches GunsmithingContracts.cs enum", () => {
    const cs = read("apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/GameplayCore/Gunsmithing/GunsmithingContracts.cs");
    for (const s of PART_SLOTS) assert.match(cs, new RegExp(s));
  });
  it("empty catalog is honest empty panel", () => {
    const p = buildBenchPanel({});
    assert.equal(p.empty, true); assert.match(p.emptyReason, /honest-empty/);
  });
  it("recipe validation: required slots, caliber/action, condition", () => {
    assert.equal(validateRecipe(full).ok, true);
    const noBarrel = { ...full }; delete noBarrel.Barrel;
    assert.match(validateRecipe(noBarrel).errors.join(), /missing-required-slot:Barrel/);
    assert.match(validateRecipe({ ...full,
      Magazine: part("Magazine", { caliberId: "cal-2" }) }).errors.join(),
      /caliber-mismatch/);
    assert.match(validateRecipe({ ...full,
      Action: part("Action", { condition: 0 }) }).errors.join(), /unusable/);
  });
  it("assembly sums present contributions, absent stats null, licence gated", () => {
    const sel = { ...full,
      Barrel: part("Barrel", { contribution: { damage: 12 } }),
      Receiver: part("Receiver", { contribution: { damage: 8,
        magazineCapacity: 6, reloadTime: 2 } }) };
    const r = assembleDesign(sel, { designId: "g1", licence: "creator-owned" });
    assert.equal(r.ok, true); assert.equal(r.design.stats.damage, 20);
    assert.equal(r.design.stats.accuracy, null);
    assert.match(r.design.label, /non-physics/);
    assert.match(assembleDesign(sel, { designId: "g1" }).reason, /licence/);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CreativeGunsmithingBench, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.creative\.gunsmithingBench': false/);
  });
});
