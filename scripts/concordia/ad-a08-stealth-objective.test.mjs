import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { authoredStealthObjectives, validateStealthReport }
  from "../../server/lib/concordia-stealth-objective.js";
const quests = [];
for (const f of ["onboarding.json", "sealed-record.json"]) {
  const d = JSON.parse(read("content/quests/" + f));
  quests.push(...(Array.isArray(d) ? d : d.quests ?? [d]));
}
describe("AD-A08 stealth_traverse", () => {
  it("real authored stealth objectives exist and validate", () => {
    const withStealth = quests.filter((q) => authoredStealthObjectives(q).length);
    assert.equal(withStealth.length, 2);
    const targets = withStealth.flatMap((q) =>
      authoredStealthObjectives(q).map((o) => o.target)).sort();
    assert.deepEqual(targets, ["asbir_chamber", "marker_beyond_patrol"]);
    const q = withStealth.find((x) => x.id === "first_cycle_sneak");
    const ok = validateStealthReport({ quest: q, target: "marker_beyond_patrol",
      serverState: { detected: false, crouching: true, maxDetection: 0.4 } });
    assert.equal(ok.ok, true); assert.equal(ok.crouching, true);
    console.log("AD-A08 authored targets", JSON.stringify(targets));
  });
  it("detected run and client-only claim refused; honest none", () => {
    const q = quests.find((x) => x.id === "sealed_03_cavity");
    assert.equal(validateStealthReport({ quest: q, target: "asbir_chamber",
      serverState: { detected: true, maxDetection: 1 } }).reason,
      "detection-triggered");
    assert.equal(validateStealthReport({ quest: q, target: "asbir_chamber" })
      .reason, "detection-unverified");
    assert.equal(validateStealthReport({ quest: { id: "x", objectives: [] },
      target: "asbir_chamber", serverState: { detected: false } }).honestEmpty,
      true);
    assert.equal(validateStealthReport({ quest: q, target: "invented",
      serverState: { detected: false } }).reason, "stealth-target-not-authored");
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestStealthTraverse, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.stealthTraverse': false/);
  });
});
