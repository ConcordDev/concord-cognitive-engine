import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createChatPanel, PROFANITY_FILTER } from "../../server/lib/concordia-chat-panel.js";
import { createSocialSafetyStore } from "../../server/lib/concordia-social-safety.js";
describe("MU-M05 chat panel", () => {
  it("send/view channels; whisper private; unknown refused", () => {
    const c = createChatPanel();
    assert.equal(c.send({senderId:"a",channel:"world",text:"hi",nowMs:0}).ok,true);
    c.send({senderId:"a",channel:"whisper",targetId:"b",text:"psst",nowMs:1});
    assert.equal(c.view({viewerId:"c"}).length, 1);
    assert.equal(c.view({viewerId:"b"}).length, 2);
    assert.equal(c.send({senderId:"a",channel:"nope",text:"x"}).ok,false);
    assert.equal(PROFANITY_FILTER.present, false);
  });
  it("block+mute enforcement via MA-08 store", () => {
    const safety = createSocialSafetyStore();
    const c = createChatPanel({safety});
    c.send({senderId:"bad",channel:"world",text:"spam",nowMs:0});
    c.send({senderId:"ok",channel:"world",text:"hello",nowMs:0});
    safety.block({userId:"me",targetId:"bad"});
    assert.deepEqual(c.view({viewerId:"me"}).map((m)=>m.senderId), ["ok"]);
    safety.mute({userId:"me",targetId:"ok"});
    assert.equal(c.view({viewerId:"me"}).length, 0);
  });
  it("rate limit enforced (tuning-pending bound)", () => {
    const c = createChatPanel({tuning:{maxPerMinute:2,maxLength:500,tuningPending:true}});
    assert.equal(c.send({senderId:"a",channel:"world",text:"1",nowMs:0}).ok,true);
    assert.equal(c.send({senderId:"a",channel:"world",text:"2",nowMs:1}).ok,true);
    assert.equal(c.send({senderId:"a",channel:"world",text:"3",nowMs:2}).reason,"rate-limited");
    assert.equal(c.send({senderId:"a",channel:"world",text:"3",nowMs:61000}).ok,true);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ SocialChatPanel, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.social\.chatPanel': false/);
  });
});
