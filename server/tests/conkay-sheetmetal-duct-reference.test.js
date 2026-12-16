// Reference duct charts (lib/conkay/sheetmetal/duct-reference.js) on the shipped data:
// IMC 2021 Table 603.4 (docs/conkay/reference/imc-603-4-duct-thickness.json) and the galvanized
// Manufacturers' Standard Gauge table (galvanized-sheet-gauge.json). Loaded as labelled reference
// charts, matched only inside printed size bands and pressures, labelled on every output, and never
// accepted from a user as reference data. Expected values below are read from the printed table and
// the gauge table. Owner decisions (2026-12-05), reference charts only: the gauge is one heavier than
// the lightest meeting the printed minimum; a size between printed bands takes the next band up; a
// pressure under the lowest printed one takes that column. Each is said on the piece.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseDuctReference, loadDuctReferenceCharts, ductReferenceSummary, DUCT_REFERENCE_KIND, GAUGE_REFERENCE_KIND } from "../lib/conkay/sheetmetal/duct-reference.js";
import { validateTable, isReferenceTable } from "../lib/conkay/sheetmetal/gauge.js";
import { ductTakeoff } from "../lib/conkay/sheetmetal/duct.js";
import { cutList, flatPatternDrawing, jobSheet, toConfirm } from "../lib/conkay/sheetmetal/shop-output.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.join(here, "..", "lib", "conkay", "sheetmetal", "reference");
const DOCS_DIR = path.join(here, "..", "..", "docs", "conkay", "reference");
const read = (f) => JSON.parse(fs.readFileSync(path.join(SERVER_DIR, f), "utf8"));
const DOCS = () => [{ file: "galvanized-sheet-gauge.json", json: read("galvanized-sheet-gauge.json") }, { file: "imc-603-4-duct-thickness.json", json: read("imc-603-4-duct-thickness.json") }];
const LABEL = "reference values (IMC Table 603.4, single dwelling units), not your shop's chart, confirm before fabrication";
const loaded = loadDuctReferenceCharts({ dir: SERVER_DIR, reload: true });
const galv = loaded.charts.find((c) => c.id === "imc-2021-table-603-4:galvanized");
const alum = loaded.charts.find((c) => c.id === "imc-2021-table-603-4:aluminum");
const JOB = {
  units: "in", pressureClass: 0.5,
  seam: { type: "pittsburgh", pocket: 0.75, flange: 0.25 },
  connector: { type: "slip_drive", endAllowance: 0.5 },
  stock: { width: 48, length: 120 },
  bend: { insideRadius: 0.03, kFactor: 0.44 },
};
const clone = (o) => JSON.parse(JSON.stringify(o));
const take = (chart, pc, piece) => ductTakeoff({ table: chart.table, job: { ...JOB, pressureClass: pc }, pieces: [piece] });

