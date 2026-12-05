// server/lib/conkay/sheetmetal/gauge.js
//
// Sheet-metal gauge and material tables for ConKay: gauge → thickness,
// weight per area, minimum inside bend radius and (optionally) the shop's
// K-factor.
//
// The shop's own chart is the primary source. A gauge is a convention, not
// physics: the same number means a different thickness for uncoated steel,
// galvanized steel, stainless and aluminum, and a shop's mill may differ from
// any chart. So no built-in gauge values ship; every lookup runs on a chart the
// shop loads, and the result says whose chart it was. (The 1893 U.S. Standard
// Gauge, 15 U.S.C. §206, is for uncoated sheet iron and steel and does not
// match galvanized, so it is deliberately not built in.)
//
// Load order for the pilot: galvanized steel first (HVAC duct, and the duct
// takeoff reads it), then stainless, then aluminum (PILOT_MATERIALS).
// Public-domain reference tables (for example FAA handbook bend radii for
// aluminum, cited) will be loadable later as labelled reference data, never as
// shop values; that loader is not wired yet.
//
// Table shape (validateTable):
//   { name, material, units: { thickness: "in" | "mm", weightPerArea?: "lb/ft²" | "kg/m²" },
//     source: { kind: "shop" | "published", citation },
//     density?: number,  // weight per area per unit thickness, in the table's units (lets weight be computed)
//     rows: [{ gauge, thickness, weightPerArea?, minInsideRadius?, kFactor? }],
//     ductConstruction?: { pressureUnits, rows: [{ shape, pressureClass, maxSize, gauge, reinforcement? }] } }
//   (ductConstruction: the shop's gauge and reinforcement by duct size and
//   pressure class, read by the duct takeoff; see duct-chart.js)

import { validateDuctConstruction, DuctChartError } from "./duct-chart.js";

export class GaugeInputError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const fail = (code, message) => { throw new GaugeInputError(code, message); };

