import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { rollServerLoot, knownSpecies, seededRng }
  from "../../server/lib/concordia-loot-drops.js";
import { LOOT_TABLES } from "../../server/lib/ecosystem/loot-tables.js";
describe("SY-C35 loot drops (server only)", () => {
  it("seeded roll over real table: deterministic + auditable + in-range", () => {
    assert.ok(knownSpecies().includes("deer"));
    const args = { speciesId: "deer", seed: "TEST-seed", deathId: "hostile:TEST" };
    const a = rollServerLoot(args), b = rollServerLoot(args);
    assert.equal(a.ok, true);
    assert.deepEqual(a.drops, b.drops); // same seed+death re-rolls identical
    assert.deepEqual(a.audit.rolledBy, "server");
    const table = new Map(LOOT_TABLES.deer.map((e) => [e.item, e]));
    for (const d of a.drops) {
      const e = table.get(d.item_id);
      assert.ok(e, "drop not in real table: " + d.item_id);
      assert.ok(d.quantity >= e.qtyRange[0] && d.quantity <= e.qtyRange[1]);
      assert.equal(d.rarity, e.rarity);
    }
    // chance 1.0 entries always drop (deer raw-meat/hide):
    assert.ok(a.drops.some((d) => d.item_id === "raw-meat"));
    assert.ok(a.drops.some((d) => d.item_id === "hide"));
    const other = rollServerLoot({ ...args, deathId: "hostile:OTHER" });
    assert.equal(other.ok, true); // different death, own roll
    const rng = seededRng("TEST");
    const vals = [rng(), rng(), rng()];
    assert.ok(vals.every((v) => v >= 0 && v < 1));
  });
  it("client roll refused; unknown species tuning-pending, drops null", () => {
    assert.equal(rollServerLoot({ speciesId: "deer", seed: "s",
      deathId: "d", clientDrops: [{ item_id: "gold", quantity: 99 }] }).reason,
      "client-roll-refused");
    assert.equal(rollServerLoot({ speciesId: "deer", seed: "s",
      deathId: "d", rolledBy: "client" }).reason, "client-roll-refused");
    const unknown = rollServerLoot({ speciesId: "TEST-species",
      seed: "s", deathId: "d" });
    assert.deepEqual([unknown.ok, unknown.reason, unknown.drops,
      unknown.tuningPending], [false, "no-loot-table", null, true]);
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ LootDrops, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.loot\.drops': false/);
  });
});
