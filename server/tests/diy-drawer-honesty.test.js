// DIY Workbench Drawer honesty pins (approved look 2026-12-22).
// Progress from confirmed ticks only; materials have/need agree with
// owned flags; currency operator-chosen or absent; step safety/tools
// attach to the step; measurements user-stated with unit; Trades and
// Calendar transfers server-confirmed + deduped or record-only;
// export provenance; import dedupe/rejections; isolation.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerDIYActions from "../domains/diy.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
const call = (name, ctx, params = {}) => {
  const fn = ACTIONS.get(`diy.${name}`);
  assert.ok(fn, `diy.${name} not registered`);
  return fn(ctx, { id: null, data: params, meta: {} }, params);
};
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };

before(() => { registerDIYActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  delete globalThis.__concordLensActions;
});

function seedProject(ctx = ctxA) {
  const p = call("project-create", ctx, { name: "Fix the garden gate", category: "Outdoor", difficulty: "beginner", estimatedHours: 2 }).result.project;
  const steps = [];
  for (const title of ["Check the gate", "Tighten the hinges", "Sand the rough edges", "Fill small gaps", "Paint or stain", "Put it back up"]) {
    steps.push(call("step-add", ctx, { projectId: p.id, title, text: `Do: ${title}`, estimatedMinutes: 20 }).result.step);
  }
  call("bom-add", ctx, { projectId: p.id, item: "Wood filler", quantity: 1, unit: "tub", unitPrice: 8, supplier: "Already at home", owned: true });
  call("bom-add", ctx, { projectId: p.id, item: "Sandpaper 120 grit", quantity: 2, unit: "sheet", unitPrice: 1.5, supplier: "Marketplace", owned: false });
  return { p, steps };
}

