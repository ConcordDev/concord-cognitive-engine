import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { ambientDensity } from "../../server/lib/concordia-ambient-density.js";
describe("AD-A24 ambient density", () => {
  it("density derives from input rows only; counts reconcile", () => {
    const npcs = Array.from({ length: 40 }, (_, i) => ({
      id: "TEST-npc-" + i, archetype: i % 2 ? "guard" : "baker",
      distanceM: i * 5 }));
    const r = ambientDensity({ npcs, daySeed: "2026-12-24", phase: 0.25 });
    assert.equal(r.ok, true);
    assert.equal(r.counts.population, 40);
    assert.equal(r.counts.active + r.counts.resting + r.counts.unknown, 40);
    assert.ok(r.counts.animated <= 30); // Q-Web2 PF-P09 cap
    assert.equal(r.counts.animated + r.counts.culled, r.counts.active);
    console.log("AD-A24 counts", JSON.stringify(r.counts),
      "byLocation", JSON.stringify(r.byLocation));
  });
  it("empty honest; Ultra cap stays null; unknown profile refused", () => {
    assert.equal(ambientDensity({ npcs: [] }).honestEmpty, true);
    const ultra = ambientDensity({ npcs: [{ id: "TEST-1",
      archetype: "guard" }], profileId: "Q-Desktop-Ultra" });
    assert.equal(ultra.cap, null); assert.match(ultra.capNote, /plan-unset/);
    assert.equal(ambientDensity({ profileId: "nope" }).ok, false);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ WorldAmbientDensity, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.world\.ambientDensity': false/);
  });
});
