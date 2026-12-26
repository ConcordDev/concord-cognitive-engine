import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createPartyStore } from "../../server/lib/concordia-party-invite.js";
import { createSocialSafetyStore } from "../../server/lib/concordia-social-safety.js";
describe("MU-M06 party invite", () => {
  it("accept forms party; decline does not", () => {
    const s = createPartyStore();
    const i1 = s.invite({fromId:"a",toId:"b",nowMs:0}).invite;
    assert.equal(s.partyOf("b"), null);
    const r = s.respond({inviteId:i1.id,userId:"b",accept:true,nowMs:10});
    assert.deepEqual(r.party.members, ["a","b"]);
    const i2 = s.invite({fromId:"a",toId:"c",nowMs:0}).invite;
    assert.equal(s.respond({inviteId:i2.id,userId:"c",accept:false,nowMs:1}).party,null);
    assert.equal(s.partyOf("c"), null);
  });
  it("expiry, duplicate, self, wrong responder refused", () => {
    const s = createPartyStore();
    assert.equal(s.invite({fromId:"a",toId:"a"}).reason,"self-invite");
    const i = s.invite({fromId:"a",toId:"b",nowMs:0}).invite;
    assert.equal(s.invite({fromId:"a",toId:"b",nowMs:1}).reason,"duplicate-pending");
    assert.equal(s.respond({inviteId:i.id,userId:"x",accept:true,nowMs:2}).reason,"not-invitee");
    assert.equal(s.respond({inviteId:i.id,userId:"b",accept:true,nowMs:999999}).reason,"invite-expired");
  });
  it("blocked inviter refused via MA-08", () => {
    const safety = createSocialSafetyStore();
    safety.block({userId:"b",targetId:"a"});
    const s = createPartyStore({safety});
    assert.equal(s.invite({fromId:"a",toId:"b",nowMs:0}).reason,"blocked-by-invitee");
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ SocialPartyInvite, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.social\.partyInvite': false/);
  });
});
