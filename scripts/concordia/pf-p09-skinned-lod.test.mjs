import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { tierForDistance, cullAnimators, JOB_CLIPS, LOD_PROFILES }
  from "../../server/lib/concordia-skinned-lod.js";
const clips = JSON.parse(read("docs/concordia/mixamo-clips-manifest.json"));
describe("PF-P09 skinned NPC LOD + animator culling", () => {
  it("tiers derive from PF-02 radii; Ultra cap stays honestly unset", () => {
    assert.equal(tierForDistance("Q-Web2", 60).tier, "L3-full");
    assert.equal(tierForDistance("Q-Web2", 61).tier, "L2-lod");
    assert.equal(tierForDistance("Q-Web2", 251).animator, "culled");
    assert.equal(tierForDistance("Q-Desktop", 150).tier, "L3-full");
    assert.equal(LOD_PROFILES["Q-Desktop-Ultra"].maxSkinned, null);
    assert.equal(tierForDistance("Q-Nope", 10).ok, false);
    // PF-02 source of record carries the same radii/caps
    const cs = read(path.join(U, "Scripts/Aura/QualityProfiles.cs"));
    assert.match(cs, /Make\(QualityProfileId\.Web2, "Q-Web2", 1000f, 250f, 60f,\s*\n\s*400, 30,/);
  });
  it("nearest-first under cap; culled named; job clips are real rows", () => {
    const names = new Set(clips.rows.map((r) => r.name));
    for (const clip of Object.values(JOB_CLIPS)) assert.ok(names.has(clip), clip);
    const npcs = Array.from({ length: 35 }, (_, i) =>
      ({ id: `npc-${i}`, job: i === 0 ? "farmer" : "blacksmith",
        distanceM: 10 + i })); // TEST NPCs, labelled
    const out = cullAnimators(npcs, "Q-Web2");
    assert.equal(out.counts.animating, 30);
    assert.equal(out.counts.culled, 5);
    assert.equal(out.animating[0].jobClip, "Digging.fbx");
    assert.equal(out.animating[1].jobClipGap, true); // blacksmith: gap named
    assert.match(out.culled[0].cullReason, /maxSkinned 30/);
    const far = cullAnimators([{ id: "far", job: "farmer", distanceM: 999 }]);
    assert.equal(far.culled[0].tier, "beyond-L2");
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PerfSkinnedLod, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.perf\.skinnedLod': false/);
  });
});
