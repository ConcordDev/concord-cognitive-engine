// Concordia integration Phase 4 pin: every Phase-4 wire system (B15
// MMO + B16 companions/raids/dungeons/localization/accessibility) is
// reachable through the real consumer dispatch (flag-off refuses,
// flag-on executes real module behaviour on real authored content /
// TEST rows), recomputed counts + money/honest-empty/identity-spoof/
// server-truth refusals are pinned, MMO presence + anti-cheat + raid
// + localization/accessibility run through the real gateway
// websocket concordia:system path (legacy party:request untouched),
// AU-03 accessibility violations before/after are pinned exact
// (4 -> 0), and the C# Phase-4 composition covers all 20 inventory
// classes with behaviour-invoking probes (structural; EditMode/
// runner/editor proof is proof-blocked, not claimed here). GATE-6 is
// NOT claimed passed. No Phase-4 system reads/writes DB tables, so
// there is no db op to refuse db_unavailable; session state
// (anti-cheat log, safety store, dungeon/raid instances) is per
// user/world consumer state. TEST data only where rows are supplied;
// content defaults are the real authored files.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serverDep } from "./test-deps.mjs";
import {
  concordiaSystemCatalog, dispatchConcordiaSystem,
} from "../../server/lib/concordia-integration-index.js";
import { mountGodotGateway } from "../../server/lib/godot-gateway.js";
import { sampleRenderedHeight } from "../../server/lib/world-terrain.js";
import { auditPalettes, accessibilityAudit, CONTRAST_MIN }
  from "../../server/lib/concordia-accessibility-audit.js";
import { ambientDensity }
  from "../../server/lib/concordia-ambient-density.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const AURA = path.join(ROOT,
  "apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/Aura");
const ground = (x, z) => ({ x, y: sampleRenderedHeight(x, z), z });

// id -> { flag (verified vs hello/header/ConcordiaFlags), steps }
// Step: [action, input] expects ok:true; [action, input, {reason}]
// expects that named honest refusal (companions recruit: CP-11
// registry honest-empty, no companion invented).
const CASES = {
  // B15 MMO
  "anti-cheat-basics": { flag: "cf.net.antiCheat", steps: [
    ["checkMove", { next: ground(0, 0), nowMs: 1000 }],
    ["checkMove", { next: ground(3, 0), dtMs: 1000, nowMs: 2000 }],
    ["violations", {}]] },
  "nameplates": { flag: "cf.ui.nameplates", steps: [
    ["plates", { players: [{ userId: "TEST-plate-a", displayName: "A" },
      { userId: "TEST-plate-b" }] }],
    ["action", { targetId: "TEST-plate-b", action: "block" }],
    ["plates", { players: [{ userId: "TEST-plate-a", displayName: "A" },
      { userId: "TEST-plate-b" }] }]] },
  "overflow-instances": { flag: "cf.net.overflowInstances", steps: [
    ["assign", { cellKey: "0,0", population: 250 }],
    ["assign", { cellKey: "0,0", population: 10 }]] },
  "party-dungeon": { flag: "cf.social.partyDungeon", steps: [
    ["open", { party: { id: "TEST-party", members: [
      "TEST-party-dungeon", "TEST-ally"] }, nowMs: 1000 }],
    ["lockout", { nowMs: 1000 }]] },
  "party-hud": { flag: "cf.ui.partyHud", steps: [
    ["hud", { party: { id: "TEST-party", leaderId: "TEST-party-hud",
        members: ["TEST-party-hud", "TEST-ally"] },
      vitalsByUser: { "TEST-party-hud": { hp: 50, maxHp: 100 } } }]] },
  "remote-players": { flag: "cf.net.remotePlayers", steps: [
    ["derive", { nowMs: 10000, streams: {
      "TEST-remote": [{ x: 0, y: 0, z: 0, atMs: 9000 },
        { x: 10, y: 0, z: 0, atMs: 11000 }],
      "TEST-stale": [{ x: 0, y: 0, z: 0, atMs: 1000 }] } }]] },
  // B16 companions/raids/dungeons/localization/accessibility
  "accessibility-audit": { flag: "cf.ui.accessibilityAudit", steps: [
    ["palettes", {}],
    ["settings", { settings: { textScale: 99, paletteMode: "nope",
      reducedMotion: true } }],
    ["subtitles", { lines: [{ speaker: "TEST", text: "TEST line" }] }],
    ["audit", { lines: [{ speaker: "TEST", text: "TEST line" }] }]] },
  "companions": { flag: "cf.play.companions", steps: [
    ["registry", {}],
    ["recruit", { companionId: "TEST-no-such-companion" },
      { reason: "unknown-companion-not-in-cp11-registry" }],
    ["state", {}]] },
  "dungeon-roster": { flag: "cf.play.dungeonRoster", steps: [
    ["roster", {}],
    ["encounter", { dungeonId: "hollow_warden" }]] },
  "localization": { flag: "cf.ui.localization", steps: [
    ["report", {}],
    ["validate", { locale: "TEST-xx", translations: {} }],
    ["localize", { locale: "TEST-xx",
      key: "quest.a_new_compact.title.1" }]] },
  "raids": { flag: "cf.play.raids", steps: [
    ["roster", {}],
    ["open", { raidId: "raid:tide_colossus", nowMs: 1000,
      party: { members: ["TEST-raids", "TEST-ally"] } }],
    ["lockout", { raidId: "raid:tide_colossus", nowMs: 1000 }]] },
};

