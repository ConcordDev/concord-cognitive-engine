// server/lib/conkay/sheetmetal/duct-reference.js
//
// Reference duct charts: public reference tables a user may pick for a duct
// takeoff when their shop has no chart of its own. They are never shop values:
// every result built on one carries its label, e.g.
//   "reference values (IMC Table 603.4, single dwelling units), not your shop's chart, confirm before fabrication"
// and a shop's own saved chart for the material always wins (domains/conkay-sheetmetal-duct.js).
//
// The data lives in docs/conkay/reference/ (with its README and sources); the copy in
// ./reference/ beside this file is what the server image ships, and a test keeps the two
// byte-identical. Every *.json there whose kind is "conkay.sheetmetal.reference.ductThickness"
// is read. No values are written in this file.
//
// File shape:
//   { schemaVersion: 1, kind: "conkay.sheetmetal.reference.ductThickness",
//     gaugeTables: [{ id, material, source: { doc, table, page, url, license }, units,
//                     rows: [{ gauge, thicknessIn, weightPerAreaLbFt2?, sourceCell }] }],
//     ductTables:  [{ id, cite: "IMC Table 603.4", scope: "single dwelling units",
//                     source: { doc, edition, table, page, url?, license }, pressureUnits: "in.wg",
//                     rows: [{ shape: "round" | "rect", maxSizeIn, pressureInWg, material,
//                              minThicknessIn, gauge?, sourceCell }] }] }
// A duct row's maxSizeIn is the largest diameter (round) or width (rect) it covers. Rows carry
// no reinforcement: a reference chart only covers duct that needs none.
//
// One chart per (duct table, material). Its gauge rows: for a duct row that names a gauge, the
// gauge table row of that material (thickness and weight per area as printed there; the gauge's
// thickness must be at least the duct row's minimum); for one that names only a minimum
// thickness, a row at exactly that thickness, with no weight. Its duct rows: the table's rows
// for that material, at the pressures and sizes printed. Lookups never extrapolate: a size,
// pressure or shape the table does not print is not covered (duct-chart.js#constructionFor).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateDuctConstruction } from "./duct-chart.js";
import { markReferenceTable, materialKey } from "./gauge.js";

// Tests may point the server at a fixture folder (CONCORD_TEST_DUCT_REFERENCE_DIR, NODE_ENV=test only);
// anywhere else the shipped folder is the only source.
export const REFERENCE_DIR = (process.env.NODE_ENV === "test" && process.env.CONCORD_TEST_DUCT_REFERENCE_DIR)
  || path.join(path.dirname(fileURLToPath(import.meta.url)), "reference");
