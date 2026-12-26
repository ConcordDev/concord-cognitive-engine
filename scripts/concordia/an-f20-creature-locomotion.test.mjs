import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { resolveLocomotion, locomotionCoverage, gaitFamilyFor }
  from "../../server/lib/concordia-creature-locomotion.js";
const clips = JSON.parse(
  read("docs/concordia/mixamo-clips-manifest.json")).rows;
const species = JSON.parse(read("content/species-taxonomy.json")).species;
describe("AN-F20 creature locomotion", () => {
  it("biped/winged evidenced from real manifest; gaps named", () => {
    const biped = resolveLocomotion({ topology: "humanoid", clipRows: clips });
    assert.equal(biped.family, "biped");
    assert.equal(biped.clips.walk, "Walking.fbx");
    assert.equal(biped.clips.sneak, "Sneak_Walk.fbx");
    const winged = resolveLocomotion({ topology: "winged_biped",
      clipRows: clips });
    assert.equal(winged.clips.fly, "Flying.fbx");
    for (const topo of ["quadruped", "serpentine", "polyped", "amorphous"]) {
      const r = resolveLocomotion({ topology: topo, clipRows: clips });
      assert.equal(r.evidenced, false, topo);
      assert.ok(r.gaps.length >= 1, topo);
    }
    assert.equal(resolveLocomotion({ topology: "nope", clipRows: clips }).ok,
      false);
    console.log("AN-F20 biped clips", JSON.stringify(biped.clips));
  });
  it("coverage over real taxonomy topologies reconciles", () => {
    const topologies = [...new Set(Object.values(species)
      .map((s) => s.topology))];
    const cov = locomotionCoverage(topologies, clips);
    assert.equal(cov.counts.families, topologies.length);
    assert.equal(cov.counts.evidenced + cov.counts.gapOnly,
      topologies.length);
    assert.equal(gaitFamilyFor("winged_quadruped"), "winged");
    console.log("AN-F20 coverage", JSON.stringify(cov.counts),
      cov.rows.map((r) => r.topology + ":" + (r.evidenced ? "ok" : "gap"))
        .join(" "));
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AnimCreatureLocomotion, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.anim\.creatureLocomotion': false/);
  });
});