const MAX_ROWS = 200;
const THICKNESS_UNITS = ["in", "mm"];
const SOURCE_KINDS = ["shop", "published"];
// Reference charts (duct-reference.js) carry source.kind "reference". Only a table that loader
// built and marked here may: a table a user saves or passes inline cannot claim to be reference data.
const LOADED_REFERENCE_TABLES = new WeakSet();
/** Mark a table the reference loader built (and froze) so validateTable accepts its "reference" source. */
export function markReferenceTable(table) { LOADED_REFERENCE_TABLES.add(table); return table; }
/** True for a reference table the loader built. */
export const isReferenceTable = (table) => LOADED_REFERENCE_TABLES.has(table);
const round = (x, d = 6) => Math.round(x * 10 ** d) / 10 ** d;
const pos = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
const text = (v, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export const BUILT_IN_TABLES = Object.freeze([]);
export const BUILT_IN_STATUS =
  "No built-in gauge values: the shop's own chart is the source. Load your shop's chart for each material you bend.";
/** The order a pilot shop loads its charts in: galvanized first (HVAC duct; the duct takeoff reads it). */
export const PILOT_MATERIALS = Object.freeze([
  Object.freeze({ key: "galvanized", label: "galvanized steel", note: "load first: HVAC duct, and the duct takeoff reads it" }),
  Object.freeze({ key: "stainless", label: "stainless steel", note: "load second" }),
  Object.freeze({ key: "aluminum", label: "aluminum", note: "load third" }),
]);

/** Which pilot material a chart's free-text material names, or null. */
export function materialKey(material) {
  const m = String(material || "").toLowerCase();
  if (/galv/.test(m)) return "galvanized";
  if (/stainless|\bss\b|\b30[0-9]\b|\b31[0-9]l?\b/.test(m)) return "stainless";
  if (/alumin/.test(m)) return "aluminum";
  return null;
}

/** Check a user-supplied table and return a clean copy, or throw with what is wrong. */
export function validateTable(table) {
  if (!table || typeof table !== "object") fail("table_required", "give a table: { name, material, units, source, rows }");
  const name = text(table.name, 120);
  const material = text(table.material, 80);
  if (!name) fail("table_name", "the table needs a name, e.g. \"Shop galvanized chart\"");
  if (!material) fail("table_material", "say which material the table is for: a gauge means a different thickness for each");
  const units = table.units || {};
  if (!THICKNESS_UNITS.includes(units.thickness)) fail("table_units", `units.thickness must be one of ${THICKNESS_UNITS.join(", ")}`);
  const source = table.source || {};
  if (!SOURCE_KINDS.includes(source.kind) && !(source.kind === "reference" && isReferenceTable(table))) fail("table_source", 'source.kind must be "shop" (your own chart) or "published"');
  const citation = text(source.citation, 300);
  if (!citation) fail("table_source", "source.citation must say where the numbers came from (a shop chart, a mill sheet, a standard and its edition)");
  const density = table.density === undefined ? null : table.density;
  if (density !== null && !pos(density)) fail("table_density", "density must be a positive number");
  if (!Array.isArray(table.rows) || table.rows.length === 0) fail("table_rows", "the table needs at least one row");
  if (table.rows.length > MAX_ROWS) fail("table_rows", `at most ${MAX_ROWS} rows`);
  const seen = new Set();
  const rows = table.rows.map((r, i) => {
    const gauge = String(r?.gauge ?? "").trim().slice(0, 20);
    if (!gauge) fail("table_row", `row ${i + 1}: gauge is required`);
    if (seen.has(gauge)) fail("table_row", `row ${i + 1}: gauge ${gauge} appears twice`);
    seen.add(gauge);
    if (!pos(r.thickness)) fail("table_row", `row ${i + 1} (gauge ${gauge}): thickness must be a positive number`);
    const out = { gauge, thickness: r.thickness };
    for (const k of ["weightPerArea", "minInsideRadius"]) {
      if (r[k] === undefined || r[k] === null) continue;
      if (!(typeof r[k] === "number" && Number.isFinite(r[k]) && r[k] >= 0)) fail("table_row", `row ${i + 1} (gauge ${gauge}): ${k} must be a number ≥ 0`);
      out[k] = r[k];
    }
    if (r.kFactor !== undefined && r.kFactor !== null) {
      if (!(pos(r.kFactor) && r.kFactor <= 0.5)) fail("table_row", `row ${i + 1} (gauge ${gauge}): kFactor must be in (0, 0.5]`);
      out.kFactor = r.kFactor;
    }
    return out;
  });
  if (rows.some((r) => r.weightPerArea !== undefined) && !units.weightPerArea) fail("table_units", "rows give weightPerArea: say its units in units.weightPerArea");
  let ductConstruction = null;
  try { ductConstruction = validateDuctConstruction(table.ductConstruction, seen); } catch (e) { if (e instanceof DuctChartError) fail(e.code, e.message); throw e; }
  return {
    name,
    material,
    materialKey: materialKey(material),
    units: { thickness: units.thickness, ...(units.weightPerArea ? { weightPerArea: text(units.weightPerArea, 20) } : {}) },
    source: { kind: source.kind, citation, ...(source.kind === "reference" ? { label: text(source.label, 200), id: text(source.id, 80) } : {}) },
    ...(density !== null ? { density } : {}),
    rows,
    ...(ductConstruction ? { ductConstruction } : {}),
  };
}

function validationOf(table) {
  return {
    mathematical: { status: "not_applicable", note: "a table lookup; weight from density is thickness × density" },
    publishedReference: table.source.kind === "published"
      ? { status: "as_cited_by_user", citation: table.source.citation, note: "the user loaded these values and cited them; ConKay has not checked them against the source" }
      : { status: "not_yet", note: BUILT_IN_STATUS },
    shop: table.source.kind === "shop"
      ? { status: "shop_table", citation: table.source.citation }
      : { status: "not_confirmed", note: "confirm the gauge and radius against the shop's own chart and material" },
  };
}

/**
 * Look a gauge up in a table, or find the row for a thickness (exact match within 1e-9).
 * Returns the row, weight per area (from the row, or thickness × table density),
 * minimum inside radius when the table gives one, and where every number came from.
 */
export function lookupGauge({ table: raw, gauge, thickness } = {}) {
  const table = validateTable(raw);
  const byGauge = gauge !== undefined && gauge !== null && String(gauge).trim() !== "";
  if (byGauge === (thickness !== undefined && thickness !== null)) fail("lookup_key", "give a gauge or a thickness, not both");
  const row = byGauge
    ? table.rows.find((r) => r.gauge === String(gauge).trim())
    : table.rows.find((r) => Math.abs(r.thickness - Number(thickness)) <= 1e-9);
  if (!row) fail("gauge_not_in_table", byGauge ? `gauge ${String(gauge).trim()} is not in "${table.name}"` : `no gauge in "${table.name}" has thickness ${thickness}`);

  const assumptions = [`values are from "${table.name}" (${table.source.citation}) for ${table.material}; a gauge means a different thickness for other materials`];
  let weight = null;
  if (row.weightPerArea !== undefined) weight = { value: row.weightPerArea, units: table.units.weightPerArea, from: "table row" };
  else if (table.density !== undefined) {
    weight = { value: round(row.thickness * table.density), units: table.units.weightPerArea || "weight per area in the table's density units", from: "thickness × table density", formula: "w = t × ρ" };
    assumptions.push("weight per area is computed as thickness × density; coating weight is included only if the density includes it");
  } else assumptions.push("weight per area is not in this table and no density was given");
  if (row.minInsideRadius === undefined) assumptions.push("minimum inside bend radius is not in this table: confirm it with the shop for this material and temper");

  return {
    inputs: byGauge ? { gauge: String(gauge).trim() } : { thickness: Number(thickness) },
    results: {
      gauge: row.gauge,
      thickness: row.thickness,
      weightPerArea: weight,
      minInsideRadius: row.minInsideRadius ?? null,
      kFactor: row.kFactor ?? null,
    },
    units: table.units,
    table: { name: table.name, material: table.material, source: table.source },
    assumptions,
    validation: validationOf(table),
  };
}

/** Is this inside radius at or above the table's minimum for the gauge? Unknown when the table has no minimum. */
export function checkBendRadius({ table, gauge, insideRadius } = {}) {
  if (!(typeof insideRadius === "number" && Number.isFinite(insideRadius) && insideRadius >= 0)) fail("radius_required", "give insideRadius, a number ≥ 0, in the table's thickness units");
  const r = lookupGauge({ table, gauge });
  const min = r.results.minInsideRadius;
  const status = min === null ? "unknown" : insideRadius >= min ? "at_or_above_table_minimum" : "below_table_minimum";
  return {
    ...r,
    inputs: { ...r.inputs, insideRadius },
    results: { ...r.results, insideRadius, radiusCheck: status },
    assumptions: [...r.assumptions, "a radius at the table minimum is what the table allows, not a guarantee the part will not crack: grain direction, temper and tooling matter"],
  };
}
