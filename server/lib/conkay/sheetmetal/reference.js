// @sync-fs-ok: the bundled reference table file is read once and cached for the process (reload only on explicit request).
// server/lib/conkay/sheetmetal/reference.js
//
// Public-domain reference tables for sheet-metal bend radii, loaded AFTER the
// shop's own charts and never as shop values. Today: FAA aluminum minimum bend
// radius (aircraft-maintenance practice), two tables, each with its own source:
//   faa-ac43.13-1b-table-4-6     AC 43.13-1B Table 4-6, p. 4-14: inside radius as a
//                                range of multiples of t (minBendRadiusIn derived = multiple × t)
//   faa-h-8083-31b-figure-4-124  FAA-H-8083-31B Fig. 4-124 (Chart 204), p. 4-61:
//                                minimum inside radius in inches
// The data is docs/conkay/reference/faa-aluminum-bend-radius.json (with its
// README); the copy beside this file is what the server image ships (its build
// context is server/), and a test keeps the two byte-identical.
//
// Lookups are exact (alloy, temper, thickness). Nothing is interpolated: a
// thickness the source does not list returns no match and the listed ones.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REFERENCE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "reference", "faa-aluminum-bend-radius.json");
export const REFERENCE_ROLE = "aircraft reference (FAA aluminum practice), not a shop value: the shop's own chart governs";

const TOL = 1e-9;
let cache = null;

const finite = (v) => typeof v === "number" && Number.isFinite(v);
const radiusOk = (v) => (finite(v) && v >= 0) || (v && typeof v === "object" && finite(v.min) && finite(v.max) && v.min >= 0 && v.max >= v.min);

/** Parse and check the reference file. Returns { ok, tables } or { ok:false, reason }; never throws. */
export function parseReferenceData(json) {
  if (!json || typeof json !== "object" || json.kind !== "conkay.sheetmetal.reference.bendRadius" || !Array.isArray(json.tables)) {
    return { ok: false, reason: "reference file is not a conkay.sheetmetal.reference.bendRadius document" };
  }
  const tables = [];
  for (const t of json.tables) {
    const s = t?.source;
    if (!t?.id || !s?.doc || !s?.table || !s?.page || !s?.url || !Array.isArray(t.rows) || t.rows.length === 0) {
      return { ok: false, reason: `reference table ${t?.id || "?"} lacks an id, a source (doc, table, page, url) or rows` };
    }
    for (const [i, r] of t.rows.entries()) {
      if (!r?.alloy || !r?.temper || !finite(r.thicknessIn) || !radiusOk(r.minBendRadiusIn) || typeof r.sourceCell !== "string") {
        return { ok: false, reason: `reference table ${t.id} row ${i + 1} is malformed` };
      }
    }
    tables.push({ id: t.id, material: json.material, role: json.role, source: s, units: t.units, bend: t.bend ?? null, notes: t.notes ?? null, rows: t.rows });
  }
  return { ok: true, tables };
}

/** The reference tables, read once. { ok:false, reason } when the file is missing or malformed. */
export function loadReferenceTables({ file = REFERENCE_FILE, reload = false } = {}) {
  if (cache && !reload && file === REFERENCE_FILE) return cache;
  let out;
  try { out = parseReferenceData(JSON.parse(fs.readFileSync(file, "utf8"))); } catch (e) { out = { ok: false, reason: `reference tables unavailable: ${e instanceof Error ? e.message : String(e)}` }; }
  if (file === REFERENCE_FILE) cache = out;
  return out;
}

/** Summary of each reference table (for listings): id, source, role, row count. */
export function referenceSummary(loaded = loadReferenceTables()) {
  if (!loaded.ok) return { available: false, reason: loaded.reason, tables: [] };
  return { available: true, role: REFERENCE_ROLE, tables: loaded.tables.map((t) => ({ id: t.id, material: t.material, source: t.source, units: t.units, rows: t.rows.length })) };
}

const normTemper = (t) => String(t || "").trim().toUpperCase().replace(/^-/, "").replace(/^0$/, "O");

/**
 * Reference minimum bend radius for an aluminum alloy/temper at a thickness (inches), from every
 * reference table that lists it. Each match carries its table, source, the printed cell and notes.
 */
export function referenceBendRadius({ alloy, temper, thicknessIn } = {}, loaded = loadReferenceTables()) {
  const a = String(alloy || "").trim();
  const tp = normTemper(temper);
  const t = Number(thicknessIn);
  const inputs = { alloy: a, temper: tp, thicknessIn: t };
  if (!loaded.ok) return { inputs, available: false, reason: loaded.reason, role: REFERENCE_ROLE, matches: [] };
  if (!a || !tp || !finite(t) || t <= 0) return { inputs, available: true, error: "give alloy (e.g. 2024), temper (e.g. T3) and thicknessIn > 0", role: REFERENCE_ROLE, matches: [] };
  const matches = [];
  const listed = {};
  for (const table of loaded.tables) {
    const same = table.rows.filter((r) => r.alloy === a && normTemper(r.temper) === tp);
    if (same.length) listed[table.id] = [...new Set(same.map((r) => r.thicknessIn))].sort((x, y) => x - y);
    const row = same.find((r) => Math.abs(r.thicknessIn - t) <= TOL);
    if (!row) continue;
    const range = typeof row.minBendRadiusIn === "object";
    matches.push({
      tableId: table.id,
      source: table.source,
      minBendRadiusIn: row.minBendRadiusIn,
      ...(row.radiusAsMultipleOfT ? { radiusAsMultipleOfT: row.radiusAsMultipleOfT } : {}),
      kind: range ? "recommended range (multiple of t × t, derived)" : "minimum inside radius (printed)",
      sourceCell: row.sourceCell,
      notes: row.notes ?? null,
      bend: table.bend,
    });
  }
  return {
    inputs,
    available: true,
    role: REFERENCE_ROLE,
    matches,
    ...(matches.length ? {} : { listedThicknessesIn: listed, note: "no reference row at this exact thickness; nothing is interpolated" }),
  };
}

/** Compare an inside radius with each matching reference row: at or above its (lower) minimum, or below. */
export function referenceRadiusCheck(insideRadiusIn, ref) {
  return ref.matches.map((m) => {
    const min = typeof m.minBendRadiusIn === "object" ? m.minBendRadiusIn.min : m.minBendRadiusIn;
    return { tableId: m.tableId, minimumIn: min, status: insideRadiusIn + TOL >= min ? "at_or_above_reference_minimum" : "below_reference_minimum" };
  });
}
