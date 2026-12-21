// server/lib/conkay/build/gate.js
//
// The Proving Ground gate, server side (port of the scale/mass/pass logic in
// concord-frontend/lib/conkay/proving-ground.ts). A checked PASS is only a
// pass when the thing the solvers checked is the thing that was stated:
//   scale    — a built dimension 10x or more off the stated spec (the audit's
//              200 mm plate built at 200,000 mm, PASS printed) is a mismatch
//   mass     — a mass whose density in the stated (or built) bounding box
//              exceeds any real material is a mismatch (the 942 t plate)
//   geometry — a frame check modelling a member at a length the part does
//              not have is a mismatch, not a footnote gap
// Any of these makes the report verdict "mismatch": the discrepancy is named
// and no number of passing checks can dress it as a pass.
//
// Inputs are read, never guessed: the stated spec is plan.ir geometry as
// written (the person's units, parsed deterministically); the built side is
// the compiled graph geometry (SI metres) and the mass.part solver outputs.
// Where no spec is available for a part, that part simply has no scale/mass
// comparison — the gate says nothing rather than inventing a spec.

import { parseAmount } from "../units/universal.js";
import { getMaterial } from "../materials/index.js";

/** Relative tolerance for the independent recompute (stated in gate output). */
export const RECOMPUTE_TOLERANCE = 0.05;

/** Geometry keys that are lengths, in the order a person would name them. */
const LENGTH_KEYS = ["length", "width", "height", "thickness", "diameter", "outerDiameter", "wall", "flangeWidth", "flangeThickness", "webThickness", "fillet", "skin"];

/** A geometry value (spec string in any unit, or compiled SI number) → mm, or null. */
function toMm(v) {
  if (v == null) return null;
  const r = parseAmount(v, { expectDim: "length" });
  return r.ok && Number.isFinite(r.si) && r.si > 0 ? r.si * 1000 : null;
}

const fmtMm = (mm) => String(Number(mm.toPrecision(4)));

/**
 * Scale sanity: built geometry vs the stated spec, dimension by dimension.
 * A dimension off by 10x or more is a mismatch with the discrepancy named.
 * (Frontend scaleCheck compares sorted boxes; here the keys are known, so
 * each stated dimension is compared with the same built dimension.)
 */
export function scaleCheck(specDimsMm, builtDimsMm) {
  const notes = [];
  for (const [key, specMm] of Object.entries(specDimsMm || {})) {
    const builtMm = builtDimsMm?.[key];
    if (!(specMm > 0) || !(builtMm > 0)) continue;
    const ratio = builtMm / specMm;
    if (ratio >= 10 || ratio <= 0.1) {
      notes.push(`${key}: built ${fmtMm(builtMm)} mm where the spec said ${fmtMm(specMm)} mm (${ratio >= 1 ? `${Math.round(ratio)}×` : `1/${Math.round(1 / ratio)}×`} scale)`);
    }
  }
  return { ok: notes.length === 0, notes };
}

/** Mass sanity for a bounding box: density beyond any real material. */
export function massCheck(massKg, bboxMm) {
  if (typeof massKg !== "number" || !Number.isFinite(massKg) || massKg <= 0) return { ok: true, notes: [] };
  const dims = (bboxMm || []).filter((v) => typeof v === "number" && Number.isFinite(v) && v > 0);
  if (dims.length < 3) return { ok: true, notes: [] };
  const volumeM3 = (dims[0] / 1000) * (dims[1] / 1000) * (dims[2] / 1000);
  if (volumeM3 <= 0) return { ok: true, notes: [] };
  const density = massKg / volumeM3;
  // Osmium is ~22,600 kg/m3; a bounding-box density above that is impossible,
  // however hollow or solid the part inside the box is.
  if (density > 23000) {
    return { ok: false, notes: [`mass ${fmtMm(massKg)} kg in a ${dims.map(fmtMm).join("×")} mm box implies ${Math.round(density).toLocaleString("en-US")} kg/m³ — denser than any material`] };
  }
  return { ok: true, notes: [] };
}

/** The three bounding-box dimensions (mm) a geometry states, or fewer. */
function bboxMm(dimsMm) {
  const d = dimsMm || {};
  const pick = (...keys) => keys.map((k) => d[k]).filter((v) => v > 0);
  if (d.length && d.width && (d.height || d.thickness)) return [d.length, d.width, d.height || d.thickness];
  if (d.length && d.flangeWidth && d.height) return [d.length, d.flangeWidth, d.height];
  const dia = d.diameter || d.outerDiameter;
  if (dia && (d.length || d.height)) return [dia, dia, d.length || d.height];
  if (dia) return [dia, dia, dia];
  return pick("length", "width", "height");
}