test("catalog: exactly 11 Phase-4 systems, prior 114 intact, total 136, library/test-only excluded", () => {
  const catalog = concordiaSystemCatalog();
  assert.equal(catalog.length, 136);
  const byPhase = (p) => catalog.filter((s) => s.phase === p);
  assert.equal(byPhase(1).length, 37);
  assert.equal(byPhase(2).length, 22);
  assert.equal(byPhase(3).length, 55);
  const phase4 = byPhase(4);
  assert.equal(phase4.length, 11);
  assert.deepEqual(phase4.map((s) => s.id).sort(),
    Object.keys(CASES).sort());
  for (const s of phase4) {
    assert.equal(s.flag, CASES[s.id].flag, s.id);
    assert.ok(s.ticket, s.id);
    assert.ok(s.actions.length >= 1, s.id);
  }
  const ids = new Set(catalog.map((s) => s.id));
  for (const excluded of ["gate6-checklist", "cloud-streaming-spike",
    "load-bots", "two-client-test"])
    assert.ok(!ids.has(excluded), `${excluded} must stay unregistered`);
  // Flags verified against hello advertisement source (default OFF).
  const bridge = fs.readFileSync(
    path.join(ROOT, "server/lib/unity-bridge.js"), "utf8");
  for (const s of phase4)
    assert.ok(bridge.includes(`'${s.flag}': false`),
      `${s.flag} not default-off in hello flags`);
});

test("flag-off: all 11 Phase-4 systems refuse flag_off, module code never runs", async () => {
  for (const [id, c] of Object.entries(CASES)) {
    const [action, input] = c.steps[0];
    const res = await dispatchConcordiaSystem({
      userId: `TEST-${id}`, worldId: "TEST-world",
      system: id, action, input, flags: {} });
    assert.equal(res.ok, false, id);
    assert.equal(res.reason, "flag_off", id);
    assert.equal(res.flag, c.flag, id);
    assert.equal(res.legacy, true, id);
  }
});

test("flag-on: representative operation of all 11 executes real behaviour (companions named honest refusal)", async () => {
  for (const [id, c] of Object.entries(CASES)) {
    let last = null;
    for (const [action, input, expect] of c.steps) {
      last = await dispatchConcordiaSystem({
        userId: `TEST-${id}`, worldId: "TEST-world",
        system: id, action, input, flags: { [c.flag]: true } });
      assert.notEqual(last.reason, "unknown_system", `${id}.${action}`);
      assert.notEqual(last.reason, "unknown_action", `${id}.${action}`);
      assert.notEqual(last.reason, "flag_off", `${id}.${action}`);
      assert.notEqual(last.reason, "system_failed",
        `${id}.${action}: ${last.error ?? ""}`);
      if (expect?.reason) {
        assert.equal(last.ok, false, `${id}.${action}`);
        assert.equal(last.reason, expect.reason, `${id}.${action}`);
      } else {
        assert.equal(last.ok, true,
          `${id}.${action} expected ok, got ${JSON.stringify(last).slice(0, 400)}`);
      }
    }
    assert.ok(last, id);
  }
});