describe("diy drawer honesty", () => {
  it("progress counts confirmed ticks only: 2 of 6 is 33%, never current-step 50%", () => {
    const { p, steps } = seedProject();
    call("step-progress", ctxA, { projectId: p.id, stepId: steps[0].id, complete: true });
    const r = call("step-progress", ctxA, { projectId: p.id, stepId: steps[1].id, complete: true });
    assert.equal(r.result.project.completeSteps, 2);
    assert.equal(r.result.project.progressPct, 33);
    const board = call("drawer-board", ctxA, {});
    assert.equal(board.result.aggregate.inProgress, 1);
    assert.equal(board.result.aggregate.stepsDone, 2);
    assert.equal(board.result.aggregate.stepsTotal, 6);
    assert.equal(board.result.aggregate.materialsNeed, 1);
    assert.equal(board.result.aggregate.materialsHave, 1);
  });

  it("currency operator-chosen or absent; invalid code refuses; owned tools stored as stated", () => {
    assert.equal(call("drawer-board", ctxA, {}).result.settings.currency, "");
    assert.equal(call("drawer-settings", ctxA, { currency: "dollars" }).ok, false);
    const r = call("drawer-settings", ctxA, { currency: "usd", ownedTools: ["drill", "sander"] });
    assert.equal(r.result.settings.currency, "USD");
    assert.deepEqual(r.result.settings.ownedTools, ["drill", "sander"]);
    assert.equal(call("drawer-board", ctxB, {}).result.settings.currency, "");
  });

  it("step tools + safety note attach to that step only; measurement needs unit and is user-stated", () => {
    const { p, steps } = seedProject();
    const r = call("drawer-step-meta", ctxA, { projectId: p.id, stepId: steps[2].id, tools: ["sander", "dust mask"], safetyNote: "Wear a dust mask — sanding creates fine dust." });
    assert.deepEqual(r.result.step.tools, ["sander", "dust mask"]);
    assert.match(r.result.step.safetyNote, /dust mask/);
    const board = call("drawer-board", ctxA, {});
    assert.equal(board.result.projects[0].steps[0].safetyNote || "", "");
    assert.equal(call("drawer-measurement", ctxA, { projectId: p.id, label: "Gate width", value: 92 }).ok, false);
    const m = call("drawer-measurement", ctxA, { projectId: p.id, label: "Gate width", value: 92, unit: "cm", source: "tape measure" });
    assert.equal(m.result.measurement.value, 92);
    assert.match(m.note, /recorded by you/i);
    assert.equal(call("drawer-measurement", ctxB, { projectId: p.id, label: "X", value: 1, unit: "cm" }).ok, false);
  });

  it("export provenance own-only; import dedupes by name and names rejections", () => {
    seedProject();
    const exp = call("drawer-export", ctxA, {});
    const payload = JSON.parse(exp.result.content);
    assert.match(payload.provenance, /^Provenance: DIY \(The Workbench Drawer\)/);
    assert.equal(payload.projects.length, 1);
    assert.equal(JSON.parse(call("drawer-export", ctxB, {}).result.content).projects.length, 0);
    const imp = call("drawer-import", ctxA, { projects: [
      { name: "Fix the garden gate", steps: [], bom: [] },
      { name: "Build a shoe rack", difficulty: "beginner", steps: [{ title: "Cut sides", text: "Cut two sides" }], bom: [{ item: "Pine board", quantity: 2, unit: "board", unitPrice: 12, owned: false }] },
      { steps: [] },
    ] });
    assert.equal(imp.result.imported, 1);
    assert.equal(imp.result.deduped, 1);
    assert.equal(imp.result.rejected.length, 1);
    const board = call("drawer-board", ctxA, {});
    const rack = board.result.projects.find((x) => x.name === "Build a shoe rack");
    assert.equal(rack.steps[0].complete, false);
    assert.equal(rack.bom[0].owned, false);
  });

  it("Trades escape hatch: confirmed job with provenance, deduped; absent dispatch record-only", async () => {
    const { p } = seedProject();
    const noDispatch = await call("drawer-trades", ctxA, { projectId: p.id, customerName: "Me" });
    assert.equal(noDispatch.result.confirmed, false);
    assert.match(noDispatch.note, /record-only|not sent/i);
    const calls = [];
    globalThis.__concordLensActions = new Map([
      ["trades.customer-list", async () => ({ ok: true, result: { customers: [] } })],
      ["trades.customer-upsert", async (_c, _a, params) => { calls.push(["cust", params]); return { ok: true, result: { customer: { id: "cust1", name: params.name } } }; }],
      ["trades.job-create", async (_c, _a, params) => { calls.push(["job", params]); return { ok: true, result: { job: { id: "job1", number: "JOB-00001" } } }; }],
      ["trades.job-list", async () => ({ ok: true, result: { jobs: [{ id: "job1", number: "JOB-00001" }] } })],
    ]);
    const r = await call("drawer-trades", ctxA, { projectId: p.id, customerName: "Me" });
    assert.equal(r.result.confirmed, true);
    assert.equal(r.result.jobNumber, "JOB-00001");
    assert.match(calls.find((c) => c[0] === "job")[1].description, /Fix the garden gate/);
    assert.match(calls.find((c) => c[0] === "job")[1].description, /Workbench Drawer/);
    const again = await call("drawer-trades", ctxA, { projectId: p.id, customerName: "Me" });
    assert.equal(again.result.deduped, true);
    assert.equal(calls.filter((c) => c[0] === "job").length, 1);
  });

  it("Calendar build session confirmed + deduped; impossible date refuses", async () => {
    const { p } = seedProject();
    assert.equal((await call("drawer-calendar", ctxA, { projectId: p.id, date: "2026-02-30" })).ok, false);
    let created = 0;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async () => { created++; return { ok: true, result: { event: { id: "ev1" } } }; }],
    ]);
    const r = await call("drawer-calendar", ctxA, { projectId: p.id, date: "2026-12-27" });
    assert.equal(r.result.confirmed, true);
    const again = await call("drawer-calendar", ctxA, { projectId: p.id, date: "2026-12-27" });
    // No events-search dispatch: receipt unverifiable, not confirmed.
    assert.equal(again.result.confirmed, false);
    assert.equal(again.result.deduped, false);
    assert.match(again.note, /could not verify/i);
    assert.equal(created, 1);
  });
});

