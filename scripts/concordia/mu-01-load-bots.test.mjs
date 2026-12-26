import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { runLoadBots, LOAD_CAPS } from "../../server/lib/concordia-load-bots.js";
describe("MU-01 load bots (local TEST harness)", () => {
  it("bounded: over-cap bots/ticks refused", () => {
    assert.equal(runLoadBots({bots:LOAD_CAPS.maxBots+1}).ok,false);
    assert.equal(runLoadBots({ticks:LOAD_CAPS.maxTicks+1}).ok,false);
    assert.match(LOAD_CAPS.scope, /never prod/);
  });
  it("actual local run: measured counts deterministic, capacity unclaimed", () => {
    const r = runLoadBots({bots:20,ticks:5,seed:7});
    assert.equal(r.ok,true); assert.equal(r.testData,true);
    assert.equal(r.measured.aoiChecks, 100);
    assert.equal(r.measured.movesAccepted + r.measured.movesRejected, 100);
    assert.ok(r.measured.elapsedMs >= 0);
    assert.equal(r.capacityClaim, null);
    const r2 = runLoadBots({bots:20,ticks:5,seed:7});
    assert.equal(r2.measured.visibleTotal, r.measured.visibleTotal);
    console.log("MU-01 measured", JSON.stringify(r.measured), JSON.stringify(r.conditions));
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ NetLoadBots, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.net\.loadBots': false/);
  });
});
