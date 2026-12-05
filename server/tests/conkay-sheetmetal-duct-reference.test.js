// Reference duct charts (lib/conkay/sheetmetal/duct-reference.js): loaded, labelled on every
// output, limited to what they print, and never accepted from a user as reference data.
// The fixture's numbers are made up (tests/fixtures/conkay-duct-reference); none is from the IMC.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseDuctReference, loadDuctReferenceCharts, ductReferenceSummary, DUCT_REFERENCE_KIND } from "../lib/conkay/sheetmetal/duct-reference.js";
import { validateTable, isReferenceTable } from "../lib/conkay/sheetmetal/gauge.js";
import { ductTakeoff } from "../lib/conkay/sheetmetal/duct.js";
import { cutList, flatPatternDrawing, jobSheet, toConfirm } from "../lib/conkay/sheetmetal/shop-output.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = path.join(here, "fixtures", "conkay-duct-reference");
const FIXTURE = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, "fixture-duct-reference.json"), "utf8"));
const LABEL = "reference values (IMC Table 603.4, single dwelling units), not your shop's chart, confirm before fabrication";
const loaded = loadDuctReferenceCharts({ dir: FIXTURE_DIR });
const galv = loaded.charts.find((c) => c.id === "fixture-603.4:galvanized");
const JOB = {
  units: "in", pressureClass: 0.5,
  seam: { type: "pittsburgh", pocket: 0.75, flange: 0.25 },
  connector: { type: "slip_drive", endAllowance: 0.5 },
  stock: { width: 48, length: 120 },
  bend: { insideRadius: 0.03, kFactor: 0.44 },
};
const clone = (o) => JSON.parse(JSON.stringify(o));

