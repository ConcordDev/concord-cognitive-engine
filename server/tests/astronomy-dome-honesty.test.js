// Sky The Dome honesty pins (approved look 2026-12-22 08:57 ET).
// Dial rotates to server azimuth (0-360, never negative), slit
// opens only above horizon, below-horizon/Sun-proximity refusal
// keeps slit shut, no invented location/weather/hardware.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAstronomyActions from "../domains/astronomy.js";

const ACTIONS = new Map();
function registerLensAction(domain, name, fn) { ACTIONS.set(name, fn); }
async function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`astronomy.${name} not registered`);
  return await fn(ctx, { id: null, domain: "astronomy", type: "domain_action", data: input, meta: {} }, input);
}
before(() => { registerAstronomyActions(registerLensAction); });
beforeEach(() => { globalThis._concordSTATE = {}; delete globalThis.__concordLensActions; });
const A = { actor: { userId: "dome-a" }, userId: "dome-a" };
const B = { actor: { userId: "dome-b" }, userId: "dome-b" };
const OBS = { latitude: 41.7, longitude: -73.9, when: "2026-12-24T05:00:00.000Z" };

describe("sky dome honesty", () => {
  it("no location: needs location, no invented place/weather/hardware", async () => {
    const b = (await call("dome-board", A, {})).result;
    assert.equal(b.needsLocation, true);
    assert.equal(b.selected, null);
    assert.equal(b.objects.length, 0);
    assert.doesNotMatch(JSON.stringify(b), /Oswestry|firmware|seeing|connected mount/i);
    assert.match(b.note, /set.*location|observer/i);
  });

  it("computed sky: azimuths 0-360, planets+stars+moon ranked, slit agrees with altitude", async () => {
    const b = (await call("dome-board", A, OBS)).result;
    assert.equal(b.needsLocation, false);
    assert.ok(b.objects.length > 5);
    assert.ok(b.objects.some((o) => o.kind === "planet"), "planets computed, not just stars");
    assert.ok(b.objects.every((o) => o.azimuth >= 0 && o.azimuth < 360), "no negative azimuth");
    assert.ok(b.objects.every((o, i) => i === 0 || b.objects[i - 1].altitude >= o.altitude), "ranked by altitude");
    assert.ok(b.selected);
    assert.equal(b.selected.slitOpen, b.selected.altitude > 0);
    assert.equal(b.dial.azimuth, b.selected.azimuth);
    assert.ok(b.moon.illumination >= 0 && b.moon.illumination <= 1);
    assert.ok(["day", "twilight", "dark"].includes(b.skyState));
    assert.match(b.basis, /ephemeris|computed/i);
    assert.ok(b.night.sunset && b.night.astroDusk && b.night.astroDawn && b.night.sunrise,
      `night pair complete: ${JSON.stringify(b.night)}`);
    assert.ok(b.night.sunset < b.night.astroDusk && b.night.astroDusk < b.night.astroDawn
      && b.night.astroDawn < b.night.sunrise, "sunset < dark < dawn < sunrise");
  });

  it("below-horizon and Sun targets: slit shut with reason, slew refused", async () => {
    const b = (await call("dome-board", A, { ...OBS, targetName: "Sun" })).result;
    assert.equal(b.selected.name, "Sun");
    assert.equal(b.selected.slitOpen, false);
    assert.match(b.selected.refusal, /below horizon|Sun/i);
    // Slew is a command for server now (AUDIT-19 P2-2): no client `when`.
    const NOW = { latitude: OBS.latitude, longitude: OBS.longitude };
    const slewSun = await call("dome-slew", A, { ...NOW, targetName: "Sun" });
    assert.equal(slewSun.ok, false);
    assert.match(slewSun.message || slewSun.error, /Sun|below.*horizon/i);
    const board = (await call("dome-board", A, NOW)).result;
    // The lowest object: one right at the horizon could rise between the two calls.
    const below = board.objects.at(-1);
    assert.ok(below.altitude < -1, "some object is well below the horizon at server now");
    const slewBelow = await call("dome-slew", A, { ...NOW, targetName: below.name });
    assert.equal(slewBelow.ok, false);
    assert.match(slewBelow.message || slewBelow.error, /below.*horizon/i);
  });

  it("slew queues only with a saved mount profile; no fake connected hardware", async () => {
    const NOW = { latitude: OBS.latitude, longitude: OBS.longitude };
    const board = (await call("dome-board", A, NOW)).result;
    const safe = board.objects.find((o) => o.altitude > 15 && o.sunSeparationDeg > 25 && o.kind !== "moon");
    assert.ok(safe, `expected a safe target, got ${JSON.stringify(board.objects.slice(0, 3))}`);
    const noMount = await call("dome-slew", A, { ...NOW, targetName: safe.name });
    assert.equal(noMount.ok, false);
    assert.match(noMount.message || noMount.error, /no mount/i);
    await call("goto-mount-set", A, { name: "Pier TEST", protocol: "indi", host: "localhost", port: 7624 });
    const queued = await call("dome-slew", A, { ...NOW, targetName: safe.name });
    assert.equal(queued.ok, true, JSON.stringify(queued));
    assert.equal(queued.result.command.status, "queued");
    assert.match(queued.result.note, /profile|driver.*not verified|not.*connected/i);
    assert.equal(queued.result.command.altAz.azimuth >= 0, true);
  });

  it("targets/log counts reconcile; export/import dedupe; calendar dedupe", async () => {
    const target = (await call("target-add", A, { name: "M42 — Orion Nebula TEST", type: "nebula", constellation: "Orion", magnitude: 4 })).result.target;
    await call("observation-log", A, { targetId: target.id, date: "2026-12-23", notes: "Trapezium split TEST", rating: 4 });
    await call("session-create", A, { date: "2026-12-23", location: "Backyard TEST", bortle: 5, seeing: "good", transparency: "average" });
    const b = (await call("dome-board", A, OBS)).result;
    assert.equal(b.counts.targets, 1);
    assert.equal(b.counts.observations, 1);
    assert.equal(b.counts.sessions, 1);
    assert.equal(b.targets[0].observed, true);
    assert.equal((await call("dome-board", B, OBS)).result.counts.targets, 0);
    const ex = await call("dome-export", A, {});
    assert.equal(JSON.parse(ex.result.content).kind, "concord-dome-export");
    const imp1 = await call("dome-import", B, { content: ex.result.content });
    assert.equal(imp1.result.deduped, false);
    assert.equal(imp1.result.board.counts.targets, 1);
    assert.equal(imp1.result.board.counts.observations, 1);
    const imp2 = await call("dome-import", B, { content: ex.result.content });
    assert.equal(imp2.result.deduped, true);
    assert.equal(imp2.result.board.counts.targets, 1);
    assert.equal((await call("dome-import", B, { content: "{no" })).ok, false);
    let created = 0;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async () => { created++; return { ok: true, result: { id: "ev1" } }; }],
      ["calendar.events-search", async () => ({ ok: true, result: { events: [{ id: "ev1", title: "Observe M42 TEST", start: "2026-12-28T23:00:00.000Z", description: "[sky-dome:2026-12-28:observe m42 test]" }], total: 1 } })],
    ]);
    assert.equal((await call("dome-calendar", A, { date: "2026-02-30", title: "Observe TEST" })).ok, false);
    const r1 = await call("dome-calendar", A, { date: "2026-12-28", title: "Observe M42 TEST" });
    assert.equal(r1.result.confirmed, true); assert.equal(created, 1);
    const r2 = await call("dome-calendar", A, { date: "2026-12-28", title: "Observe M42 TEST" });
    assert.equal(r2.result.deduped, true); assert.equal(created, 1);
  });

  it("strict/atomic writes: coercion refused, identical dedupe, delete cleanup", async () => {
    assert.equal((await call("target-add", A, { name: "X TEST", type: "bogus" })).error, "invalid_input");
    assert.equal((await call("target-add", A, { name: 42 })).error, "invalid_input");
    assert.equal((await call("target-add", A, { name: "X TEST", magnitude: "4" })).error, "invalid_input");
    assert.equal((await call("target-add", A, { name: "X TEST", extra: 1 })).error, "invalid_input");
    const t1 = await call("target-add", A, { name: "M42 TEST", type: "nebula", magnitude: 4 });
    const t2 = await call("target-add", A, { name: "M42 TEST", type: "nebula", magnitude: 4 });
    assert.equal(t2.result.deduped, true);
    assert.equal(t2.result.target.id, t1.result.target.id);
    assert.equal((await call("session-create", A, { bortle: 42 })).error, "invalid_input");
    assert.equal((await call("observation-log", A, { targetId: t1.result.target.id, rating: 9 })).error, "invalid_input");
    assert.equal((await call("observation-log", A, { targetId: t1.result.target.id, date: "2026-02-30" })).error, "invalid_input");
    const ses = (await call("session-create", A, { date: "2026-12-23", bortle: 5 })).result.session;
    const before = JSON.stringify(globalThis._concordSTATE.astronomyLens.sessions.get("dome-a")[0]);
    assert.equal((await call("session-update", A, { id: ses.id, location: "New TEST", seeing: "bogus" })).ok, false);
    assert.equal(JSON.stringify(globalThis._concordSTATE.astronomyLens.sessions.get("dome-a")[0]), before, "atomic: no partial update");
    await call("observation-log", A, { targetId: t1.result.target.id, sessionId: ses.id, date: "2026-12-23", rating: 4 });
    const del = await call("target-delete", A, { id: t1.result.target.id });
    assert.equal(del.result.observationsUnassigned, 1);
    const b = (await call("dome-board", A, OBS)).result;
    assert.equal(b.observations[0].targetId, null);
    assert.equal((await call("dome-board", A, { latitude: 91, longitude: 0 })).error, "invalid_input");
    assert.equal((await call("dome-board", A, { latitude: "41.7", longitude: -73.9 })).error, "invalid_input");
    assert.equal((await call("goto-mount-set", A, { protocol: "bogus" })).error, "invalid_input");
    assert.equal((await call("goto-mount-set", A, { port: 99999 })).error, "invalid_input");
  });

  it("import strict whole-refuse, changed rows land, identical dedupe buckets", async () => {
    const good = { kind: "concord-dome-export", version: 1,
      targets: [{ id: "t1", name: "M42 TEST", type: "nebula", constellation: "Orion", magnitude: 4, ra: null, dec: null, catalogId: "M42", createdAt: "2026-01-01T00:00:00.000Z", importedFrom: null }],
      observations: [{ id: "o1", targetId: "t1", targetName: "M42 TEST", sessionId: null, date: "2026-12-23", equipment: null, conditions: null, notes: "split TEST", rating: 4, createdAt: null, importedFrom: null }],
      sessions: [], equipment: [], wishlist: [], events: [] };
    const bad = structuredClone(good); bad.targets[0].magnitude = "4";
    assert.equal((await call("dome-import", A, { content: JSON.stringify(bad) })).ok, false);
    assert.equal((await call("dome-board", A, OBS)).result.counts.targets, 0, "whole-refuse: nothing landed");
    const ghost = structuredClone(good); ghost.observations[0].targetId = "nope";
    assert.equal((await call("dome-import", A, { content: JSON.stringify(ghost) })).ok, false);
    const dup = structuredClone(good); dup.targets.push(structuredClone(good.targets[0]));
    assert.equal((await call("dome-import", A, { content: JSON.stringify(dup) })).ok, false);
    const r1 = await call("dome-import", A, { content: JSON.stringify(good) });
    assert.equal(r1.result.buckets.targets.imported, 1);
    const r2 = await call("dome-import", A, { content: JSON.stringify(good) });
    assert.equal(r2.result.deduped, true);
    const changed = structuredClone(good); changed.targets[0].magnitude = 5; changed.observations = [];
    const r3 = await call("dome-import", A, { content: JSON.stringify(changed) });
    assert.equal(r3.result.buckets.targets.imported, 1, "changed same-id row lands, not silently deduped");
    assert.equal(r3.result.board.counts.targets, 2);
  });

  it("legacy rows reconciled named, stored byte-preserved, export reimports", async () => {
    await call("dome-board", A, OBS); // init state
    const st = globalThis._concordSTATE.astronomyLens;
    const legacyTarget = { id: "old1", name: "Old TEST", type: "bogus", constellation: "Orion", magnitude: 99, ra: null, dec: null, catalogId: null, createdAt: null, junk: true };
    st.targets.set("dome-a", [legacyTarget]);
    st.observations.set("dome-a", [{ id: "oldo", targetId: "ghost", targetName: "Old TEST", sessionId: "ghost2", date: "2026-12-23", equipment: null, conditions: null, notes: null, rating: 99, createdAt: null }]);
    const storedBefore = JSON.stringify(st.targets.get("dome-a"));
    const b = (await call("dome-board", A, OBS)).result;
    assert.ok(b.legacyReconciled.length >= 3, JSON.stringify(b.legacyReconciled));
    assert.equal(b.targets[0].magnitude, 30);
    assert.equal(b.observations[0].targetId, null);
    assert.equal(b.observations[0].rating, 5);
    assert.equal(JSON.stringify(st.targets.get("dome-a")), storedBefore, "stored legacy byte-preserved");
    const ex = await call("dome-export", A, {});
    const imp = await call("dome-import", B, { content: ex.result.content });
    assert.equal(imp.ok, true, JSON.stringify(imp));
    assert.equal(imp.result.board.counts.targets, 1);
  });

  it("calendar heal exactly-one and unverifiable-not-confirmed", async () => {
    let created = 0; let alive = false; let searchOk = true;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async () => { created++; alive = true; return { ok: true, result: { id: `ev${created}` } }; }],
      ["calendar.events-search", async () => searchOk
        ? { ok: true, result: { events: alive ? [{ id: `ev${created}`, title: "Plan TEST", start: "2026-12-28T23:00:00.000Z", description: "[sky-dome:2026-12-28:plan test]" }] : [], total: alive ? 1 : 0 } }
        : { ok: false, error: "search down" }],
    ]);
    const r1 = await call("dome-calendar", A, { date: "2026-12-28", title: "Plan TEST" });
    assert.equal(r1.result.confirmed, true); assert.equal(created, 1);
    const [c1, c2] = await Promise.all([
      call("dome-calendar", A, { date: "2026-12-28", title: "Plan TEST" }),
      call("dome-calendar", A, { date: "2026-12-28", title: "Plan TEST" })]);
    assert.equal(created, 1, "per-slot lock: concurrent calls create once");
    assert.ok(c1.result.deduped && c2.result.deduped);
    alive = false; // deleted in Calendar: heal exactly one
    const r2 = await call("dome-calendar", A, { date: "2026-12-28", title: "Plan TEST" });
    assert.equal(r2.result.confirmed, true); assert.equal(created, 2);
    searchOk = false; // unverifiable: not confirmed, no duplicate
    const r3 = await call("dome-calendar", A, { date: "2026-12-28", title: "Plan TEST" });
    assert.equal(r3.result.confirmed, false); assert.equal(created, 2);
    assert.match(r3.result.note, /could not verify/);
  });

  it("generic export counts-only masked, state leg excluded", async () => {
    const { collectLensExport } = await import("../lib/lens-export.js");
    await call("target-add", A, { name: "Secret Nebula TEST", type: "nebula" });
    await call("session-create", A, { date: "2026-12-23", location: "Home Address TEST", notes: "private note TEST" });
    const out = await collectLensExport({ domain: "astronomy", ctx: A, runMacro: async () => ({ ok: true, artifacts: [] }) });
    const text = JSON.stringify(out);
    assert.doesNotMatch(text, /Secret Nebula|Home Address|private note/);
    assert.match(text, /"targets":1/);
  });

  // ── AUDIT-19 P2-1..4 (pins fail on 5d96938f6) ─────────────────────
  it("P2-1 import observation→session linkage; identical/changed-session reimport dedupe", async () => {
    const payload = { kind: "concord-dome-export", version: 1,
      targets: [{ id: "t1", name: "M42 TEST", type: "nebula", constellation: "Orion", magnitude: 4, ra: null, dec: null, catalogId: "M42", createdAt: null, importedFrom: null }],
      observations: [{ id: "o1", targetId: "t1", targetName: "M42 TEST", sessionId: "s1", date: "2026-12-23", equipment: null, conditions: null, notes: "split TEST", rating: 4, createdAt: null, importedFrom: null }],
      sessions: [{ id: "s1", date: "2026-12-23", location: "Backyard TEST", bortle: 5, seeing: "good", transparency: "average", notes: null, roomId: null, shared: null, createdAt: null, importedFrom: null }],
      equipment: [], wishlist: [], events: [] };
    const r1 = await call("dome-import", A, { content: JSON.stringify(payload) });
    assert.equal(r1.ok, true, JSON.stringify(r1));
    let b = r1.result.board;
    assert.equal(b.counts.observations, 1);
    assert.equal(b.observations[0].targetId, b.targets[0].id, "target linkage landed");
    assert.equal(b.observations[0].sessionId, b.sessions[0].id, "session linkage landed, not ghost s1");
    assert.doesNotMatch(JSON.stringify(b.legacyReconciled), /session s1 not found/);
    const r2 = await call("dome-import", A, { content: JSON.stringify(payload) });
    assert.equal(r2.result.deduped, true, JSON.stringify(r2.result.buckets));
    assert.equal(r2.result.buckets.observations.imported, 0);
    assert.equal(r2.result.buckets.observations.deduped, 1);
    assert.equal(r2.result.board.counts.observations, 1, "identical reimport makes no duplicate observation");
    const changed = structuredClone(payload);
    changed.sessions[0].location = "Dark Site TEST";
    const r3 = await call("dome-import", A, { content: JSON.stringify(changed) });
    assert.equal(r3.result.buckets.sessions.imported, 1, "changed session lands");
    assert.equal(r3.result.buckets.observations.imported, 0, "observation not duplicated by changed session");
    b = r3.result.board;
    assert.equal(b.counts.observations, 1);
    assert.equal(b.counts.sessions, 2);
    const landed = b.sessions.find((x) => x.location === "Dark Site TEST");
    assert.ok(landed);
    assert.equal(b.observations[0].sessionId, landed.id, "the one observation links to the changed session");
    const r4 = await call("dome-import", A, { content: JSON.stringify(changed) });
    assert.equal(r4.result.deduped, true);
    assert.equal(r4.result.board.counts.observations, 1);
  });

  it("P2-2 slew/goto pointing is server-time, observer + horizon/Sun rechecked on every path", async () => {
    const NOW = { latitude: 41.7, longitude: -73.9 };
    await call("goto-mount-set", A, { name: "Pier TEST", protocol: "indi", host: "localhost", port: 7624 });
    // A target safe at a client-supplied future time must not queue now.
    const future = new Date(Date.now() + 6 * 3600e3).toISOString();
    const fboard = (await call("dome-board", A, { ...NOW, when: future })).result;
    const fsafe = fboard.objects.find((o) => o.altitude > 15 && o.sunSeparationDeg > 25 && o.kind !== "moon");
    assert.ok(fsafe);
    const timed = await call("dome-slew", A, { ...NOW, when: future, targetName: fsafe.name });
    assert.equal(timed.ok, false, "client when refused for a slew command");
    assert.match(timed.message || timed.error, /server time|when/i);
    assert.equal((await call("goto-queue", A, {})).result.count, 0, "nothing queued from a future sky");
    assert.equal((await call("dome-slew", A, { ...NOW, targetName: fsafe.name, junk: 1 })).ok, false);
    // goto-command without observer: explicitly unpointed, never queued.
    const unpointed = await call("goto-command", A, { targetName: "Polaris", ra: 37.954, dec: 89.264 });
    assert.equal(unpointed.ok, true, JSON.stringify(unpointed));
    assert.equal(unpointed.result.command.status, "unpointed");
    assert.equal(unpointed.result.command.altAz, null);
    assert.match(unpointed.result.note, /unpointed|observer/i);
    assert.equal((await call("goto-command", A, { targetName: "Polaris", ra: 37.954, dec: 89.264, junk: 1 })).ok, false,
      "unknown goto-command fields refused");
    assert.equal((await call("goto-command", A, { targetName: "Polaris", ra: 37.954, dec: 89.264, when: future })).ok, false,
      "client when refused for goto-command");
    const id = unpointed.result.command.id;
    for (const status of ["slewing", "completed", "queued"]) {
      const upd = await call("goto-command-update", A, { id, status });
      assert.equal(upd.ok, false, `${status} without observer refused`);
      assert.match(upd.message || upd.error, /observer|latitude/i);
    }
    const slewing = await call("goto-command-update", A, { id, status: "slewing", ...NOW });
    assert.equal(slewing.ok, true, JSON.stringify(slewing));
    assert.ok(slewing.result.command.altAz.altitude > 0);
    assert.equal((await call("goto-command-update", A, { id, status: "completed", ...NOW })).ok, true);
    // Legacy queued rows are rechecked at server now before slewing.
    const board = (await call("dome-board", A, NOW)).result;
    const below = board.objects.find((o) => o.altitude <= -5 && o.sunSeparationDeg > 25);
    assert.ok(below);
    const sunBoard = (await call("dome-board", A, { ...NOW, targetName: "Sun" })).result;
    const st = globalThis._concordSTATE.astronomyLens;
    st.gotoQueue.set("dome-a", [
      { id: "legacy-below", targetName: below.name, ra: below.ra, dec: below.dec, altAz: null, protocol: "indi", status: "queued", belowHorizon: null, createdAt: "2026-01-01T00:00:00.000Z" },
      { id: "legacy-sun", targetName: "Sunward TEST", ra: sunBoard.selected.ra, dec: sunBoard.selected.dec, altAz: null, protocol: "indi", status: "queued", belowHorizon: null, createdAt: "2026-01-01T00:00:00.000Z" },
    ]);
    const belowUpd = await call("goto-command-update", A, { id: "legacy-below", status: "slewing", ...NOW });
    assert.equal(belowUpd.ok, false);
    assert.match(belowUpd.message || belowUpd.error, /below.*horizon/i);
    const sunUpd = await call("goto-command-update", A, { id: "legacy-sun", status: "slewing", ...NOW });
    assert.equal(sunUpd.ok, false);
    assert.match(sunUpd.message || sunUpd.error, /Sun/i);
    assert.equal(st.gotoQueue.get("dome-a")[0].status, "queued", "refused transition mutates nothing");
    // Cancelling never needs an observer.
    assert.equal((await call("goto-command-update", A, { id: "legacy-below", status: "cancelled" })).ok, true);
  });

  it("P2-3 unknown target selects nothing; legacy queue/mount reconciled named, byte-preserved", async () => {
    const NOW = { latitude: 41.7, longitude: -73.9 };
    for (const targetName of ["VegaX", "M42 — Orion Nebula"]) {
      const b = (await call("dome-board", A, { ...NOW, targetName })).result;
      assert.equal(b.selected, null, `${targetName} must not substitute another object`);
      assert.equal(b.dial, null);
      assert.match(b.targetRefusal || "", /not a planet|unknown|no coordinates/i);
      assert.match(b.targetRefusal || "", new RegExp(targetName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }
    const fallback = (await call("dome-board", A, NOW)).result;
    assert.ok(fallback.selected, "no targetName still falls back to best-placed");
    assert.equal(fallback.targetRefusal, null);
    // Legacy junk queue/mount.
    await call("dome-board", A, NOW);
    const st = globalThis._concordSTATE.astronomyLens;
    st.gotoQueue.set("dome-a", [null]);
    st.gotoMounts.set("dome-a", { name: 42, protocol: "bogus", port: "x" });
    const storedQ = JSON.stringify(st.gotoQueue.get("dome-a"));
    const storedM = JSON.stringify(st.gotoMounts.get("dome-a"));
    const b = (await call("dome-board", A, NOW)).result;
    assert.deepEqual(b.queue, []);
    assert.equal(b.mount, null);
    assert.match(JSON.stringify(b.legacyReconciled), /queue|command/i);
    assert.match(JSON.stringify(b.legacyReconciled), /mount/i);
    assert.equal(JSON.stringify(st.gotoQueue.get("dome-a")), storedQ, "stored queue byte-preserved");
    assert.equal(JSON.stringify(st.gotoMounts.get("dome-a")), storedM, "stored mount byte-preserved");
    const safe = b.objects.find((o) => o.altitude > 15 && o.sunSeparationDeg > 25 && o.kind !== "moon");
    const slew = await call("dome-slew", A, { ...NOW, targetName: safe.name });
    assert.equal(slew.ok, false, "junk mount never slews");
    assert.match(slew.message || slew.error, /no (valid )?mount/i);
    assert.equal(JSON.stringify(st.gotoQueue.get("dome-a")), storedQ, "refused slew queues nothing");
    // String queue/mount junk on another user.
    await call("dome-board", B, NOW);
    st.gotoQueue.set("dome-b", "junk");
    st.gotoMounts.set("dome-b", "junk");
    const bb = (await call("dome-board", B, NOW)).result;
    assert.deepEqual(bb.queue, []);
    assert.equal(bb.mount, null);
    assert.equal((await call("goto-queue", B, {})).result.count, 0);
    assert.equal((await call("goto-mount-get", B, {})).result.mount, null);
    assert.equal((await call("goto-clear", B, {})).ok, true);
    const cmd = await call("goto-command", B, { targetName: "Polaris", ra: 37.954, dec: 89.264, ...NOW });
    assert.equal(cmd.ok, true, JSON.stringify(cmd));
    assert.equal(cmd.result.command.status, "no-mount", "junk mount is no mount, never queued");
  });

  it("P2-4 export provenance truthful: session location/notes travel, observer coords/mount/rooms do not", async () => {
    await call("goto-mount-set", A, { name: "Pier TEST", protocol: "indi", host: "secret-host TEST", port: 7624 });
    const ses = (await call("session-create", A, { date: "2026-12-23", location: "Home Address TEST", notes: "gate code note TEST", bortle: 5 })).result.session;
    const st = globalThis._concordSTATE.astronomyLens;
    const row = st.sessions.get("dome-a").find((x) => x.id === ses.id);
    row.roomId = "room-secret TEST"; row.shared = true;
    const ex = await call("dome-export", A, {});
    const payload = JSON.parse(ex.result.content);
    assert.equal(payload.sessions[0].location, "Home Address TEST");
    assert.match(payload.provenance, /session locations and notes.*travel/i);
    assert.match(payload.provenance, /observer coordinates.*mount.*rooms do not travel/i);
    assert.match(ex.result.note, /session locations and notes travel|share.*carefully/i);
    assert.doesNotMatch(ex.result.content, /secret-host|room-secret/);
    assert.ok(!("observer" in payload) && !("mount" in payload));
    const imp = await call("dome-import", B, { content: ex.result.content });
    assert.equal(imp.ok, true, JSON.stringify(imp));
    assert.match(imp.result.note, /observer coordinates and mount profile did not travel/i);
    assert.equal(imp.result.board.sessions[0].location, "Home Address TEST");
  });
});
