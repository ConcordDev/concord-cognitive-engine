import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { courtRefusal } from "../../server/lib/concordia-court-refusal.js";
import { fieldAt } from "../../server/lib/concordia-world-field.js";
import { validateHit } from "../../server/lib/combat-netcode.js";
const hit = (extra={}) => validateHit({
  attacker: { id: "a1", cityId: "hub", position: {x:0,y:0,z:0} },
  victim: { id: "v1", cityId: "hub", position: {x:1,y:0,z:0} },
  weapon: {}, damage: 10, ...extra });
describe("SY-C18 Court refusal regression", () => {
  it("field substrate: Court center is Flower Law, far field is steel-live", () => {
    assert.equal(fieldAt(0,0).flowerLaw, true);
    assert.equal(fieldAt(0,0).steelLive, false);
    const far = fieldAt(5000, 5000);
    assert.equal(far.flowerLaw, false); assert.equal(far.steelLive, true);
    assert.match(read("server/lib/concordia-kingdom-snapshot.js"),
      /No live steel in the Court/);
  });
  it("server-enforced: validateHit refuses in Court, arena excepted, legacy unchanged", () => {
    assert.equal(hit().ok, true); // absent court arg = legacy exact
    const refused = hit({ court: { field: fieldAt(0,0) } });
    assert.equal(refused.ok, false); assert.equal(refused.reason, "court_refusal");
    assert.equal(hit({ court: { field: fieldAt(0,0), inArena: true } }).ok, true);
    assert.equal(hit({ court: { field: fieldAt(5000,5000) } }).ok, true);
    assert.equal(courtRefusal({}).reason, "court-state-unknown");
    assert.equal(courtRefusal({ flowerLaw: true }).refused, true);
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatCourtRefusal, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.combat\.courtRefusal': false/);
  });
});
