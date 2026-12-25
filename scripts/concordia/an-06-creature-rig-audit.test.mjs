import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { auditCreatureRigs, retargetRule }
  from "../../server/lib/concordia-creature-rig-audit.js";
import fs2 from "node:fs";
const species = JSON.parse(read("content/species-taxonomy.json")).species;
const clips = JSON.parse(
  read("docs/concordia/mixamo-clips-manifest.json")).rows;
const creatureRows = [];
for (const d of fs2.readdirSync(path.join(ROOT, "content/world"))) {
  const p = path.join(ROOT, "content/world", d, "creatures.json");
  if (fs2.existsSync(p)) creatureRows.push(...JSON.parse(fs2.readFileSync(p, "utf8")));
}
describe("AN-06 creature rig audit", () => {
  it("audit over real taxonomy + creature rows reconciles", () => {
    const r = auditCreatureRigs({ species, creatureRows, clipRows: clips });
    assert.equal(Object.keys(species).length, 33);
    assert.equal(creatureRows.length, 32);
    assert.equal(r.counts.total, 65);
    assert.equal(r.counts.evidenced + r.counts.missing
      + r.counts.unknownTopology, 65);
    assert.ok(r.counts.missing > 0); // quadruped/aquatic gaps honest
    console.log("AN-06 byTopology", JSON.stringify(r.byTopology),
      "missingByRig", JSON.stringify(r.missingByRig));
  });
  it("retarget rules: direct, partial wings, aquatic refused", () => {
    assert.equal(retargetRule("humanoid", "humanoid").mode, "direct");
    const partial = retargetRule("winged_biped", "humanoid");
    assert.equal(partial.mode, "partial");
    assert.deepEqual(partial.unrigged, ["wings"]);
    assert.equal(retargetRule("fish", "humanoid").ok, false);
    assert.equal(retargetRule("quadruped", "humanoid").ok, false);
    assert.equal(retargetRule("nope", "humanoid").reason, "unknown-topology");
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AnimCreatureRigAudit, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.anim\.creatureRigAudit': false/);
  });
});
