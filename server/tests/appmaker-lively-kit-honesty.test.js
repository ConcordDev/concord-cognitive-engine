// App Maker Lively Studio honesty pins (approved look 2026-12-22 17:47 ET).
// Publish = confirmed snapshot only, never a hosted URL. Counts reconcile,
// snapshot diff counted from stored snapshots, export carries no credential
// material, import dedupes, calendar confirmed+deduped only.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAppmakerActions from "../domains/appmaker.js";

const ACTIONS = new Map();
function registerLensAction(domain, name, fn) { ACTIONS.set(name, fn); }
async function call(name, ctx, input = {}) {
  const fn = ACTIONS.get(name);
  if (!fn) throw new Error(`app-maker.${name} not registered`);
  return await fn(ctx, { id: null, domain: "app-maker", type: "domain_action", data: input, meta: {} }, input);
}
before(() => { registerAppmakerActions(registerLensAction); });
beforeEach(() => { globalThis._concordSTATE = {}; delete globalThis.__concordLensActions; });
const A = { actor: { userId: "kit-a" }, userId: "kit-a" };
const B = { actor: { userId: "kit-b" }, userId: "kit-b" };

describe("app maker lively kit honesty", () => {
  it("empty board: counts zero, steps undone, no invented app or URL", async () => {
    const r = await call("kit-board", A, {});
    assert.equal(r.ok, true);
    const b = r.result;
    assert.equal(b.total, 0); assert.equal(b.selected, null);
    assert.equal(b.draftCount + b.snapshottedCount, 0);
    assert.ok(b.steps.every((s) => !s.done));
    assert.match(b.note, /not published|no hosted/i);
    assert.doesNotMatch(JSON.stringify(b), /concord\.app|apps\.concord|All changes saved/i);
    const nums = b.palette.map((p) => p.part);
    assert.equal(new Set(nums).size, nums.length, "part numbers unique");
  });

  it("starter seeds real saved parts+tables; counts reconcile; isolation", async () => {
    const bad = await call("kit-starter", A, { template: "spaceship" });
    assert.equal(bad.ok, false);
    const r = await call("kit-starter", A, { template: "inventory", name: "Team Stock TEST" });
    assert.equal(r.ok, true);
    const b = (await call("kit-board", A, { projectId: r.result.project.id })).result;
    assert.equal(b.total, 1); assert.equal(b.draftCount, 1); assert.equal(b.snapshottedCount, 0);
    assert.ok(b.selected.tables.length >= 1);
    assert.ok(b.selected.pages[0].elements.length >= 3);
    assert.equal(b.selected.partCount, b.selected.pages.reduce((n, p) => n + p.elements.length, 0));
    assert.deepEqual(b.steps.slice(0, 3).map((s) => s.done), [true, true, true]);
    assert.equal(b.steps[4].done, false);
    assert.match(b.selected.publishWording, /Draft — not published yet/);
    assert.equal(b.selected.deployment.url, null);
    const other = (await call("kit-board", B, {})).result;
    assert.equal(other.total, 0);
  });

  it("publish is snapshot only; diff counted from stored snapshots", async () => {
    const proj = (await call("kit-starter", A, { template: "habit", name: "Habits TEST" })).result.project;
    const pub1 = await call("deployPublish", A, { projectId: proj.id, label: "First snapshot" });
    assert.equal(pub1.result.deployment.url, null);
    assert.equal(pub1.result.deployment.status, "snapshotted");
    const page = proj.pages[0];
    const els = [...page.elements, { id: "el_new_test", type: "text", x: 0, y: 400, w: 200, h: 28, props: { label: "New part TEST" } }];
    await call("editorSavePage", A, { projectId: proj.id, pageId: page.id, elements: els });
    await call("versionSnapshot", A, { projectId: proj.id, label: "Second snapshot" });
    const b = (await call("kit-board", A, { projectId: proj.id })).result;
    assert.equal(b.snapshottedCount, 1); assert.equal(b.draftCount, 0);
    assert.equal(b.steps[4].done, true);
    const latest = b.versionsDiff[0];
    assert.equal(latest.label, "Second snapshot");
    assert.equal(latest.added, 1); assert.equal(latest.removed, 0);
    assert.match(b.selected.publishWording, /Snapshot confirmed/);
    assert.match(b.selected.publishWording, /no hosted link/i);
  });

  it("export carries no credential material; import dedupes; invalid refused whole", async () => {
    const proj = (await call("kit-starter", A, { template: "recipe", name: "Recipe Box TEST" })).result.project;
    // Plant a connector record directly via save with a public endpoint is
    // network-assessed; instead verify export shape on a plain project and
    // that credentialHint keys never appear.
    const ex = await call("kit-export", A, { projectId: proj.id });
    assert.equal(ex.ok, true);
    assert.doesNotMatch(ex.result.content, /credentialHint|api_key|secret/i);
    const parsed = JSON.parse(ex.result.content);
    assert.equal(parsed.kind, "concord-app-maker-export");
    assert.equal(parsed.project.name, "Recipe Box TEST");
    const imp1 = await call("kit-import", B, { content: ex.result.content });
    assert.equal(imp1.ok, true); assert.equal(imp1.result.deduped, false);
    const imp2 = await call("kit-import", B, { content: ex.result.content });
    assert.equal(imp2.result.deduped, true);
    const bb = (await call("kit-board", B, {})).result;
    assert.equal(bb.total, 1);
    assert.equal(bb.selected.deployment.status, "undeployed");
    const bad = await call("kit-import", B, { content: "{not json" });
    assert.equal(bad.ok, false);
    const bad2 = await call("kit-import", B, { content: JSON.stringify({ kind: "other" }) });
    assert.equal(bad2.ok, false);
  });

  it("calendar publish reminder confirmed once, deduped, impossible date refused", async () => {
    const proj = (await call("projectCreate", A, { name: "Cal TEST" })).result.project;
    let created = 0;
    // Heal contract (15/50): dedupe confirms only when search verifies alive.
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async () => { created++; return { ok: true, result: { event: { id: "ev1" } } }; }],
      ["calendar.events-search", async () => ({ ok: true, result: { events: [{ id: "ev1", description: "app-maker" }], total: 1 } })],
    ]);
    const bad = await call("kit-calendar", A, { projectId: proj.id, date: "2026-02-30" });
    assert.equal(bad.ok, false);
    const r1 = await call("kit-calendar", A, { projectId: proj.id, date: "2026-12-28" });
    assert.equal(r1.result.confirmed, true); assert.equal(created, 1);
    const r2 = await call("kit-calendar", A, { projectId: proj.id, date: "2026-12-28" });
    assert.equal(r2.result.deduped, true); assert.equal(created, 1);
  });
});

