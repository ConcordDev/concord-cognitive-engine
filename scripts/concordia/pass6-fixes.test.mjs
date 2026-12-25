// Concordia Pass 6 pin: RE-AUDIT-5 pin/identity/docs fixes, executed.
// Combat identity residual: combat:kill attacker/killer and
// npc:attack npcId/attacker-alt must never be recorded from payload.
// Attacker semantics force to authenticated user; npcId records
// only when validated against world_npcs in the dispatch world,
// otherwise refused named (production adapter) or stripped
// (pure consumer without validator). Ack applied:false (P0-14).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { concordiaSystemCatalog, dispatchConcordiaSystem }
  from "../../server/lib/concordia-integration-index.js";
import { createCombatEventConsumer }
  from "../../server/lib/concordia-combat-events.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

// Fake world_npcs registry: one known NPC in concordia-hub.
const fakeDb = { prepare(sql) {
  assert.match(sql, /FROM world_npcs/);
  return { get(id, worldA, worldB) {
    return id === "TEST-npc" && (worldA === null || worldB === "concordia-hub")
      ? { id: "TEST-npc" } : undefined;
  } };
} };

async function combat({ kind, payload, db = fakeDb, userId = "TEST-u1",
    flags = null, worldId = "concordia-hub" }) {
  const entry = concordiaSystemCatalog().find((s) => s.id === "combat-events");
  return dispatchConcordiaSystem({
    db, userId, worldId, system: "combat-events", action: "consume",
    requireMasterFlag: true,
    flags: flags ?? { "cf.net.systemClient": true, [entry.flag]: true },
    input: { kind, payload },
  });
}

test("combat:kill attacker/killer forced to authenticated user (spoof executed)", async () => {
  const spoof = await combat({ kind: "combat:kill", payload: {
    attackerId: "victim-user", killerId: "victim-user",
    killer: { id: "victim-user" }, victimId: "dummy", damage: 9, ts: 7 } });
  assert.equal(spoof.ok, true, JSON.stringify(spoof).slice(0, 300));
  assert.equal(spoof.ack.attackerId, "TEST-u1");
  assert.equal(spoof.ack.killerId, "TEST-u1");
  assert.equal(spoof.ack.applied, false);
  assert.doesNotMatch(spoof.ack.dedupeKey, /victim-user/);
  assert.match(spoof.ack.dedupeKey, /TEST-u1/);
  // Dedupe stable under a different spoof (derived key, same ts).
  const again = await combat({ kind: "combat:kill", payload: {
    attackerId: "someone-else", killerId: "someone-else",
    victimId: "dummy", damage: 9, ts: 7 } });
  assert.equal(again.duplicate, true);
  assert.equal(again.ack.attackerId, "TEST-u1");
  // Guest identity forced the same way.
  const guest = await combat({ kind: "combat:kill", userId: "unity-local-guest",
    payload: { attackerId: "victim-user", victimId: "dummy2", ts: 8 } });
  assert.equal(guest.ack.attackerId, "unity-local-guest");
  assert.doesNotMatch(guest.ack.dedupeKey, /victim-user/);
});

