import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createPartyDungeonStore } from "../../server/lib/concordia-party-dungeon.js";
import { HOLLOW_WARDEN } from "../../server/lib/concordia-hollow-warden.js";
describe("MU-M08 party dungeon", () => {
  it("opens Hollow Warden scaled for party; non-member refused", () => {
    const s = createPartyDungeonStore();
    const r = s.open({party:{id:"p1",members:["a","b"]},nowMs:0});
    assert.equal(r.ok,true);
    assert.equal(r.instance.encounter.maxHp,
      Math.round(HOLLOW_WARDEN.baseHp * 1.6));
    assert.equal(s.hit({instanceId:r.instance.id,userId:"outsider",damage:10}).reason,
      "not-a-party-member");
    assert.equal(r.instance.ccMoved, 0);
  });
  it("defeat sets per-player lockout + loot eligibility, mints nothing", () => {
    const s = createPartyDungeonStore();
    const inst = s.open({party:{id:"p1",members:["a"]},nowMs:0}).instance;
    let r, guard = 0;
    do { r = s.hit({instanceId:inst.id,userId:"a",damage:400,nowMs:1000}); }
    while (r.ok && r.instance.status === "active" && ++guard < 50);
    assert.notEqual(r.instance.status, "active");
    assert.equal(s.lockoutFor("a",2000).locked, true);
    assert.equal(s.lockoutFor("a",2000).lockoutH, HOLLOW_WARDEN.lockoutH);
    assert.deepEqual(r.instance.lootEligibility.itemsMinted, []);
    assert.equal(r.instance.lootEligibility.ccMoved, 0);
    assert.equal(s.open({party:{id:"p2",members:["a"]},nowMs:2000}).reason,
      "member-locked-out");
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ SocialPartyDungeon, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.social\.partyDungeon': false/);
  });
});
