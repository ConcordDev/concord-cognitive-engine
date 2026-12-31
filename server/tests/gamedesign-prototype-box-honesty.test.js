// Game Design Prototype Box honesty pins (approved look 2026-12-22 17:31 ET).
// Score track drops only on recorded playtest; outcomes reconcile; deaths
// tally = sum of recorded deaths; collectibles counted from placed tiles;
// export/import dedupe; calendar confirmed+deduped.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerGameDesignActions from "../domains/gamedesign.js";

const ACTIONS = new Map();
function registerLensAction(domain, name, fn) { ACTIONS.set(name, fn); }
async function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`game-design.${name} not registered`);
  return await fn(ctx, { id: null, domain: "game-design", type: "domain_action", data: input, meta: {} }, input);
}
before(() => { registerGameDesignActions(registerLensAction); });
beforeEach(() => { globalThis._concordSTATE = {}; delete globalThis.__concordLensActions; });
const A = { actor: { userId: "box-a" }, userId: "box-a" };
const B = { actor: { userId: "box-b" }, userId: "box-b" };

async function seed() {
  const game = (await call("game-create", A, { title: "Crate Relay TEST", genre: "platformer", pitch: "Push crates, mind the pits." })).result.game;
  await call("gdd-add", A, { gameId: game.id, title: "Core loop", content: "Push, jump, collect." });
  await call("mechanic-add", A, { gameId: game.id, name: "Crate push", category: "core" });
  await call("entity-add", A, { gameId: game.id, name: "Crate crab", kind: "enemy", health: 30, damage: 5, speed: 2 });
  const loop = (await call("loop-create", A, { gameId: game.id, name: "Collect loop", kind: "core" })).result.loop;
  await call("loop-step-add", A, { loopId: loop.id, label: "Collect coin", delta: 1, resource: "coins" });
  await call("loop-step-add", A, { loopId: loop.id, label: "Spend coin", delta: -1, resource: "coins" });
  const level = (await call("level-create", A, { gameId: game.id, name: "Dock 1", cols: 12, rows: 8 })).result.level;
  const fg = level.layers[1];
  // spawn, 2 chests, 1 spike, exit on foreground
  await call("level-paint-batch", A, { levelId: level.id, layerId: fg.id, cells: [
    { index: 0, tile: "spawn" }, { index: 5, tile: "chest" }, { index: 6, tile: "chest" },
    { index: 7, tile: "spike" }, { index: 11, tile: "exit" }, { index: 12, tile: "wall" },
  ] });
  const start = (await call("narrative-node-create", A, { gameId: game.id, title: "Dock arrival", kind: "start", body: "You arrive." })).result.node;
  const end = (await call("narrative-node-create", A, { gameId: game.id, title: "Ship sails", kind: "ending", body: "You sail." })).result.node;
  await call("narrative-link-add", A, { fromId: start.id, toId: end.id, label: "board" });
  return { game, level };
}