describe("diy standing checks (checkpoint10)", () => {
  it("strict/atomic: non-string/over-long refused, updates change nothing on refusal", () => {
    const { p, steps } = seedProject();
    assert.equal(call("project-create", ctxA, { name: { x: 1 } }).ok, false);
    assert.equal(call("project-create", ctxA, { name: "x".repeat(201) }).ok, false);
    const before = call("project-get", ctxA, { projectId: p.id }).result.project;
    assert.equal(call("step-update", ctxA, { projectId: p.id, stepId: steps[0].id, title: "New title", text: { x: 1 } }).ok, false);
    assert.equal(call("bom-update", ctxA, { projectId: p.id, lineId: before.bom[0].id, item: "Renamed", quantity: true }).ok, false);
    assert.equal(call("drawer-step-meta", ctxA, { projectId: p.id, stepId: steps[0].id, tools: ["Saw"], safetyNote: "x".repeat(301) }).ok, false);
    assert.equal(call("drawer-settings", ctxA, { currency: "USD", ownedTools: [{ x: 1 }] }).ok, false);
    const after = call("project-get", ctxA, { projectId: p.id }).result.project;
    assert.equal(after.steps[0].title, before.steps[0].title);
    assert.equal(after.bom[0].item, before.bom[0].item);
    assert.deepEqual(after.steps[0].tools || [], []);
    assert.notEqual(call("drawer-board", ctxA, {}).result.settings.currency, "USD");
  });
  it("measurement strict + identical deduped", () => {
    const { p } = seedProject();
    assert.equal(call("drawer-measurement", ctxA, { projectId: p.id, label: "Gate", value: "", unit: "cm" }).ok, false);
    assert.equal(call("drawer-measurement", ctxA, { projectId: p.id, label: "Gate", value: true, unit: "cm" }).ok, false);
    const m1 = call("drawer-measurement", ctxA, { projectId: p.id, label: "Gate width", value: 90, unit: "cm" });
    const m2 = call("drawer-measurement", ctxA, { projectId: p.id, label: "Gate width", value: 90, unit: "cm" });
    assert.equal(m2.result.deduped, true);
    assert.equal(m2.result.measurement.id, m1.result.measurement.id);
    assert.equal(call("drawer-board", ctxA, {}).result.projects[0].measurements.length, 1);
  });
  it("import reconciles: over-cap/non-string rows rejected by row, counts sum to total", () => {
    const rows = [{ name: { x: 1 } }, { name: "Good one" }, "nope", { name: "x".repeat(201) }];
    const r = call("drawer-import", ctxA, { projects: rows });
    assert.equal(r.result.imported + r.result.deduped + r.result.rejected.length, rows.length);
    assert.equal(r.result.imported, 1);
    assert.equal(r.result.rejected.length, 3);
  });
  it("calendar stale receipt heals exactly one; generic export provider own projects once", async () => {
    const { p } = seedProject();
    let events = []; let seq = 0;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { const e = { id: `ev${++seq}`, ...params }; events.push(e); return { ok: true, result: { event: e } }; }],
      ["calendar.events-search", async (_c, _a, params) => { const hits = events.filter((e) => (e.title + e.description).includes(params.query)); return { ok: true, result: { events: hits, total: hits.length } }; }],
    ]);
    const r1 = await call("drawer-calendar", ctxA, { projectId: p.id, date: "2027-01-15" });
    assert.equal(r1.result.confirmed, true); assert.equal(events.length, 1);
    events = [];
    const r2 = await call("drawer-calendar", ctxA, { projectId: p.id, date: "2027-01-15" });
    assert.equal(r2.result.deduped, false); assert.equal(events.length, 1);
    const { collectLensExport, hasLensExportProvider } = await import("../lib/lens-export.js");
    assert.equal(hasLensExportProvider("diy"), true);
    const exp = await collectLensExport({ domain: "diy", ctx: ctxA, runMacro: async (domain, action) => action === "list" && domain === "lens" ? { ok: true, artifacts: [] } : { ok: true, dtus: [] } });
    const rows = exp.artifacts || [];
    assert.equal(rows.filter((r) => r.type === "diy-project").length, 1);
  });
});

