import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { runLivingTick, LIVING_STAGES }
  from "../../server/lib/concordia-living-loop.js";
describe("AD-02 living loop", () => {
  it("deterministic TEST tick: order, budgets, isolation", () => {
    let t = 0;
    const nowMs = () => t;
    const stages = {
      clock: () => { t += 1; return { processed: 1, remaining: 0 }; },
      schedules: () => { t += 10; return { processed: 5, remaining: 7 }; },
      ambient: () => { throw new Error("TEST stage failure"); },
      quests: () => { t += 2; return { processed: 3, remaining: 0 }; },
      bogus: () => ({}) };
    const r = runLivingTick({ stages, nowMs, tick: 42 });
    assert.deepEqual(r.order, [...LIVING_STAGES]);
    assert.deepEqual(r.results.map((x) => x.status),
      ["ok", "over-budget-deferred", "failed-isolated", "not-wired", "ok"]);
    assert.equal(r.results[1].deferToNextTick, true);
    assert.match(r.results[2].error, /TEST stage failure/);
    assert.deepEqual(r.unknownStages, ["bogus"]);
    // Deterministic: identical injected run, identical result.
    t = 0;
    assert.deepEqual(runLivingTick({ stages, nowMs, tick: 42 }), r);
    console.log("AD-02 counts", JSON.stringify(r.counts));
  });
  it("no stages wired is honest, not a fake tick", () => {
    const r = runLivingTick({});
    assert.equal(r.counts.notWired, LIVING_STAGES.length);
    assert.equal(r.counts.ok, 0);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ WorldLivingLoop, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.world\.livingLoop': false/);
  });
});
