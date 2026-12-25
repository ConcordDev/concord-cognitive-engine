import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { deriveMetro, validateMetro }
  from "../../server/lib/concordia-hub-metro.js";
const layout = JSON.parse(read("content/world/concordia-hub/city-layout.json"));
describe("WF-W02 Hub metro from server layout", () => {
  it("derives 6 districts / 60 buildings / 3 pads from the real layout", () => {
    const metro = deriveMetro(layout);
    assert.deepEqual(metro.counts,
      { districts: 6, buildings: 60, landingPads: 3 });
    const byId = Object.fromEntries(metro.districts.map((d) => [d.id, d]));
    assert.equal(byId["concordia-hub:industrial"].buildingCount, 16);
    assert.equal(byId["concordia-hub:market"].concept, "Commerce");
    for (const d of metro.districts) assert.ok(d.centroid, d.id);
    const v = validateMetro(layout, metro);
    assert.equal(v.ok, true, v.errors.join("; "));
    assert.equal(v.reachableDistricts, 6);
    assert.ok(v.closestBuildingPairM > 0);
    assert.match(metro.editorProof, /proof-blocked-editor \(WF-02/);
  });
  it("deterministic and honest about a building-less district", () => {
    assert.equal(JSON.stringify(deriveMetro(layout)),
      JSON.stringify(deriveMetro(layout)));
    const empty = deriveMetro({ worldId: "TEST", buildings: [],
      conceptsByDistrict: { "TEST:nowhere": "Empty" }, landingPads: [] });
    assert.equal(empty.districts[0].centroid, null);
    assert.equal(empty.edges.length, 0);
  });
  it("validation catches an unknown district ref", () => {
    const bad = structuredClone(layout);
    bad.buildings[0].district_id = "concordia-hub:nowhere";
    const v = validateMetro(bad, deriveMetro(bad));
    assert.equal(v.ok, false);
    assert.match(v.errors.join(" "), /unknown/);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ HubMetro, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.hub\.metro': false/);
  });
});
