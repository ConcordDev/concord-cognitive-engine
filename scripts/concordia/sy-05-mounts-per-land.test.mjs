import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { mountsPerLand, mountsForLand }
  from "../../server/lib/concordia-mounts-per-land.js";
const load = (land) => {
  const p = `content/world/${land}/creatures.json`;
  return fs.existsSync(path.join(ROOT, p)) ? JSON.parse(read(p)) : null;
};
const LANDS = ["concord-link-frontier", "sovereign-ruins", "crime",
  "cyber", "fantasy", "superhero", "lattice-crucible", "tunya", "sere"];
describe("SY-05 mounts per land", () => {
  it("real creature data: topology candidates per land, none confirmed (no mass)", () => {
    const out = mountsPerLand(LANDS.map((landId) =>
      ({ landId, creatures: load(landId) })));
    assert.equal(out.counts.lands, 9);
    assert.equal(out.counts.confirmed, 0);
    assert.ok(out.counts.candidates > 0);
    assert.deepEqual(out.missingLands.sort(), ["sere", "tunya"]);
    const frontier = out.rows.find((r) => r.landId === "concord-link-frontier");
    assert.deepEqual(frontier.candidates.map((c) => c.id).sort(),
      ["dust_courser", "thunder_yak"]);
    for (const row of out.rows)
      for (const c of row.candidates) {
        assert.equal(c.speed, null);
        assert.equal(c.rideableConfirmed, false);
      }
  });
  it("mass supplied at/above substrate threshold confirms; below does not", () => {
    const heavy = mountsForLand({ landId: "TEST", creatures: [
      { id: "TEST-horse", topology_hint: "quadruped", mass_kg: 450 },
      { id: "TEST-hound", topology_hint: "quadruped", mass_kg: 40 },
      { id: "TEST-biped", topology_hint: "humanoid", mass_kg: 450 } ] });
    assert.equal(heavy.candidates.length, 2);
    assert.deepEqual(heavy.confirmed.map((c) => c.id), ["TEST-horse"]);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ VehicleMountsPerLand, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.vehicle\.mountsPerLand': false/);
  });
});
