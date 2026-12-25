import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { deriveTrail } from "../../server/lib/concordia-weapon-trails.js";
const s = (x, atMs) => ({ tip: {x, y:1, z:0}, base: {x, y:0, z:0}, atMs });
describe("AR-P02 weapon trails", () => {
  it("ribbon quads derive from samples with age fade", () => {
    const r = deriveTrail([s(0, 0), s(1, 50), s(2, 100)], { nowMs: 100 });
    assert.equal(r.quads.length, 2);
    assert.ok(r.quads[1].alpha > r.quads[0].alpha);
    assert.equal(r.quads[0].corners.length, 4);
  });
  it("reduced motion suppresses trail entirely", () => {
    const r = deriveTrail([s(0, 0), s(1, 50)],
      { nowMs: 50, reducedMotion: true });
    assert.deepEqual(r.quads, []); assert.equal(r.suppressed, "reduced-motion");
    assert.match(read("apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/Aura/ConcordiaSettings.cs"),
      /ReducedMotion/);
  });
  it("degenerate/expired/non-finite samples honest empty, no NaN", () => {
    assert.equal(deriveTrail([s(0, 0)], { nowMs: 0 }).empty, true);
    assert.equal(deriveTrail([s(0, 0), s(0, 50)], { nowMs: 50 }).empty, true);
    const r = deriveTrail([{ tip: {x:NaN,y:0,z:0}, base: {x:0,y:0,z:0},
      atMs: 0 }, s(1, 10), s(2, 20)], { nowMs: 10000 });
    assert.equal(r.empty, true); // all expired/filtered
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatWeaponTrails, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.combat\.weaponTrails': false/);
  });
});
