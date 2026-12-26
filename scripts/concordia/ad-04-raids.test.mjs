import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createRaidStore, RAID_TUNING }
  from "../../server/lib/concordia-raids.js";
import { resolvedDamageCap } from "../../server/lib/combat-limits.js";
describe("AD-04 raids", () => {
  it("opens only CP-12 authored raids; scaling mirrors MU-M08", () => {
    const s = createRaidStore();
    assert.deepEqual(s.rosterIds().sort(),
      ["raid:hollow_warden", "raid:tide_colossus"]);
    assert.equal(s.open({ raidId: "raid:invented",
      party: { members: ["a", "b"] } }).reason, "unknown-raid");
    const r = s.open({ raidId: "raid:tide_colossus",
      party: { id: "TEST-party", members: ["a", "b", "c"] } });
    assert.equal(r.ok, true);
    // 6000 x 1 x (1 + 2*0.6) = 13200
    assert.equal(r.raid.encounter.maxHp, 13200);
    assert.equal(r.raid.ccMoved, 0);
  });
  it("party bounds are tuning-pending proposals, enforced as labelled", () => {
    const s = createRaidStore();
    const r = s.open({ raidId: "raid:hollow_warden",
      party: { members: ["solo"] } });
    assert.equal(r.reason, "party-size-out-of-proposal-bounds");
    assert.equal(r.tuningPending, true);
    assert.equal(RAID_TUNING.tuningPending, true);
  });
  it("defeat: authored lockout + record-only loot, cap rejects whole", () => {
    const s = createRaidStore();
    const open = s.open({ raidId: "raid:hollow_warden",
      party: { members: ["a", "b"] }, nowMs: 0 });
    const id = open.raid.id;
    const cap = resolvedDamageCap();
    const over = s.hit({ instanceId: id, userId: "a",
      damage: cap + 1 });
    assert.equal(over.reason, "damage_cap_exceeded");
    assert.equal(s.hit({ instanceId: id, userId: "outsider",
      damage: 1 }).reason, "not-a-raid-member");
    let last;
    for (let i = 0; i < 100 && (!last || last.raid.status === "active"); i++)
      last = s.hit({ instanceId: id, userId: i % 2 ? "a" : "b",
        damage: cap, nowMs: 1000 });
    assert.equal(last.raid.status, "defeated");
    assert.equal(last.raid.lootEligibility.recordOnly, true);
    assert.deepEqual(last.raid.lootEligibility.itemsMinted, []);
    assert.equal(last.raid.lootEligibility.ccMoved, 0);
    assert.equal(s.lockoutFor("raid:hollow_warden", "a", 1000).locked,
      true);
    assert.equal(s.lockoutFor("raid:hollow_warden", "a",
      1000 + 18 * 3600_000 + 1).locked, false);
    const again = s.open({ raidId: "raid:hollow_warden",
      party: { members: ["a", "c"] }, nowMs: 2000 });
    assert.equal(again.reason, "member-locked-out");
    assert.equal(again.lockoutH, 18);
  });
  it("abandon: no lockout, terminal state refuses hits", () => {
    const s = createRaidStore();
    const open = s.open({ raidId: "raid:tide_colossus",
      party: { members: ["a", "b"] } });
    assert.equal(s.abandon({ instanceId: open.raid.id }).ok, true);
    assert.equal(s.hit({ instanceId: open.raid.id, userId: "a",
      damage: 1 }).reason, "raid-not-active");
    assert.equal(s.lockoutFor("raid:tide_colossus", "a").locked, false);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PlayRaids, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.play\.raids': false/);
  });
});
