import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { compileRaidRoster, raidById, RAID_TUNING }
  from "../../server/lib/concordia-raid-roster.js";
describe("CP-12 raid roster", () => {
  it("real registry: exactly 2 authored raids, lockouts authored", () => {
    const r = compileRaidRoster();
    assert.equal(r.counts.authoredRaids, 2);
    assert.deepEqual(r.raids.map((x) => x.bossId).sort(),
      ["hollow_warden", "tide_colossus"]);
    assert.equal(raidById("raid:hollow_warden").lockoutH, 18);
    assert.equal(raidById("raid:tide_colossus").lockoutH, 24);
    assert.equal(r.counts.landAssigned, 0);
    assert.match(raidById("raid:tide_colossus").landNote, /Q14/);
    assert.equal(raidById("raid:invented"), null);
  });
  it("target slots beyond authored are honest-empty, gap named", () => {
    const r = compileRaidRoster({ targetSlots: 6 });
    assert.equal(r.gap, 4);
    assert.equal(r.emptySlots.length, 4);
    assert.ok(r.emptySlots.every((s) => s.raidId === null));
    assert.equal(compileRaidRoster().gap, null);
  });
  it("party size tuning-pending, never invented; CP-03 labelled", () => {
    assert.equal(RAID_TUNING.partySize, null);
    assert.equal(RAID_TUNING.tuningPending, true);
    assert.ok(compileRaidRoster().raids
      .every((x) => x.partySize === null));
    assert.match(compileRaidRoster().cp03, /NOT FOUND/);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentRaidRoster, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.raidRoster': false/);
  });
});
