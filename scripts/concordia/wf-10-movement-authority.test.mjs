import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { validateMove, MOVE_TUNING } from "../../server/lib/concordia-movement-authority.js";
import { sampleRenderedHeight } from "../../server/lib/world-terrain.js";
const gy = sampleRenderedHeight(0, 0);
describe("WF-10 movement authority", () => {
  it("legal move at terrain height accepted; flag-off legacy labelled", () => {
    const r = validateMove({prev:{x:0,y:gy,z:0},next:{x:5,y:sampleRenderedHeight(5,0),z:0},dtMs:1000,seq:1,enabled:true});
    assert.equal(r.ok, true); assert.equal(r.mode, "server-authoritative");
    assert.equal(validateMove({next:{x:9999,y:0,z:0}}).mode, "legacy-unauthoritative");
  });
  it("teleport rejected whole, not clamped", () => {
    const r = validateMove({prev:{x:0,y:gy,z:0},next:{x:500,y:sampleRenderedHeight(500,0),z:0},dtMs:100,seq:2,enabled:true});
    assert.equal(r.ok, false); assert.equal(r.reason, "speed-bound-exceeded");
    assert.equal(r.rejectedNotClamped, true); assert.equal(r.accepted, undefined);
  });
  it("floating claim + stale seq refused (single-stream)", () => {
    assert.equal(validateMove({next:{x:0,y:gy+100,z:0},seq:3,enabled:true}).reason,
      "terrain-height-mismatch");
    assert.equal(validateMove({next:{x:0,y:gy,z:0},seq:3,lastSeq:3,enabled:true}).reason,
      "stale-or-duplicate-seq");
    assert.equal(MOVE_TUNING.tuningPending, true);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ NetMovementAuthority, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.net\.movementAuthority': false/);
  });
});