function dimsMm(geometry) {
  const out = {};
  if (!geometry || typeof geometry !== "object") return out;
  for (const k of LENGTH_KEYS) {
    const mm = toMm(geometry[k]);
    if (mm != null) out[k] = mm;
  }
  return out;
}

/** A mass.part output ({ value, unit }) → kg, or null. */
function massKg(output) {
  if (!output || !Number.isFinite(output.value)) return null;
  const r = parseAmount(output.unit ? `${output.value} ${output.unit}` : output.value, { expectDim: "mass" });
  return r.ok && Number.isFinite(r.si) ? r.si : null;
}

// ── independent recompute ────────────────────────────────────────────
//
// A second, closed-form path over the stated dims / load / material,
// written here from the textbook formulas — it imports no solver and
// shares no section code with frame-fe / beam-study / mass.part, so a
// solver arithmetic or unit slip shows up as a disagreement instead of
// being reproduced. Supported where a closed form exists:
//   beam.fea            σ = M·c/I, δ = P·L³/(k·E·I) for the stated support
//   beam.euler-buckling Pcr = π²·E·Imin/(K·L)²
//   structure.frame     member von Mises from the solver's own member
//                       forces (N, Mz, My, T) over a section recomputed
//                       from the stated part dims; capacity Fy/FS from
//                       the stated material. (The frame solve itself is
//                       indeterminate in general — no closed form — so
//                       what is recomputed is the member check, which
//                       is where a wrong section/material/unit lands.)
//   mass.part           volume from the stated geometry × library density
// Anything else is unsupported and says so: recomputeAgrees is null only
// when nothing at all could be recomputed, with the reason labelled.

const RECOMPUTE_KEYS = ["length", "width", "height", "thickness", "diameter", "outerDiameter", "od", "wall", "flangeWidth", "flangeThickness", "webThickness"];

/** Geometry (spec strings or built SI numbers) → metres per key. */
function dimsM(geometry) {
  const out = {};
  if (!geometry || typeof geometry !== "object") return out;
  for (const k of RECOMPUTE_KEYS) {
    const r = parseAmount(geometry[k], { expectDim: "length" });
    if (r.ok && Number.isFinite(r.si) && r.si > 0) out[k] = r.si;
  }
  return out;
}

/**
 * Section properties from stated dims, closed form per shape.
 * Returns { A, Iz, Iy, cy, cz, round, torsionShear(T) } or null.
 * Iz is about the axis bending the height (strong axis for an i-beam).
 */
