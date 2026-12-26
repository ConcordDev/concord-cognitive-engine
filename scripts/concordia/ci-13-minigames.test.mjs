import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { minigameRegistry, scoreMinigame }
  from "../../server/lib/concordia-minigames.js";
describe("CI-13 minigames", () => {
  it("registry reconciles with real code: 4 sport packs + 4 resolvers + 2 match games", () => {
    const reg = minigameRegistry();
    assert.equal(reg.counts.total, 10);
    assert.deepEqual(reg.counts, { total: 10, sportPacks: 4,
      resolvers: 4, matchGames: 2 });
    for (const row of reg.rows) {
      assert.equal(row.entrySparks, null); assert.equal(row.ccMoved, 0);
      assert.ok(fs.existsSync(path.join(ROOT, row.source)), row.source);
    }
    assert.equal(reg.ccMoved, 0);
  });
  it("deterministic scoring: same input, same score, twice", () => {
    const a = scoreMinigame("shot_timing", { errorMs: 0 });
    const b = scoreMinigame("shot_timing", { errorMs: 0 });
    assert.equal(a.score, 1); assert.deepEqual(a, b);
    assert.equal(scoreMinigame("shot_timing", { errorMs: 140 }).score, 0);
    const f1 = scoreMinigame("fishing",
      { castStrength: 0.5, lineTension: 0.5, rollOverride: 0.5 });
    const f2 = scoreMinigame("fishing",
      { castStrength: 0.5, lineTension: 0.5, rollOverride: 0.5 });
    assert.deepEqual(f1, f2);
  });
  it("match games and unknown ids refused honestly, no invented score", () => {
    assert.equal(scoreMinigame("basketball", {}).ok, false);
    assert.equal(scoreMinigame("nope", {}).reason, "unknown-minigame-refused");
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CityMinigames, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.city\.minigames': false/);
  });
});
