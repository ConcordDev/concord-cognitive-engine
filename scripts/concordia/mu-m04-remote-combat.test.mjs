import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createRemoteCombatPresenter } from "../../server/lib/concordia-remote-combat.js";
describe("MU-M04 remote combat", () => {
  it("presents server event; duplicate deduped", () => {
    const p = createRemoteCombatPresenter();
    const ev = {eventId:"e1",actorId:"a",targetId:"b",kind:"hit",damage:42,targetHpAfter:58};
    const r = p.present(ev);
    assert.equal(r.presentation.serverDamage, 42);
    assert.equal(r.presentation.targetHpAfter, 58);
    assert.equal(p.present(ev).deduped, true);
    assert.equal(p.seenCount(), 1);
  });
  it("ack recorded, never applied; missing hp null", () => {
    const p = createRemoteCombatPresenter();
    const r = p.present({eventId:"e2",actorId:"a",kind:"swing"});
    assert.equal(r.presentation.targetHpAfter, null);
    assert.equal(r.presentation.serverDamage, null);
    const ack = p.ack({eventId:"e2",userId:"b"});
    assert.equal(ack.applied, false); assert.equal(p.acks().length, 1);
  });
  it("invalid event refused, unknown kind neutralised to swing", () => {
    const p = createRemoteCombatPresenter();
    assert.equal(p.present({}).ok, false);
    assert.equal(p.present({eventId:"e3",actorId:"a",kind:"gore"}).presentation.kind,"swing");
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatRemotePresentation, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.combat\.remotePresentation': false/);
  });
});