export const DUCT_REFERENCE_KIND = "conkay.sheetmetal.reference.ductThickness";
const TOL = 1e-9;
const pos = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
const str = (v, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** The label every result on this chart carries. */
export const referenceLabel = ({ cite, scope }) => `reference values (${cite}, ${scope}), not your shop's chart, confirm before fabrication`;

const sourceOk = (s) => s && str(s.doc) && str(s.table) && str(s.page) && str(s.license);
const citationOf = (s) => [s.doc, s.edition, s.table, s.page].map((x) => str(x)).filter(Boolean).join(", ");

/** Parse one reference document into charts. { ok, charts } or { ok:false, reason }; never throws. */
export function parseDuctReference(json, { file = "reference file" } = {}) {
  const bad = (reason) => ({ ok: false, reason: `${file}: ${reason}` });
  if (!json || json.kind !== DUCT_REFERENCE_KIND || !Array.isArray(json.ductTables) || !Array.isArray(json.gaugeTables ?? [])) return bad(`not a ${DUCT_REFERENCE_KIND} document`);
  const gaugeTables = json.gaugeTables ?? [];
  for (const g of gaugeTables) {
    if (!str(g?.id) || !str(g.material) || !sourceOk(g.source) || !Array.isArray(g.rows) || !g.rows.length) return bad(`gauge table ${g?.id || "?"} lacks an id, a material, a source (doc, table, page, license) or rows`);
    for (const [i, r] of g.rows.entries()) {
      if (!str(r?.gauge, 20) || !pos(r.thicknessIn) || (r.weightPerAreaLbFt2 !== undefined && !pos(r.weightPerAreaLbFt2)) || typeof r.sourceCell !== "string") return bad(`gauge table ${g.id} row ${i + 1} is malformed`);
    }
  }
  const charts = [];
  for (const d of json.ductTables) {
    if (!str(d?.id) || !str(d.cite) || !str(d.scope) || !sourceOk(d.source) || d.pressureUnits !== "in.wg" || !Array.isArray(d.rows) || !d.rows.length) {
      return bad(`duct table ${d?.id || "?"} lacks an id, cite, scope, a source (doc, table, page, license), pressureUnits "in.wg" or rows`);
    }
    const byMaterial = new Map();
    for (const [i, r] of d.rows.entries()) {
      const at = `duct table ${d.id} row ${i + 1}`;
      if (!["round", "rect"].includes(r?.shape) || !pos(r.maxSizeIn) || !pos(r.pressureInWg) || !str(r.material) || !pos(r.minThicknessIn) || typeof r.sourceCell !== "string") return bad(`${at} is malformed`);
      if (r.reinforcement !== undefined) return bad(`${at}: a reference row cannot carry reinforcement (reference charts only cover duct that needs none)`);
      const key = materialKey(r.material) || str(r.material).toLowerCase();
      if (!byMaterial.has(key)) byMaterial.set(key, { material: str(r.material), rows: [] });
      byMaterial.get(key).rows.push(r);
    }
    for (const [key, { material, rows }] of byMaterial) {
      const gt = gaugeTables.find((g) => (materialKey(g.material) || str(g.material).toLowerCase()) === key) || null;
      const gaugeRows = new Map();
      const ductRows = [];
      for (const r of rows) {
        let gauge;
        if (r.gauge !== undefined && r.gauge !== null && String(r.gauge).trim()) {
          gauge = String(r.gauge).trim();
          const g = gt?.rows.find((x) => String(x.gauge).trim() === gauge);
          if (!g) return bad(`duct table ${d.id}: ${material} gauge ${gauge} is not in a ${material} gauge table in this file`);
          if (g.thicknessIn + TOL < r.minThicknessIn) return bad(`duct table ${d.id}: ${material} gauge ${gauge} is ${g.thicknessIn} in, thinner than the row's minimum ${r.minThicknessIn} in`);
          gaugeRows.set(gauge, { gauge, thickness: g.thicknessIn, ...(g.weightPerAreaLbFt2 !== undefined ? { weightPerArea: g.weightPerAreaLbFt2 } : {}), sourceCell: g.sourceCell, from: `${gt.id}` });
        } else {
          gauge = `${r.minThicknessIn} in`;
          gaugeRows.set(gauge, { gauge, thickness: r.minThicknessIn, sourceCell: r.sourceCell, from: `${d.id} minimum thickness` });
        }
        ductRows.push({ shape: r.shape, pressureClass: r.pressureInWg, maxSize: r.maxSizeIn, gauge, sourceCell: r.sourceCell });
      }
      let ductConstruction;
      try { ductConstruction = validateDuctConstruction({ pressureUnits: "in.wg", rows: ductRows }, new Set(gaugeRows.keys())); } catch (e) { return bad(`duct table ${d.id} (${material}): ${e.message}`); }
      const id = `${d.id}:${key}`;
      const label = referenceLabel(d);
      const anyWeight = [...gaugeRows.values()].some((g) => g.weightPerArea !== undefined);
      const coverage = {};
      for (const shape of ["round", "rect"]) {
        const sr = ductRows.filter((r) => r.shape === shape);
        if (sr.length) coverage[shape] = { maxSizeIn: Math.max(...sr.map((r) => r.maxSize)), pressureClasses: [...new Set(sr.map((r) => r.pressureClass))].sort((a, b) => a - b) };
      }
      const table = {
        name: `Reference: ${d.cite} (${d.scope}), ${material}`,
        material,
        units: { thickness: "in", ...(anyWeight ? { weightPerArea: "lb/ft²" } : {}) },
        source: { kind: "reference", id, label, citation: citationOf(d.source) },
        rows: [...gaugeRows.values()].map(({ gauge, thickness, weightPerArea }) => ({ gauge, thickness, ...(weightPerArea !== undefined ? { weightPerArea } : {}) })),
        ductConstruction,
      };
      charts.push({
        id, label, material, materialKey: key, cite: d.cite, scope: d.scope,
        sources: [d.source, ...(gt ? [gt.source] : [])],
        coverage, reinforcement: "none: the reference covers only duct that needs no reinforcement",
        gaugeRowsFrom: Object.fromEntries([...gaugeRows.values()].map((g) => [g.gauge, { from: g.from, sourceCell: g.sourceCell }])),
        table: markReferenceTable(deepFreeze(table)),
      });
    }
  }
  return { ok: true, charts };
}

function deepFreeze(o) {
  for (const v of Object.values(o)) if (v && typeof v === "object") deepFreeze(v);
  return Object.freeze(o);
}

let cache = null;

/** Every reference duct chart in the reference folder. { ok, charts, files } or { ok:false, reason, charts: [] }. */
export function loadDuctReferenceCharts({ dir = REFERENCE_DIR, reload = false } = {}) {
  if (cache && !reload && dir === REFERENCE_DIR) return cache;
  let out;
  try {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
    const charts = [], used = [];
    for (const f of files) {
      let json;
      try { json = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch (e) { out = { ok: false, reason: `${f}: ${e instanceof Error ? e.message : String(e)}`, charts: [] }; break; }
      if (json?.kind !== DUCT_REFERENCE_KIND) continue;
      const p = parseDuctReference(json, { file: f });
      if (!p.ok) { out = { ok: false, reason: p.reason, charts: [] }; break; }
      charts.push(...p.charts); used.push(f);
    }
    out = out ?? (charts.length ? { ok: true, charts, files: used } : { ok: false, reason: "no reference duct chart is loaded on this server yet", charts: [] });
  } catch (e) {
    out = { ok: false, reason: `reference duct charts unavailable: ${e instanceof Error ? e.message : String(e)}`, charts: [] };
  }
  if (dir === REFERENCE_DIR) cache = out;
  return out;
}

/** A listing of the reference charts (no table rows). */
export function ductReferenceSummary(loaded = loadDuctReferenceCharts()) {
  if (!loaded.ok) return { available: false, reason: loaded.reason, charts: [] };
  return { available: true, charts: loaded.charts.map(({ table: _t, gaugeRowsFrom: _g, ...c }) => c) };
}

/** One reference chart by id, or null. */
export const ductReferenceChart = (id, loaded = loadDuctReferenceCharts()) => loaded.charts.find((c) => c.id === String(id)) ?? null;
