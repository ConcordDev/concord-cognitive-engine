// tests/conkay-sheetmetal-reference.test.js
//
// FAA aluminum bend-radius reference tables: loaded after the shop's charts,
// labelled reference, never a shop value. The two published-reference cases
// are the worked examples the sources themselves print (recorded in each
// table's notes in docs/conkay/reference/faa-aluminum-bend-radius.json):
//   FAA-H-8083-31B (2023), Ch. 4, Fig. 4-124 text: 0.040 in 2024-T3 → 0.16 in
//   FAA AC 43.13-1B (1998, Chg 1), par. 4-55c: 0.016 in 2024-T6 → 2t–4t = 0.032 to 0.064 in
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { REFERENCE_FILE, loadReferenceTables, parseReferenceData, referenceBendRadius, referenceRadiusCheck } from "../lib/conkay/sheetmetal/reference.js";
import registerConkaySheetmetalGaugeActions from "../domains/conkay-sheetmetal-gauge.js";

const DOCS_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../docs/conkay/reference/faa-aluminum-bend-radius.json");

describe("reference data: what the server ships", () => {
  it("is byte-identical to the cited docs copy", () => {
    assert.ok(fs.readFileSync(REFERENCE_FILE).equals(fs.readFileSync(DOCS_FILE)), "server/lib/conkay/sheetmetal/reference/ must match docs/conkay/reference/");
  });

  it("holds the two FAA tables with their own sources", () => {
    const r = loadReferenceTables();
    assert.equal(r.ok, true, r.reason);
    assert.deepEqual(r.tables.map((t) => [t.id, t.rows.length]), [["faa-ac43.13-1b-table-4-6", 78], ["faa-h-8083-31b-figure-4-124", 234]]);
    for (const t of r.tables) {
      assert.match(t.source.url, /^https:\/\/www\.faa\.gov\//);
      assert.match(t.source.license, /public domain/);
      assert.match(t.role, /REFERENCE ONLY/);
    }
  });
});

describe("published worked examples (level 2)", () => {
  it("FAA-H-8083-31B Fig. 4-124: 0.040 in 2024-T3 → 0.16 in minimum inside radius", () => {
    const r = referenceBendRadius({ alloy: "2024", temper: "T3", thicknessIn: 0.04 });
    const m = r.matches.find((x) => x.tableId === "faa-h-8083-31b-figure-4-124");
    assert.equal(m.minBendRadiusIn, 0.16);
    assert.equal(m.sourceCell, ".16");
    assert.match(m.source.page, /4-61/);
  });

  it("AC 43.13-1B par. 4-55c: 0.016 in 2024-T6 → 2t–4t = 0.032 to 0.064 in", () => {
    const r = referenceBendRadius({ alloy: "2024", temper: "T6", thicknessIn: 0.016 });
    const m = r.matches.find((x) => x.tableId === "faa-ac43.13-1b-table-4-6");
    assert.deepEqual(m.radiusAsMultipleOfT, { min: 2, max: 4 });
    assert.deepEqual(m.minBendRadiusIn, { min: 0.032, max: 0.064 });
    assert.equal(m.sourceCell, "2t-4t");
    assert.match(m.kind, /derived/);
  });
});

describe("lookup rules", () => {
  it("the annealed temper matches written as O, 0 or -0", () => {
    for (const temper of ["O", "0", "-0", "o"]) assert.equal(referenceBendRadius({ alloy: "5052", temper, thicknessIn: 0.016 }).matches.length, 2, temper);
  });

  it("does not interpolate: an unlisted thickness gives no match and the listed thicknesses", () => {
    const r = referenceBendRadius({ alloy: "2024", temper: "T3", thicknessIn: 0.045 });
    assert.deepEqual(r.matches, []);
    assert.ok(r.listedThicknessesIn["faa-h-8083-31b-figure-4-124"].includes(0.04));
    assert.match(r.note, /nothing is interpolated/);
  });

  it("checks a radius against each table's (lower) minimum", () => {
    const r = referenceBendRadius({ alloy: "2024", temper: "T6", thicknessIn: 0.016 });
    const byTable = Object.fromEntries(referenceRadiusCheck(0.032, r).map((c) => [c.tableId, c.status]));
    assert.equal(byTable["faa-ac43.13-1b-table-4-6"], "at_or_above_reference_minimum");
  });

  it("refuses a malformed or missing file honestly", () => {
    assert.equal(parseReferenceData({ kind: "x" }).ok, false);
    assert.match(parseReferenceData({ kind: "conkay.sheetmetal.reference.bendRadius", tables: [{ id: "t", source: { doc: "d" }, rows: [] }] }).reason, /lacks/);
    const missing = loadReferenceTables({ file: path.join(os.tmpdir(), "no-such-reference.json") });
    assert.equal(missing.ok, false);
    assert.equal(referenceBendRadius({ alloy: "2024", temper: "T3", thicknessIn: 0.04 }, missing).available, false);
  });
});

describe("macros: the shop chart first, reference after", () => {
  const actions = new Map();
  registerConkaySheetmetalGaugeActions((d, n, fn) => actions.set(`${d}.${n}`, fn));
  // Fixtures: made-up shop numbers, not real charts.
  const aluShop = (min) => ({
    name: "Fixture aluminum chart", material: "aluminum 2024-T3", units: { thickness: "in" },
    source: { kind: "shop", citation: "fixture: not real data" },
    rows: [{ gauge: "040", thickness: 0.04, ...(min === undefined ? {} : { minInsideRadius: min }) }],
  });

  it("gauge-tables lists the reference tables separately from the (empty) built-in shop values", () => {
    const r = actions.get("conkay_sheetmetal.gauge-tables")().result;
    assert.deepEqual(r.builtIn, []);
    assert.equal(r.reference.available, true);
    assert.match(r.reference.role, /not a shop value/);
    assert.deepEqual(r.reference.tables.map((t) => t.rows), [78, 234]);
  });

  it("the shop's verdict stands even where the reference disagrees", async () => {
    const r = (await actions.get("conkay_sheetmetal.check-radius")({}, null, { table: aluShop(0.1), gauge: "040", insideRadius: 0.12, alloy: "2024", temper: "T3" })).result;
    assert.equal(r.results.radiusCheck, "at_or_above_table_minimum");
    const chart204 = r.reference.checks.find((c) => c.tableId === "faa-h-8083-31b-figure-4-124");
    assert.deepEqual([chart204.minimumIn, chart204.status], [0.16, "below_reference_minimum"]);
    assert.match(r.reference.role, /the shop's own chart governs/);
  });

  it("with no shop minimum the verdict stays unknown; the reference is shown, not adopted", async () => {
    const r = (await actions.get("conkay_sheetmetal.check-radius")({}, null, { table: aluShop(), gauge: "040", insideRadius: 0.2, alloy: "2024", temper: "T3" })).result;
    assert.equal(r.results.radiusCheck, "unknown");
    assert.equal(r.results.minInsideRadius, null);
    assert.ok(r.reference.matches.length >= 1);
  });

  it("no reference for a non-aluminum chart, or without alloy and temper", async () => {
    const galv = { ...aluShop(0.05), material: "galvanized steel" };
    const g = (await actions.get("conkay_sheetmetal.check-radius")({}, null, { table: galv, gauge: "040", insideRadius: 0.1, alloy: "2024", temper: "T3" })).result;
    assert.equal(g.reference, undefined);
    const a = (await actions.get("conkay_sheetmetal.check-radius")({}, null, { table: aluShop(0.1), gauge: "040", insideRadius: 0.1 })).result;
    assert.equal(a.reference, undefined);
  });

  it("reference-bend-radius answers directly, labelled reference", () => {
    const r = actions.get("conkay_sheetmetal.reference-bend-radius")({}, null, { alloy: "2024", temper: "T3", thicknessIn: 0.04 });
    assert.equal(r.ok, true);
    assert.match(r.result.role, /not a shop value/);
    const bad = actions.get("conkay_sheetmetal.reference-bend-radius")({}, null, { alloy: "2024" });
    assert.equal(bad.error, "reference_lookup_input");
  });
});