export function recomputeSection(geometry) {
  if (!geometry || typeof geometry !== "object") return null;
  if (geometry.shape === "properties" && geometry.A > 0 && geometry.Iz > 0 && geometry.Iy > 0) {
    const { A, Iz, Iy } = geometry;
    const cy = geometry.cy ?? (geometry.depth ? geometry.depth / 2 : null);
    const cz = geometry.cz ?? cy;
    if (!(cy > 0) || !(cz > 0)) return null;
    return { A, Iz, Iy, cy, cz, round: false, torsionShear: (T) => (geometry.tauPerT ? Math.abs(T) * geometry.tauPerT : 0) };
  }
  const d = dimsM(geometry);
  const shape = geometry.shape;
  if (shape === "rect-tube" && d.width > 2 * d.wall && d.height > 2 * d.wall) {
    const b = d.width, h = d.height, t = d.wall, bi = b - 2 * t, hi = h - 2 * t;
    const Am = (b - t) * (h - t); // Bredt enclosed area (centreline)
    return { A: b * h - bi * hi, Iz: (b * h ** 3 - bi * hi ** 3) / 12, Iy: (h * b ** 3 - hi * bi ** 3) / 12, cy: h / 2, cz: b / 2, round: false, torsionShear: (T) => Math.abs(T) / (2 * t * Am) };
  }
  if (shape === "round-tube") {
    const D = d.od || d.outerDiameter, t = d.wall, di = D - 2 * t;
    if (!(D > 2 * t)) return null;
    const I = (Math.PI / 64) * (D ** 4 - di ** 4);
    return { A: (Math.PI / 4) * (D ** 2 - di ** 2), Iz: I, Iy: I, cy: D / 2, cz: D / 2, round: true, torsionShear: (T) => (Math.abs(T) * (D / 2)) / (2 * I) };
  }
  if (shape === "round" || shape === "rod" || shape === "cylinder") {
    const dia = d.diameter || d.outerDiameter;
    if (!(dia > 0)) return null;
    const I = (Math.PI * dia ** 4) / 64;
    return { A: (Math.PI * dia ** 2) / 4, Iz: I, Iy: I, cy: dia / 2, cz: dia / 2, round: true, torsionShear: (T) => (16 * Math.abs(T)) / (Math.PI * dia ** 3) };
  }
  if (shape === "i-beam" && d.height > 2 * d.flangeThickness && d.flangeWidth > 0 && d.webThickness > 0) {
    const h = d.height, bf = d.flangeWidth, tf = d.flangeThickness, tw = d.webThickness, hw = h - 2 * tf;
    const J = (2 * bf * tf ** 3 + hw * tw ** 3) / 3; // open-section Saint-Venant
    return {
      A: 2 * bf * tf + hw * tw,
      Iz: (bf * h ** 3 - (bf - tw) * hw ** 3) / 12,
      Iy: (2 * tf * bf ** 3 + hw * tw ** 3) / 12,
      cy: h / 2, cz: bf / 2, round: false,
      torsionShear: (T) => (Math.abs(T) * Math.max(tf, tw)) / J,
    };
  }
  // Solid rectangle: a rect/bar section, a box part (width × height across
  // its length), or a plate spanning on its thickness.
  const rect = shape === "plate" ? [d.width, d.thickness]
    : (shape === "rect" || shape === "bar" || shape === "box") ? [d.width, d.height] : null;
  if (rect && rect[0] > 0 && rect[1] > 0) {
    const [b, h] = rect, long = Math.max(b, h), short = Math.min(b, h);
    // Saint-Venant rectangular torsion: τmax = T / (α·long·short²),
    // α from the standard table (ratio long/short), interpolated.
    const table = [[1, 0.208], [1.5, 0.231], [2, 0.246], [3, 0.267], [4, 0.282], [6, 0.299], [10, 0.312], [Infinity, 1 / 3]];
    const ratio = long / short;
    let alpha = 1 / 3;
    for (let i = 1; i < table.length; i++) {
      if (ratio <= table[i][0]) {
        const [x0, y0] = table[i - 1], [x1, y1] = table[i];
        alpha = Number.isFinite(x1) ? y0 + ((y1 - y0) * (ratio - x0)) / (x1 - x0) : y1;
        break;
      }
    }
    return { A: b * h, Iz: (b * h ** 3) / 12, Iy: (h * b ** 3) / 12, cy: h / 2, cz: b / 2, round: false, torsionShear: (T) => Math.abs(T) / (alpha * long * short ** 2) };
  }
  return null;
}

/** Volume (m³) from stated geometry, or null for a shape with no closed form here. */
function recomputeVolume(geometry) {
  const d = dimsM(geometry);
  const sec = recomputeSection(geometry);
  switch (geometry?.shape) {
    case "box": return d.length && d.width && d.height ? d.length * d.width * d.height : null;
    case "plate": return d.length && d.width && d.thickness ? d.length * d.width * d.thickness : null;
    case "rod": case "cylinder": {
      const dia = d.diameter || d.outerDiameter;
      return dia && d.length ? (Math.PI * dia ** 2 / 4) * d.length : null;
    }
    case "rect-tube": case "round-tube": case "i-beam": case "rect": case "bar":
      return sec && d.length ? sec.A * d.length : null;
    default: return null;
  }
}

const relDiff = (a, b) => (a === b ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-300));

/**
 * The recompute over one build's solver envelopes.
 * Returns { agrees: true|false|null, tolerance, checks, unsupported, reason,
 *           reasons (disagreements, for the gate verdict), parts }.
 */
