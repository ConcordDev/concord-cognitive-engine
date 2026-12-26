import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { compileDungeonRoster, DUNGEON_TARGET }
  from "../../server/lib/concordia-dungeon-roster.js";
describe("AD-03 dungeon roster", () => {
  it("reconciles: 2 authored + 33 gap = ~35 target", () => {
    const lands = fs.readdirSync(path.join(ROOT, "content/world"),
      { withFileTypes: true }).filter((d) => d.isDirectory()
        && !d.name.startsWith("_")).map((d) => d.name).sort();
    const r = compileDungeonRoster({ landIds: lands });
    assert.equal(DUNGEON_TARGET, 35);
    assert.equal(r.reconciliation.authored, 2);
    assert.equal(r.reconciliation.gap, 33);
    assert.equal(r.reconciliation.reconciles, true);
    assert.deepEqual(r.dungeons.map((d) => d.dungeonId),
      ["hollow_warden", "tide_colossus"]);
    assert.equal(r.counts.landsWithDungeons, 0);
    assert.ok(r.perLand.every((l) => l.honestEmpty));
    assert.deepEqual(r.unassigned.sort(),
      ["hollow_warden", "tide_colossus"]);
  });
  it("no land invented; smaller target still reconciles", () => {
    const r = compileDungeonRoster({ target: 2 });
    assert.equal(r.reconciliation.gap, 0);
    assert.ok(r.dungeons.every((d) => d.land === null));
    assert.match(r.dungeons[0].landNote, /not placed by guess/);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PlayDungeonRoster, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.play\.dungeonRoster': false/);
  });
});
