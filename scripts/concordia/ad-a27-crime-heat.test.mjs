import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { crimeHeatEvent, crimeHeatState, clearCrimeHeat,
  _resetCrimeHeat, HEAT_MAX }
  from "../../server/lib/concordia-crime-heat.js";
describe("AD-A27 crime heat", () => {
  it("heat fills, suspicion escalates, decay cools by clock (TEST entity)", () => {
    _resetCrimeHeat();
    const t0 = 1_000_000;
    let r = crimeHeatEvent({ worldId: "crime", entityId: "TEST_p",
      amount: 30, now: t0 });
    assert.equal(r.ok, true); assert.equal(r.heat, 30);
    assert.equal(r.suspicion, "suspicious");
    r = crimeHeatEvent({ worldId: "crime", entityId: "TEST_p",
      amount: 60, now: t0, wantedLevel: 3 });
    assert.equal(r.heat, 90); assert.equal(r.suspicion, "alert");
    assert.equal(r.bounty, "notorious");
    // decay: authority-heat default 2/sec -> 90 cools in 45s
    const cooled = crimeHeatState({ worldId: "crime",
      entityId: "TEST_p", now: t0 + 46_000 });
    assert.equal(cooled.heat, 0); assert.equal(cooled.cooled, true);
    assert.equal(cooled.suspicion, "idle");
    const mid = crimeHeatState({ worldId: "crime",
      entityId: "TEST_p", now: t0 + 10_000 });
    assert.equal(mid.heat, 70); assert.equal(mid.suspicion, "search");
    crimeHeatEvent({ worldId: "crime", entityId: "TEST_p",
      amount: 500, now: t0 });
    assert.equal(crimeHeatState({ worldId: "crime",
      entityId: "TEST_p", now: t0 }).heat, HEAT_MAX);
    assert.equal(clearCrimeHeat({ worldId: "crime",
      entityId: "TEST_p" }).heat, 0);
  });
  it("amount required (none invented); standing joins real tiers or no-record", () => {
    _resetCrimeHeat();
    assert.equal(crimeHeatEvent({ worldId: "crime",
      entityId: "TEST_p" }).ok, false);
    const noRec = crimeHeatEvent({ worldId: "crime",
      entityId: "TEST_p", amount: 5, now: 0,
      factionId: "ghost_network" });
    assert.equal(noRec.standing.hasRecord, false);
    assert.equal(noRec.standing.score, null);
    const rec = crimeHeatEvent({ worldId: "crime",
      entityId: "TEST_p", amount: 5, now: 0,
      factionId: "ghost_network", standingScore: -80 });
    assert.equal(rec.standing.hasRecord, true);
    assert.ok(rec.standing.tier && rec.standing.rank);
    assert.match(rec.basis, /tuning-pending/);
    _resetCrimeHeat();
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PlayCrimeHeat, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.play\.crimeHeat': false/);
  });
});