export function recomputeCheck({ planIr = null, graph = null, env = [] } = {}) {
  const checks = [];
  const unsupported = [];
  const reasons = [];
  const parts = new Set();
  const specById = new Map((planIr?.nodes || []).map((n) => [n.id, n]));
  const nodeOf = (id) => graph?.node?.(id) || [...(graph?.nodes?.values() || [])].find((n) => n.id === id) || null;
  // Stated spec first (the thing that was asked for), built geometry second.
  const geometryOf = (id) => specById.get(id)?.geometry || nodeOf(id)?.geometry || null;
  const materialOf = (id) => getMaterial(specById.get(id)?.material || nodeOf(id)?.material || "");
  const add = (row) => {
    if (!Number.isFinite(row.solverValue) || !Number.isFinite(row.recomputedValue)) return;
    const diff = relDiff(row.solverValue, row.recomputedValue);
    const agrees = diff <= RECOMPUTE_TOLERANCE;
    checks.push({ ...row, relDiff: Number(diff.toPrecision(4)), agrees });
    if (!agrees) {
      reasons.push(`independent recompute disagrees with ${row.solver} on ${row.targetName || row.target} (${row.check}): solver ${fmtMm(row.solverValue)} ${row.unit}, recomputed ${fmtMm(row.recomputedValue)} ${row.unit} from the stated dims/load/material (${Math.round(diff * 100)}% apart, tolerance ${RECOMPUTE_TOLERANCE * 100}%)`);
      if (row.part) parts.add(row.part);
      else if (nodeOf(row.target)?.geometry) parts.add(row.target);
    }
  };
  const loadsOn = (id) => {
    if (typeof graph?.loadsOn === "function") return graph.loadsOn(id) || [];
    const out = [];
    for (const lc of graph?.loadCases || []) for (const l of lc.loads || []) if (l.target === id) out.push({ loadCase: lc.id, ...l });
    return out;
  };

  for (const e of env || []) {
    const solver = e.solver?.id;
    if (!solver || e.status === "NOT_COMPUTED" || e.status === "ERROR") {
      if (solver) unsupported.push({ solver, target: e.target, reason: `solver did not compute (${e.status || "no status"})` });
      continue;
    }
    const targetName = nodeOf(e.target)?.name || e.target;
    if (solver === "mass.part") {
      const kg = massKg(e.outputs?.mass);
      const vol = recomputeVolume(geometryOf(e.target));
      const rho = materialOf(e.target)?.densityKgM3;
      if (kg == null || !(vol > 0) || !(rho > 0)) {
        unsupported.push({ solver, target: e.target, reason: "no stated geometry volume or material density to recompute mass from" });
      } else {
        add({ solver, target: e.target, targetName, check: "mass = stated volume × density", solverValue: kg, recomputedValue: vol * rho, unit: "kg", basis: `volume ${vol.toPrecision(4)} m³ × ${rho} kg/m³` });
      }
      continue;
    }
    if (solver === "beam.fea" || solver === "beam.euler-buckling") {
      const geom = geometryOf(e.target);
      const d = dimsM(geom);
      const sec = recomputeSection(geom);
      const mat = materialOf(e.target);
      const support = specById.get(e.target)?.props?.support || nodeOf(e.target)?.props?.support;
      if (!sec || !(d.length > 0) || !mat?.youngsModulusPa) {
        unsupported.push({ solver, target: e.target, reason: "needs a stated section, length and material with E" });
        continue;
      }
      if (solver === "beam.fea") {
        const loads = loadsOn(e.target).filter((l) => Number.isFinite(l.pointLoad));
        const momentFactor = { "simply-supported": 1 / 4, cantilever: 1, fixed: 1 / 8 }[support];
        const deflDenom = { "simply-supported": 48, cantilever: 3, fixed: 192 }[support];
        if (!loads.length || momentFactor === undefined) {
          unsupported.push({ solver, target: e.target, reason: `no point load on the graph or unknown support "${support}" for the closed form` });
          continue;
        }
        for (const l of loads) {
          const sigma = ((momentFactor * Math.abs(l.pointLoad) * d.length) * sec.cy) / sec.Iz;
          const margin = (e.margins || []).find((m) => String(m.check).includes(`(${l.loadCase})`));
          if (margin) add({ solver, target: e.target, targetName, check: `max bending stress (${l.loadCase}, ${support})`, solverValue: Number(margin.demand), recomputedValue: sigma, unit: "Pa", basis: `σ = M·c/I, M = ${momentFactor}·P·L` });
          if (margin && mat.yieldPa) add({ solver, target: e.target, targetName, check: `yield capacity (${l.loadCase})`, solverValue: Number(margin.capacity), recomputedValue: mat.yieldPa, unit: "Pa", basis: `${mat.id} yield` });
        }
        const worst = loads.reduce((a, b) => (Math.abs(b.pointLoad) > Math.abs(a.pointLoad) ? b : a));
        if (Number.isFinite(e.outputs?.maxDeflection?.value)) {
          add({ solver, target: e.target, targetName, check: `max deflection (${support})`, solverValue: e.outputs.maxDeflection.value, recomputedValue: (Math.abs(worst.pointLoad) * d.length ** 3) / (deflDenom * mat.youngsModulusPa * sec.Iz), unit: "m", basis: `δ = P·L³/(${deflDenom}·E·I)` });
        }
      } else {
        const kGiven = specById.get(e.target)?.props?.kFactor ?? nodeOf(e.target)?.props?.kFactor;
        const K = Number.isFinite(kGiven) ? kGiven : { "simply-supported": 1.0, fixed: 0.65, cantilever: 2.1 }[support];
        if (!Number.isFinite(K)) {
          unsupported.push({ solver, target: e.target, reason: `no K factor or known support "${support}" for Euler buckling` });
          continue;
        }
        const pcr = (Math.PI ** 2 * mat.youngsModulusPa * Math.min(sec.Iz, sec.Iy)) / (K * d.length) ** 2;
        if (Number.isFinite(e.outputs?.criticalLoad?.value)) {
          add({ solver, target: e.target, targetName, check: "Euler critical load", solverValue: e.outputs.criticalLoad.value, recomputedValue: pcr, unit: "N", basis: `Pcr = π²·E·Imin/(K·L)², K = ${K}` });
        } else unsupported.push({ solver, target: e.target, reason: "solver reported no criticalLoad output" });
      }
      continue;
    }
    if (solver === "structure.frame") {
      const fm = nodeOf(e.target)?.props?.frameModel || specById.get(e.target)?.props?.frameModel;
      const memberRows = Object.entries(e.outputs || {}).filter(([k, v]) => k.endsWith(".members") && Array.isArray(v?.value));
      if (!fm || !memberRows.length) {
        unsupported.push({ solver, target: e.target, reason: "no frameModel or per-member outputs to recompute member checks from" });
        continue;
      }
      if (fm.shearDeformation) {
        unsupported.push({ solver, target: e.target, reason: "shear-deformation (Timoshenko) member stress adds transverse shear the outputs do not expose" });
        continue;
      }
      const fs = fm.factorOfSafety?.value ?? 1;
      const memberById = new Map((fm.members || []).map((m) => [String(m.id), m]));
      let any = false;
      for (const [key, out] of memberRows) {
        const caseId = key.slice(0, -".members".length);
        for (const row of out.value) {
          const member = memberById.get(String(row.id));
          if (!member) continue;
          const sec = recomputeSection(member.section || geometryOf(member.part));
          if (!sec || ![row.N, row.Mz, row.My, row.T, row.vonMisesPa].every(Number.isFinite)) {
            unsupported.push({ solver, target: e.target, reason: `member ${row.id}: no recomputable section or member forces` });
            continue;
          }
          any = true;
          const bend = sec.round
            ? (Math.hypot(row.Mz, row.My) * sec.cy) / sec.Iz
            : (Math.abs(row.Mz) * sec.cy) / sec.Iz + (Math.abs(row.My) * sec.cz) / sec.Iy;
          const sigma = Math.abs(row.N) / sec.A + bend;
          const tau = sec.torsionShear(row.T);
          const vm = Math.sqrt(sigma ** 2 + 3 * tau ** 2);
          add({ solver, target: e.target, targetName, part: member.part || null, check: `${caseId}: member ${row.id} von Mises`, solverValue: row.vonMisesPa, recomputedValue: vm, unit: "Pa", basis: "σ = |N|/A + |Mz|·cy/Iz + |My|·cz/Iy over the stated section, von Mises with torsional shear" });
          const margin = (e.margins || []).find((m) => String(m.check).startsWith(`${caseId}: ${row.id} von Mises`));
          const mat = member.part ? materialOf(member.part) : getMaterial(member.material || "");
          if (margin && mat?.yieldPa) {
            add({ solver, target: e.target, targetName, part: member.part || null, check: `${caseId}: member ${row.id} capacity Fy/FS`, solverValue: Number(margin.capacity), recomputedValue: mat.yieldPa / fs, unit: "Pa", basis: `${mat.id} Fy / ${fs}` });
          }
        }
      }
      if (!any) unsupported.push({ solver, target: e.target, reason: "no member check could be recomputed from the stated sections" });
      continue;
    }
    unsupported.push({ solver, target: e.target, reason: `no independent closed-form recompute for ${solver} yet` });
  }

  const agrees = checks.length ? checks.every((c) => c.agrees) : null;
  const reason = agrees === null
    ? `not recomputed: ${unsupported.length ? [...new Set(unsupported.map((u) => `${u.solver} — ${u.reason}`))].join("; ") : "no solver outputs to recompute"}`
    : agrees
      ? `${checks.length} check(s) recomputed independently and agree within ${RECOMPUTE_TOLERANCE * 100}%${unsupported.length ? `; ${unsupported.length} solver result(s) not recomputed (${[...new Set(unsupported.map((u) => u.solver))].join(", ")})` : ""}`
      : `${checks.filter((c) => !c.agrees).length} of ${checks.length} recomputed check(s) disagree beyond ${RECOMPUTE_TOLERANCE * 100}%`;
  return { agrees, tolerance: RECOMPUTE_TOLERANCE, checks, unsupported, reason, reasons, parts: [...parts] };
}