describe("diy audit 7-10 pass2", () => {
  it("P1 deleted published project leaves catalog and cannot be forked; stale entry pruned/refused", () => {
    const { p } = seedProject();
    call("project-publish", ctxA, { projectId: p.id });
    assert.equal(call("project-browse-published", ctxB, {}).result.count, 1);
    call("project-delete", ctxA, { projectId: p.id });
    assert.equal(call("project-browse-published", ctxB, {}).result.count, 0);
    assert.equal(call("drawer-board", ctxB, {}).result.catalog.length, 0);
    assert.equal(call("project-fork", ctxB, { projectId: p.id }).ok, false);
    assert.equal(call("project-list", ctxB, {}).result.count, 0);
  });
  it("import nested strict: object/over-long/bool/hex/null-step rows rejected whole, 0 preserved, nothing coerced", () => {
    const rows = [
      { name: "Obj cat", category: { x: 1 } },
      { name: "Long desc", description: "x".repeat(3000) },
      { name: "Bool hours", estimatedHours: true },
      { name: "Step obj title", steps: [{ title: { x: 1 }, text: "t" }] },
      { name: "Step complete string", steps: [{ title: "t", text: "t", complete: "false" }] },
      { name: "Step tools obj", steps: [{ title: "t", text: "t", tools: [{ x: 1 }] }] },
      { name: "Bom obj item", bom: [{ item: { x: 1 }, quantity: 1, unitPrice: 2 }] },
      { name: "Hex price", bom: [{ item: "Board", quantity: 1, unitPrice: "0x10" }] },
      { name: "Null step", steps: [null] },
      { name: "Bool measurement", measurements: [{ label: "W", value: true, unit: "cm" }] },
      { name: "Bogus difficulty", difficulty: "impossible" },
      { name: "Zero keeper", estimatedHours: 0, steps: [{ title: "t", text: "t", estimatedMinutes: 0, complete: false }],
        bom: [{ item: "Free offcut", quantity: 0, unitPrice: 0, owned: false }],
        measurements: [{ label: "Gap", value: 0, unit: "mm" }] },
    ];
    const r = call("drawer-import", ctxA, { projects: rows });
    assert.equal(r.result.imported, 1);
    assert.equal(r.result.rejected.length, rows.length - 1);
    assert.equal(r.result.imported + r.result.deduped + r.result.rejected.length, rows.length);
    const board = call("drawer-board", ctxA, {});
    assert.equal(board.result.projects.length, 1);
    const z = board.result.projects[0];
    assert.equal(z.estimatedHours, 0);
    assert.equal(z.bom[0].quantity, 0); assert.equal(z.bom[0].unitPrice, 0);
    assert.equal(z.measurements[0].value, 0);
    assert.ok(!JSON.stringify(board.result).includes("[object Object]"));
  });
  it("legacy cutlist/step guards strict + atomic; bogus difficulty refused; measurement delete nonexistent named", () => {
    assert.equal(call("project-create", ctxA, { name: "X", difficulty: "impossible" }).ok, false);
    const { p, steps } = seedProject();
    const good = call("cutlist-save", ctxA, { projectId: p.id, stockLength: 96, cuts: [{ label: "Side", length: 24, quantity: 2 }] });
    assert.equal(good.ok, true);
    for (const bad of [
      { stockLength: "0x60", cuts: [{ label: "S", length: 24, quantity: 1 }] },
      { stockLength: 96, cuts: [{ label: { x: 1 }, length: 24, quantity: 1 }] },
      { stockLength: 96, cuts: [{ label: "S", length: "24", quantity: 1 }] },
      { stockLength: 96, cuts: [{ label: "S", length: 24, quantity: true }] },
      { stockLength: 96, cuts: [null] },
      { stockLength: 96, cuts: Array.from({ length: 201 }, () => ({ label: "S", length: 1, quantity: 1 })) },
    ]) assert.equal(call("cutlist-save", ctxA, { projectId: p.id, ...bad }).ok, false);
    assert.deepEqual(call("project-get", ctxA, { projectId: p.id }).result.project.cutList.cuts, good.result.cutList.cuts);
    assert.equal(call("step-progress", ctxA, { projectId: p.id, stepId: steps[0].id, complete: "false" }).ok, false);
    assert.equal(call("step-progress", ctxA, { projectId: p.id, stepId: steps[0].id, complete: true, resultPhotoUrl: { x: 1 } }).ok, false);
    assert.equal(call("project-get", ctxA, { projectId: p.id }).result.project.steps[0].complete, false);
    assert.equal(call("drawer-measurement", ctxA, { projectId: p.id, deleteId: "meas_nope" }).ok, false);
    assert.equal(call("bom-add", ctxA, { projectId: p.id, item: "Nails", quantity: 1, unitPrice: "0x10" }).ok, false);
    assert.equal(call("bom-update", ctxA, { projectId: p.id, lineId: call("project-get", ctxA, { projectId: p.id }).result.project.bom[0].id, owned: "false" }).ok, false);
  });
  it("calendar dedupe key includes projectId: second project same date/title gets its own event", async () => {
    const a = seedProject().p;
    const b = call("project-create", ctxA, { name: "Second build" }).result.project;
    let events = []; let seq = 0;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { const e = { id: `ev${++seq}`, ...params }; events.push(e); return { ok: true, result: { event: e } }; }],
      ["calendar.events-search", async (_c, _a, params) => { const hits = events.filter((e) => (e.title + e.description).includes(params.query)); return { ok: true, result: { events: hits, total: hits.length } }; }],
    ]);
    const r1 = await call("drawer-calendar", ctxA, { projectId: a.id, date: "2027-01-15", title: "Build session" });
    const r2 = await call("drawer-calendar", ctxA, { projectId: b.id, date: "2027-01-15", title: "Build session" });
    assert.equal(r1.result.confirmed, true); assert.equal(r2.result.confirmed, true);
    assert.equal(r2.result.deduped, false); assert.equal(events.length, 2);
    const r3 = await call("drawer-calendar", ctxA, { projectId: a.id, date: "2027-01-15", title: "Build session" });
    assert.equal(r3.result.deduped, true); assert.equal(events.length, 2);
  });
  it("trades: customerName object refused; receipt re-verified against job-list (gone/unverifiable not confirmed)", async () => {
    const { p } = seedProject();
    let jobs = [{ id: "job1", number: "JOB-00001" }]; let creates = 0;
    globalThis.__concordLensActions = new Map([
      ["trades.customer-list", async () => ({ ok: true, result: { customers: [{ id: "c1", name: "Me" }] } })],
      ["trades.job-create", async () => { creates++; return { ok: true, result: { job: { id: "job1", number: "JOB-00001" } } }; }],
      ["trades.job-list", async () => ({ ok: true, result: { jobs } })],
    ]);
    assert.equal((await call("drawer-trades", ctxA, { projectId: p.id, customerName: { x: 1 } })).ok, false);
    assert.equal(creates, 0);
    assert.equal((await call("drawer-trades", ctxA, { projectId: p.id, customerName: "Me" })).result.confirmed, true);
    assert.equal((await call("drawer-trades", ctxA, { projectId: p.id, customerName: "Me" })).result.deduped, true);
    jobs = []; // job deleted in Trades
    const gone = await call("drawer-trades", ctxA, { projectId: p.id, customerName: "Me" });
    assert.equal(gone.result.confirmed, false);
    assert.match(gone.note, /no longer|deleted|not.*Trades/i);
    assert.equal(creates, 1);
  });
});
