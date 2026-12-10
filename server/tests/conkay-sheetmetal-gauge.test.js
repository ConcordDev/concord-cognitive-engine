// tests/conkay-sheetmetal-gauge.test.js
//
// ConKay sheet-metal gauge tables. No built-in gauge values ship (none has been
// read from a public-domain source yet), so every lookup runs on a table the
// user loads, and each result names whose table it was. The rows below are
// test fixtures, not reference data: they exercise the code, not a standard.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { BUILT_IN_TABLES, PILOT_MATERIALS, materialKey, validateTable, lookupGauge, checkBendRadius, GaugeInputError } from "../lib/conkay/sheetmetal/gauge.js";
import registerConkaySheetmetalGaugeActions from "../domains/conkay-sheetmetal-gauge.js";

// Fixture: made-up numbers in a plausible shape. Not a real gauge chart.
const SHOP = {
  name: "Test shop chart",
  material: "galvanized steel",
  units: { thickness: "in", weightPerArea: "lb/ft²" },
  source: { kind: "shop", citation: "fixture: test shop chart, not real data" },
  density: 40,
  rows: [
    { gauge: "20", thickness: 0.04, weightPerArea: 1.7, minInsideRadius: 0.03, kFactor: 0.44 },
    { gauge: "18", thickness: 0.05 },
  ],
};
const code = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof GaugeInputError, String(e)); return e.code; } return null; };

describe("gauge tables: no built-in values", () => {
  it("ships no built-in table until a source has been read", () => {
    assert.deepEqual(BUILT_IN_TABLES, []);
  });

  it("the pilot load order is galvanized, then stainless, then aluminum", () => {
    assert.deepEqual(PILOT_MATERIALS.map((m) => m.key), ["galvanized", "stainless", "aluminum"]);
  });

  it("names which pilot material a chart is for, or none", () => {
    for (const [m, want] of [["Galvanized steel G90", "galvanized"], ["galv", "galvanized"], ["Stainless 304", "stainless"], ["316L", "stainless"], ["aluminum 3003-H14", "aluminum"], ["Aluminium 5052", "aluminum"], ["copper", null], ["brass", null]]) {
      assert.equal(materialKey(m), want, m);
    }
    assert.equal(validateTable(structuredClone(SHOP)).materialKey, "galvanized");
  });
});

describe("validateTable refuses a table it cannot stand behind", () => {
  for (const [why, mut, want] of [
    ["no name", (t) => { t.name = " "; }, "table_name"],
    ["no material", (t) => { delete t.material; }, "table_material"],
    ["bad thickness units", (t) => { t.units.thickness = "ga"; }, "table_units"],
    ["no source citation", (t) => { t.source.citation = ""; }, "table_source"],
    ["unknown source kind", (t) => { t.source.kind = "internet"; }, "table_source"],
    ["no rows", (t) => { t.rows = []; }, "table_rows"],
    ["duplicate gauge", (t) => { t.rows.push({ gauge: "20", thickness: 0.041 }); }, "table_row"],
    ["zero thickness", (t) => { t.rows[1].thickness = 0; }, "table_row"],
    ["K above 0.5", (t) => { t.rows[0].kFactor = 0.6; }, "table_row"],
    ["weight with no units", (t) => { delete t.units.weightPerArea; }, "table_units"],
    ["negative density", (t) => { t.density = -1; }, "table_density"],
  ]) {
    it(why, () => {
      const t = structuredClone(SHOP);
      mut(t);
      assert.equal(code(() => validateTable(t)), want);
    });
  }
  it("returns a clean copy of a good table", () => {
    const t = validateTable({ ...structuredClone(SHOP), extra: "dropped" });
    assert.equal(t.extra, undefined);
    assert.equal(t.rows.length, 2);
  });
});

describe("lookupGauge", () => {
  it("by gauge: the row's own values, with the table and its source named", () => {
    const r = lookupGauge({ table: SHOP, gauge: "20" });
    assert.deepEqual(r.results, { gauge: "20", thickness: 0.04, weightPerArea: { value: 1.7, units: "lb/ft²", from: "table row" }, minInsideRadius: 0.03, kFactor: 0.44 });
    assert.deepEqual(r.table, { name: "Test shop chart", material: "galvanized steel", source: SHOP.source });
    assert.equal(r.validation.shop.status, "shop_table");
    assert.equal(r.validation.publishedReference.status, "not_yet");
  });

  it("weight from density when the row has none, and says so", () => {
    const r = lookupGauge({ table: SHOP, thickness: 0.05 });
    assert.equal(r.results.gauge, "18");
    assert.deepEqual(r.results.weightPerArea, { value: 2, units: "lb/ft²", from: "thickness × table density", formula: "w = t × ρ" });
    assert.equal(r.results.minInsideRadius, null);
    assert.ok(r.assumptions.some((a) => /minimum inside bend radius is not in this table/.test(a)));
  });

  it("a published table is reported as cited by the user, not checked by ConKay", () => {
    const pub = { ...structuredClone(SHOP), source: { kind: "published", citation: "fixture: a named standard, edition" } };
    const r = lookupGauge({ table: pub, gauge: "20" });
    assert.equal(r.validation.publishedReference.status, "as_cited_by_user");
    assert.equal(r.validation.shop.status, "not_confirmed");
  });

  it("refuses an unknown gauge, and needs exactly one key", () => {
    assert.equal(code(() => lookupGauge({ table: SHOP, gauge: "7" })), "gauge_not_in_table");
    assert.equal(code(() => lookupGauge({ table: SHOP })), "lookup_key");
    assert.equal(code(() => lookupGauge({ table: SHOP, gauge: "20", thickness: 0.04 })), "lookup_key");
  });
});