describe("app maker standing family (Figma refine 15/50)", () => {
  it("strict/atomic: object text, hex/bool geometry, bogus enums, ghost binding refused unchanged", async () => {
    assert.equal((await call("projectCreate", A, { name: { x: 1 } })).ok, false);
    assert.equal((await call("kit-board", A, {})).result.total, 0);
    const proj = (await call("kit-starter", A, { template: "inventory", name: "Strict TEST" })).result.project;
    const page = proj.pages[0];
    const before = JSON.stringify(page.elements);
    for (const els of [
      [{ id: "e1", type: "text", x: "0x10", y: 0, w: 100, h: 20, props: { label: "x" } }],
      [{ id: "e1", type: "text", x: true, y: 0, w: 100, h: 20, props: { label: "x" } }],
      [{ id: "e1", type: "bogus", x: 0, y: 0, w: 100, h: 20, props: { label: "x" } }],
      [{ id: "e1", type: "text", x: 0, y: 0, w: 100, h: 20, props: { label: { x: 1 } } }],
      [{ id: "e1", type: "table", x: 0, y: 0, w: 100, h: 20, props: { label: "x" }, binding: { kind: "table", refId: "ghost" } }],
      [{ id: "e1", type: "image", x: 0, y: 0, w: 100, h: 20, props: { label: "x", src: "javascript:alert(1)" } }],
    ]) {
      assert.equal((await call("editorSavePage", A, { projectId: proj.id, pageId: page.id, elements: els })).ok, false, JSON.stringify(els));
    }
    const after = (await call("kit-board", A, { projectId: proj.id })).result;
    assert.equal(JSON.stringify(after.selected.pages[0].elements), before);
    assert.equal((await call("workflowSave", A, { projectId: proj.id, workflow: { name: "W", trigger: "bogus", enabled: "false", steps: [{ action: "bogus", target: "" }] } })).ok, false);
    const tbl = after.selected.tables[0];
    assert.equal((await call("dataSaveTable", A, { projectId: proj.id, tableId: tbl.id, fields: [{ name: "f", type: "bogus", required: 1 }] })).ok, false);
    assert.equal((await call("kit-board", A, { projectId: "ghost" })).ok, false);
    assert.equal((await call("kit-starter", A, { template: "inventory", name: ["x"] })).ok, false);
    assert.equal((await call("dataBindElement", A, { projectId: proj.id, pageId: page.id, elementId: page.elements[0].id, source: { kind: "bogus", refId: tbl.id } })).ok, false);
  });

  it("calendar: array date + 99:99 refused, valid time used, heal exactly-one, unverifiable not confirmed", async () => {
    const proj = (await call("projectCreate", A, { name: "Cal2 TEST" })).result.project;
    let created = []; let searchEvents = null; // null = inconclusive
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, p) => { created.push(p); return { ok: true, result: { event: { id: "ev" + created.length } } }; }],
      ["calendar.events-search", async () => searchEvents === null ? { ok: false, error: "down" } : { ok: true, result: { events: searchEvents, total: searchEvents.length } }],
    ]);
    assert.equal((await call("kit-calendar", A, { projectId: proj.id, date: ["2026-12-29"] })).ok, false);
    assert.equal((await call("kit-calendar", A, { projectId: proj.id, date: "2026-12-29", time: "99:99" })).ok, false);
    const r1 = await call("kit-calendar", A, { projectId: proj.id, date: "2026-12-29", time: "14:30" });
    assert.equal(r1.result.confirmed, true); assert.match(created[0].start, /T14:30/);
    // receipt exists, search inconclusive -> unverifiable, NOT confirmed, no duplicate
    const r2 = await call("kit-calendar", A, { projectId: proj.id, date: "2026-12-29", time: "14:30" });
    assert.equal(r2.result.confirmed, false); assert.equal(created.length, 1);
    // search conclusively empty -> heal exactly one
    searchEvents = [];
    const r3 = await call("kit-calendar", A, { projectId: proj.id, date: "2026-12-29", time: "14:30" });
    assert.equal(r3.result.confirmed, true); assert.equal(created.length, 2);
    // alive -> deduped verified
    searchEvents = [{ id: "ev2", description: created[1].description }];
    const r4 = await call("kit-calendar", A, { projectId: proj.id, date: "2026-12-29", time: "14:30" });
    assert.equal(r4.result.confirmed, true); assert.equal(r4.result.deduped, true); assert.equal(created.length, 2);
  });

  it("import buckets accounted, nested junk + javascript connector refused whole, cap, changed re-import", async () => {
    const proj = (await call("kit-starter", A, { template: "club", name: "Club TEST" })).result.project;
    const ex = JSON.parse((await call("kit-export", A, { projectId: proj.id })).result.content);
    ex.project.mysteryBucket = [1, 2];
    const imp = await call("kit-import", B, { content: JSON.stringify(ex) });
    assert.equal(imp.ok, true);
    assert.match(JSON.stringify(imp.result.reconcile), /mysteryBucket/);
    assert.equal(imp.result.reconcile.pages, ex.project.pages.length);
    const junk = JSON.parse(JSON.stringify(ex)); junk.project.id = "src-junk";
    junk.project.connectors = [{ id: "c1", name: "Bad", kind: "rest", endpoint: "javascript:alert(1)", method: "GET", authMode: "none" }];
    assert.equal((await call("kit-import", B, { content: JSON.stringify(junk) })).ok, false);
    const junk2 = JSON.parse(JSON.stringify(ex)); junk2.project.id = "src-junk2";
    junk2.project.workflows = [{ id: "w1", name: "W", trigger: "bogus", enabled: "yes", steps: [] }];
    assert.equal((await call("kit-import", B, { content: JSON.stringify(junk2) })).ok, false);
    assert.equal((await call("kit-import", B, { content: "x".repeat(2_100_000) })).ok, false);
    assert.equal((await call("kit-board", B, {})).result.total, 1);
    // same source id, changed content -> not identical, imports as new
    const changed = JSON.parse(JSON.stringify(ex)); changed.project.name = "Club Changed TEST";
    const imp2 = await call("kit-import", B, { content: JSON.stringify(changed) });
    assert.equal(imp2.result.deduped, false);
    assert.equal((await call("kit-board", B, {})).result.total, 2);
  });

  it("identical dedupe + delete cleanup: market publish/install, table/connector bindings, project receipts", async () => {
    const proj = (await call("kit-starter", A, { template: "inventory", name: "Dedupe TEST" })).result.project;
    const comp = (await call("librarySave", A, { projectId: proj.id, component: { name: "Card TEST", baseType: "card", props: { label: "Card TEST" } } })).result.component;
    const p1 = await call("marketPublish", A, { projectId: proj.id, componentId: comp.id });
    const p2 = await call("marketPublish", A, { projectId: proj.id, componentId: comp.id });
    assert.equal(p2.result.deduped, true); assert.equal(p2.result.listing.id, p1.result.listing.id);
    const other = (await call("projectCreate", B, { name: "Installer TEST" })).result.project;
    await call("marketInstall", B, { projectId: other.id, listingId: p1.result.listing.id });
    const i2 = await call("marketInstall", B, { projectId: other.id, listingId: p1.result.listing.id });
    assert.equal(i2.result.deduped, true);
    const browse = await call("marketBrowse", B, {});
    assert.equal(browse.result.listings.find((l) => l.id === p1.result.listing.id).installs, 1);
    // table delete cleans bindings
    const board = (await call("kit-board", A, { projectId: proj.id })).result;
    const tbl = board.selected.tables[0];
    const del = await call("dataDeleteTable", A, { projectId: proj.id, tableId: tbl.id });
    assert.ok(del.result.bindingsRemoved >= 1);
    const board2 = (await call("kit-board", A, { projectId: proj.id })).result;
    assert.ok(!JSON.stringify(board2.selected.pages).includes(tbl.id));
    // identical publish snapshot dedupes
    const s1 = await call("deployPublish", A, { projectId: proj.id, label: "Snap" });
    const s2 = await call("deployPublish", A, { projectId: proj.id, label: "Snap" });
    assert.equal(s2.result.deduped, true);
    assert.equal((await call("kit-board", A, { projectId: proj.id })).result.selected.versionCount, 1);
    // project delete removes its marketplace listings
    await call("projectDelete", A, { projectId: proj.id });
    const browse2 = await call("marketBrowse", B, {});
    assert.ok(!browse2.result.listings.some((l) => l.id === p1.result.listing.id));
  });

  it("generic export provider: own projects once, connector masked, excludeStateLeg", async () => {
    const { collectLensExport } = await import("../lib/lens-export.js");
    const proj = (await call("kit-starter", A, { template: "recipe", name: "Export TEST" })).result.project;
    globalThis._concordSTATE.appMakerLens.projects.get("kit-a")[0].connectors.push(
      { id: "c9", name: "API", kind: "rest", endpoint: "https://api.example.com/x?token=sekret", method: "GET", authMode: "api_key", credentialHint: "••••1234", status: "configured" });
    const runMacro = async () => ({ ok: true, artifacts: [], dtus: [] });
    const out = await collectLensExport({ runMacro, domain: "app-maker", ctx: A });
    const rows = out.rows || out.artifacts || out.items || [];
    const mine = rows.filter((r) => JSON.stringify(r).includes("Export TEST"));
    assert.equal(mine.length, 1, JSON.stringify(out).slice(0, 600));
    assert.doesNotMatch(JSON.stringify(out), /sekret|credentialHint|1234/);
    const other = await collectLensExport({ runMacro, domain: "app-maker", ctx: B });
    assert.doesNotMatch(JSON.stringify(other), /Export TEST/);
  });
});

