// P0-14 pin — slice L6's landed legs, and its named remainder kept visible.
//
// MODEL STATED ON ITS FACE: structural/content assertions against the
// checked-out tree (no Unity compiler at this seat; the acceptance's
// test-green leg is EditMode/CI, the standing remainder). This pin also
// asserts the REMAINDER's shape: ConcordiaPlayer.ApplyServerStrike is
// absent — P0-14's ConcordiaPlayer leg is stopped (the file diverged
// bidirectionally) and stands named for the office/desk. When that leg
// lands, this assertion is retired in the same commit.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (rel) => fs.readFileSync(path.join(U, rel), "utf8");

describe("P0-14 slice L6 landed legs", () => {
  it("WeaponClassDef is landed", () => {
    assert.match(read("Scripts/Aura/Combat/WeaponClassDef.cs"), /class WeaponClassDef/);
  });
  it("TrainingDummy carries the server-creature surface, inert without a ServerNpcId", () => {
    const t = read("Scripts/TrainingDummy.cs");
    assert.match(t, /public string ServerNpcId;/);
    assert.match(t, /public void ApplyServerHp\(/);
    assert.match(t, /if \(string\.IsNullOrEmpty\(ServerNpcId\)\)\s*\{\s*RoadWorld\.DropSpoils/);
  });
  it("Hostile's server-strike routing is gated on cf.combat.serverAuthority, default off", () => {
    const h = read("Scripts/Hostile.cs");
    assert.match(h, /ConcordiaFlags\.Get\("cf\.combat\.serverAuthority", false\) && _body/);
    assert.match(h, /SendNpcAttack\(_body\.ServerNpcId\)/);
  });
});

describe("P0-14 batch-1 client/server halves", () => {
  it("ConcordClient.SendNpcAttack exists and routes the ack to ServerStrikeAck", () => {
    const c = read("Scripts/ConcordClient.cs");
    assert.match(c, /public async Task<bool> SendNpcAttack\(string npcId\)/);
    assert.match(c, /SendEvt\("npc:attack"/);
    assert.match(c, /evt == "npc:attack:ack"[\s\S]{0,300}ServerStrikeAck\.Apply\(text\)/);
  });
  it("ServerStrikeAck records verbatim and mutates no player state", () => {
    const a = read("Scripts/Aura/Combat/ServerStrikeAck.cs");
    assert.match(a, /class ServerStrikeAck/);
    const code = a.split("\n").filter((l) => !l.trimStart().startsWith("//")).join("\n");
    assert.doesNotMatch(code, /ConcordiaPlayer|TakeHit/);
  });
});

describe("P0-14 named remainder ( ConcordiaPlayer )", () => {
  it("ApplyServerStrike is NOT in ConcordiaPlayer.cs — the stopped leg, on the record", () => {
    assert.doesNotMatch(read("Scripts/ConcordiaPlayer.cs"), /ApplyServerStrike/);
  });
});
