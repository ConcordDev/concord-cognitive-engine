import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { regionalRoadGraph, roadPath, unreachablePairs }
  from "../../server/lib/concordia-regional-roads.js";
const RES = "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/World";
const ruins = JSON.parse(read(`${RES}/sovereign-ruins/settlements.json`));
const fantasy = JSON.parse(read(`${RES}/fantasy/settlements.json`));
describe("WF-W24 regional roads (a)", () => {
  it("edges only from declared neighbourRoads; Dijkstra path cost = edge sum", () => {
    for (const doc of [ruins, fantasy]) {
      const g = regionalRoadGraph(doc.settlements);
      const declared = doc.settlements.reduce(
        (n, s) => n + s.neighbourRoads.length, 0);
      assert.equal(g.counts.declaredEdges, declared, doc.land);
      assert.equal(g.counts.unknownTargets, 0, doc.land);
      const ids = doc.settlements.map((s) => s.countryId);
      const p = roadPath(g, ids[0], ids[ids.length - 1],
        { speedUnitsPerHour: 10 });
      if (p.ok) {
        let sum = 0;
        for (let i = 0; i + 1 < p.path.length; i++) {
          const e = g.edges.find((x) =>
            (x.from === p.path[i] && x.to === p.path[i + 1])
            || (x.to === p.path[i] && x.from === p.path[i + 1]));
          assert.ok(e, `${p.path[i]}->${p.path[i + 1]} declared`);
          sum += e.distanceUnits;
        }
        assert.ok(Math.abs(sum - p.distanceUnits) < 1e-9);
        assert.match(p.travelEstimate.basis, /estimate/);
      } else assert.match(p.reason, /unreachable|no declared/);
      // unreachable list consistent with roadPath verdicts
      for (const [a, b] of unreachablePairs(g))
        assert.equal(roadPath(g, a, b).ok, false);
    }
  });
  it("TEST isolated settlement: unreachable named, no road invented", () => {
    const g = regionalRoadGraph([
      { countryId: "TEST_a", capital: { name: "A", x: 0, z: 0 },
        neighbourRoads: [{ to: "TEST_b", source: "disputed_border" }] },
      { countryId: "TEST_b", capital: { name: "B", x: 3, z: 4 },
        neighbourRoads: [] },
      { countryId: "TEST_c", capital: { name: "C", x: 9, z: 9 },
        neighbourRoads: [] }]);
    assert.deepEqual(g.asymmetric, [{ from: "TEST_a", to: "TEST_b" }]);
    assert.equal(roadPath(g, "TEST_a", "TEST_b").distanceUnits, 5);
    assert.equal(roadPath(g, "TEST_a", "TEST_c").ok, false);
    assert.equal(roadPath(g, "TEST_a", "TEST_b").travelEstimate, null);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ WorldRegionalRoads, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.world\.regionalRoads': false/);
  });
});