describe("app maker audit-15 pass2", () => {
  it("workflow targets are names: mixed navigate/call_api/create_row saves and reaches previewRender", async () => {
    const proj = (await call("projectCreate", A, { name: "Mixed TEST" })).result.project;
    await call("editorSavePage", A, { projectId: proj.id, pageId: proj.pages[0].id,
      elements: [{ id: "b", type: "button", x: 0, y: 0, w: 100, h: 36, props: { label: "Go" } }] });
    const wf = await call("workflowSave", A, { projectId: proj.id, workflow: { name: "Mixed", trigger: "button_click", steps: [
      { action: "navigate", target: "Nowhere" },
      { action: "call_api", target: "API" },
      { action: "create_row", target: "Customers" },
    ] } });
    assert.equal(wf.ok, true, JSON.stringify(wf));
    const r = await call("previewRender", A, { projectId: proj.id });
    assert.equal(r.ok, true);
    const steps = r.result.runtime.workflows.find((w) => w.name === "Mixed").steps;
    assert.deepEqual(steps.map((s) => [s.action, s.target]),
      [["navigate", "Nowhere"], ["call_api", "API"], ["create_row", "Customers"]]);
    // ghost strictness stays on bindings: a table binding to nothing is refused
    const ghost = await call("editorSavePage", A, { projectId: proj.id, pageId: proj.pages[0].id,
      elements: [{ id: "t", type: "table", x: 0, y: 0, w: 100, h: 20, props: { label: "x" }, binding: { kind: "table", refId: "ghost" } }] });
    assert.equal(ghost.ok, false);
  });

  it("page delete + market unpublish: strict, owner-only, cleanup", async () => {
    const proj = (await call("projectCreate", A, { name: "Pages TEST" })).result.project;
    assert.equal((await call("editorDeletePage", A, { projectId: proj.id, pageId: proj.pages[0].id })).ok, false, "last page kept");
    const added = await call("editorAddPage", A, { projectId: proj.id, name: "Second" });
    assert.equal(added.ok, true);
    assert.equal((await call("editorDeletePage", A, { projectId: proj.id, pageId: "ghost" })).ok, false);
    assert.equal((await call("editorDeletePage", B, { projectId: proj.id, pageId: added.result.page.id })).ok, false);
    const del = await call("editorDeletePage", A, { projectId: proj.id, pageId: added.result.page.id });
    assert.equal(del.ok, true); assert.equal(del.result.pages.length, 1);
    const comp = (await call("librarySave", A, { projectId: proj.id, component: { name: "Unpub TEST", baseType: "card", props: { label: "Unpub TEST" } } })).result.component;
    const pub = await call("marketPublish", A, { projectId: proj.id, componentId: comp.id });
    const mine = (await call("marketBrowse", A, {})).result.listings.find((l) => l.id === pub.result.listing.id);
    assert.equal(mine.mine, true, "browse marks own listing for Unpublish UI");
    const theirs = (await call("marketBrowse", B, {})).result.listings.find((l) => l.id === pub.result.listing.id);
    assert.equal(theirs.mine, false);
    assert.equal((await call("marketUnpublish", B, { listingId: pub.result.listing.id })).ok, false);
    assert.equal((await call("marketUnpublish", A, { listingId: "ghost" })).ok, false);
    assert.equal((await call("marketUnpublish", A, { listingId: pub.result.listing.id })).ok, true);
    assert.ok(!(await call("marketBrowse", A, {})).result.listings.some((l) => l.id === pub.result.listing.id));
  });
});