describe("prototype box honesty", () => {
  it("empty board: no invented project, track empty labelled not recorded", async () => {
    const b = (await call("box-board", A, {})).result;
    assert.equal(b.totalGames, 0); assert.equal(b.selected, null);
    assert.equal(b.scoreTrack.length, 0);
    assert.match(b.note, /prototype numbers|recorded playtest/i);
    assert.doesNotMatch(JSON.stringify(b), /Tidal Relay|Ashen Hollow|Saved locally/i);
  });

  it("counts reconcile; collectibles from placed tiles; loop net traceable", async () => {
    const { game, level } = await seed();
    const b = (await call("box-board", A, { gameId: game.id, levelId: level.id })).result;
    assert.equal(b.totalGames, 1); assert.equal(b.totalLevels, 1);
    assert.equal(b.selected.levels.length, 1);
    assert.equal(b.selected.economy.chestsPlaced, 2);
    assert.equal(b.selected.economy.hazardsPlaced, 1);
    assert.equal(b.selected.loops[0].netDelta, 0);
    assert.equal(b.selected.playtest.runs, 0);
    assert.equal(b.scoreTrack.length, 0);
    const other = (await call("box-board", B, {})).result;
    assert.equal(other.totalGames, 0);
  });

  it("score track drops only on recorded runs; outcomes and deaths reconcile", async () => {
    const { game, level } = await seed();
    await call("playtest-record", A, { gameId: game.id, levelId: level.id, outcome: "completed", durationMs: 60000, deaths: 1, collected: 2 });
    await call("playtest-record", A, { gameId: game.id, levelId: level.id, outcome: "died", durationMs: 30000, deaths: 2, collected: 1 });
    await call("playtest-record", A, { gameId: game.id, levelId: level.id, outcome: "quit", durationMs: 10000, deaths: 0, collected: 0 });
    const b = (await call("box-board", A, { gameId: game.id, levelId: level.id })).result;
    const pt = b.selected.playtest;
    assert.equal(pt.runs, 3);
    assert.equal(pt.completed + pt.died + pt.quit + pt.timeout, 3);
    assert.equal(pt.deathsTally, 3);
    assert.equal(pt.collectedTotal, 3);
    assert.deepEqual(b.scoreTrack.map((m) => m.marker), ["finish", "death", "quit"]);
    assert.equal(b.scoreTrack[1].deaths, 2);
  });

  it("export provenance; import dedupes; invalid refused whole", async () => {
    const { game } = await seed();
    const ex = await call("box-export", A, { gameId: game.id });
    assert.equal(ex.ok, true);
    const parsed = JSON.parse(ex.result.content);
    assert.equal(parsed.kind, "concord-prototype-box-export");
    assert.equal(parsed.project.game.title, "Crate Relay TEST");
    assert.equal((await call("box-import", A, { content: ex.result.content })).result.deduped, true, "own original dedupes");
    const imp1 = await call("box-import", B, { content: ex.result.content });
    assert.equal(imp1.ok, true); assert.equal(imp1.result.deduped, false);
    const bb = (await call("box-board", B, {})).result;
    assert.equal(bb.totalGames, 1); assert.equal(bb.totalLevels, 1);
    assert.equal(bb.selected.narrative.links.length, 1);
    assert.equal(bb.selected.playtest.runs, 0, "playtest runs do not travel");
    const imp2 = await call("box-import", B, { content: ex.result.content });
    assert.equal(imp2.result.deduped, true);
    assert.equal((await call("box-board", B, {})).result.totalGames, 1);
    assert.equal((await call("box-import", B, { content: "{nope" })).ok, false);
    assert.equal((await call("box-import", B, { content: JSON.stringify({ kind: "other" }) })).ok, false);
  });

  it("calendar playtest reminder confirmed once, deduped, impossible date refused", async () => {
    const { game } = await seed();
    let created = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => { created++; return { ok: true, result: { event: { id: "ev1" } } }; }], ["calendar.events-search", async () => ({ ok: true, result: { events: [{ id: "ev1", description: "x" }], total: 1 } })]]);
    assert.equal((await call("box-calendar", A, { gameId: game.id, date: "2026-02-30" })).ok, false);
    const r1 = await call("box-calendar", A, { gameId: game.id, date: "2026-12-28" });
    assert.equal(r1.result.confirmed, true); assert.equal(created, 1);
    const r2 = await call("box-calendar", A, { gameId: game.id, date: "2026-12-28" });
    assert.equal(r2.result.deduped, true); assert.equal(created, 1);
  });
});

