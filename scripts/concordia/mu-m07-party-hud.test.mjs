import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { derivePartyHud } from "../../server/lib/concordia-party-hud.js";
describe("MU-M07 party HUD", () => {
  it("rows = members; server hp bar; leader marked", () => {
    const r = derivePartyHud({party:{id:"p1",leaderId:"a",members:["a","b"]},
      vitalsByUser:{a:{hp:50,maxHp:100},b:{hp:0,maxHp:80}}});
    assert.equal(r.rows[0].barFraction, 0.5);
    assert.equal(r.rows[0].leader, true);
    assert.equal(r.rows[1].down, true);
  });
  it("missing vitals = null bar, never full", () => {
    const r = derivePartyHud({party:{leaderId:"a",members:["a","ghost"]},
      vitalsByUser:{a:{hp:10,maxHp:10}}});
    assert.equal(r.rows[1].hp, null);
    assert.equal(r.rows[1].barFraction, null);
    assert.equal(r.rows[1].down, null);
  });
  it("no party = honest empty", () => {
    assert.deepEqual(derivePartyHud({}).rows, []);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ UiPartyHud, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.ui\.partyHud': false/);
  });
});
