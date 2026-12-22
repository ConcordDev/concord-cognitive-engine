// Duct takeoff defaults (sheetmetal/duct.js + shop-output.js): applied
// only when explicitly requested (job.useDefaults === true), every one
// labelled in defaultsApplied / assumptions / to-confirm, explicit
// values always override, and without the flag a missing input is
// still a need — all of them listed at once, nothing estimated.
// FIXTURE is a made-up chart for the arithmetic, not shop/standard data;
// its gauge rows deliberately give no brake radius or K-factor.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ductTakeoff, ductSuggestedDefaults, ductDefaultKFactor } from "../lib/conkay/sheetmetal/duct.js";
import { validateTable } from "../lib/conkay/sheetmetal/gauge.js";
import { toConfirm } from "../lib/conkay/sheetmetal/shop-output.js";

const TABLE = validateTable({
  name: "Fixture galvanized chart (no brake data)",
  material: "galvanized steel",
  units: { thickness: "in", weightPerArea: "lb/ft²" },
  source: { kind: "shop", citation: "fixture: not real data" },
  rows: [
    { gauge: "24", thickness: 0.025, weightPerArea: 1.156 },
    { gauge: "22", thickness: 0.031, weightPerArea: 1.406 },
  ],
  ductConstruction: {
    pressureUnits: "in.wg",
    rows: [
      { shape: "rect", pressureClass: 2, maxSize: 26, gauge: "24" },
      { shape: "rect", pressureClass: 3, maxSize: 60, gauge: "22" },
      { shape: "round", pressureClass: 2, maxSize: 24, gauge: "24" },
      { shape: "round", pressureClass: 3, maxSize: 24, gauge: "22" },
    ],
  },
});
const PIECES = [
  { kind: "rect_straight", width: 24, height: 12, length: 60 },
  { kind: "rect_elbow", style: "square_throat", width: 24, height: 12 },
  { kind: "round_elbow", diameter: 12, angleDeg: 90, centerlineRadius: 18, gores: 5 },
];
const fieldsOf = (r) => r.defaultsApplied.map((d) => d.field);

