// Behavioral: ConKay's design checks take a saved duct output (conkay_sheetmetal.save-duct-output)
// as their input, with nothing re-entered: conkay_design.from-duct-output reads the DTU as the caller,
// opens a design with one shell part per duct part, runs every applicable solver, and returns the
// output's evidence trail (source DTU, chart, inputs, totals, part mapping) and which structural
// checks did and did not apply. The chart is a fixture with made-up numbers, not reference data.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { load, lensRun } from "./_harness.js";

const CHART = {
  name: "Fixture galvanized design chart", material: "galvanized steel",
  units: { thickness: "in", weightPerArea: "lb/ft²" }, source: { kind: "shop", citation: "fixture: not real data" },
  rows: [{ gauge: "24", thickness: 0.025, weightPerArea: 1.156, minInsideRadius: 0.03, kFactor: 0.44 }],
  ductConstruction: { pressureUnits: "in.wg", rows: [{ shape: "rect", pressureClass: 2, maxSize: 30, gauge: "24" }] },
};
const JOB = {
  units: "in", pressureClass: 2,
  seam: { type: "pittsburgh", pocket: 0.75, flange: 0.25 },
  connector: { type: "slip_drive", endAllowance: 0.5 },
  stock: { width: 48, length: 120 },
};
const PIECES = [{ kind: "rect_straight", width: 24, height: 12, length: 60 }];
const IN = 0.0254;

describe("ConKay design checks from a saved duct output", () => {
  let makeCtx, saved, takeoffParts;
  const as = (id) => makeCtx({ user: { id, role: "member", scopes: ["read", "write"] }, headers: {}, get: () => undefined, ip: "127.0.0.1" });
  const owner = () => as("sm-design-owner");

  before(async () => {
    ({ makeCtx } = await load());
    const t = await lensRun("conkay_sheetmetal", "save-table", { params: { table: CHART } }, owner());
    assert.equal(t.ok, true, JSON.stringify(t));
    const s = await lensRun("conkay_sheetmetal", "save-duct-output", { params: { job: JOB, pieces: PIECES, title: "Design input job" } }, owner());
    assert.equal(s.ok, true, JSON.stringify(s).slice(0, 300));
    saved = Object.fromEntries(s.result.saved.map((x) => [x.kind, x.dtuId]));
    takeoffParts = s.result.takeoff.pieces.flatMap((p) => p.parts);
  });

  it("opens a design from the job sheet: one part per duct part, and its evidence trail", async () => {
    const r = await lensRun("conkay_design", "from-duct-output", { params: { dtuId: saved.job_sheet } }, owner());
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400));
    const res = r.result;
    assert.match(res.designId, /^dsg_/);
    assert.equal(res.evidence.source.dtuId, saved.job_sheet);
    assert.equal(res.evidence.source.kind, "job_sheet");
    assert.equal(res.evidence.chart.name, CHART.name);
    assert.deepEqual(res.evidence.inputs.pieces[0].width, 24);
    assert.equal(res.evidence.parts.length, takeoffParts.length);
    const plates = res.graph.nodes.filter((n) => n.kind === "Plate");
    assert.equal(plates.length, takeoffParts.length);
    // nothing re-entered: each part's area × quantity and thickness come from the saved output
    takeoffParts.forEach((p, i) => {
      const n = plates.find((x) => x.id === `part_${i + 1}`);
      assert.ok(Math.abs(n.geometry.area - p.area * p.qtyTotal * IN * IN) < 1e-12, n.id);
      assert.ok(Math.abs(n.geometry.thickness - 0.025 * IN) < 1e-12, n.id);
      assert.equal(n.props.fromDtu, saved.job_sheet);
    });
    // no library material for galvanized sheet: mass says why; structural checks list why they did not apply
    const massCov = res.coverage.find((c) => c.node === "part_1").domains.find((d) => d.domain === "mass");
    assert.equal(massCov.status, "NOT_COMPUTED");
    assert.match(massCov.reason, /no material/);
    assert.equal(res.material, null);
    assert.ok(res.structural.notApplicable.length > 0);
    assert.deepEqual(res.structural.ran, []);
    assert.match(res.structural.note, /Nothing here certifies/);
    // the design is saved for the caller
    const got = await lensRun("conkay_design", "get", { params: { designId: res.designId } }, owner());
    assert.equal(got.ok, true);
  });

  it("a library material named by id: mass = Σ area × qty × t × density", async () => {
    const r = await lensRun("conkay_design", "from-duct-output", { params: { dtuId: saved.cut_list, material: "steel-a36" } }, owner());
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400));
    assert.equal(r.result.material.id, "steel-a36");
    assert.match(r.result.evidence.mapping[1], /named by the caller; the chart's own material is galvanized steel/);
    // the density is the library's own value for steel-a36, read here rather than assumed
    const density = (await import("../../lib/conkay/materials/index.js")).getMaterial("steel-a36").densityKgM3;
    assert.ok(density > 0);
    const want = takeoffParts.reduce((s, p) => s + p.area * p.qtyTotal * IN * IN * 0.025 * IN * density, 0);
    const asm = r.result.results.find((x) => x.target === "duct_job" && /mass\.assembly/.test(JSON.stringify(x.solver)));
    assert.ok(asm, JSON.stringify(r.result.results.map((x) => [x.target, x.solver])).slice(0, 300));
    assert.equal(asm.outputs.mass.unit, "kg");
    assert.ok(Math.abs(asm.outputs.mass.value - want) / want < 1e-9, `${asm.outputs.mass.value} vs ${want}`);
  });

  it("someone else's output reads as not found; a non-duct DTU and a loose material name are refused", async () => {
    const other = await lensRun("conkay_design", "from-duct-output", { params: { dtuId: saved.job_sheet } }, as("sm-design-other"));
    assert.equal(other.ok, false);
    assert.equal(other.error, "duct_output_not_found");
    const chartDtu = (await lensRun("conkay_sheetmetal", "duct-takeoff", { params: { job: JOB, pieces: PIECES } }, owner())).result.chart.tableId;
    const notDuct = await lensRun("conkay_design", "from-duct-output", { params: { dtuId: chartDtu } }, owner());
    assert.equal(notDuct.error, "not_duct_output");
    const loose = await lensRun("conkay_design", "from-duct-output", { params: { dtuId: saved.job_sheet, material: "galvanized steel" } }, owner());
    assert.equal(loose.error, "material_not_in_library");
  });
});
