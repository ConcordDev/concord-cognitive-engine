import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { buildDeskPanel, validateSpellRecipe, assembleSpell, COMPONENT_SLOTS }
  from "../../server/lib/concordia-spellcrafting-desk.js";
import { normalizeSpell } from "../../server/lib/concordia-spellcasting.js";
const comp = (slot, extra = {}) => ({ componentId: "c-" + slot, slot,
  condition: 1, compatibilityTags: ["arcane"], ...extra });
const full = { Source: comp("Source"), Form: comp("Form"),
  Delivery: comp("Delivery") };
describe("SY-G12 spellcrafting desk", () => {
  it("slots match SpellcraftingContracts.cs; empty is honest", () => {
    const cs = read("apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/GameplayCore/Spellcrafting/SpellcraftingContracts.cs");
    for (const s of COMPONENT_SLOTS) assert.match(cs, new RegExp(s));
    assert.match(buildDeskPanel({}).emptyReason, /honest-empty/);
  });
  it("validation: required, condition, compatibility", () => {
    assert.equal(validateSpellRecipe(full).ok, true);
    assert.match(validateSpellRecipe({ Source: comp("Source") })
      .errors.join(), /missing-required-slot:Form/);
    assert.match(validateSpellRecipe({ ...full,
      Form: comp("Form", { compatibilityTags: ["blood"] }) }).errors.join(),
      /incompatible-component:Form/);
  });
  it("assembly: effect sums present only; no cost row = not castable", () => {
    const sel = { ...full, Source: comp("Source",
      { contribution: { potency: 10 } }) };
    const r = assembleSpell(sel, { designId: "sp1", licence: "creator-owned" });
    assert.equal(r.ok, true); assert.equal(r.design.effect.potency, 10);
    assert.equal(r.design.effect.area, null);
    assert.equal(r.design.castRow, null);
    assert.equal(r.design.costTuningPending, true);
    const withCost = assembleSpell(sel, { designId: "sp1",
      licence: "creator-owned",
      costRow: { resource_bar: "mana", bar_cost: 18 } });
    assert.equal(normalizeSpell(withCost.design.castRow).cost, 18);
    assert.match(assembleSpell(sel, { designId: "sp1" }).reason, /licence/);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CreativeSpellcraftingDesk, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.creative\.spellcraftingDesk': false/);
  });
});