describe("explicitly-requested duct defaults", () => {
  it("complete in one round from pieces alone, every default labelled", () => {
    const r = ductTakeoff({ table: TABLE, job: { useDefaults: true }, pieces: PIECES });
    assert.equal(r.status, "complete", JSON.stringify(r.needs));
    const fields = fieldsOf(r);
    for (const f of ["job.pressureClass", "job.seam.type", "job.seam.pocket", "job.seam.flange",
      "job.connector.type", "job.connector.endAllowance", "job.connector.driveExtra",
      "job.stock.width", "job.stock.length", "job.vaneSpacing", "job.goreAllowance",
      "job.bend.insideRadius (gauge 24)", "job.bend.kFactor (gauge 24)"]) {
      assert.ok(fields.includes(f), `${f} labelled in ${JSON.stringify(fields)}`);
    }
    // Pressure default is the lowest class in the chart; stock/seam are the suggested values.
    assert.equal(r.inputs.job.pressureClass, 2);
    assert.deepEqual(r.inputs.job.stock, { width: 48, length: 96 });
    assert.deepEqual(r.inputs.job.seam, { type: "pittsburgh", pocket: 1, flange: 0.25 });
    // Brake radius = 1× thickness and K by gauge, labelled on the piece too.
    assert.equal(r.pieces[0].gauge.insideRadius, 0.025);
    assert.equal(r.pieces[0].gauge.kFactor, ductDefaultKFactor("24"));
    assert.match(r.pieces[0].gauge.radiusFrom, /default \(explicitly requested\)/);
    assert.match(r.pieces[0].gauge.kFactorFrom, /default \(explicitly requested\)/);
    // Assumptions and to-confirm carry the labels; nothing reads "undefined".
    assert.ok(r.assumptions.some((a) => a.startsWith("DEFAULT (explicitly requested, to confirm): job.pressureClass = 2")));
    const confirm = toConfirm(r, { useDefaults: true });
    assert.ok(confirm.some((c) => c.item === "pressure class" && c.kind === "default" && c.value === "2 in.wg"), JSON.stringify(confirm));
    assert.ok(confirm.some((c) => c.kind === "default" && /kFactor/.test(c.item)));
    assert.ok(!JSON.stringify(confirm).includes("undefined"), JSON.stringify(confirm));
  });

  it("explicit values override defaults and are not labelled as defaults", () => {
    const job = {
      useDefaults: true, pressureClass: 3,
      seam: { type: "snap_lock", pocket: 0.5, flange: 0.125 },
      connector: { type: "slip_drive", endAllowance: 0.75, driveExtra: 0 },
      stock: { width: 60, length: 120 },
      bend: { insideRadius: 0.06, kFactor: 0.45 },
      vaneSpacing: 3.25, goreAllowance: 0.125,
    };
    const r = ductTakeoff({ table: TABLE, job, pieces: PIECES });
    assert.equal(r.status, "complete", JSON.stringify(r.needs));
    assert.equal(r.inputs.job.pressureClass, 3);
    assert.deepEqual(r.inputs.job.seam, job.seam);
    assert.deepEqual(r.inputs.job.stock, job.stock);
    assert.equal(r.pieces[0].gauge.gauge, "22", "pressure class 3 row");
    assert.equal(r.pieces[0].gauge.insideRadius, 0.06);
    assert.equal(r.pieces[0].gauge.kFactor, 0.45);
    assert.equal(r.pieces[0].gauge.radiusFrom, "job.bend.insideRadius");
    for (const f of ["job.pressureClass", "job.seam.type", "job.stock.width", "job.vaneSpacing", "job.goreAllowance"]) {
      assert.ok(!fieldsOf(r).includes(f), `${f} entered, not defaulted`);
    }
    assert.ok(!fieldsOf(r).some((f) => /bend\.(insideRadius|kFactor)/.test(f)));
    // The caller's job object was not mutated by defaulting.
    assert.deepEqual(job.seam, { type: "snap_lock", pocket: 0.5, flange: 0.125 });
  });

  it("an entered-but-invalid value is a need, never silently replaced by a default", () => {
    const r = ductTakeoff({ table: TABLE, job: { useDefaults: true, seam: { type: "bogus" } }, pieces: PIECES });
    assert.equal(r.status, "needs_input");
    assert.ok(r.needs.some((n) => n.field === "job.seam"), JSON.stringify(r.needs));
    assert.ok(!fieldsOf(r).includes("job.seam.type"));
  });

  it("no chart + defaults: still needs a chart (a reference chart is never silently picked)", () => {
    const r = ductTakeoff({ table: null, job: { useDefaults: true }, pieces: PIECES });
    assert.equal(r.status, "needs_input");
    assert.ok(r.needs.some((n) => n.field === "chart"), JSON.stringify(r.needs));
    assert.ok(r.defaultsApplied.length > 0, "the defaults that were applied are still labelled");
  });
});

describe("without explicitly-requested defaults", () => {
  it("missing inputs are all listed at once as NEEDS INPUT, nothing defaulted", () => {
    const r = ductTakeoff({ table: TABLE, job: {}, pieces: PIECES });
    assert.equal(r.status, "needs_input");
    const needFields = r.needs.map((n) => n.field);
    for (const f of ["job.pressureClass", "job.seam", "job.connector", "job.stock", "job.vaneSpacing", "job.goreAllowance"]) {
      assert.ok(needFields.includes(f), `${f} in ${JSON.stringify(needFields)}`);
    }
    assert.deepEqual(r.defaultsApplied, []);
    assert.ok(!r.assumptions.some((a) => a.startsWith("DEFAULT")));
  });

  it("suggested defaults are unit-aware and K rises with heavier gauge", () => {
    assert.equal(ductSuggestedDefaults("in").stock.width, 48);
    assert.equal(ductSuggestedDefaults("mm").stock.width, 1220);
    assert.ok(ductDefaultKFactor("14") > ductDefaultKFactor("24"));
    assert.ok(ductDefaultKFactor("24") > ductDefaultKFactor("28"));
  });
});