describe("prototype box standing family (lens16)", () => {
  it("strict/atomic UI writes: no coercion, bogus enums, ghost tile", async () => {
    assert.equal((await call("game-create", A, { title: { x: 1 } })).ok, false);
    const { game, level } = await seed();
    assert.equal((await call("mechanic-add", A, { gameId: game.id, name: "X", category: "bogus" })).ok, false);
    assert.equal((await call("mechanic-add", A, { gameId: game.id, name: { x: 1 } })).ok, false);
    assert.equal((await call("entity-add", A, { gameId: game.id, name: "E", kind: "enemy", health: true })).ok, false);
    assert.equal((await call("entity-add", A, { gameId: game.id, name: "E", kind: "bogus" })).ok, false);
    assert.equal((await call("entity-add", A, { gameId: game.id, name: "E", health: "0x10" })).ok, false);
    assert.equal((await call("level-create", A, { gameId: game.id, name: "L", cols: "12", rows: 8 })).ok, false);
    assert.equal((await call("level-create", A, { gameId: game.id, name: "L", cols: 12.5, rows: 8 })).ok, false);
    assert.equal((await call("narrative-node-create", A, { gameId: game.id, title: "N", kind: "bogus" })).ok, false);
    assert.equal((await call("playtest-record", A, { gameId: game.id, outcome: "bogus" })).ok, false);
    assert.equal((await call("playtest-record", A, { gameId: game.id, outcome: "died", deaths: true })).ok, false);
    const loop = (await call("box-board", A, { gameId: game.id })).result.selected.loops[0];
    assert.equal((await call("loop-step-add", A, { loopId: loop.id, label: "S", delta: "1" })).ok, false);
    const fg = level.layers[1];
    assert.equal((await call("level-paint", A, { levelId: level.id, layerId: fg.id, index: true, tile: "wall" })).ok, false);
    assert.equal((await call("level-paint", A, { levelId: level.id, layerId: fg.id, index: 0, tile: "ghost-tile" })).ok, false);
    const b = (await call("box-board", A, { gameId: game.id, levelId: level.id })).result;
    assert.equal(b.selected.economy.spawnsPlaced, 1, "ghost paint did not erase spawn");
    assert.equal(b.selected.playtest.runs, 0);
    // atomic update
    assert.equal((await call("game-update", A, { id: game.id, title: { x: 1 }, genre: "changed" })).ok, false);
    assert.equal((await call("box-board", A, { gameId: game.id })).result.selected.genre, "platformer");
  });
  it("identical dedupe: mechanic + narrative link", async () => {
    const { game } = await seed();
    const m1 = await call("mechanic-add", A, { gameId: game.id, name: "Dash", category: "core" });
    const m2 = await call("mechanic-add", A, { gameId: game.id, name: "Dash", category: "core" });
    assert.equal(m2.result.deduped, true); assert.equal(m2.result.mechanic.id, m1.result.mechanic.id);
    const nodes = (await call("box-board", A, { gameId: game.id })).result.selected.narrative.nodes;
    const l = await call("narrative-link-add", A, { fromId: nodes[0].id, toId: nodes[1].id, label: "board" });
    assert.equal(l.result.deduped, true);
    assert.equal((await call("box-board", A, { gameId: game.id })).result.selected.narrative.links.length, 1);
  });
  it("delete cleanup: game delete clears every bucket + receipts", async () => {
    const { game } = await seed();
    await call("playtest-record", A, { gameId: game.id, outcome: "quit" });
    await call("game-delete", A, { id: game.id });
    const s = globalThis._concordSTATE.gameDesignLens;
    for (const k of ["gdd","mechanics","entities","levels","loops","narrativeNodes","narrativeLinks","playtests","enums","customTiles","autotileRules","assets","animations","behaviors"])
      {assert.equal((s[k].get("box-a") || []).filter((x) => x.gameId === game.id).length, 0, k);}
  });
  it("import strict/reconcile/atomic, unknown named, changed not deduped", async () => {
    const { game } = await seed();
    const ex = JSON.parse((await call("box-export", A, { gameId: game.id })).result.content);
    const junk = JSON.parse(JSON.stringify(ex)); junk.project.entities[0].health = "0x10"; junk.project.extraBucket = [{ x: 1 }];
    const bad = await call("box-import", B, { content: JSON.stringify(junk) });
    assert.equal(bad.ok, false);
    assert.equal((await call("box-board", B, {})).result.totalGames, 0, "atomic: nothing imported");
    const ok = JSON.parse(JSON.stringify(ex)); ok.project.extraBucket = [{ x: 1 }];
    ok.project.narrative.links.push({ id: "ghost", fromId: "nope", toId: ok.project.narrative.nodes[0].id, label: "x" });
    const imp = await call("box-import", B, { content: JSON.stringify(ok) });
    assert.equal(imp.ok, true);
    assert.ok(imp.result.reconcile.unknownBuckets.includes("extraBucket"));
    assert.equal(imp.result.reconcile.rejectedLinks, 1);
    assert.equal(imp.result.reconcile.levels, 1);
    const changed = JSON.parse(JSON.stringify(ex)); changed.project.game.title = "Changed TEST";
    const imp2 = await call("box-import", B, { content: JSON.stringify(changed) });
    assert.equal(imp2.result.deduped, false);
    assert.equal((await call("box-board", B, {})).result.totalGames, 2);
  });
  it("calendar heal exactly-one, bad time/array date refused, unverifiable not confirmed", async () => {
    const { game } = await seed();
    let created = 0; const starts = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, p) => { created++; starts.push(p.start); return { ok: true, result: { event: { id: "ev" + created } } }; }],
      ["calendar.events-search", async () => ({ ok: true, result: { events: [], total: 0 } })],
    ]);
    assert.equal((await call("box-calendar", A, { gameId: game.id, date: ["2026-12-28"] })).ok, false);
    assert.equal((await call("box-calendar", A, { gameId: game.id, date: "2026-12-28", time: "99:99" })).ok, false);
    const r1 = await call("box-calendar", A, { gameId: game.id, date: "2026-12-28", time: "14:30" });
    assert.equal(r1.result.confirmed, true); assert.match(starts[0], /T14:30/);
    // event deleted in Calendar: search conclusive empty -> heal recreates once
    const r2 = await call("box-calendar", A, { gameId: game.id, date: "2026-12-28", time: "14:30" });
    assert.equal(r2.result.confirmed, true); assert.equal(created, 2);
    // unverifiable: no search fn
    globalThis.__concordLensActions.delete("calendar.events-search");
    const r3 = await call("box-calendar", A, { gameId: game.id, date: "2026-12-28", time: "14:30" });
    assert.equal(r3.result.confirmed, false); assert.equal(created, 2);
  });
  it("generic export provider own once, masked, excludeStateLeg", async () => {
    const { game } = await seed();
    const { collectLensExport } = await import("../lib/lens-export.js");
    const out = await collectLensExport({ runMacro: async () => ({ ok: true, artifacts: [], dtus: [] }), domain: "game-design", ctx: A });
    const rows = out.rows || out.artifacts || out.items || [];
    const mine = rows.filter((r) => String(r.title || "").includes("Crate Relay"));
    assert.equal(mine.length, 1, JSON.stringify(out).slice(0, 400));
    assert.doesNotMatch(JSON.stringify(mine), /importedFrom|boxReceipts/);
  });
});

