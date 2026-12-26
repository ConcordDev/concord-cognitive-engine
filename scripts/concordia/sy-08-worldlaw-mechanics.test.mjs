import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { worldLawForLand, worldLawAssess, DEFAULT_LAWS }
  from "../../server/lib/concordia-worldlaw-mechanics.js";
const meta = (land) => JSON.parse(read(`content/world/${land}/meta.json`));
describe("SY-08 WorldLaw mechanics per land", () => {
  it("derivation from real canon meta for all 9 lands; default catalog named", () => {
    const lands = ["concord-link-frontier", "sovereign-ruins", "crime",
      "cyber", "fantasy", "superhero", "lattice-crucible", "tunya", "sere"];
    for (const land of lands) {
      const out = worldLawForLand({ meta: meta(land),
        lorePresent: fs.existsSync(path.join(ROOT,
          `content/world/${land}/lore.json`)) });
      assert.equal(out.ok, true, land);
      assert.equal(out.landId, meta(land).world_id);
      assert.equal(out.crimes.length, Object.keys(DEFAULT_LAWS).length);
      assert.match(out.lawSource, /DEFAULT_LAWS/);
      assert.equal(out.mechanics.active, false);
      assert.equal(out.mechanics.gate.decided, false);
    }
    assert.equal(worldLawForLand({ meta: meta("fantasy") }).canon.magicLevel,
      "abundant");
    assert.equal(worldLawForLand({ meta: meta("crime") }).canon.magicLevel,
      "none");
  });
  it("flag off: assessment is data, not enforced; flag on enforces prevention", () => {
    const off = worldLawAssess({ meta: meta("crime"), crime: "theft",
      zoneLawfulness: "sanctuary" });
    assert.equal(off.assessment.prevented, true);
    assert.equal(off.enforced, false);
    const on = worldLawAssess({ meta: meta("crime"), crime: "theft",
      zoneLawfulness: "sanctuary", flagOn: true });
    assert.equal(on.enforced, true);
    const lawless = worldLawAssess({ meta: meta("crime"), crime: "theft",
      zoneLawfulness: "lawless", flagOn: true });
    assert.equal(lawless.assessment.isCrime, false);
    assert.equal(worldLawForLand({}).ok, false);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ WorldWorldLawMechanics, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.world\.worldLawMechanics': false/);
  });
});
