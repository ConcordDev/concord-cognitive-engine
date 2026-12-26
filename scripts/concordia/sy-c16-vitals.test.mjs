import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { deriveVitals, VITALS_TUNING } from "../../server/lib/concordia-vitals.js";
import { createStamina } from "../../server/lib/concordia-stamina-model.js";
describe("SY-C16 player vitals", () => {
  it("derives hp + SY-C06 stamina from server state; states ok/low/dead/exhausted", () => {
    const v = deriveVitals({ hp: 80, maxHp: 100, stamina: createStamina({value:50}) });
    assert.equal(v.hp.fraction, 0.8); assert.equal(v.hp.state, "ok");
    assert.equal(v.hp.label, "80 / 100");
    assert.equal(v.stamina.fraction, 0.5); assert.equal(v.stamina.state, "ok");
    assert.equal(deriveVitals({hp:30,maxHp:100}).hp.state,"low");
    assert.equal(deriveVitals({hp:0,maxHp:100}).hp.state,"dead");
    assert.equal(deriveVitals({hp:50,maxHp:100,stamina:createStamina({value:0})}).stamina.state,"exhausted");
  });
  it("missing server state derives null + named reason, never invented", () => {
    const v = deriveVitals({});
    assert.equal(v.hp, null); assert.equal(v.hpReason, "no-server-hp");
    assert.equal(v.stamina, null); assert.equal(v.staminaReason, "no-server-stamina");
    assert.equal(deriveVitals({hp:50}).hp, null); // no maxHp -> no bar
    assert.equal(VITALS_TUNING.tuningPending, true);
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ HudPlayerVitals, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.hud\.playerVitals': false/);
  });
});