describe("reference duct charts: loading the shipped tables", () => {
  it("one labelled chart per material, covering round and rectangular to 20 in at 1/2 and 1 in w.g.", () => {
    assert.equal(loaded.ok, true, loaded.reason);
    assert.deepEqual(loaded.charts.map((c) => c.id), ["imc-2021-table-603-4:galvanized", "imc-2021-table-603-4:aluminum"]);
    const cover = { round: { maxSizeIn: 20, pressureClasses: [0.5, 1] }, rect: { maxSizeIn: 20, pressureClasses: [0.5, 1] } };
    for (const c of loaded.charts) { assert.equal(c.label, LABEL); assert.deepEqual(c.coverage, cover); }
    // galvanized: one gauge heavier than each derived lightest gauge (30→29, 29→28, 27→26, 25→24),
    // at its nominal thickness and NBS weight
    assert.deepEqual(galv.table.rows, [
      { gauge: "29", thickness: 0.0172, weightPerArea: 0.719 }, { gauge: "28", thickness: 0.0187, weightPerArea: 0.781 },
      { gauge: "26", thickness: 0.0217, weightPerArea: 0.906 }, { gauge: "24", thickness: 0.0276, weightPerArea: 1.156 },
    ]);
    assert.deepEqual([...new Set(galv.table.ductConstruction.rows.map((x) => `${x.lightestGauge}>${x.gauge}`))].sort(), ["25>24", "27>26", "29>28", "30>29"]);
    assert.equal(galv.sources.length, 2);
    // aluminum: only the printed minimum thicknesses, no gauge and no weight
    assert.deepEqual(alum.table.rows.map((r) => r.thickness), [0.018, 0.023, 0.027, 0.034]);
    assert.ok(alum.table.rows.every((r) => r.weightPerArea === undefined));
    assert.equal(alum.table.units.weightPerArea, undefined);
    // 11 printed rows × 2 pressures
    assert.equal(galv.table.ductConstruction.rows.length, 22);
    assert.ok(Object.isFrozen(galv.table) && Object.isFrozen(galv.table.ductConstruction.rows[0]));
    assert.equal(ductReferenceSummary(loaded).charts[0].table, undefined);
  });

  it("only a loaded reference table passes as reference: a user's table claiming it is refused", () => {
    assert.equal(isReferenceTable(galv.table), true);
    assert.equal(validateTable(galv.table).source.kind, "reference");
    assert.throws(() => validateTable(clone(galv.table)), (e) => e.code === "table_source");
  });

  it("a file that is wrong is refused with the reason, never partly loaded", () => {
    const edit = (fn) => { const docs = DOCS(); fn(docs[0].json, docs[1].json); return parseDuctReference(docs); };
    assert.match(edit((_g, d) => { d.tables[0].rows[0].reinforcement = { class: "x" }; }).reason, /cannot carry reinforcement/);
    assert.match(edit((_g, d) => { d.tables[0].rows[0].staticPressure[0].galvanized.mappingDerived = false; }).reason, /must be marked mappingDerived/);
    // the derived gauge is re-checked: 28 ga (0.0187 in) is not the lightest meeting 0.013 in (30 ga is)
    assert.match(edit((_g, d) => { d.tables[0].rows[0].staticPressure[0].galvanized.lightestNominalGalvanizedGauge = 28; delete d.tables[0].rows[0].staticPressure[0].galvanized.lightestNominalGalvanizedThicknessIn; }).reason, /not the lightest gauge .* \(gauge 30 is\)/);
    // a gauge under the printed minimum
    assert.match(edit((g) => { g.tables[0].rows.find((r) => r.gauge === 30).thicknessIn = 0.012; }).reason, /under the printed minimum 0\.013/);
    assert.match(edit((_g, d) => { d.tables[0].rows[4].sizeMaxInInclusive = 24; }).reason, /beyond the table's 20 in scope/);
    assert.match(edit((_g, d) => { d.tables[0].id = "smacna-something"; }).reason, /no label defined/);
    assert.match(edit((_g, d) => { delete d.tables[0].source.license; }).reason, /lacks a source/);
    // no gauge file: galvanized rows name gauges that cannot be checked
    const noGauge = parseDuctReference([DOCS()[1]]);
    assert.match(noGauge.reason, /no galvanized gauge file is loaded/);
  });

  it("every reference file the server ships is byte-identical to its docs copy", () => {
    const kinds = new Set([DUCT_REFERENCE_KIND, GAUGE_REFERENCE_KIND]);
    let n = 0;
    for (const f of fs.readdirSync(SERVER_DIR).filter((x) => x.endsWith(".json"))) {
      const body = fs.readFileSync(path.join(SERVER_DIR, f));
      if (!kinds.has(JSON.parse(body).kind)) continue;
      n++;
      assert.ok(fs.existsSync(path.join(DOCS_DIR, f)), `${f} has no docs copy`);
      assert.ok(body.equals(fs.readFileSync(path.join(DOCS_DIR, f))), `${f} differs from its docs copy`);
    }
    assert.equal(n, 2);
  });
});

describe("reference duct charts: lookups stay inside the printed table", () => {
  it("each size lands in the printed band that contains it, by diameter or longest side, at the printed pressure", () => {
    const cases = [
      // [table, pressure, piece, gauge used, lightest gauge meeting the minimum, printed band, printed minimum]
      [galv, 0.5, { kind: "rect_straight", width: 18, height: 10, length: 60 }, "26", "27", "17 to 18", 0.019],
      [galv, 0.5, { kind: "rect_straight", width: 10, height: 18, length: 60 }, "26", "27", "17 to 18", 0.019], // longest side, not width
      [galv, 1, { kind: "round_straight", diameter: 12, length: 60 }, "28", "29", "12 to14", 0.016], // 12 is not "< 12"
      [galv, 1, { kind: "round_straight", diameter: 11.5, length: 60 }, "29", "30", "< 12", 0.013],
      [galv, 1, { kind: "rect_straight", width: 20, height: 10, length: 60 }, "24", "25", "19 to 20", 0.024],
      [galv, 0.5, { kind: "rect_straight", width: 8, height: 6, length: 60 }, "29", "30", "≤ 8", 0.013],
      [alum, 0.5, { kind: "rect_straight", width: 18, height: 10, length: 60 }, "0.027 in", undefined, "17 to 18", 0.027],
    ];
    for (const [table, pc, piece, gauge, lightest, band, min] of cases) {
      const r = take(table, pc, piece);
      assert.equal(r.status, "complete", JSON.stringify(r.needs));
      assert.equal(r.pieces[0].gauge.gauge, gauge, JSON.stringify(piece));
      assert.equal(r.pieces[0].gauge.chartRow.lightestGauge, lightest);
      assert.equal(r.pieces[0].gauge.chartRow.band, band);
      assert.equal(r.pieces[0].gauge.chartRow.minThickness, min);
      assert.ok(r.pieces[0].gauge.thickness >= min);
      assert.equal(r.pieces[0].gauge.chartRow.roundedUp, undefined);
      assert.equal(r.pieces[0].gauge.chartRow.pressureRoundedUp, undefined);
    }
    assert.equal(take(alum, 0.5, cases[6][2]).totals.weight.unavailable, true);
  });

  it("between printed bands: the next band up (heavier), and the piece says it rounded up", () => {
    const cases = [
      // [table, pressure, piece, printed band used, gauge used, printed minimum]
      [galv, 0.5, { kind: "round_straight", diameter: 14.5, length: 60 }, "15 to 17", "28", 0.016],
      [galv, 0.5, { kind: "rect_straight", width: 8.5, height: 6, length: 60 }, "9 to 10", "29", 0.013],
      [alum, 0.5, { kind: "round_straight", diameter: 14.5, length: 60 }, "15 to 17", "0.023 in", 0.023],
    ];
    for (const [table, pc, piece, band, gauge, min] of cases) {
      const r = take(table, pc, piece);
      assert.equal(r.status, "complete", JSON.stringify(r.needs));
      const row = r.pieces[0].gauge.chartRow;
      assert.equal(row.band, band);
      assert.equal(r.pieces[0].gauge.gauge, gauge);
      assert.equal(row.minThickness, min);
      const size = piece.diameter ?? piece.width;
      assert.equal(row.roundedUp, `${size} in is between printed bands; rounded up to the "${band}" band (heavier)`);
    }
  });

  it("under the lowest printed pressure: that pressure's column (heavier), and the piece says so", () => {
    const r = take(galv, 0.25, { kind: "rect_straight", width: 18, height: 10, length: 60 });
    assert.equal(r.status, "complete", JSON.stringify(r.needs));
    const row = r.pieces[0].gauge.chartRow;
    assert.equal(row.pressureClass, 0.5);
    assert.equal(r.pieces[0].gauge.gauge, "26");
    assert.equal(row.pressureRoundedUp, "0.25 in.wg is under the lowest printed pressure; used the 0.5 in.wg column (heavier)");
  });

  it("a shop's own chart is matched strictly: a size between its bands still needs input", () => {
    const shop = validateTable({ ...clone(galv.table), name: "same rows as a shop chart", source: { kind: "shop", citation: "fixture" } });
    const r = ductTakeoff({ table: shop, job: JOB, pieces: [{ kind: "round_straight", diameter: 14.5, length: 60 }] });
    assert.equal(r.status, "needs_input");
    const low = ductTakeoff({ table: shop, job: { ...JOB, pressureClass: 0.25 }, pieces: [{ kind: "rect_straight", width: 18, height: 10, length: 60 }] });
    assert.equal(low.status, "needs_input");
  });

  it("over 20 in, over 1 in w.g., between printed pressures, or needing reinforcement: needs the shop's chart, never extrapolated", () => {
    const rect18 = { kind: "rect_straight", width: 18, height: 10, length: 60 };
    const cases = [
      [galv, JOB, { kind: "rect_straight", width: 22, height: 10, length: 60 }, /covers rect duct only up to 20 in at 0\.5 in\.wg/],
      [galv, JOB, { kind: "round_straight", diameter: 24, length: 60 }, /covers round duct only up to 20 in/],
      [galv, { ...JOB, pressureClass: 2 }, rect18, /prints rect duct only at 0\.5 and 1 in\.wg, not 2 in\.wg/],
      [galv, { ...JOB, pressureClass: 0.75 }, rect18, /only at 0\.5 and 1 in\.wg, not 0\.75/],
      [galv, { ...JOB, reinforcement: true }, rect18, /asks for reinforcement/],
    ];
    for (const [table, job, piece, re] of cases) {
      const r = ductTakeoff({ table: table.table, job, pieces: [piece] });
      assert.equal(r.status, "needs_input", JSON.stringify(piece));
      assert.equal(r.label, LABEL);
      const need = r.needs.find((n) => n.field === "chart");
      assert.ok(need, JSON.stringify(r.needs));
      assert.match(need.why, re);
      assert.match(need.why, /shop's own chart/);
      assert.equal(r.pieces, undefined);
    }
  });
});

describe("reference duct charts: outputs are labelled and show the printed minimum", () => {
  const takeoff = ductTakeoff({ table: galv.table, chartRef: { referenceChart: galv.id }, job: JOB, pieces: [{ kind: "rect_straight", width: 18, height: 10, length: 60 }] });

  it("the takeoff is labelled, says the gauge is derived, and carries the tolerance warning", () => {
    assert.equal(takeoff.status, "complete");
    assert.equal(takeoff.label, LABEL);
    assert.equal(takeoff.chart.role, "reference");
    assert.equal(takeoff.assumptions[0], LABEL);
    assert.ok(!takeoff.assumptions.some((a) => /come only from the shop's chart/.test(a)));
    assert.ok(takeoff.assumptions.some((a) => /gauge is not printed in IMC Table 603\.4/.test(a) && /derived/.test(a)));
    assert.ok(takeoff.assumptions.some((a) => /nominal is not a delivered minimum/.test(a)));
    assert.equal(takeoff.validation.shop.status, "reference_values");
    assert.equal(takeoff.pieces[0].reinforcement.none, true);
  });

  it("cut list, drawing, job sheet and what-to-confirm all carry the label; the sheet shows the printed minimum", () => {
    assert.equal(cutList(takeoff).csv.split("\n")[0], `"${LABEL}"`);
    const dr = flatPatternDrawing(takeoff);
    assert.ok(dr.svg.includes(LABEL.replace(/'/g, "&#39;")) || dr.svg.includes(LABEL));
    assert.ok(dr.dxf.includes(`\n1\n${LABEL}\n`));
    const js = jobSheet(takeoff, { enteredJob: JOB });
    const plain = js.html.replace(/&#39;/g, "'");
    assert.ok(plain.includes(`${LABEL}.`));
    assert.ok(plain.includes("17 to 18 in; printed minimum 0.019 in"), "band and printed minimum on the piece row");
    assert.match(js.html, /does not certify a design/);
    const items = toConfirm(takeoff, JOB);
    assert.equal(items.find((c) => c.item === "shop chart").value, LABEL);
    const min = items.find((c) => c.item === "sheet thickness against the printed minimum");
    assert.equal(min.kind, "confirm");
    assert.equal(min.value, "gauge 26 (0.0217 in nominal) for a printed minimum of 0.019 in (one gauge heavier than 27, the lightest meeting it)");
    assert.equal(items.find((c) => c.item === "rounded up to a printed row"), undefined);
  });

  it("a rounded-up piece says so on the job sheet and in what-to-confirm", () => {
    const t = ductTakeoff({ table: galv.table, chartRef: { referenceChart: galv.id }, job: { ...JOB, pressureClass: 0.25 }, pieces: [{ kind: "round_straight", diameter: 14.5, length: 60 }] });
    assert.equal(t.status, "complete", JSON.stringify(t.needs));
    const plain = jobSheet(t, { enteredJob: { ...JOB, pressureClass: 0.25 } }).html.replace(/&#39;/g, "'").replace(/&quot;/g, '"');
    assert.ok(plain.includes('14.5 in is between printed bands; rounded up to the "15 to 17" band (heavier)'), "band round-up on the sheet");
    assert.ok(plain.includes("0.25 in.wg is under the lowest printed pressure; used the 0.5 in.wg column (heavier)"), "pressure round-up on the sheet");
    const item = toConfirm(t, { ...JOB, pressureClass: 0.25 }).find((c) => c.item === "rounded up to a printed row");
    assert.ok(item, "to-confirm item");
    assert.match(item.value, /piece 1: .*rounded up to the "15 to 17" band/);
    assert.match(item.value, /used the 0\.5 in\.wg column/);
  });
});
