// server/lib/conkay/sheetmetal/duct-chart.js
//
// The duct construction part of a shop's gauge chart: which gauge, and which
// reinforcement, a duct of a given size needs at a given pressure class. It is
// the shop's own chart (or values the shop enters from a standard it holds);
// nothing ships built in, and no standard's table is copied here.
//
// Shape (inside a gauge table, validated by gauge.js#validateTable):
//   ductConstruction: {
//     pressureUnits: "in.wg" | "Pa",
//     rows: [{ shape: "rect" | "round", pressureClass, maxSize, gauge,
//              reinforcement?: { class?, spacing?, note? } }] }
// maxSize is the largest duct the row covers: the longest side of a
// rectangular duct, the diameter of a round one, in the table's thickness
// units. A row's gauge must be one of the table's gauge rows.
//
// Lookup (constructionFor): the rows for the shape at exactly the asked
// pressure class; of those, the smallest maxSize that covers the size. Nothing
// is interpolated, and a class the chart does not list is not stood in for by
// another one: the result says which classes the chart has.

export class DuctChartError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const fail = (code, message) => { throw new DuctChartError(code, message); };

export const PRESSURE_UNITS = Object.freeze(["in.wg", "Pa"]);
export const DUCT_SHAPES = Object.freeze(["rect", "round"]);
const MAX_ROWS = 500;
const TOL = 1e-9;
const pos = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Check a chart's ductConstruction section; returns a clean copy, or null when the chart has none. */
export function validateDuctConstruction(dc, gauges) {
  if (dc === undefined || dc === null) return null;
  if (typeof dc !== "object") fail("duct_chart", "ductConstruction must be { pressureUnits, rows }");
  if (!PRESSURE_UNITS.includes(dc.pressureUnits)) fail("duct_chart", `ductConstruction.pressureUnits must be one of ${PRESSURE_UNITS.join(", ")}`);
  if (!Array.isArray(dc.rows) || dc.rows.length === 0) fail("duct_chart", "ductConstruction needs at least one row");
  if (dc.rows.length > MAX_ROWS) fail("duct_chart", `ductConstruction: at most ${MAX_ROWS} rows`);
  const seen = new Set();
  const rows = dc.rows.map((r, i) => {
    const at = `ductConstruction row ${i + 1}`;
    if (!DUCT_SHAPES.includes(r?.shape)) fail("duct_chart", `${at}: shape must be "rect" or "round"`);
    if (!pos(r.pressureClass)) fail("duct_chart", `${at}: pressureClass must be a positive number (${dc.pressureUnits})`);
    if (!pos(r.maxSize)) fail("duct_chart", `${at}: maxSize must be a positive number (the longest side, or the diameter, the row covers)`);
    const gauge = String(r.gauge ?? "").trim().slice(0, 20);
    if (!gauge) fail("duct_chart", `${at}: gauge is required`);
    if (gauges && !gauges.has(gauge)) fail("duct_chart", `${at}: gauge ${gauge} is not one of this chart's gauge rows`);
    const key = `${r.shape}|${r.pressureClass}|${r.maxSize}`;
    if (seen.has(key)) fail("duct_chart", `${at}: ${r.shape} at ${r.pressureClass} ${dc.pressureUnits} up to ${r.maxSize} appears twice`);
    seen.add(key);
    const out = { shape: r.shape, pressureClass: r.pressureClass, maxSize: r.maxSize, gauge };
    if (r.reinforcement !== undefined && r.reinforcement !== null) {
      const rf = r.reinforcement;
      if (typeof rf !== "object") fail("duct_chart", `${at}: reinforcement must be { class?, spacing?, note? }`);
      const clean = {};
      if (rf.class !== undefined) { const c = text(rf.class, 40); if (!c) fail("duct_chart", `${at}: reinforcement.class must be text`); clean.class = c; }
      if (rf.spacing !== undefined) { if (!pos(rf.spacing)) fail("duct_chart", `${at}: reinforcement.spacing must be a positive number`); clean.spacing = rf.spacing; }
      if (rf.note !== undefined) clean.note = text(rf.note, 200);
      out.reinforcement = clean;
    }
    return out;
  });
  return { pressureUnits: dc.pressureUnits, rows };
}

/**
 * The chart row for a duct: { status: "ok", row } or
 * { status: "no_chart" | "no_rows_for_shape" | "pressure_class_not_in_chart" | "size_beyond_chart", ... }.
 */
export function constructionFor(table, { shape, pressureClass, size }) {
  const dc = table?.ductConstruction;
  if (!dc) return { status: "no_chart" };
  const forShape = dc.rows.filter((r) => r.shape === shape);
  if (forShape.length === 0) return { status: "no_rows_for_shape", shape };
  const atClass = forShape.filter((r) => Math.abs(r.pressureClass - pressureClass) <= TOL);
  if (atClass.length === 0) {
    return { status: "pressure_class_not_in_chart", shape, pressureClass, available: [...new Set(forShape.map((r) => r.pressureClass))].sort((a, b) => a - b) };
  }
  const covering = atClass.filter((r) => r.maxSize >= size - TOL).sort((a, b) => a.maxSize - b.maxSize);
  if (covering.length === 0) return { status: "size_beyond_chart", shape, pressureClass, size, largest: Math.max(...atClass.map((r) => r.maxSize)) };
  return { status: "ok", row: covering[0] };
}
