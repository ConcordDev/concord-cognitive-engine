
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
const MANIFEST = new Set(JSON.parse(read("docs/concordia/mixamo-clips-manifest.json"))
  .rows.map((r) => r.name.replace(/\.fbx$/i, "")));

// AN-F19 pin: NPC job animation resolver — job x phase clips real
// manifest clips or null+named gaps (woodcutter/smith/cook/sweeper
// inherit AN-F17 gaps, not substituted). cf.anim.npcJobs off = null.
// NPC behaviour wiring is P0-13/editor cross-lane; feel blocked.
import { npcJobPlan, NPC_JOBS, jobCoverage } from "./npc-job-clips.mjs";
describe("AN-F19 NPC job animations", () => {
  it("mapped jobs real; gap jobs null named; counts reconcile", () => {
    const cov = jobCoverage([...MANIFEST]);
    assert.deepEqual(cov.broken, []);
    assert.equal(cov.total, cov.mapped.length + cov.missing.length);
    assert.equal(npcJobPlan({ job: "farmer", phase: "work", flagOn: true }).clip, "Watering");
    assert.equal(npcJobPlan({ job: "fisher", phase: "work", flagOn: true }).clip, "Fishing_Cast");
    assert.equal(npcJobPlan({ job: "fisher", phase: "idle", flagOn: true }).clip, "Fishing_Idle");
    assert.equal(npcJobPlan({ job: "scribe", phase: "work", flagOn: true }).clip, "Writing");
    assert.equal(npcJobPlan({ job: "guard", phase: "idle", flagOn: true }).clip,
      "Sword_And_Shield_Block_Idle");
    assert.equal(npcJobPlan({ job: "merchant", phase: "talk", flagOn: true }).clip, "Talking");
    for (const job of ["woodcutter", "smith", "cook", "sweeper"]) {
      const plan = npcJobPlan({ job, phase: "work", flagOn: true });
      assert.equal(plan.clip, null, job); assert.match(plan.gap, /MISSING/);
    }
    assert.equal(npcJobPlan({ job: "astronaut", flagOn: true }).gap, "unknown-job");
    assert.ok(Object.keys(NPC_JOBS).length >= 10);
  });
  it("flag off null; C# mirror; flag default off both sides", () => {
    assert.equal(npcJobPlan({ job: "farmer", phase: "work", flagOn: false }), null);
    const cs = read(path.join(U, "Scripts/Aura/NpcJobClips.cs"));
    assert.match(cs, /\{ "farmer:work", "Watering" \}/);
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ AnimNpcJobs, false \}/);
    assert.match(read(path.join(ROOT, "server/lib/unity-bridge.js")), /'cf\.anim\.npcJobs': false/);
  });
});
