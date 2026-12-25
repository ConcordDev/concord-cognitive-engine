import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { validateObserveReport, authoredObserveObjectives }
  from "../../server/lib/concordia-observe-objective.js";
const quests = JSON.parse(read("content/quests/brackish-trust.json"));
const quest = (Array.isArray(quests) ? quests : [quests])
  .find((q) => authoredObserveObjectives(q).length);
const obj = authoredObserveObjectives(quest)[0];
describe("AD-A06 observe objective", () => {
  it("authored observe objective exists in real content and validates", () => {
    assert.ok(obj, "brackish-trust has authored observe objective");
    const r = validateObserveReport({ quest, target: obj.target,
      playerWorldId: obj.world_id ?? "concordia-hub" });
    assert.equal(r.ok, true);
    assert.equal(r.positionCheck, "position-unverified"); // named, not faked
    assert.deepEqual(r.report, { type: "observe", target: obj.target });
  });
  it("unauthored target / wrong world / no-observe quest refused", () => {
    assert.equal(validateObserveReport({ quest, target: "invented" }).reason,
      "observe-target-not-authored");
    assert.equal(validateObserveReport({ quest: { objectives: [] },
      target: "x" }).reason, "quest-has-no-observe-objective");
    const wq = { objectives: [{ id: "o1", type: "observe", target: "t",
      world_id: "tunya", required_count: 1 }] };
    assert.equal(validateObserveReport({ quest: wq, target: "t",
      playerWorldId: "crime" }).reason, "not-in-objective-world");
  });
  it("position check enforced when server knows positions; cooldown", () => {
    const near = validateObserveReport({ quest, target: obj.target,
      playerPos: {x:0,y:0,z:0}, targetPos: {x:3,y:0,z:4} });
    assert.equal(near.positionCheck, "within-radius");
    assert.equal(near.distanceM, 5);
    assert.equal(validateObserveReport({ quest, target: obj.target,
      playerPos: {x:0,y:0,z:0}, targetPos: {x:100,y:0,z:0} }).reason,
      "target-out-of-observe-radius");
    assert.equal(validateObserveReport({ quest, target: obj.target,
      lastReportAtMs: 0, nowMs: 100 }).reason, "rate_limited");
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestObserveObjective, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.observeObjective': false/);
  });
});
