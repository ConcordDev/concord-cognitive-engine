import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { jobRegistry, occupationState }
  from "../../server/lib/concordia-jobs-occupations.js";
function census() {
  const out = {};
  for (const land of fs.readdirSync(path.join(ROOT, "content/world"))) {
    for (const f of ["npcs.json", "npcs-extra.json"]) {
      const p = path.join(ROOT, "content/world", land, f);
      if (!fs.existsSync(p)) continue;
      const d = JSON.parse(fs.readFileSync(p, "utf8"));
      for (const npc of (Array.isArray(d) ? d : d.npcs || []))
        if (npc.archetype) out[npc.archetype] = (out[npc.archetype] || 0) + 1;
    }
  }
  return out;
}
describe("SY-07 jobs/occupations/world-sim", () => {
  it("registry: 13 real job types joined to real NPC archetype census", () => {
    const c = census();
    assert.ok(Object.keys(c).length > 10);
    const out = jobRegistry({ archetypeCensus: c });
    assert.equal(out.counts.jobTypes, 13);
    assert.equal(out.counts.censusNpcs,
      Object.values(c).reduce((n, x) => n + x, 0));
    assert.ok(out.counts.matchedNpcs > 0);
    assert.ok(out.counts.unmatchedArchetypes > 0);
    assert.ok(out.unmatched.every((u) => /fallback/.test(u.fallback)));
    assert.equal(out.ccMoved, 0);
    const merchant = out.jobs.find((j) => j.id === "merchant");
    assert.equal(merchant.matchedNpcs, (c.trader || 0) + (c.merchant || 0));
  });
  it("occupation state from real phase schedule; unknown job refused", () => {
    const day = occupationState({ jobId: "blacksmith", tickCount: 720 });
    assert.equal(day.phase, "day"); assert.equal(day.activity, "craft_at_forge");
    const night = occupationState({ jobId: "blacksmith", tickCount: 0 });
    assert.equal(night.phase, "night");
    assert.equal(occupationState({ jobId: "astronaut" }).ok, false);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ WorldJobsOccupations, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.world\.jobsOccupations': false/);
  });
});
