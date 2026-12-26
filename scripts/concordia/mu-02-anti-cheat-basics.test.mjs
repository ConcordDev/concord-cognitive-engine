import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createAntiCheat } from "../../server/lib/concordia-anti-cheat-basics.js";
import { sampleRenderedHeight } from "../../server/lib/world-terrain.js";
const gy = sampleRenderedHeight(0,0);
const teleport = {userId:"a",prev:{x:0,y:gy,z:0},
  next:{x:900,y:sampleRenderedHeight(900,0),z:0},dtMs:100,seq:1,nowMs:0};
describe("MU-02 anti-cheat", () => {
  it("log-only default: teleport logged, accepted, not punished", () => {
    const ac = createAntiCheat({enabled:true});
    assert.equal(ac.mode,"log-only");
    const r = ac.checkMove(teleport);
    assert.equal(r.ok,true); assert.deepEqual(r.violations,["speed-bound-exceeded"]);
    assert.equal(ac.violations().length,1);
    assert.equal(ac.violations()[0].enforced,false);
  });
  it("enforce only when enabled+enforce; off accepts all", () => {
    assert.equal(createAntiCheat({enabled:true,enforce:true}).checkMove(teleport).ok,false);
    assert.equal(createAntiCheat().checkMove(teleport).mode,"off");
  });
  it("false-positive guards: first sample, token, clock skew", () => {
    const ac = createAntiCheat({enabled:true,enforce:true});
    assert.equal(ac.checkMove({userId:"n",next:{x:900,y:0,z:0},seq:1}).mode,"first-sample-guard");
    ac.issueTeleportToken("a");
    assert.equal(ac.checkMove(teleport).mode,"teleport-token");
    assert.equal(ac.checkMove({...teleport,dtMs:0,seq:9}).mode,"clock-skew-guard");
    assert.equal(ac.violations().length,0);
  });
  it("rate bound logged", () => {
    const ac = createAntiCheat({enabled:true,tuning:{maxMovesPerSecond:2,tuningPending:true}});
    for (let i=0;i<3;i++) ac.checkMove({userId:"r",next:{x:0,y:gy,z:0},seq:i,nowMs:i});
    assert.ok(ac.violations().some((v)=>v.violations.includes("move-rate-exceeded")));
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ NetAntiCheat, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.net\.antiCheat': false/);
  });
});
