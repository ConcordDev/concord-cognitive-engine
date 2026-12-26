import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { zoneRegistry, zoneAt, combatRuleAt, districtAt }
  from "../../server/lib/concordia-hub-zones.js";
const zones = JSON.parse(read("content/world/concordia-hub/zones.json"));
const layout = JSON.parse(read("content/world/concordia-hub/city-layout.json"));
describe("CP-W06 Hub zones", () => {
  it("registry carries the 3 real authored zones with their rules", () => {
    const reg = zoneRegistry(zones);
    assert.equal(reg.length, 3);
    assert.deepEqual(reg.map((z) => z.kind).sort(),
      ["hazard", "pvp", "sanctuary"]);
    const inn = reg.find((z) => z.kind === "sanctuary");
    assert.equal(inn.name, "The Seven Spokes Inn");
    assert.equal(inn.rules.combat, false);
    assert.equal(inn.rules.noAggro, true);
  });
  it("combat refused on open Hub + sanctuary, lifted only in ring/verge; gore always suppressed", () => {
    const reg = zoneRegistry(zones);
    const open = combatRuleAt(reg, 0, 0);
    // (0,0) may sit inside a real zone; assert via zoneAt consistency instead
    assert.equal(open.combat, zoneAt(reg, 0, 0)?.rules.combat ?? false);
    const inn = combatRuleAt(reg, 60, 40);
    assert.equal(inn.kind, "sanctuary"); assert.equal(inn.combat, false);
    assert.match(inn.refusal, /hub-combat-refusal/);
    const ring = combatRuleAt(reg, -120, 90);
    assert.equal(ring.kind, "pvp"); assert.equal(ring.pvp, true);
    const verge = combatRuleAt(reg, 280, -240);
    assert.equal(verge.kind, "hazard"); assert.equal(verge.pvp, false);
    for (const r of [open, inn, ring, verge])
      assert.equal(r.goreSuppressed, true); // MA-10 in every Hub zone
    const far = combatRuleAt(reg, 100000, 100000);
    assert.equal(far.kind, "open-hub"); assert.equal(far.combat, false);
  });
  it("district derivation names its basis", () => {
    const d = districtAt(layout, 104, -56); // portal-marketplace position
    assert.equal(d.district_id, "concordia-hub:market");
    assert.match(d.derivation, /not an authored boundary/);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ HubZones, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.hub\.zones': false/);
  });
});
