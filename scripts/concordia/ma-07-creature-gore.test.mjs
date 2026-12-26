import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { creatureGoreDecision, NO_BLOOD_FAMILIES }
  from "../../server/lib/concordia-creature-gore.js";
const species = JSON.parse(read("content/species-taxonomy.json")).species;
const adult = { age_verified: true };
describe("MA-07 creature gore by family", () => {
  it("default off everywhere; Q11 pending named", () => {
    const r = creatureGoreDecision({ family: "mammal" });
    assert.equal(r.gore, "off"); assert.equal(r.presentation, "fade");
    const storedOff = creatureGoreDecision({ family: "mammal",
      account: adult, stored: { gore: "off" }, flagOn: true });
    assert.equal(storedOff.gore, "off");
    assert.equal(storedOff.q11Pending, true);
  });
  it("eligible full: mammal detail, no-blood families dissolve", () => {
    const base = { account: adult, stored: { gore: "full" }, flagOn: true };
    assert.equal(creatureGoreDecision({ family: "mammal", ...base }).gore,
      "full");
    for (const fam of NO_BLOOD_FAMILIES) {
      const r = creatureGoreDecision({ family: fam, ...base });
      assert.equal(r.gore, "off", fam);
      assert.equal(r.presentation, "dissolve", fam);
    }
    // Real taxonomy clades all resolve to a decision.
    const clades = [...new Set(Object.values(species).map((s) => s.clade))];
    for (const clade of clades)
      assert.ok(creatureGoreDecision({ family: clade, ...base }).presentation);
    console.log("MA-07 clades", clades.join(","));
  });
  it("Court/Hub suppresses even eligible full; unknown safest", () => {
    const base = { account: adult, stored: { gore: "full" }, flagOn: true };
    for (const zone of ["hub", "concordia-hub", "sovereign-court"]) {
      const r = creatureGoreDecision({ family: "mammal", zone, ...base });
      assert.equal(r.gore, "off", zone);
      assert.equal(r.zoneSuppressed, true, zone);
    }
    assert.equal(creatureGoreDecision({ ...base }).reason,
      "unknown-family-safest");
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ MatureCreatureGore, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.mature\.creatureGore': false/);
  });
});