/**
 * The gate over one build.
 *   planIr            — the plan as written (spec geometry strings), or null
 *   graph             — the compiled graph (built geometry, SI)
 *   env               — solver result envelopes (mass.part outputs are read)
 *   memberMismatches  — memberLengthMismatches(graph) rows (edit.js)
 * Returns { verdict: "mismatch" | "ok", reasons, scaleNotes, geometry,
 *           recomputeAgrees, parts } where geometry is the worst frame
 * member/part disagreement in the frontend passGate shape (or null),
 * scaleNotes are the scale/mass discrepancies, reasons is everything, and
 * parts are the node ids to colour as mismatch. recomputeAgrees is the
 * independent recompute's verdict (recomputeCheck): true/false where a
 * closed form supports it, null only where nothing could be recomputed,
 * with recompute.reason labelling why. A recompute disagreement is a
 * mismatch reason like any other: it outranks a solver PASS.
 */
export function buildGate({ planIr = null, graph = null, env = [], memberMismatches = [] } = {}) {
  const scaleNotes = [];
  const geometryReasons = [];
  const parts = new Set();
  const specById = new Map((planIr?.nodes || []).map((n) => [n.id, n]));
  const massById = new Map();
  for (const e of env || []) {
    if (e.solver?.id === "mass.part" && e.status !== "NOT_COMPUTED" && e.status !== "ERROR") {
      const kg = massKg(e.outputs?.mass);
      if (kg != null) massById.set(e.target, kg);
    }
  }
  const builtNodes = graph?.nodes ? [...graph.nodes.values()] : [];
  for (const node of builtNodes) {
    if (!node.geometry) continue;
    const name = node.name || node.id;
    const spec = specById.get(node.id);
    const specDims = dimsMm(spec?.geometry);
    const builtDims = dimsMm(node.geometry);
    if (Object.keys(specDims).length) {
      for (const note of scaleCheck(specDims, builtDims).notes) {
        scaleNotes.push(`${name}: ${note}`);
        parts.add(node.id);
      }
    }
    const kg = massById.get(node.id);
    if (kg != null) {
      // Against the stated box first (a 1000x build's mass is consistent
      // with its own box and impossible in the box that was asked for),
      // then against the built box (a solver mass no material can have).
      const seen = new Set();
      for (const [label, dims] of [["stated", specDims], ["built", builtDims]]) {
        for (const note of massCheck(kg, bboxMm(dims)).notes) {
          if (seen.has(note)) continue;
          seen.add(note);
          scaleNotes.push(`${name}: ${note} (${label} size)`);
          parts.add(node.id);
        }
      }
    }
  }
  let geometry = null;
  let worst = 0;
  for (const mm of memberMismatches || []) {
    const checkerMm = mm.spanM * 1000;
    const partMm = mm.lengthM * 1000;
    if (!(checkerMm > 0) || !(partMm > 0)) continue;
    geometryReasons.push(`checker modelled member ${mm.member} length as ${fmtMm(checkerMm)} mm, but the part is ${fmtMm(partMm)} mm`);
    if (mm.part) parts.add(mm.part);
    const rel = Math.abs(checkerMm - partMm) / partMm;
    if (rel > worst) { worst = rel; geometry = { checkerMm: Number(checkerMm.toPrecision(6)), partMm: Number(partMm.toPrecision(6)), label: `member ${mm.member} length` }; }
  }
  const recompute = recomputeCheck({ planIr, graph, env });
  for (const id of recompute.parts) parts.add(id);
  const reasons = [...scaleNotes, ...geometryReasons, ...recompute.reasons];
  return {
    verdict: reasons.length ? "mismatch" : "ok",
    reasons,
    scaleNotes,
    geometry,
    recomputeAgrees: recompute.agrees,
    recomputeReason: recompute.reason,
    recompute: { tolerance: recompute.tolerance, checks: recompute.checks, unsupported: recompute.unsupported, reason: recompute.reason },
    parts: [...parts],
  };
}
