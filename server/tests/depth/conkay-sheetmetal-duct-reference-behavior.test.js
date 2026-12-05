// Behavioral: a reference duct chart on the real server. A user with no shop chart sees it
// listed and named in the no-chart message, picks it, and gets a takeoff and saved outputs that
// carry the reference label. A shop chart of the same material always wins over it, and only
// for that shop. The server reads the shipped reference tables (IMC 2021 Table 603.4 and the
// galvanized gauge table, lib/conkay/sheetmetal/reference/); the shop chart is a made-up fixture.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { load, lensRun } from "./_harness.js";

const LABEL = "reference values (IMC Table 603.4, single dwelling units), not your shop's chart, confirm before fabrication";
const REF = "imc-2021-table-603-4:galvanized";
const JOB = {
  units: "in", pressureClass: 0.5,
  seam: { type: "pittsburgh", pocket: 0.75, flange: 0.25 },
  connector: { type: "slip_drive", endAllowance: 0.5 },
  stock: { width: 48, length: 120 },
  bend: { insideRadius: 0.03, kFactor: 0.44 },
};
const PIECES = [{ kind: "rect_straight", width: 18, height: 10, length: 60 }];
const SHOP = {
  name: "Fixture shop galvanized chart", material: "galvanized steel",
  units: { thickness: "in", weightPerArea: "lb/ft²" }, source: { kind: "shop", citation: "fixture: not real data" },
  rows: [{ gauge: "24", thickness: 0.04, weightPerArea: 1.6, minInsideRadius: 0.03, kFactor: 0.44 }],
  ductConstruction: { pressureUnits: "in.wg", rows: [{ shape: "rect", pressureClass: 0.5, maxSize: 30, gauge: "24" }] },
};

describe("reference duct chart on the server", () => {
  let makeCtx, runMacro;
  const as = (id) => makeCtx({ user: { id, role: "member", scopes: ["read", "write"] }, headers: {}, get: () => undefined, ip: "127.0.0.1" });
  before(async () => { ({ makeCtx, runMacro } = await load()); });

  it("listed for a user with no shop chart, and named in the plain no-chart message", async () => {
    const list = await lensRun("conkay_sheetmetal", "duct-charts", { params: {} }, as("sm-ref-a"));
    assert.equal(list.ok, true, JSON.stringify(list));
    assert.deepEqual(list.result.shop, []);
    assert.deepEqual(list.result.reference.charts.map((c) => [c.id, c.label]), [[REF, LABEL], ["imc-2021-table-603-4:aluminum", LABEL]]);
    const none = await lensRun("conkay_sheetmetal", "duct-takeoff", { params: { job: JOB, pieces: PIECES } }, as("sm-ref-a"));
    assert.equal(none.result.status, "needs_input");
    assert.match(none.result.message, /^No galvanized steel chart is saved for your shop\./);
    assert.match(none.result.message, /referenceChart: "imc-2021-table-603-4:galvanized"/);
  });

  it("picked: the takeoff and the three saved outputs carry the label", async () => {
    const ctx = as("sm-ref-a");
    const t = await lensRun("conkay_sheetmetal", "duct-takeoff", { params: { job: JOB, pieces: PIECES, referenceChart: REF } }, ctx);
    assert.equal(t.ok, true, JSON.stringify(t));
    assert.equal(t.result.status, "complete", JSON.stringify(t.result.needs));
    assert.equal(t.result.label, LABEL);
    assert.equal(t.result.chart.referenceChart, REF);
    // rect 18 × 10 at 1/2 in w.g.: Table 603.4 band "17 to 18", printed minimum 0.019 in → 27 ga (derived)
    assert.equal(t.result.pieces[0].gauge.gauge, "26"); // one heavier than 27, the lightest meeting 0.019 in
    assert.equal(t.result.pieces[0].gauge.chartRow.minThickness, 0.019);
    const saved = await lensRun("conkay_sheetmetal", "save-duct-output", { params: { job: JOB, pieces: PIECES, referenceChart: REF, title: "Ref demo" } }, ctx);
    assert.equal(saved.ok, true, JSON.stringify(saved).slice(0, 300));
    assert.equal(saved.result.saved.length, 3);
    for (const s of saved.result.saved) {
      const got = await runMacro("dtu", "get", { id: s.dtuId }, ctx);
      const dtu = got.dtu || got.result?.dtu;
      const out = dtu.meta.conkaySheetmetalOutput;
      assert.equal(out.label, LABEL, s.kind);
      assert.match(out.note, /reference chart, not the shop's own chart/);
      assert.ok(String(dtu.human?.summary || "").includes(LABEL), `${s.kind} summary`);
      const body = typeof out.content === "string" ? out.content : `${out.content.svg}\n${out.content.dxf}`;
      assert.ok(body.replace(/&#39;/g, "'").includes(LABEL), `${s.kind} content`);
    }
  });

  it("past what it prints: needs the shop's chart", async () => {
    const r = await lensRun("conkay_sheetmetal", "duct-takeoff", { params: { job: JOB, pieces: [{ kind: "rect_straight", width: 24, height: 12, length: 60 }], referenceChart: REF } }, as("sm-ref-a"));
    assert.equal(r.result.status, "needs_input");
    assert.match(r.result.needs.find((n) => n.field === "chart").why, /only up to 20 in .*shop's own chart/);
  });

  it("a shop chart of the same material wins over the reference, for that shop only", async () => {
    const owner = as("sm-ref-shop");
    const saved = await lensRun("conkay_sheetmetal", "save-table", { params: { table: SHOP } }, owner);
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const t = await lensRun("conkay_sheetmetal", "duct-takeoff", { params: { job: JOB, pieces: PIECES, referenceChart: REF } }, owner);
    assert.equal(t.result.status, "complete", JSON.stringify(t.result.needs));
    assert.equal(t.result.label, undefined);
    assert.equal(t.result.chart.role, "shop");
    assert.equal(t.result.chart.tableId, saved.result.tableId);
    assert.equal(t.result.chart.referenceNotUsed, REF);
    assert.equal(t.result.pieces[0].gauge.gauge, "24");
    // another user with no chart still gets the reference
    const other = await lensRun("conkay_sheetmetal", "duct-takeoff", { params: { job: JOB, pieces: PIECES, referenceChart: REF } }, as("sm-ref-b"));
    assert.equal(other.result.label, LABEL);
  });

  it("an unknown reference id is refused, not stood in for", async () => {
    const r = await lensRun("conkay_sheetmetal", "duct-takeoff", { params: { job: JOB, pieces: PIECES, referenceChart: "nope" } }, as("sm-ref-a"));
    assert.equal(r.ok, false);
    assert.equal(r.error, "reference_chart_not_found");
  });
});