describe("reference duct charts: loading", () => {
  it("one chart per material, with the exact label, its sources and what it covers", () => {
    assert.equal(loaded.ok, true, loaded.reason);
    assert.deepEqual(loaded.charts.map((c) => c.id), ["fixture-603.4:galvanized", "fixture-603.4:aluminum"]);
    for (const c of loaded.charts) assert.equal(c.label, LABEL);
    assert.deepEqual(galv.coverage, { round: { maxSizeIn: 20, pressureClasses: [0.5, 1] }, rect: { maxSizeIn: 20, pressureClasses: [0.5, 1] } });
    assert.equal(galv.sources.length, 2);
    // gauge rows: the gauge table's thickness and weight for each gauge the duct rows name
    assert.deepEqual(galv.table.rows, [{ gauge: "30", thickness: 0.02, weightPerArea: 1 }, { gauge: "28", thickness: 0.025, weightPerArea: 1.2 }, { gauge: "26", thickness: 0.03, weightPerArea: 1.4 }]);
    // aluminum names only a minimum thickness: a row at exactly that thickness, no weight
    const al = loaded.charts.find((c) => c.id === "fixture-603.4:aluminum");
    assert.deepEqual(al.table.rows, [{ gauge: "0.024 in", thickness: 0.024 }]);
    assert.equal(al.table.units.weightPerArea, undefined);
    assert.ok(Object.isFrozen(galv.table) && Object.isFrozen(galv.table.ductConstruction.rows[0]));
    assert.equal(ductReferenceSummary(loaded).charts[0].table, undefined);
  });

  it("only a loaded reference table passes as reference: a user's table claiming it is refused", () => {
    assert.equal(isReferenceTable(galv.table), true);
    assert.equal(validateTable(galv.table).source.kind, "reference");
    const forged = clone(galv.table);
    assert.throws(() => validateTable(forged), (e) => e.code === "table_source");
  });

  it("a malformed file is refused with the reason, never partly loaded", () => {
    const withRf = clone(FIXTURE); withRf.ductTables[0].rows[0].reinforcement = { class: "x" };
    assert.match(parseDuctReference(withRf).reason, /cannot carry reinforcement/);
    const thin = clone(FIXTURE); thin.ductTables[0].rows[0].minThicknessIn = 0.021; // gauge 30 is 0.02
    assert.match(parseDuctReference(thin).reason, /thinner than the row's minimum/);
    const noSource = clone(FIXTURE); delete noSource.ductTables[0].source.page;
    assert.match(parseDuctReference(noSource).reason, /lacks an id, cite, scope, a source/);
    const unknownGauge = clone(FIXTURE); unknownGauge.ductTables[0].rows[0].gauge = "99";
    assert.match(parseDuctReference(unknownGauge).reason, /gauge 99 is not in a galvanized steel gauge table/);
    assert.equal(parseDuctReference({ kind: "other" }).ok, false);
  });

  it("every reference file the server ships is byte-identical to its docs copy", () => {
    const serverDir = path.join(here, "..", "lib", "conkay", "sheetmetal", "reference");
    const docsDir = path.join(here, "..", "..", "docs", "conkay", "reference");
    for (const f of fs.readdirSync(serverDir).filter((x) => x.endsWith(".json"))) {
      const body = fs.readFileSync(path.join(serverDir, f));
      if (JSON.parse(body).kind !== DUCT_REFERENCE_KIND) continue;
      assert.ok(fs.existsSync(path.join(docsDir, f)), `${f} has no docs copy`);
      assert.ok(body.equals(fs.readFileSync(path.join(docsDir, f))), `${f} differs from its docs copy`);
    }
  });
});

describe("reference duct charts: takeoff and outputs", () => {
  const pieces = [{ kind: "rect_straight", width: 18, height: 10, length: 60 }];
  const takeoff = ductTakeoff({ table: galv.table, chartRef: { referenceChart: galv.id }, job: JOB, pieces });

  it("a covered duct computes, labelled as reference values everywhere in the result", () => {
    assert.equal(takeoff.status, "complete", JSON.stringify(takeoff.needs));
    assert.equal(takeoff.label, LABEL);
    assert.equal(takeoff.chart.role, "reference");
    assert.equal(takeoff.chart.label, LABEL);
    assert.equal(takeoff.assumptions[0], LABEL);
    assert.ok(!takeoff.assumptions.some((a) => /come only from the shop's chart/.test(a)));
    assert.equal(takeoff.validation.shop.status, "reference_values");
    // rect 18 at 0.5 in.wg: smallest printed row covering 18 is "up to 20" → gauge 26
    assert.equal(takeoff.pieces[0].gauge.gauge, "26");
    assert.equal(takeoff.pieces[0].gauge.thickness, 0.03);
    assert.equal(takeoff.pieces[0].reinforcement.none, true);
    assert.match(takeoff.pieces[0].reinforcement.from, /^reference chart/);
  });

  it("the same numbers as a shop chart with the same rows: only the labelling differs", () => {
    const shop = validateTable({ ...clone(galv.table), name: "same rows as a shop chart", source: { kind: "shop", citation: "fixture" } });
    const s = ductTakeoff({ table: shop, job: JOB, pieces });
    assert.equal(s.label, undefined);
    assert.equal(s.chart.role, "shop");
    assert.deepEqual(s.pieces.map((p) => p.parts), takeoff.pieces.map((p) => p.parts));
    assert.deepEqual(s.totals, takeoff.totals);
  });

  it("cut list, drawing, job sheet and what-to-confirm all carry the label", () => {
    const cl = cutList(takeoff);
    assert.equal(cl.label, LABEL);
    assert.equal(cl.csv.split("\n")[0], `"${LABEL}"`);
    const dr = flatPatternDrawing(takeoff);
    assert.ok(dr.svg.includes(LABEL.replace(/'/g, "&#39;")) || dr.svg.includes(LABEL), "svg label");
    assert.ok(dr.dxf.includes(`\n1\n${LABEL}\n`), "dxf label TEXT");
    const js = jobSheet(takeoff, { enteredJob: JOB });
    const plain = js.html.replace(/&#39;/g, "'");
    assert.ok(plain.includes(`${LABEL}.`));
    assert.match(js.html, /Reference chart \(not the shop/);
    assert.match(js.html, /does not certify a design/);
    const shopItem = toConfirm(takeoff, JOB).find((c) => c.item === "shop chart");
    assert.equal(shopItem.kind, "missing");
    assert.equal(shopItem.value, LABEL);
  });

  it("over 20 in, over 1 in. w.g., between printed pressures, or needing reinforcement: needs the shop's chart, never extrapolated", () => {
    const cases = [
      [{ ...JOB }, [{ kind: "rect_straight", width: 22, height: 10, length: 60 }], /covers rect duct only up to 20 in at 0.5 in\.wg/],
      [{ ...JOB }, [{ kind: "round_straight", diameter: 24, length: 60 }], /covers round duct only up to 20 in/],
      [{ ...JOB, pressureClass: 2 }, pieces, /prints rect duct only at 0\.5 and 1 in\.wg, not 2 in\.wg/],
      [{ ...JOB, pressureClass: 0.75 }, pieces, /only at 0\.5 and 1 in\.wg, not 0\.75/],
      [{ ...JOB, reinforcement: true }, pieces, /asks for reinforcement/],
    ];
    for (const [job, ps, re] of cases) {
      const r = ductTakeoff({ table: galv.table, job, pieces: ps });
      assert.equal(r.status, "needs_input", JSON.stringify(ps));
      assert.equal(r.label, LABEL);
      const need = r.needs.find((n) => n.field === "chart");
      assert.ok(need, JSON.stringify(r.needs));
      assert.match(need.why, re);
      assert.match(need.why, /shop's own chart/);
      assert.equal(r.pieces, undefined);
    }
  });
});