test("npc:attack npcId validated vs registry; alt fields never recorded", async () => {
  // Known NPC: attacker-alt + target spoof stripped/forced.
  const known = await combat({ kind: "npc:attack", payload: {
    npcId: "TEST-npc", attackerId: "victim-user", killerId: "victim-user",
    targetId: "victim-user", damage: 10, ts: 11 } });
  assert.equal(known.ok, true, JSON.stringify(known).slice(0, 300));
  assert.equal(known.ack.npcId, "TEST-npc");
  assert.equal(known.ack.targetId, "TEST-u1");
  assert.equal(known.ack.identityValidated, true);
  assert.equal(known.ack.applied, false);
  assert.doesNotMatch(known.ack.dedupeKey, /victim-user/);
  const again = await combat({ kind: "npc:attack", payload: {
    npcId: "TEST-npc", attackerId: "other-spoof", targetId: "other-spoof",
    damage: 10, ts: 11 } });
  assert.equal(again.duplicate, true, "dedupe stable under alt spoof");
  // Unknown NPC refused named, never recorded.
  const unknown = await combat({ kind: "npc:attack", payload: {
    npcId: "victim-user", targetId: "TEST-u1", damage: 10, ts: 12 } });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, "unknown-npc");
  // Known id in the wrong world is unknown there.
  const wrongWorld = await combat({ kind: "npc:attack", worldId: "elsewhere",
    payload: { npcId: "TEST-npc", damage: 10, ts: 13 } });
  assert.equal(wrongWorld.ok, false);
  assert.equal(wrongWorld.reason, "unknown-npc");
  // Attacker-alt never substitutes for npcId.
  const altOnly = await combat({ kind: "npc:attack", payload: {
    attackerId: "TEST-npc", targetId: "TEST-u1", damage: 10, ts: 14 } });
  assert.equal(altOnly.ok, false);
  assert.equal(altOnly.reason, "missing-field");
  assert.equal(altOnly.field, "npcId");
  // No db in dispatch ctx: refuse db_unavailable, record nothing.
  const noDb = await combat({ kind: "npc:attack", db: null, payload: {
    npcId: "TEST-npc", damage: 10, ts: 15 } });
  assert.equal(noDb.ok, false);
  assert.equal(noDb.reason, "db_unavailable");
  // Flag-offs unchanged for both kinds.
  const entry = concordiaSystemCatalog().find((s) => s.id === "combat-events");
  for (const kind of ["combat:kill", "npc:attack"]) {
    const payload = kind === "combat:kill"
      ? { attackerId: "victim-user", victimId: "dummy", ts: 21 }
      : { npcId: "TEST-npc", damage: 1, ts: 21 };
    const masterOff = await combat({ kind, payload,
      flags: { [entry.flag]: true } });
    assert.equal(masterOff.reason, "flag_off", kind + " master-off");
    assert.equal(masterOff.flag, "cf.net.systemClient");
    const perOff = await combat({ kind, payload,
      flags: { "cf.net.systemClient": true } });
    assert.equal(perOff.reason, "flag_off", kind + " per-off");
    assert.equal(perOff.flag, entry.flag);
  }
  // Pure consumer without validator strips npcId from ack + dedupe.
  const pure = createCombatEventConsumer();
  const stripped = pure.consume("npc:attack",
    { npcId: "victim-user", attackerId: "victim-user",
      targetId: "victim-user", damage: 3, ts: 31 }, 0, "TEST-u1");
  assert.equal(stripped.ok, true);
  assert.equal(stripped.ack.npcId, null);
  assert.equal(stripped.ack.targetId, "TEST-u1");
  assert.equal(stripped.ack.identityValidated, false);
  assert.doesNotMatch(stripped.ack.dedupeKey, /victim-user/);
  // Unauthenticated hit/kill refuse rather than record claimed attacker.
  assert.equal(pure.consume("combat:kill",
    { attackerId: "victim-user", victimId: "dummy" }, 0).reason,
    "auth_required");
  assert.equal(pure.consume("combat:hit",
    { attackerId: "victim-user", victimId: "dummy", damage: 1 }, 0).reason,
    "auth_required");
});

test("docs arithmetic 2+9+5+1=17 and CI-17 licence caveat wording", () => {
  const sweepMd = read("docs/concordia/CONVENTION-SWEEP-PASS3.md");
  assert.match(sweepMd, /17\ncandidates classified: 2 relabel \+ 9 flag-enablement \+ 5 clause-met\n\+ 1 AU-03 audit-executed = 17/);
  assert.doesNotMatch(sweepMd, /16\ncandidates classified/);
  const sweepCsv = read("docs/concordia/CONVENTION-SWEEP-PASS3.csv");
  const ci17 = sweepCsv.split("\n").find((l) => l.startsWith("CI-17,"));
  assert.ok(ci17, "CI-17 sweep row");
  assert.match(ci17,
    /marketplace licence gate is FF_ASSET_LICENSE_GATE-armed, default OFF = everything allowed until FF armed/);
  assert.match(ci17, /spellbook tradeable-only path is unconditional only/);
  // Gate stays unarmed by default in code (wording only, Ramaj call).
  const gate = read("server/lib/asset-license-gate.js");
  assert.match(gate, /FF_ASSET_LICENSE_GATE/);
  assert.doesNotMatch(gate, /FF_ASSET_LICENSE_GATE\s*\?\?\s*"(1|true)"/);
});
