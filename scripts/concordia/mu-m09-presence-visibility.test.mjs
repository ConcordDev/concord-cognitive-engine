import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { derivePresence, dedupePresence } from "../../server/lib/concordia-presence-visibility.js";
import { createSocialSafetyStore } from "../../server/lib/concordia-social-safety.js";
import { joinSession, snapshotSession, resetSessionsForTest } from "../../server/lib/concordia-session.js";
describe("MU-M09 presence", () => {
  it("duplicate/resume dedupes latest-wins; session rejoin replaces", () => {
    const d = dedupePresence([{userId:"a",x:1,z:1,atMs:1},
      {userId:"a",x:9,z:9,atMs:2,resumed:true}]);
    assert.equal(d.length,1); assert.equal(d[0].x,9);
    resetSessionsForTest();
    joinSession("w","a",{x:1,z:1}); joinSession("w","a",{x:9,z:9});
    assert.equal(snapshotSession("w").count, 1);
    resetSessionsForTest();
  });
  it("blocked absent; AOI hides far when on, legacy shows when off", () => {
    const safety = createSocialSafetyStore();
    safety.block({userId:"me",targetId:"bad"});
    const rows = [{userId:"near",x:1,z:1,atMs:100},
      {userId:"far",x:9000,z:9000,atMs:100},
      {userId:"bad",x:1,z:1,atMs:100}];
    const off = derivePresence({viewerId:"me",viewerPos:{x:0,z:0},rows,safety,nowMs:100});
    assert.deepEqual(off.map((r)=>r.userId), ["far","near"]);
    const on = derivePresence({viewerId:"me",viewerPos:{x:0,z:0},rows,safety,aoiEnabled:true,nowMs:100});
    assert.deepEqual(on.map((r)=>r.userId), ["near"]);
  });
  it("away derives from idle age; offline only if supplied", () => {
    const r = derivePresence({viewerId:"me",viewerPos:{x:0,z:0},nowMs:999999,
      rows:[{userId:"a",x:0,z:0,atMs:0},{userId:"b",x:0,z:0,atMs:999999,state:"offline"}]});
    assert.deepEqual(r.map((x)=>x.state), ["away","offline"]);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ NetPresenceVisibility, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.net\.presenceVisibility': false/);
  });
});