describe("AUDIT-16 pass2", () => {
  it("P1 import nested strict whole-refuse junk families, caps", async () => {
    const { game } = await seed();
    const ex = JSON.parse((await call("box-export", A, { gameId: game.id })).result.content);
    const cases = [
      ["entity desc object", p => { p.entities[0].description = { x: 1 }; }],
      ["mechanic desc object", p => { p.mechanics[0].description = { x: 1 }; }],
      ["node body object", p => { p.narrative.nodes[0].body = { x: 1 }; }],
      ["node x string", p => { p.narrative.nodes[0].x = "3"; }],
      ["node y fractional", p => { p.narrative.nodes[0].y = 1.5; }],
      ["link label object", p => { p.narrative.links[0].label = { x: 1 }; }],
      ["ghost tile", p => { p.levels[0].layers[1].tiles[0] = "ghosttile"; }],
      ["tileSize string", p => { p.levels[0].tileSize = "24"; }],
      ["orientation bogus", p => { p.levels[0].orientation = "bogus"; }],
      ["enum values junk", p => { p.enums = [{ id: "e1", name: "Mood", values: [{ x: 1 }] }]; }],
      ["enum name object", p => { p.enums = [{ id: "e1", name: { x: 1 }, values: ["a"] }]; }],
      ["custom tile collides builtin", p => { p.customTiles = [{ id: "chest", name: "Fake", color: "#123456", category: "custom" }]; }],
      ["custom tile color javascript", p => { p.customTiles = [{ id: "tile_x", name: "X", color: "javascript:x", category: "custom" }]; }],
      ["autotile ghost tile", p => { p.autotileRules = [{ id: "r1", intValue: 1, tile: "ghosttile" }]; }],
      ["autotile intValue string", p => { p.autotileRules = [{ id: "r1", intValue: "1", tile: "wall" }]; }],
      ["loop resource object", p => { p.loops[0].steps[0].resource = { x: 1 }; }],
      ["loop desc object", p => { p.loops[0].description = { x: 1 }; }],
      ["object ghost entity", p => { p.levels[0].layers.push({ id: "ob", name: "Objects", kind: "object", visible: true, opacity: 1, objects: [{ id: "o1", name: "Ghost", x: 0, y: 0, w: 24, h: 24, entityId: "ghost-ent", color: "#a3e635", props: {} }] }); }],
      ["object x string", p => { p.levels[0].layers.push({ id: "ob", name: "Objects", kind: "object", visible: true, opacity: 1, objects: [{ id: "o1", name: "O", x: "0", y: 0, w: 24, h: 24, entityId: null, color: "#a3e635", props: {} }] }); }],
      ["nodes 501 cap", p => { p.narrative.nodes = Array.from({ length: 501 }, (_, i) => ({ id: "n" + i, title: "N" + i, kind: "scene", body: "", x: 0, y: 0 })); p.narrative.links = []; }],
      ["links 501 cap", p => { p.narrative.links = Array.from({ length: 501 }, () => ({ id: "l", fromId: p.narrative.nodes[0].id, toId: p.narrative.nodes[1].id, label: "go" })); }],
      ["steps 501 cap", p => { p.loops[0].steps = Array.from({ length: 501 }, (_, i) => ({ id: "s" + i, label: "S" + i, delta: 1, resource: "coins" })); }],
      ["entity fields junk", p => { p.entities[0].fields = [{ key: "hp", type: "bogus", value: { x: 1 } }]; }],
      ["collision junk", p => { p.levels[0].collision = { gravity: "9", solidTiles: ["ghosttile"] }; }],
      ["layer opacity string", p => { p.levels[0].layers[0].opacity = "0.5"; }],
      ["tiles length mismatch", p => { p.levels[0].layers[0].tiles = ["wall"]; }],
    ];
    for (const [name, mutate] of cases) {
      const junk = JSON.parse(JSON.stringify(ex)); mutate(junk.project);
      const r = await call("box-import", B, { content: JSON.stringify(junk) });
      assert.equal(r.ok, false, name + " must refuse whole: " + JSON.stringify(r).slice(0, 200));
      assert.equal((await call("box-board", B, {})).result.totalGames, 0, name + " atomic");
    }
    // legit custom tile + autotile + object entity ref round-trips, remapped
    const ok = JSON.parse(JSON.stringify(ex));
    ok.project.customTiles = [{ id: "tile_moss", name: "Moss", color: "#123456", category: "custom" }];
    ok.project.autotileRules = [{ id: "r1", intValue: 2, tile: "tile_moss" }];
    ok.project.levels[0].layers[1].tiles[1] = "tile_moss";
    ok.project.levels[0].layers.push({ id: "ob", name: "Objects", kind: "object", visible: true, opacity: 1,
      objects: [{ id: "o1", name: "Crab spawn", x: 0, y: 0, w: 24, h: 24, entityId: ok.project.entities[0].id, color: "#a3e635", props: { patrol: true } }] });
    const imp = await call("box-import", B, { content: JSON.stringify(ok) });
    assert.equal(imp.ok, true, JSON.stringify(imp).slice(0, 300));
    const bb = imp.result.board;
    assert.equal(bb.selected.economy.tileCounts.tile_moss, 1);
    const objLayer = bb.selected.level.layers.find(l => l.kind === "object");
    assert.equal(objLayer.objects[0].entityId, bb.selected.entities[0].id, "object entity remapped to imported entity");
  });

  it("P2 legacy board: loop no steps, bogus outcome/deaths string/ghost tile honest, no stored mutate", async () => {
    const { game, level } = await seed();
    const s = globalThis._concordSTATE.gameDesignLens;
    s.loops.get("box-a").push({ id: "legacy-loop", gameId: game.id, name: "Legacy loop", kind: "core" }); // no steps
    s.playtests.set("box-a", [
      { id: "r1", gameId: game.id, levelId: level.id, outcome: "bogus", deaths: "2", collected: "3", durationMs: "9", recordedAt: "2026-01-01" },
      { id: "r2", gameId: game.id, levelId: level.id, outcome: "completed", deaths: 1, collected: 2, durationMs: 1000, recordedAt: "2026-01-02" },
    ]);
    const stored = s.levels.get("box-a").find(l => l.id === level.id);
    stored.orientation = "bogus";
    stored.layers[0].kind = "weird"; stored.layers[0].opacity = "0.5";
    stored.layers[1].tiles[2] = "ghosttile";
    const before = JSON.stringify(stored);
    const b = (await call("box-board", A, { gameId: game.id, levelId: level.id })).result;
    assert.equal(JSON.stringify(stored), before, "board read must not mutate stored level");
    const legacy = b.selected.loops.find(l => l.id === "legacy-loop");
    assert.deepEqual(legacy.steps, []); assert.equal(legacy.netDelta, 0);
    const pt = b.selected.playtest;
    assert.equal(pt.runs, 2);
    assert.equal(pt.completed + pt.died + pt.quit + pt.timeout + pt.unknown, 2, "outcomes incl unknown sum to runs");
    assert.equal(pt.unknown, 1);
    assert.equal(pt.deathsTally, 1, "string deaths excluded, not concat");
    assert.equal(pt.collectedTotal, 2);
    assert.equal(typeof pt.deathsTally, "number");
    assert.equal(b.selected.economy.tileCounts.ghosttile, undefined, "ghost tile not counted");
    assert.ok(b.selected.economy.ghostTilesExcluded >= 1);
    assert.ok(b.selected.legacyIssues.length >= 3, JSON.stringify(b.selected.legacyIssues));
    assert.equal(b.scoreTrack[0].marker, "unknown");
    assert.equal(b.scoreTrack[0].deaths, 0);
  });

  it("P3 calendar end rollover next date, dedupe scope title-independent", async () => {
    const { game } = await seed();
    let created = 0; const payloads = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, p) => { created++; payloads.push(p); return { ok: true, result: { event: { id: "ev" + created } } }; }],
      ["calendar.events-search", async (_c, _a, p) => ({ ok: true, result: { events: payloads.map((x, i) => ({ id: "ev" + (i + 1), description: x.description })), total: payloads.length } })],
    ]);
    const r1 = await call("box-calendar", A, { gameId: game.id, date: "2026-12-31", time: "23:45" });
    assert.equal(r1.result.confirmed, true);
    assert.equal(payloads[0].start, "2026-12-31T23:45:00.000Z");
    assert.equal(payloads[0].end, "2027-01-01T00:15:00.000Z", "end rolls to next date, end > start");
    const r2 = await call("box-calendar", A, { gameId: game.id, date: "2026-12-31", time: "23:45", title: "Different title" });
    assert.equal(r2.result.deduped, true, "same game/date/time dedupes regardless of title");
    assert.equal(created, 1);
  });
});

