// @sync-fs-ok: the bundled reference charts are read once and cached for the process (reload only on explicit request).
// server/lib/conkay/sheetmetal/duct-reference.js
//
// Reference duct charts: public reference tables a user may pick for a duct
// takeoff when their shop has no chart of its own. They are never shop values:
// every result built on one carries its label, e.g.
//   "reference values (IMC Table 603.4, single dwelling units), not your shop's chart, confirm before fabrication"
// and a shop's own saved chart for the material always wins (domains/conkay-sheetmetal-duct.js).
//
// The data lives in docs/conkay/reference/ (README there: sources, checks, scope); the copy in
// ./reference/ beside this file is what the server image ships, and a test keeps the two
// byte-identical. No values are written in this file. Two kinds of file are read:
//
//   kind "conkay.sheetmetal.reference.galvanizedGauge" (galvanized-sheet-gauge.json):
//     { material, tables: [{ id, source, scope, rows: [{ gauge, thicknessIn, weightLbPerFt2?, publishedToleranceIn? }] }] }
//   kind "conkay.sheetmetal.reference.ductThickness" (imc-603-4-duct-thickness.json):
//     { material: ["galvanized", "aluminum"], tables: [{ id, source, scope: { sizeLimitIn, pressureLimitInWg, noReinforcement },
//       rows: [{ shape: "round" | "rectangular", sizeLabel, sourceCell, sizeMinIn?, sizeMaxInInclusive | sizeMaxInExclusive,
//                staticPressure: [{ staticPressureInWg, galvanized: { thicknessIn, lightestNominalGalvanizedGauge?, mappingDerived? },
//                                   aluminum: { thicknessIn } }] }] }] }
//
// One chart per (duct table, material). Each printed size band at each printed pressure is one
// duct row: the band's bounds as printed (inclusive lower bound, inclusive or exclusive upper
// bound), the printed minimum thickness (minThickness), and the gauge used for the takeoff:
//   galvanized: one gauge heavier than the file's derived lightest nominal gauge (rolling tolerance
//     can put the lightest one under the printed minimum; a shop's own chart overrides this). The
//     derived gauge must be marked mappingDerived and is re-checked here against the gauge file (it
//     must exist, meet the minimum, and be the lightest gauge that does); the next heavier gauge
//     row gives the thickness and weight used, and the row keeps the derived one as lightestGauge.
//   anything else (aluminum): no gauge; a row at exactly the printed minimum thickness, no weight.
// Lookups never extrapolate or interpolate: a size above the table, between two printed bands, at a
// pressure it does not print, or needing reinforcement is not covered (duct-chart.js#constructionFor).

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
export const GAUGE_REFERENCE_KIND = "conkay.sheetmetal.reference.galvanizedGauge";

// The short citation and scope each duct table's label uses. A duct table not listed here is not
// loaded: every chart must carry a label that names its source and scope.
export const REFERENCE_LABELS = Object.freeze({
  "imc-2021-table-603-4": Object.freeze({ cite: "IMC Table 603.4", scope: "single dwelling units" }),
});

const TOL = 1e-9;
const pos = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
const str = (v, max = 400) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const SHAPES = { round: "round", rectangular: "rect" };

/** The label every result on this chart carries. */
export const referenceLabel = ({ cite, scope }) => `reference values (${cite}, ${scope}), not your shop's chart, confirm before fabrication`;

const sourceOk = (s) => s && str(s.doc) && str(s.table) && str(s.license) && (str(s.page) || str(s.url));
const citationOf = (s) => str(s.citation) || [s.doc, s.edition, s.table, s.page].map((x) => str(x)).filter(Boolean).join(", ");
const hasKeyDeep = (o, key) => o && typeof o === "object" && (Object.hasOwn(o, key) || Object.values(o).some((v) => hasKeyDeep(v, key)));

/** Gauge tables from a galvanizedGauge document, keyed by material key. { ok, tables } or { ok:false, reason }. */
function parseGaugeDoc(json, file) {
  const bad = (reason) => ({ ok: false, reason: `${file}: ${reason}` });
  const key = materialKey(json.material);
  if (!key || !Array.isArray(json.tables) || !json.tables.length) return bad("needs a material and tables");
  const tables = [];
  for (const t of json.tables) {
    if (!str(t?.id) || !sourceOk(t.source) || !Array.isArray(t.rows) || !t.rows.length) return bad(`gauge table ${t?.id || "?"} lacks an id, a source (doc, table, page or url, license) or rows`);
    const seen = new Set();
    for (const [i, r] of t.rows.entries()) {
      const g = String(r?.gauge ?? "").trim();
      if (!g || seen.has(g) || !pos(r.thicknessIn) || (r.weightLbPerFt2 !== undefined && !pos(r.weightLbPerFt2))) return bad(`gauge table ${t.id} row ${i + 1} is malformed or repeats a gauge`);
      seen.add(g);
    }
    tables.push({ id: t.id, key, material: str(json.material, 80), source: t.source, scope: t.scope || {}, rows: t.rows });
  }
  return { ok: true, tables };
}

