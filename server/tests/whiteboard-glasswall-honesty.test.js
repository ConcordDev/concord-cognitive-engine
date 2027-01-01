/**
 * Whiteboard — The Glass Wall honesty pins.
 * Run: node --test server/tests/whiteboard-glasswall-honesty.test.js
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

test("empty board aggregate, create duplicate refused, template scaffold named, isolation", async () => {
  const empty = (await call(A, "glass-board")).result;
  assert.equal(empty.aggregate.boards, 0);
  assert.match(empty.note, /Dots appear only when a vote is recorded/);
  assert.match(empty.note, /save on their own a few seconds/i);
  const created = (await call(A, "glass-create", { title: "Onboarding ideas" })).result;
  assert.equal(created.board.elementCount, 0);
  assert.equal((await call(A, "glass-create", { title: "onboarding ideas" })).ok, false);
  assert.equal((await call(A, "glass-create", { title: "  " })).ok, false);
  const tpl = (await call(A, "glass-create", { title: "Retro board", templateId: "retro" })).result;
  assert.equal(tpl.board.elementCount, 3);
  assert.match(tpl.note, /scaffold labels/i);
  const other = (await call(B, "glass-board")).result;
  assert.equal(other.aggregate.boards, 0);
  assert.equal((await call(B, "glass-detail", { id: created.board.id })).ok, false);
});

test("explicit save validates elements, dirty honesty, counts by lane/kind", async () => {
  const board = (await call(A, "glass-board")).result.boards.find((b) => b.title === "Onboarding ideas");
  const els = [
    { id: "s1", kind: "sticky", lane: "sketch", text: "Guided first board", x: 10, y: 10, w: 180, h: 110, color: "yellow" },
    { id: "s2", kind: "sticky", lane: "sketch", text: "Buddy check-in", x: 220, y: 10, w: 180, h: 110, color: "blue" },
    { id: "f1", kind: "shape", lane: "clean", text: "New person joins", x: 520, y: 10, w: 200, h: 110, color: "white" },
  ];
  const bad = await call(A, "glass-save", { id: board.id, title: "Onboarding ideas", elements: [...els, { id: "x1", kind: "laser", text: "no", x: 0, y: 0, w: 100, h: 80 }] });
  assert.equal(bad.ok, false);
  assert.equal((await call(A, "glass-detail", { id: board.id })).result.board.elements.length, 0);
  const blank = await call(A, "glass-save", { id: board.id, elements: [{ id: "s9", kind: "sticky", text: " ", x: 0, y: 0, w: 100, h: 80 }] });
  assert.equal(blank.ok, false);
  const saved = (await call(A, "glass-save", { id: board.id, title: "Onboarding ideas", elements: els })).result;
  assert.equal(saved.elementCount, 3);
  assert.equal(saved.stickyCount, 2);
  assert.match(saved.note, /Saved on the server/);
  assert.match(saved.note, /save on their own a few seconds/i);
  const detail = (await call(A, "glass-detail", { id: board.id })).result;
  assert.equal(detail.board.elements.filter((e) => e.lane === "clean").length, 1);
  assert.equal(detail.versions.length, 0);
});

test("version snapshot/restore keeps before-restore", async () => {
  const board = (await call(A, "glass-board")).result.boards.find((b) => b.title === "Onboarding ideas");
  const v1 = (await call(A, "glass-version-save", { id: board.id, label: "Before vote" })).result;
  assert.equal(v1.version.version, "v1");
  const detail = (await call(A, "glass-detail", { id: board.id })).result;
  const els = detail.board.elements.map((e) => e.id === "s1" ? { ...e, text: "Changed idea" } : e);
  await call(A, "glass-save", { id: board.id, elements: els });
  const restored = (await call(A, "glass-version-restore", { id: board.id, versionId: v1.version.id })).result;
  assert.equal(restored.board.elements.find((e) => e.id === "s1").text, "Guided first board");
  assert.equal(restored.versions.length, 2);
  assert.match(restored.versions[0].label, /Before restore/);
});

test("comments open/resolved counts, resolve only target", async () => {
  const board = (await call(A, "glass-board")).result.boards.find((b) => b.title === "Onboarding ideas");
  const c1 = (await call(A, "glass-comment-add", { id: board.id, elementId: "s1", body: "Check timing" })).result;
  await call(A, "glass-comment-add", { id: board.id, body: "General note" });
  assert.equal((await call(A, "glass-comment-add", { id: board.id, elementId: "nope", body: "x" })).ok, false);
  let detail = (await call(A, "glass-detail", { id: board.id })).result;
  assert.equal(detail.openComments, 2);
  await call(A, "glass-comment-resolve", { id: board.id, commentId: c1.comment.id, resolved: true });
  detail = (await call(A, "glass-detail", { id: board.id })).result;
  assert.equal(detail.openComments, 1);
  assert.equal(detail.resolvedComments, 1);
});

test("workshop vote one per person, tally sums to voters, winner unique only", async () => {
  const board = (await call(A, "glass-board")).result.boards.find((b) => b.title === "Onboarding ideas");
  let tally = (await call(A, "glass-vote", { id: board.id, elementId: "s2" })).result;
  assert.equal(tally.totalVotes, 1);
  assert.equal(tally.winner.elementId, "s2");
  tally = (await call(A, "glass-vote", { id: board.id, elementId: "s1" })).result;
  assert.equal(tally.totalVotes, 1); // moved, not double-counted
  assert.equal(tally.options.find((o) => o.elementId === "s2").votes, 0);
  assert.equal(tally.winner.elementId, "s1");
  assert.match(tally.basis, /one vote per person/i);
  assert.equal((await call(A, "glass-vote", { id: board.id, elementId: "f1" })).ok, false); // shapes are not vote options
});

test("make cards transfers winner to Projects once, deduped; calendar deduped", async () => {
  const board = (await call(A, "glass-board")).result.boards.find((b) => b.title === "Onboarding ideas");
  const cards = (await call(A, "glass-make-cards", { id: board.id, projectName: "Onboarding cards" })).result;
  assert.equal(cards.task.ref, "GLAS-1");
  assert.match(cards.note, /Projects/);
  const again = (await call(A, "glass-make-cards", { id: board.id, projectName: "Onboarding cards" })).result;
  assert.equal(again.deduped, true);
  assert.equal(dispatchCalls.filter((c) => c[0] === "task-create").length, 1);
  assert.match(dispatchCalls.find((c) => c[0] === "task-create")[1].description, /Whiteboard/);
  const cal = (await call(A, "glass-calendar", { id: board.id, date: "2027-01-15", title: "Workshop session" })).result;
  assert.equal(cal.confirmed, true);
  const cal2 = (await call(A, "glass-calendar", { id: board.id, date: "2027-01-15", title: "Workshop session" })).result;
  assert.equal(cal2.deduped, true);
  assert.equal(dispatchCalls.filter((c) => c[0] === "calendar").length, 1);
});

test("timer real endsAt, cluster deterministic labelled not AI, summary draft quoted", async () => {
  const board = (await call(A, "glass-board")).result.boards.find((b) => b.title === "Onboarding ideas");
  const timer = (await call(A, "glass-timer-start", { id: board.id, minutes: 10, label: "Vote" })).result;
  assert.ok(new Date(timer.timer.endsAt).getTime() > Date.now());
  assert.equal((await call(A, "glass-timer-start", { id: board.id, minutes: 0 })).ok, false);
  const cluster = (await call(A, "glass-cluster", { id: board.id })).result;
  assert.match(cluster.note, /shared words/i);
  assert.match(cluster.note, /not AI/i);
  assert.match(cluster.summaryDraft, /Guided first board/);
  const stopped = (await call(A, "glass-timer-stop", { id: board.id })).result;
  assert.equal(stopped.timer, null);
});

test("share promotes with real participants, export excludes voter/participant ids, import dedupe", async () => {
  const board = (await call(A, "glass-board")).result.boards.find((b) => b.title === "Onboarding ideas");
  const shared = (await call(A, "glass-share", { id: board.id, userIds: [B] })).result;
  assert.equal(shared.participantCount, 2);
  assert.match(shared.note, /can open and edit/i);
  const bBoards = (await call(B, "glass-board")).result;
  assert.ok(bBoards.sharedBoards.some((b) => b.id === shared.sharedBoard.id));
  const exported = (await call(A, "glass-export", { id: board.id })).result;
  assert.match(exported.content, /provenance/i);
  assert.ok(!exported.content.includes(B));
  assert.ok(!exported.content.includes(A));
  const imp = (await call(A, "glass-import", { rows: [
    { title: "Imported board", elements: [{ kind: "sticky", text: "Hello glass", x: 0, y: 0, w: 160, h: 100 }] },
    { title: "Onboarding ideas", elements: [] },
    { title: "", elements: [] },
  ] })).result;
  assert.equal(imp.imported, 1);
  assert.equal(imp.deduped, 1);
  assert.equal(imp.rejected.length, 1);
});

test("delete soft exact title, trash restore, duplicate copies elements", async () => {
  const board = (await call(A, "glass-board")).result.boards.find((b) => b.title === "Imported board");
  assert.equal((await call(A, "glass-delete", { id: board.id, confirmTitle: "wrong" })).ok, false);
  const dup = (await call(A, "glass-duplicate", { id: board.id })).result;
  assert.equal(dup.board.elementCount, 1);
  await call(A, "glass-delete", { id: board.id, confirmTitle: "Imported board" });
  let list = (await call(A, "glass-board")).result;
  assert.ok(list.trash.some((b) => b.id === board.id));
  await call(A, "glass-restore", { id: board.id });
  list = (await call(A, "glass-board")).result;
  assert.ok(list.boards.some((b) => b.id === board.id));
});

// ── Figma-refine standing checks (lens 6) ──
test("standing: import cap + non-string rows rejected by row, counts reconcile", async () => {
  const rows = Array.from({ length: 202 }, (_, i) => ({ title: `Cap board ${i}`, elements: [] }));
  const imp = (await call(A, "glass-import", { rows })).result;
  assert.equal(imp.imported + imp.deduped + imp.rejected.length, 202);
  assert.ok(imp.rejected.length >= 2);
  const bad = (await call(A, "glass-import", { rows: [
    { title: { x: 1 }, elements: [] },
    { title: "Nonstring els", elements: "nope" },
    { title: "Object text", elements: [{ kind: "sticky", text: { x: 1 }, x: 0, y: 0, w: 100, h: 80 }] },
    { title: "Bad lane", elements: [{ kind: "sticky", lane: "sideways", text: "hi", x: 0, y: 0, w: 100, h: 80 }] },
  ] })).result;
  assert.equal(bad.imported, 0);
  assert.equal(bad.rejected.length, 4);
});

test("standing: identical version + comment deduped, calendar civil date refused", async () => {
  const board = (await call(A, "glass-board")).result.boards.find((b) => b.title === "Onboarding ideas");
  const before = (await call(A, "glass-detail", { id: board.id })).result;
  const v = (await call(A, "glass-version-save", { id: board.id, label: "Again" })).result;
  const v2 = (await call(A, "glass-version-save", { id: board.id, label: "Again" })).result;
  assert.equal(v2.deduped, true);
  const after = (await call(A, "glass-detail", { id: board.id })).result;
  assert.ok(after.versions.length <= before.versions.length + 1);
  const c1 = (await call(A, "glass-comment-add", { id: board.id, body: "Dedupe me" })).result;
  const c2 = (await call(A, "glass-comment-add", { id: board.id, body: "Dedupe me" })).result;
  assert.equal(c2.deduped, true);
  assert.equal(c2.comment.id, c1.comment.id);
  assert.equal((await call(A, "glass-calendar", { id: board.id, date: "2026-02-30", title: "Impossible" })).ok, false);
});

test("standing: restore title collision refused; re-share does not clobber shared edits", async () => {
  const mk = async (t) => (await call(A, "glass-create", { title: t })).result.board;
  const b1 = await mk("Collision one");
  await call(A, "glass-delete", { id: b1.id, confirmTitle: "Collision one" });
  const b2 = await mk("Collision one");
  assert.equal((await call(A, "glass-restore", { id: b1.id })).ok, false);
  const shared = (await call(A, "glass-share", { id: b2.id, userIds: [B] })).result;
  await call(B, "glass-save", { id: shared.sharedBoard.id, elements: [{ id: "sb1", kind: "sticky", lane: "sketch", text: "Shared edit", x: 0, y: 0, w: 180, h: 110, color: "blue" }] });
  await call(A, "glass-share", { id: b2.id, userIds: ["glass-c"] });
  const detail = (await call(B, "glass-detail", { id: shared.sharedBoard.id })).result;
  assert.equal(detail.board.elements[0]?.text, "Shared edit");
});

test("standing: generic export provider own buckets once, identities masked", async () => {
  const { collectLensExport } = await import("../lib/lens-export.js");
  const runMacro = async (domain, action) => action === "list" && domain === "lens" ? { ok: true, artifacts: [] } : { ok: true, dtus: [] };
  const out = await collectLensExport({ runMacro, domain: "whiteboard", ctx: { actor: { userId: A }, userId: A, db } });
  assert.equal(out.ok, true);
  const rows = out.artifacts || [];
  assert.ok(rows.length > 0, "provider rows present");
  const blob = JSON.stringify(rows);
  assert.ok(!blob.includes(`"${B}"`), "participant/voter id masked");
  const boardRows = rows.filter((r) => r.type === "board");
  assert.equal(new Set(boardRows.map((r) => r.id)).size, boardRows.length, "each board exactly once");
  assert.ok(rows.some((r) => r.type === "version"));
  assert.ok(rows.some((r) => r.type === "comment"));
});

test("standing: calendar stale receipt heals exactly one", async () => {
  const board = (await call(A, "glass-board")).result.boards.find((b) => b.title === "Onboarding ideas");
  globalThis.__wbCalAlive = false;
  const before = dispatchCalls.filter((c) => c[0] === "calendar").length;
  const healed = (await call(A, "glass-calendar", { id: board.id, date: "2027-01-15", title: "Workshop session" })).result;
  assert.equal(healed.confirmed, true);
  assert.equal(dispatchCalls.filter((c) => c[0] === "calendar").length, before + 1);
  globalThis.__wbCalAlive = true;
});

// ── AUDIT-1 pass 2 pins (fail-before on dc861f976) ──
test("pass2 P1: legacy stroke/connector/blank sticky/rect survive rename, save, version restore", async () => {
  const legacyEls = [
    { id: "st1", kind: "stroke", x: 0, y: 0, points: [{ x: 1, y: 2 }, { x: 50, y: 60 }], stroke: "#111", strokeWidth: 3 },
    { id: "cn1", kind: "connector", x: 10, y: 10, w: 100, h: 40, fromId: "rc1", toId: "bk1" },
    { id: "bk1", kind: "sticky", x: 20, y: 20, w: 120, h: 80, text: "", color: "yellow" },
    { id: "rc1", kind: "rect", x: 30, y: 30, w: 140, h: 90, text: "Box" },
  ];
  const saved = (await call(A, "board-save", { title: "Legacy board", scene: { elements: legacyEls, appState: {} } })).result;
  const detail = (await call(A, "glass-detail", { id: saved.board.id })).result;
  assert.equal(detail.board.legacyCount, 4);
  assert.ok(detail.board.elements.every((e) => e.legacy === true));
  assert.deepEqual(detail.board.elements.find((e) => e.id === "st1").points, legacyEls[0].points);
  assert.equal(detail.board.elements.find((e) => e.id === "cn1").fromId, "rc1");
  assert.equal(detail.tally.options.length, 0, "blank legacy sticky is not a vote option");
  const renamed = await call(A, "glass-save", { id: saved.board.id, title: "Legacy board renamed", elements: detail.board.elements });
  assert.equal(renamed.ok, true, renamed.error);
  assert.match(renamed.result.note, /legacy/i);
  let raw = (await call(A, "board-load", { id: saved.board.id })).result.board;
  assert.equal(raw.title, "Legacy board renamed");
  assert.deepEqual(raw.scene.elements, legacyEls, "geometry/endpoints/blank preserved byte-for-byte");
  // Omitting legacy elements from a glass save must not destroy them either.
  const added = await call(A, "glass-save", { id: saved.board.id, elements: [
    { id: "g1", kind: "sticky", lane: "sketch", text: "New glass idea", x: 0, y: 200, w: 180, h: 110, color: "blue" }] });
  assert.equal(added.ok, true, added.error);
  raw = (await call(A, "board-load", { id: saved.board.id })).result.board;
  assert.deepEqual(raw.scene.elements.filter((e) => legacyEls.some((l) => l.id === e.id)), legacyEls);
  assert.ok(raw.scene.elements.some((e) => e.id === "g1"));
  const v = (await call(A, "glass-version-save", { id: saved.board.id, label: "Legacy kept" })).result;
  await call(A, "glass-save", { id: saved.board.id, elements: [] });
  const restored = await call(A, "glass-version-restore", { id: saved.board.id, versionId: v.version.id });
  assert.equal(restored.ok, true, restored.error);
  raw = (await call(A, "board-load", { id: saved.board.id })).result.board;
  assert.deepEqual(raw.scene.elements.filter((e) => legacyEls.some((l) => l.id === e.id)), legacyEls);
  const exported = JSON.parse((await call(A, "glass-export", { id: saved.board.id })).result.content);
  assert.deepEqual(exported.board.elements.find((e) => e.id === "st1").points, legacyEls[0].points);
});

test("pass2 P2: share validates real users; counts and vote denominator exclude invented people", async () => {
  const board = (await call(A, "glass-create", { title: "Share strict" })).result.board;
  const bogus = await call(A, "glass-share", { id: board.id, userIds: ["no-such-user-xyz"] });
  assert.equal(bogus.ok, false);
  assert.match(bogus.error, /no-such-user-xyz/);
  let list = (await call(A, "glass-board")).result;
  assert.ok(!list.sharedBoards.some((b) => b.title === "Share strict"), "nobody added, no shared copy");
  assert.equal((await call(A, "glass-share", { id: board.id, userIds: [{ x: 1 }] })).ok, false);
  const byName = (await call(A, "glass-share", { id: board.id, userIds: ["bob"] })).result;
  assert.equal(byName.participantCount, 2);
  const bList = (await call(B, "glass-board")).result;
  assert.ok(bList.sharedBoards.some((b) => b.id === byName.sharedBoard.id), "username resolved to real id");
  // Pre-existing invented participant (legacy share-board era) must not inflate counts.
  const s = globalThis._concordSTATE.whiteboardLens;
  const shared = s.sharedBoards.get(byName.sharedBoard.id);
  shared.participants.add("ghost-legacy-123");
  const detail = (await call(A, "glass-detail", { id: byName.sharedBoard.id })).result;
  assert.equal(detail.board.participantCount, 2);
  assert.equal(detail.tally.participantCount, 2);
  shared.participants.delete("ghost-legacy-123");
  // board-grant likewise refuses invented grantees, resolves usernames.
  assert.equal((await call(A, "board-grant", { boardId: board.id, granteeId: "no-such-user-xyz", level: "view" })).ok, false);
  const grant = (await call(A, "board-grant", { boardId: board.id, granteeId: "carol", level: "view" })).result;
  assert.equal(grant.grant.granteeId, "glass-c");
});

test("pass2 P2/P3: non-string and over-long titles/labels refused on every glass path, nothing changed", async () => {
  const board = (await call(A, "glass-board")).result.boards.find((b) => b.title === "Onboarding ideas");
  const before = (await call(A, "glass-detail", { id: board.id })).result;
  const badCalls = [
    ["glass-create", { title: { x: 1 } }], ["glass-create", { title: "T".repeat(81) }],
    ["glass-create", { title: "Tpl strict", templateId: { x: 1 } }],
    ["glass-save", { id: board.id, title: { x: 1 }, elements: before.board.elements }],
    ["glass-save", { id: board.id, title: "T".repeat(81), elements: before.board.elements }],
    ["glass-save", { id: board.id, elements: [{ id: { x: 1 }, kind: "sticky", lane: "sketch", text: "hi", x: 0, y: 0, w: 100, h: 80, color: "blue" }] }],
    ["glass-save", { id: board.id, elements: [{ id: "long1", kind: "sticky", lane: "sketch", text: "w".repeat(501), x: 0, y: 0, w: 100, h: 80, color: "blue" }] }],
    ["glass-version-save", { id: board.id, label: { x: 1 } }],
    ["glass-version-save", { id: board.id, label: "L".repeat(81) }],
    ["glass-timer-start", { id: board.id, minutes: 5, label: { x: 1 } }],
    ["glass-timer-start", { id: board.id, minutes: 5, label: "L".repeat(61) }],
    ["glass-calendar", { id: board.id, date: "2027-02-01", title: { x: 1 } }],
    ["glass-calendar", { id: board.id, date: "2027-02-01", title: "T".repeat(121) }],
    ["glass-make-cards", { id: board.id, projectName: { x: 1 } }],
    ["glass-comment-add", { id: board.id, body: "c".repeat(1001) }],
    ["glass-search", { query: { x: 1 } }],
    ["glass-delete", { id: board.id, confirmTitle: { x: 1 } }],
    ["board-save", { title: { x: 1 }, scene: { elements: [] } }],
    ["board-duplicate", { id: board.id, title: { x: 1 } }],
    ["share-board", { title: { x: 1 }, scene: { elements: [] } }],
  ];
  for (const [name, params] of badCalls) {
    const r = await call(A, name, params);
    assert.equal(r.ok, false, `${name} ${JSON.stringify(params).slice(0, 60)} must refuse`);
  }
  const after = (await call(A, "glass-detail", { id: board.id })).result;
  assert.equal(after.board.title, "Onboarding ideas");
  assert.equal(after.versions.length, before.versions.length);
  const imp = (await call(A, "glass-import", { rows: [
    { title: "T".repeat(100), elements: [] },
    { title: "Long text row", elements: [{ kind: "sticky", text: "w".repeat(600), x: 0, y: 0, w: 180, h: 110 }] },
  ] })).result;
  assert.equal(imp.imported, 0);
  assert.equal(imp.rejected.length, 2);
  // Absent lane/colour defaults are named, never silent.
  const def = (await call(A, "glass-import", { rows: [
    { title: "Defaults named", elements: [{ kind: "sticky", text: "hi", x: 0, y: 0, w: 180, h: 110 }] }] })).result;
  assert.equal(def.imported, 1);
  assert.match(def.note, /default/i);
});

test("pass2 P3: granted boards included in search and generic export exactly once", async () => {
  const board = (await call(A, "glass-create", { title: "Granted searchable" })).result.board;
  await call(A, "glass-save", { id: board.id, elements: [
    { id: "gs1", kind: "sticky", lane: "sketch", text: "Quokka granted idea", x: 0, y: 0, w: 180, h: 110, color: "green" }] });
  await call(A, "board-grant", { boardId: board.id, granteeId: B, level: "view" });
  const found = (await call(B, "glass-search", { query: "quokka" })).result;
  assert.ok(found.results.some((r) => r.boardId === board.id && r.scope === "granted"));
  assert.match(found.note, /shared with you/i);
  const { collectLensExport } = await import("../lib/lens-export.js");
  const runMacro = async (domain, action) => action === "list" && domain === "lens" ? { ok: true, artifacts: [] } : { ok: true, dtus: [] };
  const out = await collectLensExport({ runMacro, domain: "whiteboard", ctx: { actor: { userId: B }, userId: B, db } });
  const rows = (out.artifacts || []).filter((r) => r.type === "board" && r.id === board.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].data.scope, "granted");
});

test("pass2 P3: cards receipt re-verified and healed; concurrent cards/calendar make one", async () => {
  const board = (await call(A, "glass-board")).result.boards.find((b) => b.title === "Onboarding ideas");
  globalThis.__wbTaskAlive = false;
  const before = dispatchCalls.filter((c) => c[0] === "task-create").length;
  const healed = (await call(A, "glass-make-cards", { id: board.id, projectName: "Onboarding cards" })).result;
  assert.equal(healed.deduped, false);
  assert.equal(dispatchCalls.filter((c) => c[0] === "task-create").length, before + 1);
  globalThis.__wbTaskAlive = true;
  const again = (await call(A, "glass-make-cards", { id: board.id, projectName: "Onboarding cards" })).result;
  assert.equal(again.deduped, true);
  assert.match(again.note, /re-verified|still in Projects/i);
  // Concurrent: fresh board + winner, slow Projects.
  const cb = (await call(A, "glass-create", { title: "Concurrent cards" })).result.board;
  await call(A, "glass-save", { id: cb.id, elements: [
    { id: "cc1", kind: "sticky", lane: "sketch", text: "Concurrent winner", x: 0, y: 0, w: 180, h: 110, color: "blue" }] });
  await call(A, "glass-vote", { id: cb.id, elementId: "cc1" });
  globalThis.__wbTaskDelay = 60;
  const tcBefore = dispatchCalls.filter((c) => c[0] === "task-create").length;
  const [r1, r2] = await Promise.all([
    call(A, "glass-make-cards", { id: cb.id, projectName: "Concurrent project" }),
    call(A, "glass-make-cards", { id: cb.id, projectName: "Concurrent project" }),
  ]);
  globalThis.__wbTaskDelay = 0;
  assert.ok(r1.ok && r2.ok);
  assert.equal(dispatchCalls.filter((c) => c[0] === "task-create").length, tcBefore + 1);
  globalThis.__wbCalDelay = 60;
  const calBefore = dispatchCalls.filter((c) => c[0] === "calendar").length;
  const [c1, c2] = await Promise.all([
    call(A, "glass-calendar", { id: cb.id, date: "2027-03-01", title: "Concurrent session" }),
    call(A, "glass-calendar", { id: cb.id, date: "2027-03-01", title: "Concurrent session" }),
  ]);
  globalThis.__wbCalDelay = 0;
  assert.ok(c1.result.confirmed && c2.result.confirmed);
  assert.equal(dispatchCalls.filter((c) => c[0] === "calendar").length, calBefore + 1);
});

test("pass2 P3: aggregate basis, calendar local time, restore cap, shared rename collision", async () => {
  const list = (await call(A, "glass-board")).result;
  assert.match(list.aggregate.basis, /shared/i);
  assert.ok(typeof list.aggregate.sharedElements === "number");
  assert.ok(typeof list.aggregate.sharedWithMeElements === "number");
  const board = list.boards.find((b) => b.title === "Onboarding ideas");
  const cal = (await call(A, "glass-calendar", { id: board.id, date: "2027-04-01", time: "09:00", tzOffsetMinutes: 300, title: "Local nine session" })).result;
  assert.equal(cal.confirmed, true);
  const sent = dispatchCalls.filter((c) => c[0] === "calendar").at(-1)[1];
  assert.equal(sent.start, "2027-04-01T14:00:00.000Z");
  assert.match(cal.note, /09:00/);
  assert.equal((await call(A, "glass-calendar", { id: board.id, date: "2027-04-02", time: "25:00", title: "Bad time" })).ok, false);
  assert.equal((await call(A, "glass-calendar", { id: board.id, date: "2027-04-02", time: { x: 1 }, title: "Bad time" })).ok, false);
  // Restore keeps versions capped at 50.
  const s = globalThis._concordSTATE.whiteboardLens;
  const rec = s.glassBoards.get(board.id);
  while (rec.versions.length < 50) rec.versions.push({ id: `seed_${rec.versions.length}`, label: "Seed", title: board.title, elements: [], createdAt: new Date().toISOString() });
  const target = rec.versions[0];
  const restored = await call(A, "glass-version-restore", { id: board.id, versionId: target.id });
  assert.equal(restored.ok, true, restored.error);
  assert.ok(rec.versions.length <= 50);
  // Shared editor rename colliding with owner's live board refused, nothing changed.
  const priv = (await call(A, "glass-create", { title: "Rename collision source" })).result.board;
  const shared = (await call(A, "glass-share", { id: priv.id, userIds: [B] })).result;
  const clash = await call(B, "glass-save", { id: shared.sharedBoard.id, title: "Onboarding ideas", elements: [] });
  assert.equal(clash.ok, false);
  assert.equal((await call(B, "glass-detail", { id: shared.sharedBoard.id })).result.board.title, "Rename collision source");
});

// ── AUDIT-2 pass 3 pins (fail-before on 09ad7297c) ──
test("pass3 P2: legacy share-board validates real users; counts/shared-list exclude ghosts", async () => {
  const bogus = await call(A, "share-board", { title: "Ghost board", scene: { elements: [] }, userIds: ["no-such-user-xyz", { x: 1 }] });
  assert.equal(bogus.ok, false);
  assert.match(bogus.error, /no-such-user-xyz|must be text/);
  let list = (await call(A, "shared-list")).result;
  assert.ok(!list.boards.some((b) => b.title === "Ghost board"), "nobody added, no shared copy");
  assert.equal((await call(A, "share-board", { title: "Ghost board", userIds: "bob" })).ok, false, "non-list userIds refuse, not silently empty");
  assert.equal((await call(A, "share-board", { title: "Ghost board", userIds: Array.from({ length: 51 }, (_, i) => `u${i}`) })).ok, false);
  const byName = await call(A, "share-board", { title: "Legacy shared", scene: { elements: [] }, userIds: ["bob", "glass-b", "alice"] });
  assert.equal(byName.ok, true, byName.error);
  assert.equal(byName.result.sharedWith, 1, "sharedWith counts other real people once");
  assert.equal(byName.result.board.participantCount, 2);
  assert.deepEqual([...byName.result.board.participants].sort(), [A, B].sort());
  const bList = (await call(B, "shared-list")).result;
  assert.ok(bList.boards.some((b) => b.id === byName.result.board.id), "username resolved to real id in shared-list");
  // Pre-existing ghost participant must not inflate summary or shared-list.
  const s = globalThis._concordSTATE.whiteboardLens;
  const shared = s.sharedBoards.get(byName.result.board.id);
  shared.participants.add("ghost-legacy-456");
  list = (await call(A, "shared-list")).result;
  const summary = list.boards.find((b) => b.id === shared.id);
  assert.equal(summary.participantCount, 2);
  assert.ok(!summary.participants.includes("ghost-legacy-456"));
  // Re-share under same id adds people, prunes ghosts, never silently removes.
  const reshared = await call(A, "share-board", { sharedId: shared.id, title: "Legacy shared", scene: { elements: [] }, userIds: ["carol"] });
  assert.equal(reshared.ok, true, reshared.error);
  assert.equal(reshared.result.board.participantCount, 3);
  assert.ok(!shared.participants.has("ghost-legacy-456"));
  assert.ok(shared.participants.has(B) && shared.participants.has("glass-c"));
  // Promote path validates too; owner-only session copy (UI userIds: []) still works.
  const priv = (await call(A, "board-save", { title: "Promote strict", scene: { elements: [] } })).result.board;
  assert.equal((await call(A, "share-board", { id: priv.id, userIds: ["no-such-user-xyz"] })).ok, false);
  list = (await call(A, "shared-list")).result;
  assert.ok(!list.boards.some((b) => b.title === "Promote strict"));
  const promoted = await call(A, "share-board", { id: priv.id, userIds: [] });
  assert.equal(promoted.ok, true, promoted.error);
  assert.equal(promoted.result.sharedWith, 0);
  assert.equal(promoted.result.board.participantCount, 1);
});

test("pass3 P2: truncation/coercion refused on board-duplicate/share-board/timer-start all paths", async () => {
  const src = (await call(A, "board-save", { title: "T".repeat(80), scene: { elements: [] } })).result.board;
  const boardsBefore = (await call(A, "board-list")).result.boards.length;
  assert.equal((await call(A, "board-duplicate", { id: src.id, title: "D".repeat(100) })).ok, false, "explicit over-long duplicate title");
  assert.equal((await call(A, "board-duplicate", { id: src.id })).ok, false, "derived (copy) title would truncate");
  assert.equal((await call(A, "glass-duplicate", { id: src.id })).ok, false, "derived glass copy title would exceed");
  assert.equal((await call(A, "board-list")).result.boards.length, boardsBefore, "nothing duplicated");
  const dup = await call(A, "board-duplicate", { id: src.id, title: "  Named copy  " });
  assert.equal(dup.ok, true, dup.error);
  assert.equal(dup.result.board.title, "Named copy");
  assert.equal((await call(A, "share-board", { title: "S".repeat(100), scene: { elements: [] } })).ok, false);
  const priv = (await call(A, "board-save", { title: "Share title strict", scene: { elements: [] } })).result.board;
  assert.equal((await call(A, "share-board", { id: priv.id, title: "S".repeat(100), userIds: [] })).ok, false, "promote path title validated");
  assert.equal((await call(A, "share-board", { id: priv.id, title: { x: 1 }, userIds: [] })).ok, false);
  assert.equal((await call(A, "share-board", { title: "Id strict", sharedId: { x: 1 }, scene: { elements: [] } })).ok, false, "sharedId not coerced");
  let list = (await call(A, "shared-list")).result;
  assert.ok(!list.boards.some((b) => b.title === "Share title strict" || b.title === "Id strict"));
  const timerBoard = (await call(A, "board-save", { title: "Timer strict", scene: { elements: [] } })).result.board;
  const good = await call(A, "timer-start", { boardId: timerBoard.id, minutes: 5, label: "  Standup  " });
  assert.equal(good.ok, true, good.error);
  assert.equal(good.result.timer.label, "Standup");
  for (const bad of [
    { boardId: timerBoard.id, minutes: 5, label: { x: 1 } },
    { boardId: timerBoard.id, minutes: 5, label: "L".repeat(61) },
    { boardId: timerBoard.id, minutes: { x: 1 }, label: "Nope" },
    { boardId: timerBoard.id, minutes: "5", label: "Nope" },
  ]) assert.equal((await call(A, "timer-start", bad)).ok, false, JSON.stringify(bad));
  const timer = (await call(A, "timer-get", { boardId: timerBoard.id })).result;
  assert.equal(timer.label, "Standup", "refused timer starts changed nothing");
});

test("pass3 P2: id-less legacy stroke + duplicate-id legacy pair rename via detail payload, preserved", async () => {
  const legacyEls = [
    { kind: "stroke", x: 0, y: 0, points: [{ x: 1, y: 2 }, { x: 50, y: 60 }], stroke: "#111", strokeWidth: 3 },
    { id: "dup", kind: "rect", x: 30, y: 30, w: 140, h: 90, text: "Box one" },
    { id: "dup", kind: "rect", x: 40, y: 40, w: 140, h: 90, text: "Box two" },
    { id: "el_1", kind: "sticky", lane: "sketch", text: "Real glass sticky", x: 0, y: 200, w: 180, h: 110, color: "blue" },
  ];
  const saved = (await call(A, "board-save", { title: "Idless legacy", scene: { elements: legacyEls, appState: {} } })).result;
  const detail = (await call(A, "glass-detail", { id: saved.board.id })).result;
  assert.equal(detail.board.legacyCount, 3);
  const viewIds = detail.board.elements.map((e) => e.id);
  assert.equal(new Set(viewIds).size, viewIds.length, "view ids unique");
  assert.ok(detail.board.elements[0].legacy && detail.board.elements[0].id !== "el_1", "id-less stroke gets non-colliding synthetic view id");
  assert.deepEqual(detail.board.elements[0].points, legacyEls[0].points);
  const renamed = await call(A, "glass-save", { id: saved.board.id, title: "Idless legacy renamed", elements: detail.board.elements });
  assert.equal(renamed.ok, true, renamed.error);
  let raw = (await call(A, "board-load", { id: saved.board.id })).result.board;
  assert.equal(raw.title, "Idless legacy renamed");
  assert.deepEqual(raw.scene.elements.slice(0, 3), legacyEls.slice(0, 3), "id-less + duplicate legacy preserved byte-for-byte");
  assert.equal(raw.scene.elements.find((e) => e.id === "el_1").text, "Real glass sticky", "colliding glass element not dropped");
  const detail2 = (await call(A, "glass-detail", { id: saved.board.id })).result;
  const again = await call(A, "glass-save", { id: saved.board.id, title: "Idless legacy renamed", elements: detail2.board.elements });
  assert.equal(again.ok, true, again.error);
  raw = (await call(A, "board-load", { id: saved.board.id })).result.board;
  assert.deepEqual(raw.scene.elements.slice(0, 3), legacyEls.slice(0, 3));
});

test("a trashed board can be deleted for good, only from trash and with its exact title", async () => {
  const board = (await call(A, "glass-create", { title: "Purge me board" })).result.board;
  assert.match((await call(A, "glass-purge", { id: board.id, confirmTitle: "Purge me board" })).error, /trash first/);
  await call(A, "glass-delete", { id: board.id, confirmTitle: "Purge me board" });
  assert.equal((await call(B, "glass-purge", { id: board.id, confirmTitle: "Purge me board" })).error, "board not found");
  assert.match((await call(A, "glass-purge", { id: board.id, confirmTitle: "wrong" })).error, /exact board title/);
  const gone = await call(A, "glass-purge", { id: board.id, confirmTitle: "Purge me board" });
  assert.equal(gone.result.purged, board.id);
  assert.equal((await call(A, "glass-restore", { id: board.id })).error, "board not found");
});
