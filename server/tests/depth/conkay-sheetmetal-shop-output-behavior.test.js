// Behavioral: duct shop output through the real server (lens.run →
// conkay_sheetmetal.duct-shop-output / save-duct-output). On the owner's saved
// chart it returns the cut list, flat patterns (SVG + DXF) and job sheet; saved, each is a
// private DTU the owner can read back with the same content, a stranger cannot
// read, and marketplace.list can price (its license carries marketplace_sale).
// The chart is a fixture with made-up numbers, not reference data.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { load, lensRun } from "./_harness.js";

const CHART = {
  name: "Fixture galvanized output chart",
  material: "galvanized steel",
  units: { thickness: "in", weightPerArea: "lb/ft²" },
  source: { kind: "shop", citation: "fixture: not real data" },
  rows: [{ gauge: "24", thickness: 0.025, weightPerArea: 1.156, minInsideRadius: 0.03, kFactor: 0.44 }],
  ductConstruction: { pressureUnits: "in.wg", rows: [{ shape: "rect", pressureClass: 2, maxSize: 30, gauge: "24" }] },
};
const JOB = { pressureClass: 2, seam: { type: "snap_lock", pocket: 0.5, flange: 0.25 }, connector: { type: "slip_drive", endAllowance: 0.5 }, stock: { width: 48, length: 120 } };
const PIECES = [{ kind: "rect_straight", width: 24, height: 12, length: 60 }];

describe("conkay_sheetmetal duct-shop-output and save-duct-output", () => {
  let owner, stranger, run;
  before(async () => {
    const { makeCtx, runMacro } = await load();
    run = runMacro;
    const userCtx = (id) => makeCtx({ user: { id, role: "member", scopes: ["read", "write"] }, headers: {}, get: () => undefined, ip: "127.0.0.1" });
    owner = userCtx("sm-out-owner");
    stranger = userCtx("sm-out-stranger");
    const saved = await lensRun("conkay_sheetmetal", "save-table", { params: { table: CHART } }, owner);
    assert.equal(saved.ok, true, JSON.stringify(saved));
  });

  it("saves the cut list, flat patterns and job sheet as DTUs the owner reads back and, when asked to, can list for sale", async () => {
    const computed = await lensRun("conkay_sheetmetal", "duct-shop-output", { params: { job: JOB, pieces: PIECES, title: "Fixture job" } }, owner);
    assert.equal(computed.ok, true, JSON.stringify(computed).slice(0, 500));
    assert.equal(computed.result.saved, undefined); // computes only
    const r = await lensRun("conkay_sheetmetal", "save-duct-output", { params: { job: JOB, pieces: PIECES, title: "Fixture job", forSale: true } }, owner);
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500));
    const out = r.result;
    assert.equal(out.status, "complete");
    assert.deepEqual(out.saved.map((s) => s.kind), ["cut_list", "flat_pattern", "job_sheet"]);
    assert.match(out.cutList.csv, /^piece,label,kind,part,qty/);
    assert.match(out.drawing.dxf, /AC1009/);
    assert.ok(out.toConfirm.some((c) => c.item === "pressure class" && c.value === "2 in.wg"));

    for (const s of out.saved) {
      const back = await run("dtu", "get", { id: s.dtuId }, owner);
      assert.equal(back.ok, true, JSON.stringify(back).slice(0, 300));
      const meta = back.dtu.meta.conkaySheetmetalOutput;
      assert.equal(meta.kind, s.kind);
      assert.equal(meta.chart.source.citation, "fixture: not real data");
      assert.equal(meta.parts[0].thickness, 0.025);
      assert.equal(meta.parts[0].material, "galvanized steel");
      const theirs = await run("dtu", "get", { id: s.dtuId }, stranger);
      assert.notEqual(theirs?.ok, true, `${s.kind} is private`);
    }
    const sheet = await run("dtu", "get", { id: out.saved[2].dtuId }, owner);
    assert.equal(sheet.dtu.meta.conkaySheetmetalOutput.content, out.jobSheet.html);
    const drawing = await run("dtu", "get", { id: out.saved[1].dtuId }, owner);
    assert.equal(drawing.dtu.meta.conkaySheetmetalOutput.content.dxf, out.drawing.dxf);

    const listed = await run("marketplace", "list", { dtuId: out.saved[2].dtuId, price: 25 }, owner);
    assert.equal(listed.ok, true, JSON.stringify(listed).slice(0, 400));
  });

  it("not listable unless asked: forSale left out, false or not exactly true leaves the sale scope off; a user with no chart gets the needs, and nothing is saved", async () => {
    for (const params of [{ job: JOB, pieces: PIECES }, { job: JOB, pieces: PIECES, forSale: false }, { job: JOB, pieces: PIECES, forSale: "true" }]) {
      const r = await lensRun("conkay_sheetmetal", "save-duct-output", { params }, owner);
      assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
      assert.equal(r.result.saved.length, 3);
      for (const s of r.result.saved) {
        const listed = await run("marketplace", "list", { dtuId: s.dtuId, price: 25 }, owner);
        assert.equal(listed.error, "license_scope_denied", `${s.kind} with forSale ${JSON.stringify(params.forSale)}`);
      }
    }

    const none = await lensRun("conkay_sheetmetal", "save-duct-output", { params: { job: JOB, pieces: PIECES } }, stranger);
    assert.equal(none.ok, true);
    assert.equal(none.result.status, "needs_input");
    assert.match(none.result.message, /^No galvanized steel chart is saved for your shop\./);
    assert.deepEqual(none.result.toConfirm.map((c) => c.item), ["chart"]);
    assert.deepEqual(none.result.saved, []);
  });
});

describe("the bridge classifies saving as a write", () => {
  it("duct-shop-output computes; save-duct-output writes", async () => {
    const { classifyLensActionRisk } = await import("../../lib/mcp-hermes-identity.js");
    assert.equal(classifyLensActionRisk("conkay_sheetmetal", "duct-shop-output"), "compute");
    assert.equal(classifyLensActionRisk("conkay_sheetmetal", "save-duct-output"), "write");
  });
});