/**
 * Parse reference documents into charts. docs: [{ file, json }]. Gauge documents are read first, so a
 * duct table's gauge mapping can be checked against them. { ok, charts } or { ok:false, reason }; never throws.
 */
export function parseDuctReference(docs) {
  const gaugeTables = [];
  for (const { file, json } of docs) {
    if (json?.kind !== GAUGE_REFERENCE_KIND) continue;
    const g = parseGaugeDoc(json, file);
    if (!g.ok) return g;
    gaugeTables.push(...g.tables);
  }
  const charts = [];
  for (const { file, json } of docs) {
    if (json?.kind !== DUCT_REFERENCE_KIND) continue;
    const bad = (reason) => ({ ok: false, reason: `${file}: ${reason}` });
    const materials = Array.isArray(json.material) ? json.material.map((m) => str(m, 80)).filter(Boolean) : [];
    if (!materials.length || !Array.isArray(json.tables) || !json.tables.length) return bad("needs a material list and tables");
    for (const d of json.tables) {
      const names = REFERENCE_LABELS[d?.id];
      if (!names) return bad(`duct table ${d?.id || "?"} has no label defined (REFERENCE_LABELS in duct-reference.js); it is not loaded unlabelled`);
      const sc = d.scope || {};
      if (!sourceOk(d.source) || !Array.isArray(d.rows) || !d.rows.length) return bad(`duct table ${d.id} lacks a source (doc, table, page or url, license) or rows`);
      if (sc.noReinforcement !== true || !pos(sc.sizeLimitIn) || !pos(sc.pressureLimitInWg)) return bad(`duct table ${d.id}: scope must give sizeLimitIn, pressureLimitInWg and noReinforcement: true`);
      if (hasKeyDeep(d.rows, "reinforcement")) return bad(`duct table ${d.id}: a reference row cannot carry reinforcement (reference charts only cover duct that needs none)`);
      for (const mat of materials) {
        const key = materialKey(mat) || mat.toLowerCase();
        const gt = gaugeTables.find((g) => g.key === key) || null;
        const gaugeRows = new Map();
        const ductRows = [];
        let derived = false;
        for (const [i, r] of d.rows.entries()) {
          const at = `duct table ${d.id} row ${i + 1} (${str(r?.sourceCell) || "?"})`;
          const shape = SHAPES[r?.shape];
          const incl = r?.sizeMaxInInclusive, excl = r?.sizeMaxInExclusive;
          if (!shape || typeof r.sourceCell !== "string" || (pos(incl) === pos(excl)) || (r.sizeMinIn !== undefined && !pos(r.sizeMinIn)) || !Array.isArray(r.staticPressure) || !r.staticPressure.length) {
            return bad(`${at} is malformed (shape round|rectangular, sourceCell, exactly one of sizeMaxInInclusive / sizeMaxInExclusive, staticPressure)`);
          }
          const maxSize = pos(incl) ? incl : excl;
          if (maxSize > sc.sizeLimitIn + TOL) return bad(`${at}: ${maxSize} in is beyond the table's ${sc.sizeLimitIn} in scope`);
          for (const p of r.staticPressure) {
            const m = p?.[mat];
            if (!pos(p?.staticPressureInWg) || p.staticPressureInWg > sc.pressureLimitInWg + TOL || !pos(m?.thicknessIn)) return bad(`${at}: a pressure column is malformed or beyond ${sc.pressureLimitInWg} in.wg, or has no ${mat} thickness`);
            let gauge, lightestGauge;
            if (m.lightestNominalGalvanizedGauge !== undefined) {
              if (m.mappingDerived !== true) return bad(`${at}: a gauge mapping must be marked mappingDerived (it is not printed in the code table)`);
              if (!gt) return bad(`${at}: ${mat} names gauge ${m.lightestNominalGalvanizedGauge} but no ${mat} gauge file is loaded`);
              gauge = String(m.lightestNominalGalvanizedGauge).trim();
              const g = gt.rows.find((x) => String(x.gauge).trim() === gauge);
              if (!g) return bad(`${at}: gauge ${gauge} is not in ${gt.id}`);
              if (g.thicknessIn + TOL < m.thicknessIn) return bad(`${at}: gauge ${gauge} is ${g.thicknessIn} in, under the printed minimum ${m.thicknessIn} in`);
              const lightest = gt.rows.filter((x) => x.thicknessIn + TOL >= m.thicknessIn).sort((a, b) => a.thicknessIn - b.thicknessIn)[0];
              if (String(lightest.gauge).trim() !== gauge) return bad(`${at}: gauge ${gauge} is not the lightest gauge in ${gt.id} meeting ${m.thicknessIn} in (gauge ${lightest.gauge} is)`);
              if (m.lightestNominalGalvanizedThicknessIn !== undefined && Math.abs(m.lightestNominalGalvanizedThicknessIn - g.thicknessIn) > TOL) return bad(`${at}: gauge ${gauge} thickness ${m.lightestNominalGalvanizedThicknessIn} in does not match ${gt.id} (${g.thicknessIn} in)`);
              derived = true;
              const h = gt.rows.filter((x) => x.thicknessIn > g.thicknessIn + TOL).sort((a, b) => a.thicknessIn - b.thicknessIn)[0];
              if (!h) return bad(`${at}: no gauge in ${gt.id} is heavier than gauge ${gauge}`);
              lightestGauge = gauge;
              gauge = String(h.gauge).trim();
              gaugeRows.set(gauge, { gauge, thickness: h.thicknessIn, ...(h.weightLbPerFt2 !== undefined ? { weightPerArea: h.weightLbPerFt2 } : {}), from: gt.id });
            } else {
              gauge = `${m.thicknessIn} in`;
              gaugeRows.set(gauge, { gauge, thickness: m.thicknessIn, from: `${d.id} printed minimum thickness` });
            }
            ductRows.push({
              shape, pressureClass: p.staticPressureInWg, maxSize, ...(pos(excl) ? { maxExclusive: true } : {}), ...(pos(r.sizeMinIn) ? { minSize: r.sizeMinIn } : {}),
              gauge, minThickness: m.thicknessIn, sourceCell: r.sourceCell, ...(lightestGauge ? { lightestGauge } : {}),
            });
          }
        }
        let ductConstruction;
        try { ductConstruction = validateDuctConstruction({ pressureUnits: "in.wg", rows: ductRows }, new Set(gaugeRows.keys())); } catch (e) { return bad(`duct table ${d.id} (${mat}): ${e.message}`); }
        const id = `${d.id}:${key}`;
        const label = referenceLabel(names);
        const anyWeight = [...gaugeRows.values()].some((g) => g.weightPerArea !== undefined);
        const coverage = {};
        for (const shape of ["round", "rect"]) {
          const sr = ductRows.filter((r) => r.shape === shape);
          if (sr.length) coverage[shape] = { maxSizeIn: Math.max(...sr.map((r) => r.maxSize)), pressureClasses: [...new Set(sr.map((r) => r.pressureClass))].sort((a, b) => a - b) };
        }
        const notes = [
          ...(str(sc.occupancy) ? [`scope: ${str(sc.occupancy)}`] : []),
          "each piece shows the minimum thickness the table prints for its size band and pressure",
          ...(derived
            ? [`the gauge is not printed in ${names.cite}: it is one gauge heavier than the lightest gauge in "${gt.id}" whose nominal thickness meets the printed minimum (derived), because rolling tolerance can put that lightest gauge under the minimum; the weight is the nominal weight of the gauge used, and a shop's own chart overrides this`,
              ...(str(gt.scope.nominalVsMinimum) ? [`nominal is not a delivered minimum: ${str(gt.scope.nominalVsMinimum)}`] : []),
              "confirm the actual or ordered-to thickness of the sheet meets each piece's printed minimum"]
            : [`${mat}: the table prints only a minimum thickness; the takeoff uses exactly that thickness, and there is no ${mat} gauge or weight in the reference`]),
        ];
        const table = {
          name: `Reference: ${names.cite} (${names.scope}), ${mat}`,
          material: mat,
          units: { thickness: "in", ...(anyWeight ? { weightPerArea: "lb/ft²" } : {}) },
          source: { kind: "reference", id, label, citation: citationOf(d.source), notes },
          rows: [...gaugeRows.values()].map(({ gauge, thickness, weightPerArea }) => ({ gauge, thickness, ...(weightPerArea !== undefined ? { weightPerArea } : {}) })),
          ductConstruction,
        };
        charts.push({
          id, label, material: mat, materialKey: key, cite: names.cite, scope: names.scope,
          sources: [d.source, ...(derived ? [gt.source] : [])],
          coverage, reinforcement: "none: the reference covers only duct that needs no reinforcement",
          gaugeRowsFrom: Object.fromEntries([...gaugeRows.values()].map((g) => [g.gauge, { from: g.from }])),
          table: markReferenceTable(deepFreeze(table)),
        });
      }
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
    const docs = [];
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
      let json;
      try { json = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch (e) { out = { ok: false, reason: `${f}: ${e instanceof Error ? e.message : String(e)}`, charts: [] }; break; }
      if (json?.kind === DUCT_REFERENCE_KIND || json?.kind === GAUGE_REFERENCE_KIND) docs.push({ file: f, json });
    }
    if (!out) {
      const p = parseDuctReference(docs);
      out = !p.ok ? { ok: false, reason: p.reason, charts: [] }
        : p.charts.length ? { ok: true, charts: p.charts, files: docs.map((x) => x.file) }
          : { ok: false, reason: "no reference duct chart is loaded on this server yet", charts: [] };
    }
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
