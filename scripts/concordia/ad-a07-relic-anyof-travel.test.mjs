import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { evaluateAnyOf, validateAnyOfReport, evaluateTravel, evaluateRelic }
  from "../../server/lib/concordia-relic-anyof-travel.js";
const load = (f) => { const d = JSON.parse(read(f));
  return Array.isArray(d) ? d : [d]; };
const onboarding = load("content/quests/onboarding.json");
const anyOf = onboarding.flatMap((q) => q.objectives ?? [])
  .find((o) => o.type === "any_of" && o.branches?.length);
const stake = load("content/quests/consolidation-stake.json");
const travel = stake.flatMap((q) => q.objectives ?? [])
  .find((o) => o.type === "travel");
const relicQuest = stake.find((q) =>
  (q.rewards?.named_items ?? []).some((i) => i.type === "relic"));
describe("AD-A07 relic/any_of/travel", () => {
  it("any_of: authored branch completes, unauthored refused", () => {
    assert.ok(anyOf, "onboarding authored any_of branches");
    const b = anyOf.branches[0];
    const done = evaluateAnyOf(anyOf,
      { [b.type + ":" + b.target]: b.required_count ?? 1 });
    assert.equal(done.complete, true);
    assert.equal(evaluateAnyOf(anyOf, {}).complete, false);
    assert.equal(validateAnyOfReport(anyOf,
      { type: "invented", target: "x" }).reason, "branch-not-authored");
    assert.equal(validateAnyOfReport(anyOf, b).ok, true);
  });
  it("target-only any_of is honest-unresolvable, never auto-complete", () => {
    const brackish = load("content/quests/brackish-trust.json");
    const targetOnly = brackish.flatMap((q) => q.objectives ?? [])
      .find((o) => o.type === "any_of" && !o.branches);
    assert.ok(targetOnly);
    const r = evaluateAnyOf(targetOnly, { "any:x": 99 });
    assert.equal(r.complete, false); assert.equal(r.resolvable, false);
  });
  it("travel: server world authoritative, distance from real samples", () => {
    assert.ok(travel);
    assert.equal(evaluateTravel(travel,
      { liveWorldId: travel.target }).complete, true);
    assert.equal(evaluateTravel(travel,
      { liveWorldId: "concordia-hub" }).complete, false);
    const r = evaluateTravel(travel, { liveWorldId: travel.target,
      positionSamples: [{x:0,y:0,z:0}, {x:3,y:0,z:4}, {x:3,y:0,z:4}] });
    assert.equal(r.distanceM, 5); assert.equal(r.segments, 2);
  });
  it("relic: server inventory must hold the named relic", () => {
    assert.ok(relicQuest);
    const relic = relicQuest.rewards.named_items
      .find((i) => i.type === "relic");
    assert.equal(evaluateRelic(relicQuest, []).complete, false);
    assert.equal(evaluateRelic(relicQuest,
      [{ item_id: relic.id, quantity: relic.quantity ?? 1 }]).complete, true);
    assert.equal(evaluateRelic({ rewards: {} }, []).resolvable, false);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestRelicAnyOfTravel, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.relicAnyOfTravel': false/);
  });
});
