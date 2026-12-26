import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { regionalRoadsReport, roadComponents }
  from "../../server/lib/concordia-regional-roads-b.js";
import { regionalRoadGraph, unreachablePairs }
  from "../../server/lib/concordia-regional-roads.js";
const RES = "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/World";
const LANDS = ['concord-link-frontier', 'crime', 'cyber', 'fantasy', 'lattice-crucible', 'sere', 'sovereign-ruins', 'superhero', 'tunya'];
const docs = LANDS.map((l) =>
  JSON.parse(read(`${RES}/${l}/settlements.json`)));
describe("WF-W25 regional roads (b)", () => {
  it("all 9 lands: edges = declared only; connectivity honest vs B11", () => {
    const out = regionalRoadsReport(docs);
    assert.equal(out.counts.lands, 9);
    assert.equal(out.counts.settlements,
      docs.reduce((n, d) => n + d.settlements.length, 0));
    for (const doc of docs) {
      const row = out.perLand.find((l) => l.land === doc.land);
      const declared = doc.settlements.reduce(
        (n, s) => n + s.neighbourRoads.length, 0);
      // every declared road is an edge or a named unknown target
      assert.equal(row.declaredEdges + row.unknownTargets.length,
        declared, doc.land);
      assert.equal(row.components.flat().length,
        doc.settlements.length, doc.land);
      assert.equal(row.connected, row.componentCount <= 1);
      assert.equal(row.unreachableCount,
        unreachablePairs(regionalRoadGraph(doc.settlements)).length,
        doc.land);
      if (!row.connected) assert.ok(row.unreachableCount > 0, doc.land);
    }
    // B11 finding reproduced, not papered over: ruins disconnected.
    const ruins = out.perLand.find((l) => l.land === "sovereign-ruins");
    assert.equal(ruins.connected, false);
    assert.ok(out.counts.disconnectedLands.includes("sovereign-ruins"));
    assert.match(out.provenance, /no roads invented/);
    assert.deepEqual(regionalRoadsReport(docs), out);
  });
  it("TEST isolated node stays its own component; empty honest", () => {
    const g = regionalRoadGraph([
      { countryId: "TEST_a", capital: { name: "A", x: 0, z: 0 },
        neighbourRoads: [{ to: "TEST_b" }] },
      { countryId: "TEST_b", capital: { name: "B", x: 3, z: 4 },
        neighbourRoads: [] },
      { countryId: "TEST_c", capital: { name: "C", x: 9, z: 9 },
        neighbourRoads: [] }]);
    assert.deepEqual(roadComponents(g),
      [["TEST_a", "TEST_b"], ["TEST_c"]]);
    assert.deepEqual(regionalRoadsReport([]).counts,
      { lands: 0, settlements: 0, declaredEdges: 0,
        connectedLands: 0, disconnectedLands: [],
        unreachablePairs: 0 });
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ WorldRegionalRoadsB, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.world\.regionalRoadsB': false/);
  });
});
