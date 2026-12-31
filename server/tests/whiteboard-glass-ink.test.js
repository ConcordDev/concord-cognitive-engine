/**
 * Whiteboard — Glass Wall pen strokes (ink).
 * Run: node --test server/tests/whiteboard-glass-ink.test.js
 */
import { test } from "node:test";
import assert from "node:assert/strict";

let db;
try { const { default: Database } = await import("better-sqlite3"); db = new Database(":memory:"); }
catch { const { DatabaseSync } = await import("node:sqlite"); db = new DatabaseSync(":memory:"); }
db.exec("CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, is_active INTEGER DEFAULT 1)");
for (const [id, name] of [["glass-a","alice"],["glass-b","bob"],["glass-c","carol"]]) db.prepare("INSERT INTO users (id, username) VALUES (?, ?)").run(id, name);
const { initArtifactAclTable } = await import("../lib/artifact-acl.js");
initArtifactAclTable(db);
globalThis._concordSTATE = {};
globalThis.STATE = globalThis._concordSTATE;
globalThis._concordDB = db;
const dispatchCalls = [];
globalThis.__concordLensActions = new Map([
  ["calendar.events-create", async (ctx, _a, params) => { if (globalThis.__wbCalDelay) await new Promise((r) => setTimeout(r, globalThis.__wbCalDelay)); dispatchCalls.push(["calendar", params]); return { ok: true, result: { event: { id: `evt_glass_${dispatchCalls.filter((c) => c[0] === "calendar").length}` } } }; }],
  ["calendar.events-search", async (ctx, _a, params) => { dispatchCalls.push(["calendar-search", params]); return { ok: true, result: { events: globalThis.__wbCalAlive === false ? [] : [{ id: `evt_glass_${Math.max(1, dispatchCalls.filter((c) => c[0] === "calendar").length)}` }], total: globalThis.__wbCalAlive === false ? 0 : 1 } }; }],
  ["projects.project-create", async (ctx, _a, params) => { dispatchCalls.push(["project-create", params]); return { ok: true, result: { project: { id: "prj_glass_1", name: params.name, key: "GLAS" } } }; }],
  ["projects.project-list", async () => ({ ok: true, result: { projects: [{ id: "prj_glass_1", name: "Onboarding cards", key: "GLAS" }] } })],
  ["projects.task-list", async (ctx, _a, params) => { dispatchCalls.push(["task-list", params]); const alive = globalThis.__wbTaskAlive !== false; return { ok: true, result: { tasks: alive ? [{ id: "tsk_glass_1", ref: "GLAS-1", projectId: params.projectId }] : [], count: alive ? 1 : 0 } }; }],
  ["projects.task-create", async (ctx, _a, params) => { if (globalThis.__wbTaskDelay) await new Promise((r) => setTimeout(r, globalThis.__wbTaskDelay)); dispatchCalls.push(["task-create", params]); return { ok: true, result: { task: { id: "tsk_glass_1", ref: "GLAS-1", title: params.title } } }; }],
]);

const { default: registerWhiteboardActions } = await import("../domains/whiteboard.js");
const actions = new Map();
registerWhiteboardActions((domain, name, fn) => actions.set(name, fn));
const call = (user, name, params = {}) => actions.get(name)({ actor: { userId: user }, userId: user, db }, { data: params }, params);
const A = "glass-a", B = "glass-b";
const stroke = (over = {}) => ({ id: "ink_1", kind: "ink", lane: "sketch", x: 100, y: 80, w: 60, h: 40, color: "teal", points: [[0, 0], [30, 20], [60, 40]], ...over });

test("a pen stroke saves, reads back with its points, and exports as glass, not legacy", async () => {
  const b = (await call(A, "glass-create", { title: "Ink board" })).result.board;
  const saved = await call(A, "glass-save", { id: b.id, elements: [stroke()] });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal(saved.result.legacyCount, 0);
  const detail = (await call(A, "glass-detail", { id: b.id })).result;
  const ink = detail.board.elements.find((e) => e.id === "ink_1");
  assert.equal(ink.kind, "ink");
  assert.equal(ink.legacy, false);
  assert.equal(ink.color, "teal");
  assert.deepEqual(ink.points, [[0, 0], [30, 20], [60, 40]]);
  const exp = (await call(A, "glass-export", { id: b.id })).result;
  assert.match(exp.content, /"kind": ?"ink"/);
  assert.match(exp.content, /"points"/);
});

test("pen strokes are refused, unchanged, when they are malformed", async () => {
  const b = (await call(A, "glass-create", { title: "Ink refusals" })).result.board;
  const bad = [
    [stroke({ points: [[0, 0]] }), /at least two points/],
    [stroke({ points: [[0, 0], [500, 5]] }), /outside its stroke's box/],
    [stroke({ points: [[0, 0], ["a", 5]] }), /outside its stroke's box|\[x, y\]/],
    [stroke({ points: Array.from({ length: 2001 }, () => [1, 1]) }), /at most 2000 points/],
    [stroke({ color: "neon" }), /Unknown ink colour/],
    [stroke({ x: 9000 }), /out of range/],
  ];
  for (const [el, re] of bad) {
    const r = await call(A, "glass-save", { id: b.id, elements: [el] });
    assert.equal(r.ok, false, JSON.stringify(el).slice(0, 80));
    assert.match(r.error, re);
  }
  const detail = (await call(A, "glass-detail", { id: b.id })).result;
  assert.equal(detail.board.elements.length, 0);
});

test("ink is never a vote option and never joins the sticky groups", async () => {
  const b = (await call(A, "glass-create", { title: "Ink votes" })).result.board;
  await call(A, "glass-save", { id: b.id, elements: [stroke(), { id: "st_1", kind: "sticky", lane: "sketch", text: "Shorter onboarding", x: 0, y: 0, w: 200, h: 110, color: "yellow" }] });
  const vote = await call(A, "glass-vote", { id: b.id, elementId: "ink_1" });
  assert.equal(vote.ok, false);
  const cluster = (await call(A, "glass-cluster", { id: b.id })).result;
  assert.deepEqual(cluster.groups.flatMap((g) => g.members.map((m) => m.elementId)), ["st_1"]);
});

test("another account cannot read a private board's strokes", async () => {
  const b = (await call(A, "glass-create", { title: "Private ink" })).result.board;
  await call(A, "glass-save", { id: b.id, elements: [stroke()] });
  const other = await call(B, "glass-detail", { id: b.id });
  assert.equal(other.ok, false);
});
