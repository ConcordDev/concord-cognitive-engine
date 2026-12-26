import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { buildTooltip, validateAffix, formatAffix }
  from "../../server/lib/concordia-item-tooltip.js";
describe("SY-G04 tooltips + affixes", () => {
  it("affixes only from rolled row data (item-affixes shape), formatted exact", () => {
    assert.match(read("server/lib/item-affixes.js"), /rollAffixes/);
    const t = buildTooltip({ item_id: "iron_ore", item_name: "TEST Keen Blade",
      item_type: "weapon", quality: 80, weapon_class: "sword", handedness: "either",
      affixes: [
        { id: "keen", slot: "prefix", stat: "enchantmentBonus", element: null, value: 7, label: "Keen", tier: 2 },
        { id: "flaming", slot: "prefix", stat: "element", element: "fire", value: 9, label: "Flaming", tier: 2 },
        { id: "bogus", slot: "middle", stat: "x", value: 1, label: "Bogus" },
      ] });
    assert.equal(t.ok, true);
    assert.equal(t.affixes.length, 2);
    assert.deepEqual(t.droppedAffixes, [{ id: "bogus", reason: "unknown-affix-slot" }]);
    assert.ok(t.lines.includes("Keen: +7 enchantmentBonus"));
    assert.ok(t.lines.includes("Flaming: +9 fire element"));
    assert.equal(t.weight, 2.4); // real catalog iron_ore
  });
  it("missing affix data is null unknown, never [] or invented lines", () => {
    const t = buildTooltip({ item_id: "TEST-uncatalogued", quantity: 1 });
    assert.equal(t.affixes, null);
    assert.ok(t.missing.includes("affixes"));
    assert.ok(t.missing.includes("weight"));
    assert.equal(t.weight, null);
    assert.deepEqual(t.lines, ["TEST-uncatalogued"]);
    const rolled = buildTooltip({ item_id: "wood", item_name: "Wood", affixes: [] });
    assert.deepEqual(rolled.affixes, []); // rolled-none is a different claim
    assert.equal(validateAffix({ id: "x", slot: "prefix", stat: "s", value: NaN, label: "X" }).reason,
      "invalid-value");
    assert.match(read("server/lib/concordia-item-tooltip.js"), /SY-G02/);
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ GearTooltips, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.gear\.tooltips': false/);
  });
});
