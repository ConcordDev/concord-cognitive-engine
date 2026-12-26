import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { streetGrid } from "../../server/lib/concordia-street-grid.js";
const RES = "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/World";
const ruins = JSON.parse(read(`${RES}/sovereign-ruins/settlements.json`));
const fantasy = JSON.parse(read(`${RES}/fantasy/settlements.json`));
describe("WF-W23 street-grid generator", () => {
  it("all 14 real settlements: connected grid inside territory, anchors snapped", () => {
    for (const spec of [...ruins.settlements, ...fantasy.settlements]) {
      const g = streetGrid(spec);
      assert.equal(g.ok, true, spec.countryId);
      assert.equal(g.connectivity.connected, true, spec.countryId);
      assert.ok(g.counts.nodes > 10, spec.countryId);
      for (const n of g.nodes)
        assert.ok(Math.hypot(n.x - spec.capital.x, n.z - spec.capital.z)
          <= spec.territoryRadius + 1e-9, spec.countryId);
      assert.equal(g.anchors.length, spec.npcAnchors.length);
      assert.ok(g.gateSnap.nodeId);
      assert.deepEqual(streetGrid(spec), g); // deterministic
    }
  });
  it("missing spec fields refused; spacing labelled estimate", () => {
    assert.equal(streetGrid({}).ok, false);
    assert.equal(streetGrid(ruins.settlements[0],
      { spacingUnits: 0 }).ok, false);
    assert.match(streetGrid(ruins.settlements[0]).spacingBasis,
      /tuning-pending/);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ WorldStreetGrid, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.world\.streetGrid': false/);
  });
});