test("counts recomputed; money/honest-empty/identity/server-truth/accessibility before-after pinned", async () => {
  const d = (system, action, input = {}, userId = "TEST-counts") =>
    dispatchConcordiaSystem({ userId, worldId: "TEST-world",
      system, action, input, flags: { [CASES[system].flag]: true } });

  // Companions census recomputed: 137 NPCs / 32 creatures / 0 markers.
  const registry = await d("companions", "registry");
  assert.equal(registry.census.npcRows, 137);
  assert.equal(registry.census.creatureRows, 32);
  assert.equal(registry.census.questRows, 135);
  assert.equal(registry.counts.companions, 0);
  assert.equal(registry.honestEmpty, true);
  assert.match(registry.emptyReason, /none invented/);
  const recruit = await d("companions", "recruit",
    { companionId: "TEST-invented",
      registry: { companions: [{ id: "TEST-invented" }] } });
  assert.equal(recruit.ok, false); // caller registry never accepted
  assert.equal(recruit.reason, "unknown-companion-not-in-cp11-registry");
  assert.equal(recruit.registrySize, 0);
  assert.equal(recruit.callerRegistryStripped, true);
  const command = await d("companions", "command", { command: "follow" });
  assert.equal(command.reason, "no-active-companion");

  // Dungeon roster: 2 authored + 33 gap, never invented.
  const roster = await d("dungeon-roster", "roster");
  assert.deepEqual(roster.dungeons.map((x) => [x.dungeonId, x.baseHp]),
    [["hollow_warden", 4000], ["tide_colossus", 6000]]);
  assert.deepEqual(
    [roster.reconciliation.target, roster.reconciliation.authored,
     roster.reconciliation.gap, roster.reconciliation.reconciles],
    [35, 2, 33, true]);
  assert.ok(roster.dungeons.every((x) => x.land === null));
  const unknownDungeon = await d("dungeon-roster", "encounter",
    { dungeonId: "TEST-invented-dungeon" });
  assert.equal(unknownDungeon.reason, "unknown-dungeon");
  assert.equal(unknownDungeon.gap, 33);

  // Raids: exactly the 2 authored bosses; HP from real definitions.
  const raidRoster = await d("raids", "roster");
  assert.deepEqual(raidRoster.raids.map((r) => [r.raidId, r.name, r.baseHp]),
    [["raid:hollow_warden", "The Hollow Warden", 4000],
     ["raid:tide_colossus", "Tide Colossus", 6000]]);
  assert.equal(raidRoster.counts.authoredRaids, 2);
  assert.ok(raidRoster.raids.every((r) => r.partySize === null));
  const raid = await d("raids", "open",
    { raidId: "raid:tide_colossus", nowMs: 1000,
      party: { members: ["TEST-counts", "TEST-ally"] } }, "TEST-counts");
  assert.equal(raid.ok, true);
  assert.equal(raid.raid.encounter.maxHp, 9600); // 6000 x (1+0.6)
  assert.equal(raid.ccMoved, 0);
  const raidId = raid.raid.id;
  const spoofHit = await d("raids", "hit",
    { instanceId: raidId, damage: 100, userId: "victim" }, "TEST-counts");
  assert.equal(spoofHit.ok, true);
  assert.deepEqual(Object.keys(spoofHit.raid.encounter.damageBy),
    ["TEST-counts"]); // hitter forced ctx, victim spoof ignored
  const overCap = await d("raids", "hit",
    { instanceId: raidId, damage: 99999 }, "TEST-counts");
  assert.equal(overCap.reason, "damage_cap_exceeded");
  const outsiderHit = await d("raids", "hit",
    { instanceId: raidId, damage: 10 }, "TEST-outsider");
  assert.equal(outsiderHit.ok, false); // own session store: unknown
  const unknownRaid = await d("raids", "open",
    { raidId: "raid:TEST-invented",
      party: { members: ["TEST-counts", "TEST-ally"] } });
  assert.equal(unknownRaid.reason, "unknown-raid");
  const soloRaid = await d("raids", "open",
    { raidId: "raid:hollow_warden",
      party: { members: ["TEST-counts"] } });
  assert.equal(soloRaid.reason, "party-size-out-of-proposal-bounds");
  assert.equal(soloRaid.tuningPending, true);
  const notInParty = await d("raids", "open",
    { raidId: "raid:hollow_warden",
      party: { members: ["TEST-a", "TEST-b"] } });
  assert.equal(notInParty.reason, "viewer-not-in-party");

  // Party dungeon: authored Hollow Warden, loot record-only.
  const dungeon = await d("party-dungeon", "open",
    { party: { members: ["TEST-counts", "TEST-ally"] }, nowMs: 1000 });
  assert.equal(dungeon.ok, true);
  assert.equal(dungeon.instance.encounter.maxHp, 6400); // 4000 x 1.6
  assert.equal(dungeon.ccMoved, 0);
  const dHit = await d("party-dungeon", "hit",
    { instanceId: dungeon.instance.id, damage: 100, userId: "victim" });
  assert.equal(dHit.ok, true);
  assert.equal(dHit.userId, "TEST-counts");
  const dOutsider = await d("party-dungeon", "open",
    { party: { members: ["TEST-a", "TEST-b"] } });
  assert.equal(dOutsider.reason, "viewer-not-in-party");

  // Localization: 210 strings / 60 root quests, 0 locales, missing named.
  const loc = await d("localization", "report");
  assert.deepEqual(
    [loc.counts.strings, loc.counts.quests, loc.counts.problems],
    [210, 60, 0]);
  assert.deepEqual(loc.suppliedLocales, []);
  assert.match(loc.localesNote, /no fake locale/);
  const validate = await d("localization", "validate",
    { locale: "TEST-xx", translations: {} });
  assert.equal(validate.total, 210);
  assert.equal(validate.translated, 0);
  assert.equal(validate.missing.total, 210); // every key named missing
  assert.equal(validate.complete, false);
  const firstKey = loc.keys.rows[0];
  const fallback = await d("localization", "localize",
    { locale: "TEST-xx", key: firstKey });
  assert.equal(fallback.localeUsed, "en");
  assert.equal(fallback.fellBack, true);
  assert.ok(fallback.text.length > 0);
  const noKey = await d("localization", "localize",
    { locale: "en", key: "quest.TEST-nope.title.1" });
  assert.equal(noKey.localeUsed, null);
  assert.match(noKey.reason, /key shown, named/);

  // Anti-cheat log-only: teleport recorded, accepted, never punished;
  // enforce + token client assertions stripped/refused by name.
  const acUser = "TEST-anticheat";
  await d("anti-cheat-basics", "checkMove",
    { next: ground(0, 0), nowMs: 1000 }, acUser);
  const teleport = await d("anti-cheat-basics", "checkMove",
    { next: ground(1000, 0), dtMs: 1000, nowMs: 2000,
      enforce: true, userId: "victim" }, acUser);
  assert.equal(teleport.ok, true); // log-only: accepted, not rejected
  assert.deepEqual(teleport.violations, ["speed-bound-exceeded"]);
  assert.equal(teleport.mode, "log-only");
  assert.equal(teleport.punished, false);
  assert.equal(teleport.enforceStripped, true);
  assert.equal(teleport.userId, acUser);
  const violations = await d("anti-cheat-basics", "violations", {}, acUser);
  assert.equal(violations.count, 1);
  assert.equal(violations.violations[0].enforced, false);
  const token = await d("anti-cheat-basics", "teleportToken", {}, acUser);
  assert.equal(token.reason, "teleport-token-server-issued-only");

  // Overflow deterministic + capacity tuning-pending + party strip.
  const o1 = await d("overflow-instances", "assign",
    { cellKey: "0,0", population: 250, userId: "victim",
      partyInstance: "0,0#1" });
  const o2 = await d("overflow-instances", "assign",
    { cellKey: "0,0", population: 250 });
  assert.equal(o1.instanceId, o2.instanceId); // resume-stable
  assert.equal(o1.userId, "TEST-counts"); // assignee forced ctx
  assert.equal(o1.partyInstanceStripped, true);
  assert.equal(o1.capacityTuningPending, true);
  assert.equal(o1.tuning.tuningPending, true);
  assert.equal(o1.presenceKey, o1.instanceId);
  const under = await d("overflow-instances", "assign",
    { cellKey: "0,0", population: 99 });
  assert.equal(under.instanceId, "0,0#0");
  assert.equal(under.overflow, false);

  // Nameplates: viewer forced, blocked excluded, report pending.
  const npUser = "TEST-nameplates";
  const plates = await d("nameplates", "plates",
    { viewerId: "victim", players: [
      { userId: npUser, displayName: "Self" },
      { userId: "TEST-other" }] }, npUser);
  assert.equal(plates.viewerId, npUser);
  assert.deepEqual(plates.plates.map((p) => p.userId), ["TEST-other"]);
  assert.equal(plates.plates[0].displayName, null); // never invented
  const report = await d("nameplates", "action",
    { targetId: "TEST-other", action: "report", category: "spam",
      viewerId: "victim" }, npUser);
  assert.equal(report.ok, true);
  assert.equal(report.report.reporterId, npUser);
  assert.equal(report.report.status, "pending"); // no outcome claimed
  await d("nameplates", "action",
    { targetId: "TEST-other", action: "block" }, npUser);
  const afterBlock = await d("nameplates", "plates",
    { players: [{ userId: "TEST-other" }] }, npUser);
  assert.equal(afterBlock.count, 0);

  // Party HUD: missing server hp null, viewer must be in party.
  const hud = await d("party-hud", "hud",
    { party: { leaderId: "TEST-counts",
        members: ["TEST-counts", "TEST-ally"] },
      vitalsByUser: { "TEST-counts": { hp: 25, maxHp: 100 } } });
  assert.equal(hud.rows[0].barFraction, 0.25);
  assert.equal(hud.rows[1].hp, null);
  assert.equal(hud.rows[1].barFraction, null); // never rendered full
  const hudOutsider = await d("party-hud", "hud",
    { party: { members: ["TEST-a", "TEST-b"] } });
  assert.equal(hudOutsider.reason, "viewer-not-in-party");

  // Remote players: interpolation, stale expiry, self excluded.
  const remote = await d("remote-players", "derive",
    { nowMs: 10000, streams: {
      "TEST-counts": [{ x: 9, y: 9, z: 9, atMs: 10000 }],
      "TEST-remote": [{ x: 0, y: 0, z: 0, atMs: 9000 },
        { x: 10, y: 0, z: 0, atMs: 11000 }],
      "TEST-stale": [{ x: 0, y: 0, z: 0, atMs: 1000 }],
      "TEST-empty": [] } });
  assert.equal(remote.selfExcluded, true);
  const byId = Object.fromEntries(remote.players.map((p) => [p.userId, p]));
  assert.equal(byId["TEST-remote"].pos.x, 5);
  assert.equal(byId["TEST-remote"].mode, "interpolated");
  assert.equal(byId["TEST-stale"].present, false);
  assert.equal(byId["TEST-stale"].reason, "stale-expired");
  assert.equal(byId["TEST-empty"].reason, "no-samples");

  // Accessibility before/after exact: before (pre-fix audit, recorded
  // Phase-4 start) 4 violations = palette okabe-ito player #0072B2
  // 3.567 < AA 4.5 + motion unguarded ambient-density/phase2/phase3
  // adapters, scanned 218, compliant 6. After fixes: 0 violations.
  const palettes = auditPalettes();
  assert.equal(palettes.counts.rolePairs, 12);
  assert.equal(palettes.violations.length, 0);
  assert.equal(palettes.clean, true);
  const okabe = palettes.modes.find((m) => m.mode === "okabe-ito");
  const player = okabe.roles.find((r) => r.role === "player");
  assert.equal(player.hex, "#1F8AC0"); // AA derivative, deviation named
  assert.ok(player.ratio >= CONTRAST_MIN, String(player.ratio));
  assert.ok(Math.abs(player.ratio - 4.805) < 0.01, String(player.ratio));
  const dir = path.join(ROOT, "server/lib");
  const sources = fs.readdirSync(dir)
    .filter((f) => f.startsWith("concordia-") && f.endsWith(".js"))
    .sort().map((f) => ({ name: f,
      text: fs.readFileSync(path.join(dir, f), "utf8") }));
  const audit = accessibilityAudit({ sources });
  assert.equal(audit.counts.violations, 0, JSON.stringify(audit.violations));
  assert.equal(audit.clean, true);
  assert.equal(audit.counts.motionScanned, sources.length);
  assert.ok(audit.motion.compliant
    .some((c) => c.name === "concordia-ambient-density.js"));
  // Reduced-motion gate behaviour: animated 0, static = active,
  // default derivation unchanged.
  const npcs = Array.from({ length: 40 }, (_, i) => ({
    id: "TEST-npc-" + i, archetype: i % 2 ? "guard" : "baker",
    distanceM: i * 5 }));
  const densityDefault = ambientDensity(
    { npcs, daySeed: "2026-12-24", phase: 0.25 });
  const densityReduced = ambientDensity(
    { npcs, daySeed: "2026-12-24", phase: 0.25, reducedMotion: true });
  assert.equal(densityReduced.counts.animated, 0);
  assert.equal(densityReduced.counts.static,
    densityReduced.counts.active);
  assert.equal(densityReduced.counts.population,
    densityDefault.counts.population);
  assert.equal(densityReduced.counts.active,
    densityDefault.counts.active);
  assert.equal(densityDefault.counts.static, 0);
  // Same audit through the consumer (real sources, not caller text).
  const auditViaConsumer = await d("accessibility-audit", "audit",
    { lines: [{ speaker: "TEST", text: "TEST line" }] });
  assert.equal(auditViaConsumer.counts.violations, 0);
  assert.ok(auditViaConsumer.presentationChecklist
    .every((c) => /proof-blocked/.test(c.proof)));
  const settings = await d("accessibility-audit", "settings",
    { settings: { textScale: 99, paletteMode: "okabe-ito",
      reducedMotion: true } });
  assert.equal(settings.settings.reducedMotion, true);
  assert.equal(settings.settings.paletteMode, "okabe-ito");
  assert.ok(settings.settings.textScale <= 1.6);
});

