import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { deriveWoundState, woundPresentation }
  from "../../server/lib/concordia-wound-states.js";
const adult = { age_verified: true };
describe("MA-03 wound states", () => {
  it("derives states from hp fraction; missing hp refused honest", () => {
    assert.equal(deriveWoundState({ hp: 100, maxHp: 100 }).state, "unhurt");
    assert.equal(deriveWoundState({ hp: 60, maxHp: 100 }).state, "grazed");
    assert.equal(deriveWoundState({ hp: 40, maxHp: 100 }).state, "wounded");
    assert.equal(deriveWoundState({ hp: 10, maxHp: 100 }).state, "critical");
    assert.equal(deriveWoundState({ hp: 0, maxHp: 100 }).state, "down");
    assert.equal(deriveWoundState({}).ok, false);
    const w = deriveWoundState({ hp: 50, maxHp: 100,
      hitEvents: [{ damage: 30 }, { damage: "x" }] });
    assert.equal(w.heavyHit, true); assert.equal(w.hitCount, 1);
  });
  it("gore default OFF: eligible+flag on+no stored choice = posture-only", () => {
    const wound = deriveWoundState({ hp: 20, maxHp: 100 });
    const p = woundPresentation({ wound, account: adult, flagOn: true });
    assert.equal(p.gore, "off"); assert.equal(p.presentation, "posture-only");
    const stored = woundPresentation({ wound, account: adult,
      stored: { gore: "full" }, flagOn: true, zone: "fantasy" });
    assert.equal(stored.presentation, "wound-detail");
    const ineligible = woundPresentation({ wound, account: {},
      stored: { gore: "full" }, flagOn: true, zone: "fantasy" });
    assert.equal(ineligible.gore, "off");
    const flagOff = woundPresentation({ wound, account: adult,
      stored: { gore: "full" }, flagOn: false, zone: "fantasy" });
    assert.equal(flagOff.gore, "off");
  });
  it("Court/Hub suppress even eligible full gore", () => {
    const wound = deriveWoundState({ hp: 20, maxHp: 100 });
    for (const zone of ["hub", "concordia-hub", "court", "sovereign-court"]) {
      const p = woundPresentation({ wound, account: adult,
        stored: { gore: "full" }, flagOn: true, zone });
      assert.equal(p.gore, "off", zone);
      assert.equal(p.zoneSuppressed, true, zone);
    }
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ MatureWoundStates, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.mature\.woundStates': false/);
  });
});
