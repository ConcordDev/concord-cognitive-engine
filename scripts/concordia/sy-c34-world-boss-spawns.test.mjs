import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { worldBossRegistry, bossSpawnBoard, dawnNemesisLinks }
  from "../../server/lib/concordia-world-boss-spawns.js";
describe("SY-C34 world boss spawns + Dawn nemesis", () => {
  it("registry = real authored bosses; no schedule = honest-empty, no fake spawn", () => {
    const reg = worldBossRegistry();
    assert.deepEqual(reg.map((b) => b.id).sort(),
      ["hollow_warden", "tide_colossus"]);
    assert.equal(reg.find((b) => b.id === "tide_colossus").baseHp, 6000);
    for (const b of reg) assert.equal(b.land, null);
    const empty = bossSpawnBoard({});
    assert.equal(empty.honestEmpty, true);
    assert.deepEqual(empty.spawns, []);
    assert.match(empty.emptyReason, /no spawn invented/);
  });
  it("caller schedule states derive; unknown boss + missing time refused", () => {
    const board = bossSpawnBoard({ nowEpoch: 1500,
      windowSeconds: 1000, schedule: [
        { bossId: "tide_colossus", startsAtEpoch: 1000 },
        { bossId: "hollow_warden", startsAtEpoch: 5000 },
        { bossId: "TEST_fake_boss", startsAtEpoch: 1000 },
        { bossId: "hollow_warden" }] });
    assert.equal(board.spawns.length, 2);
    assert.equal(board.spawns[0].state, "active-window");
    assert.equal(board.spawns[1].state, "upcoming");
    assert.equal(board.counts.refused, 2);
    assert.match(board.spawns[0].windowBasis, /caller-supplied/);
    const passed = bossSpawnBoard({ nowEpoch: 9999,
      windowSeconds: 1000,
      schedule: [{ bossId: "tide_colossus", startsAtEpoch: 1000 }] });
    assert.equal(passed.spawns[0].state, "window-passed");
  });
  it("Dawn nemesis: real ideological_nemesis rows, deduped, not spawnable", () => {
    const npcs = JSON.parse(read("content/world/superhero/npcs.json"));
    const out = dawnNemesisLinks(npcs);
    assert.equal(out.counts.nemesisLinks, 1);
    assert.deepEqual(out.links[0].pair,
      ["enforcer_elias", "luminary_vesper"]);
    assert.equal(out.links[0].spawnable, false);
    assert.match(out.links[0].note, /no nemesis boss/);
    assert.equal(dawnNemesisLinks([]).honestEmpty, true);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PlayWorldBossSpawns, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.play\.worldBossSpawns': false/);
  });
});