test("gateway websocket concordia:system: MMO presence + anti-cheat + raid + localization/accessibility + flag-off + legacy party untouched", async () => {
  const { WebSocket } = serverDep("ws");
  const helloFlags = {
    "cf.net.systemClient": true, // Pass 3 master gate (gateway-enforced)
    "cf.net.remotePlayers": true, "cf.net.antiCheat": true,
    "cf.play.raids": true, "cf.ui.localization": true,
    "cf.ui.accessibilityAudit": true };
  const server = http.createServer();
  const gateway = mountGodotGateway(server, {
    verifyToken: (t) => (t === "good" ? { userId: "TEST-gateway" } : null),
    getUser: (id) => ({ id, username: "tester" }),
    getHelloFlags: () => helloFlags,
    db: null,
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/godot-ws`);
  const frames = [];
  ws.on("message", (raw) => frames.push(JSON.parse(raw.toString())));
  const waitFor = async (evt, requestId) => {
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const f = frames.find((x) => x.evt === evt
        && (requestId === undefined || x.data.requestId === requestId));
      if (f) return f.data;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`timeout ${evt}/${requestId}: ${JSON.stringify(frames)}`);
  };
  const call = async (requestId, system, action, input) => {
    ws.send(JSON.stringify({ evt: "concordia:system", data: {
      system, action, worldId: "TEST-world", input, requestId } }));
    return waitFor("concordia:system:result", requestId);
  };
  try {
    await new Promise((r) => ws.once("open", r));
    ws.send(JSON.stringify({ evt: "auth", data: { token: "good" } }));

    // MMO presence: remote player interpolated, self stream excluded.
    const presence = await call("gw-presence", "remote-players", "derive",
      { nowMs: 10000, streams: {
        "TEST-gateway": [{ x: 9, y: 9, z: 9, atMs: 10000 }],
        "TEST-remote": [{ x: 0, y: 0, z: 0, atMs: 9000 },
          { x: 10, y: 0, z: 0, atMs: 11000 }] } });
    assert.equal(presence.ok, true, JSON.stringify(presence));
    assert.equal(presence.viewerId, "TEST-gateway");
    assert.equal(presence.selfExcluded, true);
    assert.equal(presence.players[0].pos.x, 5);

    // Anti-cheat over the wire: teleport logged, accepted, socket
    // user is the subject (payload victim ignored), never punished.
    await call("gw-ac-1", "anti-cheat-basics", "checkMove",
      { next: ground(0, 0), nowMs: 1000 });
    const ac = await call("gw-ac-2", "anti-cheat-basics", "checkMove",
      { next: ground(1000, 0), dtMs: 1000, nowMs: 2000,
        enforce: true, userId: "victim" });
    assert.equal(ac.ok, true, JSON.stringify(ac));
    assert.deepEqual(ac.violations, ["speed-bound-exceeded"]);
    assert.equal(ac.mode, "log-only");
    assert.equal(ac.punished, false);
    assert.equal(ac.userId, "TEST-gateway");

    // Raid over the wire: authored Tide Colossus, hitter = socket.
    const raid = await call("gw-raid-open", "raids", "open",
      { raidId: "raid:tide_colossus", nowMs: 1000,
        party: { members: ["TEST-gateway", "TEST-ally"] } });
    assert.equal(raid.ok, true, JSON.stringify(raid).slice(0, 300));
    assert.equal(raid.raid.encounter.maxHp, 9600);
    assert.equal(raid.ccMoved, 0);
    const hit = await call("gw-raid-hit", "raids", "hit",
      { instanceId: raid.raid.id, damage: 100, userId: "victim" });
    assert.equal(hit.ok, true);
    assert.deepEqual(Object.keys(hit.raid.encounter.damageBy),
      ["TEST-gateway"]);

    // Localization + accessibility over the wire.
    const loc = await call("gw-loc", "localization", "report", {});
    assert.equal(loc.ok, true);
    assert.deepEqual([loc.counts.strings, loc.counts.quests], [210, 60]);
    assert.deepEqual(loc.suppliedLocales, []);
    const palettes = await call("gw-a11y", "accessibility-audit",
      "palettes", {});
    assert.equal(palettes.ok, true);
    assert.equal(palettes.violations.length, 0);
    assert.equal(palettes.clean, true);

    // Flag-off through the gateway refuses (legacy path untouched).
    const off = await call("gw-flag-off", "companions", "registry", {});
    assert.equal(off.ok, false);
    assert.equal(off.reason, "flag_off");

    // Legacy party:request still answers on its own path (Phase 4
    // made no gateway edit; flag-off behaviour byte-identical).
    ws.send(JSON.stringify({ evt: "party:request",
      data: { worldId: "concordia-hub", x: 0, z: 0 } }));
    const legacy = await waitFor("party:data");
    assert.ok(legacy && typeof legacy === "object");
  } finally {
    ws.close(); gateway.close();
    await new Promise((r) => server.close(r));
  }
});

test("structural: phase4 module imports exactly the 11 wire modules (+ named substrates), no circular deps, library/test-only excluded", () => {
  const src = fs.readFileSync(
    path.join(ROOT, "server/lib/concordia-integration-phase4.js"), "utf8");
  const imports = [...src.matchAll(/from "\.\/(concordia-[a-z0-9-]+)\.js"/g)]
    .map((m) => m[1]).filter((n) => n !== "concordia-system-consumer");
  const wire = Object.keys(CASES).map((id) => `concordia-${id}`);
  // Named substrates beyond the 11 wire modules (documented in
  // header): social-safety MA-08 store, companions-content CP-11
  // census, raid-roster CP-12 authored bosses.
  const substrates = ["concordia-social-safety",
    "concordia-companions-content", "concordia-raid-roster"];
  assert.deepEqual([...new Set(imports)].sort(),
    [...wire, ...substrates].sort());
  assert.equal(imports.length, 14, imports.join(","));
  for (const lib of ["concordia-gate6-checklist",
    "concordia-cloud-streaming-spike", "concordia-load-bots",
    "concordia-two-client-test"])
    assert.ok(!imports.includes(lib), lib);
  assert.doesNotMatch(src, /^import[^\n]*(unity-bridge|domains\/|gateway)/m);
  assert.equal((src.match(/^reg\(/gm) || []).length, 11);
  const index = fs.readFileSync(
    path.join(ROOT, "server/lib/concordia-integration-index.js"), "utf8");
  assert.match(index, /^import "\.\/concordia-integration-phase4\.js";/m);
});

test("structural C#: all 20 Phase-4 classes described, probes invoke behaviour, flags exist, no Phase-1/2/3 duplicates", () => {
  const comp = fs.readFileSync(
    path.join(AURA, "ConcordiaAuraComposition.Phase4.cs"), "utf8");
  const core = fs.readFileSync(
    path.join(AURA, "ConcordiaAuraComposition.cs"), "utf8");
  const flagsSrc = fs.readFileSync(
    path.join(AURA, "ConcordiaFlags.cs"), "utf8");
  assert.match(comp, /static partial void AddPhase4\(List<Descriptor> systems\)/);
  assert.match(core, /static partial void AddPhase4\(List<Descriptor> systems\);/);
  assert.match(core, /AddPhase4\(systems\);/);
  const classes = ["AntiCheatBasics", "AoiInterest", "ChatPanel",
    "Gate6Checklist", "LoadBots", "MovementAuthority",
    "OverflowInstances", "PartyDungeon", "PartyHud", "PartyInvite",
    "PresenceVisibility", "RemoteCombat", "TwoClientTest",
    "AccessibilityAudit", "CloudStreamingSpike", "CompanionsContent",
    "DungeonRoster", "Localization", "RaidRoster", "Raids"];
  assert.equal(classes.length, 20);
  for (const name of classes) {
    assert.ok(comp.includes(`typeof(${name})`), `${name} descriptor missing`);
    const line = comp.split("\n").find((l) => l.includes(`typeof(${name})`));
    const beyondTypeof = line.replace(`typeof(${name})`, "");
    assert.ok(beyondTypeof.includes(`${name}.`)
      || beyondTypeof.includes(`new ${name}`),
      `${name} probe does not invoke behaviour: ${line}`);
    const classSrc = fs.readFileSync(path.join(AURA, `${name}.cs`), "utf8");
    for (const m of beyondTypeof.matchAll(
        new RegExp(`\\b${name}\\.(\\w+)`, "g")))
      assert.ok(new RegExp(`\\b${m[1]}\\b`).test(classSrc),
        `${name}.${m[1]} not in ${name}.cs`);
  }
  assert.equal((comp.match(/systems\.Add\(D\(/g) || []).length, 20);
  assert.equal((comp.match(/, true\)\); \/\//g) || []).length, 4,
    "exactly 4 library descriptors");
  assert.equal((comp.match(/, false\)\); \/\//g) || []).length, 16,
    "exactly 16 wire descriptors");
  for (const lib of ["Gate6Checklist", "LoadBots", "TwoClientTest",
    "CloudStreamingSpike"]) {
    const line = comp.split("\n").find((l) => l.includes(`typeof(${lib})`));
    assert.match(line, /, true\)\); \/\//, `${lib} must be library`);
  }
  const flagConsts = [...comp.matchAll(/ConcordiaFlags\.(\w+)/g)]
    .map((m) => m[1]);
  assert.ok(flagConsts.length >= 20);
  for (const c of new Set(flagConsts.filter((x) => x !== "On")))
    assert.ok(flagsSrc.includes(`const string ${c} =`),
      `ConcordiaFlags.${c} does not exist`);
  const prev = new Set();
  for (const phase of ["Phase1", "Phase2", "Phase3"]) {
    const prevSrc = fs.readFileSync(path.join(AURA,
      `ConcordiaAuraComposition.${phase}.cs`), "utf8");
    for (const m of prevSrc.matchAll(/typeof\((\w+)\)/g)) prev.add(m[1]);
  }
  for (const name of classes)
    assert.ok(!prev.has(name), `${name} already described in Phase 1/2/3`);
  // Safest-side probes pinned in source.
  assert.match(comp, /AntiCheatBasics\.Enforces\(true, false\)/);
  assert.match(comp, /Gate6Checklist\.GatePassed/);
  assert.match(comp, /PartyDungeon\.CcMoved/);
  assert.match(comp, /RemoteCombat\.AckAppliesDamage/);
  assert.match(comp, /DungeonRoster\.Gap/);
  assert.match(comp, /Localization\.FakeLocales/);
});
