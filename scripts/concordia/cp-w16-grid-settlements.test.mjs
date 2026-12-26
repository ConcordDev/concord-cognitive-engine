import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { gridSettlements, GRID_LAND }
  from "../../server/lib/concordia-grid-settlements.js";
const W = "apps/concordia-living-world/unity-client/Assets/Concordia/" +
  "Resources/Concordia/World/cyber/settlements.json";
describe("CP-W16 The Grid: 7", () => {
  it("cyber is The Grid; real CP-01 specs reconcile to 7", () => {
    const meta = JSON.parse(read("content/world/cyber/meta.json"));
    assert.equal(meta.world_name, "The Grid");
    assert.equal(GRID_LAND, "cyber");
    const file = JSON.parse(read(W));
    const npcs = JSON.parse(read("content/world/cyber/npcs.json"));
    const out = gridSettlements(file.settlements, npcs);
    assert.equal(file.count, 7);
    assert.equal(out.counts.settlements, 7);
    assert.equal(out.counts.countReconciles, true);
    assert.equal(out.ok, true);
    for (const s of out.settlements) {
      assert.ok(s.capital && s.gate, s.countryId);
      for (const svc of s.services)
        assert.ok(["trade", "lore"].includes(svc));
    }
    assert.match(out.editorDep, /AR-06.*proof-blocked-editor/);
  });
  it("short spec list names the gap; none invented", () => {
    const file = JSON.parse(read(W));
    const out = gridSettlements(file.settlements.slice(0, 3), []);
    assert.equal(out.counts.countReconciles, false);
    assert.match(out.missing[0], /expected 7.*carries 3/);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentGridSettlements, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.gridSettlements': false/);
  });
});