describe("AUDIT-16 pass3 reserved ids", () => {
  it("import refuses reserved custom-tile ids whole+atomic; reserved props keys preserved, never dropped", async () => {
    const { game } = await seed();
    const ex = JSON.parse((await call("box-export", A, { gameId: game.id })).result.content);
    for (const rid of ["__proto__", "constructor", "toString"]) {
      const junk = JSON.parse(JSON.stringify(ex));
      junk.project.customTiles = [{ id: rid, name: "Reserved", color: "#123456", category: "custom" }];
      junk.project.levels[0].layers[1].tiles[1] = rid;
      junk.project.levels[0].layers[1].tiles[2] = rid;
      const r = await call("box-import", B, { content: JSON.stringify(junk) });
      assert.equal(r.ok, false, `reserved tile id ${rid} must refuse whole: ` + JSON.stringify(r).slice(0, 200));
      assert.equal((await call("box-board", B, {})).result.totalGames, 0, rid + " atomic");
    }
    // Same class in object props: keys are data, copied onto a
    // null-prototype map so __proto__ is kept as data, not dropped
    // (and constructor/toString stay own values, no pollution).
    const ok = JSON.parse(JSON.stringify(ex));
    ok.project.levels[0].layers.push({ id: "ob", name: "Objects", kind: "object", visible: true, opacity: 1,
      objects: [{ id: "o1", name: "O", x: 0, y: 0, w: 24, h: 24, entityId: null, color: "#a3e635",
        props: JSON.parse('{"__proto__":"keep","constructor":1,"toString":2}') }] });
    const imp = await call("box-import", B, { content: JSON.stringify(ok) });
    assert.equal(imp.ok, true, JSON.stringify(imp).slice(0, 300));
    const props = imp.result.board.selected.level.layers.find(l => l.kind === "object").objects[0].props;
    assert.equal(Object.prototype.hasOwnProperty.call(props, "__proto__"), true, "__proto__ prop kept as own data");
    assert.equal(Object.getOwnPropertyDescriptor(props, "__proto__")?.value, "keep");
    assert.equal(props.constructor, 1);
    assert.equal(props.toString, 2);
    assert.equal({}.keep, undefined, "no prototype pollution");
    const re = await call("box-export", B, { gameId: imp.result.game.id });
    assert.match(re.result.content, /"__proto__": "keep"/, "reserved props key survives re-export");
  });

  it("legacy board counts reserved custom tiles numerically, stored byte-preserved", async () => {
    const { game, level } = await seed();
    const s = globalThis._concordSTATE.gameDesignLens;
    const reserved = ["__proto__", "constructor", "toString"];
    s.customTiles.set("box-a", reserved.map((id) => ({ id, gameId: game.id, name: id, color: "#123456", category: "custom" })));
    const stored = s.levels.get("box-a").find(l => l.id === level.id);
    reserved.forEach((id, i) => { stored.layers[1].tiles[i * 2] = id; stored.layers[1].tiles[i * 2 + 1] = id; });
    stored.layers.push({ id: "legacy-ob", name: "Objects", kind: "object", visible: true, opacity: 1,
      objects: [{ id: "lo1", name: "Legacy", x: 0, y: 0, w: 24, h: 24, entityId: null, color: "#a3e635",
        props: JSON.parse('{"__proto__":"legacy-keep","constructor":3}') }] });
    const before = JSON.stringify(stored);
    const b = (await call("box-board", A, { gameId: game.id, levelId: level.id })).result;
    assert.equal(JSON.stringify(stored), before, "board read must not mutate stored level");
    const counts = b.selected.economy.tileCounts;
    for (const id of reserved) {
      assert.equal(typeof counts[id], "number", `${id} count is a number, never concatenated: ${counts[id]}`);
      assert.equal(counts[id], 2, `${id} placed twice counts twice, never dropped`);
    }
    assert.equal(b.selected.economy.ghostTilesExcluded, 0, "reserved custom tiles are valid, not ghosts");
    const placed = stored.layers.filter(l => l.kind === "tile")
      .reduce((n, l) => n + l.tiles.filter(t => t).length, 0);
    assert.equal(Object.values(counts).reduce((a, n) => a + n, 0), placed, "tile counts sum to placed tiles");
    const props = b.selected.level.layers.find(l => l.kind === "object").objects[0].props;
    assert.equal(Object.getOwnPropertyDescriptor(props, "__proto__")?.value, "legacy-keep", "legacy reserved props key preserved");
    assert.equal(props.constructor, 3);
    assert.equal({}.polluted, undefined, "no prototype pollution");
  });
});