describe("checkBendRadius", () => {
  it("at, below, or unknown when the table has no minimum", () => {
    assert.equal(checkBendRadius({ table: SHOP, gauge: "20", insideRadius: 0.03 }).results.radiusCheck, "at_or_above_table_minimum");
    assert.equal(checkBendRadius({ table: SHOP, gauge: "20", insideRadius: 0.02 }).results.radiusCheck, "below_table_minimum");
    const u = checkBendRadius({ table: SHOP, gauge: "18", insideRadius: 0.1 });
    assert.equal(u.results.radiusCheck, "unknown");
    assert.ok(u.assumptions.some((a) => /not a guarantee/.test(a)));
  });
});

describe("conkay_sheetmetal gauge macros", () => {
  const actions = new Map();
  registerConkaySheetmetalGaugeActions((d, n, fn) => actions.set(`${d}.${n}`, fn));
  // A stand-in for the dtu macros: stores what create is given, returns it on get by id.
  const fakeStore = () => {
    const dtus = new Map();
    return {
      dtus,
      macro: { run: async (domain, name, input) => {
        if (domain !== "dtu") throw new Error("unexpected macro");
        if (name === "create") { const dtu = { id: `dtu_${dtus.size + 1}`, ...input }; dtus.set(dtu.id, dtu); return { ok: true, dtu }; }
        if (name === "get") return dtus.has(input.id) ? { ok: true, dtu: dtus.get(input.id) } : { ok: false, error: "DTU not found" };
        if (name === "list") return { ok: true, dtus: [...dtus.values()].filter((d) => input.mine === true && d.tags.includes(input.tags)) };
        throw new Error("unexpected macro");
      } },
    };
  };

  it("registers gauge-tables, save-table, gauge and check-radius", () => {
    assert.deepEqual([...actions.keys()].sort(), ["conkay_sheetmetal.check-radius", "conkay_sheetmetal.gauge", "conkay_sheetmetal.gauge-tables", "conkay_sheetmetal.my-tables", "conkay_sheetmetal.reference-bend-radius", "conkay_sheetmetal.save-table"]);
    const t = actions.get("conkay_sheetmetal.gauge-tables")();
    assert.deepEqual(t.result.builtIn, []);
    assert.equal(t.result.loadOrder[0].key, "galvanized");
    assert.match(t.result.status, /Load your shop's chart/);
  });

  it("saves a shop table as a private DTU and looks gauges up from it by id", async () => {
    const ctx = fakeStore();
    const saved = await actions.get("conkay_sheetmetal.save-table")(ctx, null, { table: SHOP });
    assert.equal(saved.ok, true);
    const dtu = ctx.dtus.get(saved.result.tableId);
    assert.equal(dtu.visibility, "private");
    assert.ok(dtu.tags.includes("conkay-sheetmetal-table"));
    const g = await actions.get("conkay_sheetmetal.gauge")(ctx, null, { tableId: saved.result.tableId, gauge: "20" });
    assert.equal(g.ok, true);
    assert.equal(g.result.results.thickness, 0.04);
    const c = await actions.get("conkay_sheetmetal.check-radius")(ctx, null, { tableId: saved.result.tableId, gauge: "20", insideRadius: 0.01 });
    assert.equal(c.result.results.radiusCheck, "below_table_minimum");
  });

  it("my-tables lists the caller's charts and which pilot materials still need one", async () => {
    const ctx = fakeStore();
    const empty = await actions.get("conkay_sheetmetal.my-tables")(ctx, null, {});
    assert.deepEqual(empty.result.missing.map((m) => m.key), ["galvanized", "stainless", "aluminum"]);
    const saved = await actions.get("conkay_sheetmetal.save-table")(ctx, null, { table: SHOP });
    const mine = await actions.get("conkay_sheetmetal.my-tables")(ctx, null, {});
    assert.deepEqual(mine.result.tables.map((t) => [t.tableId, t.materialKey, t.gauges]), [[saved.result.tableId, "galvanized", ["20", "18"]]]);
    assert.deepEqual(mine.result.missing.map((m) => m.key), ["stainless", "aluminum"]);
    const alu = await actions.get("conkay_sheetmetal.my-tables")(ctx, null, { material: "aluminum" });
    assert.deepEqual(alu.result.tables, []);
  });

  it("refuses: a bad table is not saved; an id it cannot read is not found", async () => {
    const ctx = fakeStore();
    const bad = await actions.get("conkay_sheetmetal.save-table")(ctx, null, { table: { ...SHOP, source: {} } });
    assert.deepEqual([bad.ok, bad.error, ctx.dtus.size], [false, "table_source", 0]);
    const miss = await actions.get("conkay_sheetmetal.gauge")(ctx, null, { tableId: "dtu_nope", gauge: "20" });
    assert.deepEqual([miss.ok, miss.error], [false, "table_not_found"]);
    const none = await actions.get("conkay_sheetmetal.gauge")(ctx, null, { gauge: "20" });
    assert.equal(none.error, "table_required");
  });
});
