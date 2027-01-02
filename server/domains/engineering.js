// server/domains/engineering.js
//
// Engineering lens — CAD + simulation domain (Fusion 360 / SimScale shape).
// Pure-compute macros plus a STATE-backed per-user store for parts,
// assemblies, load cases and FEA simulation jobs.
//
// All handlers return { ok: boolean, result?, error? } and never throw.

import { guardAnonWrites } from "../lib/lens-authz.js";

// GB-1539 (FIX-engineering-003): a negative axial load used to fall
// through the `load > 0` guards and surface as a silently-null factor
// of safety. Negative loads now refuse in the bounds shape. (Positive
// engineering loads are deliberately NOT capped by the form-field
// classes — structural loads are physical quantities, and the
// ticket's own expected text asks only for negative rejection.)
function negativeLoadFailure(field, value) {
  if (value == null) return null;
  const n = Number(value);
  if (Number.isFinite(n) && n < 0) {
    return { ok: false, error: "invalid_input", reason: "bounds_quantity", field, message: `${field} must not be negative (got ${n}).` };
  }
  return null;
}
import { handlerFailure } from "../lib/lens-action-dispatch.js";
import { runFEA } from '../lib/simulation/fea-solver.js';
import { buildBeamCalcReceipt, buildBeamStudy, summarizeBeamStudy } from '../lib/conkay/beam-study.js';
import { parseSafetyFactor, safetyCheck } from '../lib/conkay/nlp-design-intent.js';
import crypto from 'node:crypto';
import { meshToSTL } from '../lib/asset-gen/stl-export.js';
// boltedConnection (AISC allowable-shear) + transformerSizing (ANSI kVA
// ladder) are real, exported functions in engineering-compute.js that no
// registered macro called — genuinely unreachable at the macro layer (see
// docs/lens-specs/engineering-capability-map.md's "Deliberately left
// unsurfaced" section, now closed). Named imports mirror how server.js's
// structuralCheck/electricalCheck combinators already consume this module's
// other named exports (eng.columnBuckling, eng.voltageDrop, …).
import { boltedConnection, transformerSizing, sectionProperties, columnBuckling, steelColumnStrength } from '../lib/compute/engineering-compute.js';
// checkThermalGate is the thermal-stress cross-check adapter (Wave E,
// Cross-System Multi-Physics CAD): given the SAME nodes/members/loads/
// supports model shape this file's own `runFEA` action already accepts
// from a caller, it feeds a temperature-swing (ΔT) load alongside the
// mechanical one through the identical, unmodified runFEA solver — see
// server/lib/asset-gen/thermal-gate.js for the real formula (σ_thermal =
// E·cte·ΔT) and the honest mechanical-vs-combined labeling.
import { beamSheet, lightestShape, SHAPES } from '../lib/compute/beam-sheet.js';
import { checkThermalGate, DEFAULT_DELTA_T_C } from '../lib/asset-gen/thermal-gate.js';
// solveCircuit is a genuine textbook nodal-analysis (KCL) DC circuit
// solver (Cross-System Multi-Physics CAD, electrical leg) — a real
// resistor/source network solve, distinct from this domain's existing
// `voltageDrop`/electrical.js's NEC ampacity+sizing tables, neither of
// which solves a multi-node network. See server/lib/simulation/
// circuit-solver.js for the full method + the honest grounded-voltage-
// source scope limitation (plain nodal analysis, not full MNA).
import { solveCircuit } from '../lib/simulation/circuit-solver.js';
// checkAeroGate is the aero-on-structure cross-check adapter (Cross-System
// Multi-Physics CAD, aero leg) — sibling to checkThermalGate above: given
// the SAME nodes/members/loads/supports model shape, it feeds a
// quadratic free-stream drag load (q=0.5·ρ·v², F=q·Cd·A — the same
// formula already used by physics-compute.js's dragForce/windLoad) per
// member through the identical, unmodified runFEA solver. See
// server/lib/asset-gen/aero-gate.js for the full honest-scope note (a
// deliberate uniform-free-stream approximation — no wake/turbulence/
// member-interference modeled) and the never-blended mechanical-vs-
// combined labeling.
import { checkAeroGate } from '../lib/asset-gen/aero-gate.js';
// checkFsiGate is Wave W1-B's non-Newtonian fluid-structure interaction
// gate — a SIBLING to checkThermalGate/checkAeroGate above (same
// {nodes,members,loads,supports} beam-frame model shape, same unchanged
// runFEA), not an extension of either: it is two-way (the wall's own
// deflection changes the channel gap the flow sees, solved as a Picard
// fixed-point iteration), where thermal/aero are one-way overlays. See
// server/lib/asset-gen/fsi-gate.js for the full honest-scope note (a
// screening-level "local pressure-gradient intensity as wall-load proxy"
// approximation, laminar-only, and four genuinely-reachable honest
// failure states: did_not_converge / coupling_diverged / gap_collapsed /
// non_laminar_regime_unsupported).
import { checkFsiGate } from '../lib/asset-gen/fsi-gate.js';
import { powerLawPipeFlow, carreauPipeFlow, generalisedReynolds, HONEST_BOUNDARY } from '../lib/simulation/non-newtonian-flow.js';
// runMultiPhysicsBundle is the closing leg of Cross-System Multi-Physics
// CAD — a COMPOSITION layer over the three legs above, not a fourth
// physics engine: it lets a caller request thermalStressCheck's and/or
// aeroLoadCheck's checks against ONE beam-frame model in a single call
// (plus, optionally, an entirely independent circuitSolve request), and
// NEVER collapses different physical domains into one fabricated
// "combined" score. See server/lib/asset-gen/multi-physics-bundle.js for
// the full design-decision writeup (why electrical is excluded from the
// structural bundle, and the genuine opt-in simultaneous thermal+aero
// combined-loads solve).
import { runMultiPhysicsBundle } from '../lib/asset-gen/multi-physics-bundle.js';
import { needNums, notComputed } from "../lib/lens-inputs.js";
import {
  convertUnits as detConvertUnits, toleranceStack as detToleranceStack,
  handbookMaterials as detHandbookMaterials, boltTorque as detBoltTorque,
  iso286Fit as detIso286Fit, fmeaScore as detFmeaScore,
  partStep as detPartStep, partDxf as detPartDxf, calcSheet as detCalcSheet,
} from "../lib/engineering/deterministic.js";
import { renderCalcSheetPdf, sheetFromReceipt, calcSheetSheetMismatch } from "../lib/engineering/calc-sheet-pdf.js";
import { verifyAttestation } from "../lib/receipts/attest.js";
import { refuseAnonWrite } from "../lib/lens-authz.js";

// ── Material library (mechanical properties — SI + imperial) ───────────────
// E in MPa, yield/ultimate in MPa, density in kg/m³, CTE in 1e-6/K.
const MATERIAL_LIBRARY = {
  'steel-a36': {
    label: 'ASTM A36 Structural Steel', category: 'metal',
    E: 200000, yield: 250, ultimate: 400, density: 7850, poisson: 0.26,
    cte: 11.7, thermalK: 50, costPerKg: 1.1,
  },
  'steel-a992': {
    label: 'ASTM A992 Steel (50 ksi)', category: 'metal',
    E: 200000, yield: 345, ultimate: 450, density: 7850, poisson: 0.30,
    cte: 11.7, thermalK: 50, costPerKg: 1.2,
  },
  'steel-4140': {
    label: 'AISI 4140 Alloy Steel', category: 'metal',
    E: 205000, yield: 415, ultimate: 655, density: 7850, poisson: 0.29,
    cte: 12.3, thermalK: 42, costPerKg: 2.4,
  },
  'aluminum-6061-t6': {
    label: 'Aluminum 6061-T6', category: 'metal',
    E: 68900, yield: 276, ultimate: 310, density: 2700, poisson: 0.33,
    cte: 23.6, thermalK: 167, costPerKg: 2.8,
  },
  'aluminum-7075-t6': {
    label: 'Aluminum 7075-T6', category: 'metal',
    E: 71700, yield: 503, ultimate: 572, density: 2810, poisson: 0.33,
    cte: 23.4, thermalK: 130, costPerKg: 6.5,
  },
  'titanium-ti6al4v': {
    label: 'Titanium Ti-6Al-4V (Grade 5)', category: 'metal',
    E: 113800, yield: 880, ultimate: 950, density: 4430, poisson: 0.34,
    cte: 8.6, thermalK: 6.7, costPerKg: 35,
  },
  'stainless-304': {
    label: 'Stainless Steel 304', category: 'metal',
    E: 193000, yield: 215, ultimate: 505, density: 8000, poisson: 0.29,
    cte: 17.3, thermalK: 16.2, costPerKg: 4.5,
  },
  'abs-plastic': {
    label: 'ABS Plastic', category: 'polymer',
    E: 2300, yield: 40, ultimate: 44, density: 1050, poisson: 0.35,
    cte: 90, thermalK: 0.17, costPerKg: 2.0,
  },
  'pla-plastic': {
    label: 'PLA (3D-print)', category: 'polymer',
    E: 3500, yield: 50, ultimate: 60, density: 1240, poisson: 0.36,
    cte: 68, thermalK: 0.13, costPerKg: 2.2,
  },
  'hdpe': {
    label: 'HDPE (high-density polyethylene)', category: 'polymer',
    E: 1200, yield: 26, ultimate: 31, density: 955, poisson: 0.41,
    cte: 200, thermalK: 0.40, costPerKg: null,
    status: 'sourced',
    source: 'HDPE grades as read in server/lib/conkay/knowledge (constituent-properties.js, constituents.js): density 941–970 kg/m3 (ASTM D4976 classes; ExxonMobil HMA 016); E 970–1410 MPa, tensile 1200 (INEOS Rigidex HD5218EA, ISO 527-2); yield 23–29.1 MPa (HMA 016; LyondellBasell Alathon H6011); Poisson 0.41 (Sahu 2023, single source); thermal conductivity 0.37–0.431 W/mK; CTE 180–220 um/mK. Nominals are span representatives for screening, not a grade datasheet.',
  },
  'pet': {
    label: 'PET (polyethylene terephthalate)', category: 'polymer',
    E: 2900, yield: 57, ultimate: 65, density: 1370, poisson: 0.40,
    cte: 70, thermalK: 0.24, costPerKg: null,
    status: 'default-cited',
    source: 'Typical published ranges for semi-crystalline PET (handbook aggregate values; no single grade datasheet read): density 1330–1400 kg/m3, E 2800–3100 MPa, yield 55–60 MPa.',
  },
  'recycled-pp': {
    label: 'Recycled PP (impact-grade, post-consumer)', category: 'polymer',
    E: 1100, yield: 20, ultimate: 25, density: 920, poisson: 0.36,
    cte: 104, thermalK: 0.17, costPerKg: null,
    status: 'sourced',
    source: 'Recycled impact-grade PP as read in server/lib/conkay/knowledge/copolymer-candidates.js: density 902–940 kg/m3 (MBA PP 2143; Vinmar VERDANT RRPI1520K / VINPOL RRPI50Y); E 900–1305 MPa, tensile 1100 (MBA PP 2143, ISO 527); yield 19–22.2 MPa; Poisson 0.341–0.370 (Takayama 2025); CTE 104 um/mK and thermal conductivity 0.17 W/mK are a generic PP\'s (Yun 2023), flagged there. Recycled streams vary by lot: measure (ASTM D792, D638).',
  },
  'blend-d-composite': {
    label: 'Recycled-plastic composite (USB Blend D style)', category: 'composite',
    E: 1500, yield: 25, ultimate: 30, density: 1110, poisson: 0.40,
    cte: 150, thermalK: 0.45, costPerKg: null,
    status: 'assumed-bounded',
    source: 'Formulation per server/lib/conkay/knowledge/fixtures/usb-blend-d.txt (HDPE 65–70 %, HDPE/HC co-polymer 10–15 %, basalt fibre 5–8 %, CaCO3 3–5 %, graphene 2–3 %, silica 1–2 %). Density 1110 kg/m3 is computed by rule of mixtures over the sourced constituent densities (knowledge/constituents.js). Stiffness and strength are assumed-bounded screening values near the HDPE matrix span: the knowledge layer does not compute this six-constituent blend\'s stiffness (see demos/blend-d-candidates.js) — results with this material are a screen, never a design value.',
  },
  'cfrp': {
    label: 'Carbon Fiber Reinforced Polymer', category: 'composite',
    E: 70000, yield: 600, ultimate: 600, density: 1600, poisson: 0.28,
    cte: 2.0, thermalK: 7, costPerKg: 40,
  },
  'concrete-30mpa': {
    label: 'Concrete (30 MPa)', category: 'ceramic',
    E: 30000, yield: 30, ultimate: 30, density: 2400, poisson: 0.20,
    cte: 10, thermalK: 1.7, costPerKg: 0.1,
  },
  'douglas-fir': {
    label: 'Douglas Fir (structural lumber)', category: 'wood',
    E: 13100, yield: 50, ultimate: 50, density: 510, poisson: 0.30,
    cte: 4.5, thermalK: 0.12, costPerKg: 0.6,
  },
};

// Caller spellings that name a library entry (the desk's run: 'polyethylene'
// was rejected as unknown). Resolved at both lookup sites.
const MATERIAL_ALIASES = {
  polyethylene: 'hdpe',
  a36: 'steel-a36', 'astm a36': 'steel-a36', 'a36 steel': 'steel-a36',
  'a36 structural steel': 'steel-a36', 'astm a36 structural steel': 'steel-a36',
  'steel a36': 'steel-a36', a992: 'steel-a992', 'astm a992': 'steel-a992',
  '4140': 'steel-4140', 'aisi 4140': 'steel-4140', 'aisi 4140 alloy steel': 'steel-4140',
  '6061': 'aluminum-6061-t6', '6061-t6': 'aluminum-6061-t6', 'aluminum 6061': 'aluminum-6061-t6',
  'aluminum 6061-t6': 'aluminum-6061-t6', '7075': 'aluminum-7075-t6',
  '304': 'stainless-304', 'stainless 304': 'stainless-304', 'stainless steel 304': 'stainless-304',
  concrete: 'concrete-30mpa', 'concrete 30 mpa': 'concrete-30mpa', 'concrete (30 mpa)': 'concrete-30mpa',
  titanium: 'titanium-ti6al4v', abs: 'abs-plastic', pla: 'pla-plastic',
};
/** Caller spellings ("ASTM A36 Structural Steel") resolve to library ids;
 *  unknown names refuse with near matches, never a silent substitution. */
export function resolveMaterialId(raw) {
  const key = String(raw || '').trim().toLowerCase().replace(/[_]+/g, '-').replace(/\s+/g, ' ');
  if (MATERIAL_LIBRARY[key]) return key;
  if (MATERIAL_ALIASES[key]) return MATERIAL_ALIASES[key];
  const spaced = key.replace(/-/g, ' ');
  if (MATERIAL_ALIASES[spaced]) return MATERIAL_ALIASES[spaced];
  const byLabel = Object.entries(MATERIAL_LIBRARY).find(([, m]) => m.label.toLowerCase() === key);
  return byLabel ? byLabel[0] : key;
}
export function unknownMaterialError(raw) {
  const key = String(raw || '').toLowerCase();
  const near = Object.entries(MATERIAL_LIBRARY)
    .filter(([id, m]) => id.split('-').some((t) => t.length > 2 && key.includes(t)) || m.label.toLowerCase().split(/[^a-z0-9]+/).some((t) => t.length > 2 && key.includes(t)))
    .map(([id, m]) => `${id} (${m.label})`).slice(0, 4);
  return `unknown material: ${raw}${near.length ? `. Near matches: ${near.join(', ')}` : `. Use one of: ${Object.keys(MATERIAL_LIBRARY).join(', ')}`}`;
}

// ── Parametric primitives — geometry + section properties ──────────────────
// Returns volume (m³), mass (kg), surface area, and section props where
// applicable. Cross-section moment of inertia for beam-shaped primitives.
function computePrimitive(kind, p, densityKgM3) {
  // No assumed steel density: mass is null unless a material or density is given.
  const d = Number(densityKgM3) > 0 ? Number(densityKgM3) : null;
  const round = (v) => Math.round(v * 1e9) / 1e9;
  let volume = 0, surfaceArea = 0, bbox = [0, 0, 0];
  // Section (area/Ix/Iy) math is delegated to the shared compute primitive
  // (lib/compute/engineering-compute.js#sectionProperties) so it's reusable
  // outside this file (e.g. server/domains/hvac.js's hangerSpanCheck, which
  // needs a real duct wall's hollow-section properties) — same formulas,
  // this is a pure delegation, not a behavior change.
  let section = sectionProperties(kind, p);
  switch (kind) {
    case 'box': {
      const [w, h, l] = [p.width || 0.1, p.height || 0.1, p.length || 0.1];
      volume = w * h * l;
      surfaceArea = 2 * (w * h + h * l + w * l);
      bbox = [w, h, l];
      break;
    }
    case 'cylinder': {
      const [r, len] = [p.radius || 0.05, p.length || 0.2];
      volume = Math.PI * r * r * len;
      surfaceArea = 2 * Math.PI * r * (r + len);
      bbox = [2 * r, 2 * r, len];
      break;
    }
    case 'tube': {
      const ro = p.radius || 0.05;
      const ri = Math.min(p.innerRadius || 0.04, ro - 1e-6);
      const len = p.length || 0.2;
      volume = Math.PI * (ro * ro - ri * ri) * len;
      surfaceArea = 2 * Math.PI * (ro + ri) * len + 2 * Math.PI * (ro * ro - ri * ri);
      bbox = [2 * ro, 2 * ro, len];
      break;
    }
    case 'rect-tube': {
      // Hollow rectangular tube — a rectangular duct's real wall geometry.
      // Outer width/height, wall thickness. Mesh preview (partMesh, below)
      // renders the outer shell only, matching the same simplification the
      // 'tube' case already uses for round ducts.
      const w = p.width || 0.1, h = p.height || 0.1, t = p.wallThickness ?? 0.001, len = p.length || 0.2;
      const wi = Math.max(0, w - 2 * t), hi = Math.max(0, h - 2 * t);
      volume = (w * h - wi * hi) * len;
      surfaceArea = 2 * (w * h + h * len + w * len); // outer-shell surface (matches the mesh's outer-only render)
      bbox = [w, h, len];
      break;
    }
    case 'sphere': {
      const r = p.radius || 0.05;
      volume = (4 / 3) * Math.PI * r ** 3;
      surfaceArea = 4 * Math.PI * r * r;
      bbox = [2 * r, 2 * r, 2 * r];
      break;
    }
    case 'i-beam': {
      // flange width bf, total depth d, flange/web thickness tf/tw, length L
      const bf = p.flangeWidth || 0.1;
      const dh = p.height || 0.2;
      const tf = p.flangeThickness || 0.012;
      const tw = p.webThickness || 0.008;
      const len = p.length || 1.0;
      const area = 2 * bf * tf + (dh - 2 * tf) * tw;
      volume = area * len;
      surfaceArea = (2 * bf + 4 * tf + 2 * (dh - 2 * tf)) * len + 2 * area;
      bbox = [bf, dh, len];
      break;
    }
    default: {
      const [w, h, l] = [p.width || 0.1, p.height || 0.1, p.length || 0.1];
      volume = w * h * l;
      surfaceArea = 2 * (w * h + h * l + w * l);
      bbox = [w, h, l];
    }
  }
  return {
    kind,
    volume: round(volume),
    mass: d === null ? null : round(volume * d),
    ...(d === null ? { missingInputs: ['material or density'] } : {}),
    surfaceArea: round(surfaceArea),
    boundingBox: { x: round(bbox[0]), y: round(bbox[1]), z: round(bbox[2]) },
    section: section
      ? {
          area: round(section.area),
          Ix: round(section.Ix),
          Iy: round(section.Iy),
        }
      : null,
  };
}

// ── STATE-backed per-user store ────────────────────────────────────────────
function engState() {
  const STATE = globalThis._concordSTATE;
  if (!STATE) return null;
  if (!STATE.engineeringLens) STATE.engineeringLens = {};
  const s = STATE.engineeringLens;
  if (!(s.parts instanceof Map)) s.parts = new Map(); // userId -> Array<part>
  if (!(s.assemblies instanceof Map)) s.assemblies = new Map(); // userId -> Array<asm>
  if (!(s.loadCases instanceof Map)) s.loadCases = new Map(); // userId -> Array<lc>
  if (!(s.jobs instanceof Map)) s.jobs = new Map(); // userId -> Array<job>
  if (!(s.models instanceof Map)) s.models = new Map(); // userId -> working FEA model
  if (!(s.workspaces instanceof Map)) s.workspaces = new Map(); // userId -> { [panelKey]: { state, updatedAt } }
  if (!(s.beamStudies instanceof Map)) s.beamStudies = new Map(); // studyKey(userId, workspaceId) -> current ConKay beam study
  if (!(s.workspaceLogs instanceof Map)) s.workspaceLogs = new Map(); // studyKey -> ConKay workspace conversation
  if (!(s.traceRecords instanceof Map)) s.traceRecords = new Map(); // userId -> Array<requirement verification record>
  if (!(s.fmeaRecords instanceof Map)) s.fmeaRecords = new Map(); // userId -> Array<FMEA record>
  return s;
}
function persist() {
  if (typeof globalThis._concordSaveStateDebounced === 'function') {
    try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
  }
}
const egActor = (ctx) => ctx?.actor?.userId || ctx?.userId || 'anon';
const egId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
const egList = (m, k) => { if (!m.has(k)) m.set(k, []); return m.get(k); };
const egClean = (v, max = 120) => String(v == null ? '' : v).trim().slice(0, max);

// Display name for a part kind when the caller did not name it. A box in
// the ConKay workspace is a bracket; an i-beam is a beam. Keep this in step
// with concord-frontend/lib/conkay/model-export.ts#designTypeName.
function designTypeName(kind) {
  const k = String(kind || '').trim().toLowerCase();
  switch (k) {
    case 'i-beam':
    case 'ibeam':
    case 'w-beam':
    case 'wide-flange':
      return 'I-beam';
    case 'beam':
      return 'Beam';
    case 'box':
    case 'bracket':
    case 'angle':
    case 'gusset':
      return 'Bracket';
    case 'cylinder':
    case 'rod':
      return 'Cylinder';
    case 'tube':
    case 'rect-tube':
    case 'pipe':
      return 'Tube';
    case 'sphere':
      return 'Sphere';
    default:
      if (!k) return 'Part';
      return k.charAt(0).toUpperCase() + k.slice(1);
  }
}

function uniquePartName(parts, name, exceptId) {
  const taken = new Set(
    (parts || []).filter((p) => p && p.id !== exceptId && p.name).map((p) => p.name),
  );
  const base = String(name || '').trim() || 'Part';
  if (!taken.has(base)) return base.slice(0, 80);
  const stem = base.replace(/ \d+$/, '').slice(0, 76);
  let n = 2;
  while (taken.has(`${stem} ${n}`)) n += 1;
  return `${stem} ${n}`.slice(0, 80);
}

function egJsonObject(value, max) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  try {
    const json = JSON.stringify(value);
    if (json.length > max) return null;
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/** The part with this id, in whichever user's list holds it. */
function egFindPart(s, id) {
  if (!id || !(s?.parts instanceof Map)) return null;
  for (const [userId, list] of s.parts.entries()) {
    if (!Array.isArray(list)) continue;
    const part = list.find((p) => p && p.id === id);
    if (part) return { userId, part, parts: list };
  }
  return null;
}

function egNotOwner() {
  return { ok: false, status: 403, error: 'forbidden: not the owner of this part' };
}

// Low/moderate/high/overstressed banding for a utilization ratio — same
// thresholds (0.4 / 0.75 / 1.0) the runFEA action's own inline `contour`
// computation uses below, factored out here (read-only, no behavior change
// to runFEA) so the feaScene action (R5/E23 — Godot 3D FEA visualization)
// can reuse the identical banding without duplicating or drifting from it.
function utilizationBand(u) {
  if (u > 1) return 'overstressed';
  if (u > 0.75) return 'high';
  if (u > 0.4) return 'moderate';
  return 'low';
}

// Pure beam-study solves, shared by the signed-in ConKay workspace macros
// (beamStudy / beamSweep, which also record a sim job and the open study)
// and the no-login ConKay demo routes (routes/conkay-demo.js), which only
// compute. Nothing here reads or writes state.
const SWEEP_PARAMS = ['length', 'height', 'flangeWidth', 'flangeThickness', 'webThickness', 'loadN'];
const SWEEP_LABELS = { length: 'L', height: 'D', flangeWidth: 'W', flangeThickness: 't_f', webThickness: 't_w', loadN: 'load' };

export function listBeamMaterials() {
  return Object.entries(MATERIAL_LIBRARY).map(([id, m]) => ({ id, ...m }));
}

/**
 * A number (requiredSafetyFactor / safetyFactor) wins over text
 * (safetyFactorText, read with the conkay_design parser). 1..20 only.
 */
export function beamRequiredSafetyFactor(data = {}) {
  const raw = data.requiredSafetyFactor ?? data.safetyFactor;
  if (raw !== undefined && raw !== null && raw !== '') {
    const v = Number(raw);
    if (Number.isFinite(v) && v >= 1 && v <= 20) return { value: v, source: `requiredSafetyFactor ${v}`, note: null };
    return { value: null, source: null, note: `Ignored required safety factor ${String(raw).slice(0, 20)}: it must be between 1 and 20.` };
  }
  if (typeof data.safetyFactorText === 'string' && data.safetyFactorText.trim()) {
    return parseSafetyFactor(data.safetyFactorText.slice(0, 2000));
  }
  return { value: null, source: null, note: null };
}

/**
 * Material provenance for the beam API: never a silent default. An explicit
 * material is stated (or carried, when the caller says it carried it from a
 * previous study); a carriedMaterial/previousMaterial with no material is
 * used and announced as carried; neither defaults to A992 only as an
 * explicitly announced assumption (materialAssumed + note + warning).
 */
export function beamMaterialChoice(data = {}) {
  const explicit = egClean(data.material || '', 40);
  const carried = egClean(data.carriedMaterial || data.previousMaterial || '', 40);
  if (explicit) {
    const isCarried = data.materialCarried === true;
    return {
      matId: explicit, materialAssumed: false, materialCarried: isCarried,
      materialNote: isCarried
        ? `material carried from the previous study: ${explicit} — not restated in this request`
        : `material stated: ${explicit}`,
    };
  }
  if (carried) {
    return {
      matId: carried, materialAssumed: false, materialCarried: true,
      materialNote: `material carried from the previous study: ${carried} — not stated in this request`,
    };
  }
  return {
    matId: 'steel-a992', materialAssumed: true, materialCarried: false,
    materialNote: 'material not stated; ASTM A992 steel assumed for this study — send material to make it a design input',
  };
}

export function solveBeamStudy(data = {}, { onStage } = {}) {
  const choice = beamMaterialChoice(data);
  const matId = choice.matId;
  const mat = MATERIAL_LIBRARY[resolveMaterialId(matId)];
  if (!mat) return { ok: false, error: unknownMaterialError(matId) };
  const study = buildBeamStudy({ dims: data.dims, material: mat, support: data.support, loadN: data.loadN, segments: data.segments });
  if (!study.ok) return { ok: false, error: study.error, ...(study.code ? { code: study.code } : {}) };
  const t0 = Date.now();
  const fea = runFEA({ ...study.model, onStage });
  const elapsedMs = Date.now() - t0;
  if (!fea.ok) return { ok: false, error: fea.error || 'FEA solve failed' };
  const summary = summarizeBeamStudy(study, fea, mat);
  // Required safety factor (ConKay workspace: "… with a safety factor of 1.5").
  // Same checker as conkay_design (PR #1286): achieved SF = yield / max stress
  // from the hand calc and the FEA, the lower governs, PASS/FAIL with margin.
  const sfReq = beamRequiredSafetyFactor(data);
  if (sfReq.note) summary.warnings = [...(summary.warnings || []), sfReq.note];
  if (choice.materialAssumed || choice.materialCarried) {
    summary.warnings = [...(summary.warnings || []), choice.materialNote];
  }
  summary.safetyCheck = safetyCheck(
    { safetyFactor: sfReq.value ?? undefined, safetyFactorSource: sfReq.source, material: null },
    { applicable: true, maxStressPa: study.handCheck.maxStressMPa * 1e6, allowablePa: mat.yield * 1e6 },
    { ok: true, maxStressPa: summary.maxStressMPa * 1e6 },
  );
  const utilizationByMember = fea.utilization.map((u) => ({ id: u.id, utilization: u.utilization, band: utilizationBand(u.utilization) }));
  return {
    ok: true, matId, mat, study, fea, summary, elapsedMs,
    result: {
      elapsedMs,
      dims: study.dims, support: study.support, loadN: study.loadN, loadNode: study.loadNode,
      material: { id: resolveMaterialId(matId), label: mat.label, E: mat.E, yield: mat.yield },
      materialAssumed: choice.materialAssumed,
      materialCarried: choice.materialCarried,
      materialNote: choice.materialNote,
      // Five-gap 5: provenance in the RS-01 vocabulary — the material
      // properties carry the library entry's own status (the gap-1 entries
      // carry theirs; the older entries are handbook values, default-cited),
      // and everything the solver produced is computed.
      provenance: {
        material: { status: mat.status || "default-cited", ...(mat.source ? { source: mat.source } : {}) },
        results: "computed",
      },
      section: study.section,
      ...summary,
      utilizationByMember,
      analysisReceipt: study.analysisReceipt,
      // GB-1534: the signing-grade v2 receipt — inputs AND outputs inside
      // the signed body (analysisReceipt above is the v1 shape, kept for
      // the FE for one release).
      calcReceipt: buildBeamCalcReceipt(
        { dims: study.dims, support: study.support, loadN: study.loadN, material: mat, segments: study.segments },
        summary,
        { utilizationByMember, job: data },
      ),
    },
  };
}

export function solveBeamSweep(data = {}) {
  const param = egClean(data.param, 40);
  if (!SWEEP_PARAMS.includes(param)) return { ok: false, error: `param must be one of ${SWEEP_PARAMS.join(', ')}` };
  const values = (Array.isArray(data.values) ? data.values : []).map(Number).filter((v) => Number.isFinite(v) && v > 0);
  if (values.length < 2 || values.length > 12) return { ok: false, error: 'values: 2 to 12 positive numbers' };
  const choice = beamMaterialChoice(data);
  const matId = choice.matId;
  const mat = MATERIAL_LIBRARY[resolveMaterialId(matId)];
  if (!mat) return { ok: false, error: unknownMaterialError(matId) };
  const t0 = Date.now();
  const rows = [];
  for (const value of values) {
    const dims = param === 'loadN' ? data.dims : { ...(data.dims || {}), [param]: value };
    const loadN = param === 'loadN' ? value : data.loadN;
    const study = buildBeamStudy({ dims, material: mat, support: data.support, loadN, segments: data.segments });
    if (!study.ok) { rows.push({ value, ok: false, error: study.error, ...(study.code ? { code: study.code } : {}) }); continue; }
    const fea = runFEA(study.model);
    if (!fea.ok) { rows.push({ value, ok: false, error: fea.error || 'FEA solve failed' }); continue; }
    const sum = summarizeBeamStudy(study, fea, mat);
    rows.push({
      value, ok: true,
      maxStressMPa: sum.maxStressMPa, maxDeflectionMm: sum.maxDeflectionMm,
      utilization: sum.utilization, safetyFactor: sum.safetyFactor, pass: sum.pass,
      handCheckAgrees: sum.handCheck.agrees, areaMm2: study.section.areaMm2,
    });
  }
  const elapsedMs = Date.now() - t0;
  const solved = rows.filter((r) => r.ok);
  if (solved.length === 0) return { ok: false, error: rows[0]?.error || 'no value could be solved' };
  // Lightest section that still passes — area is mass per unit length.
  const passing = solved.filter((r) => r.pass);
  const lightestPassing = passing.length
    ? passing.reduce((a, b) => (b.areaMm2 < a.areaMm2 ? b : a)).value
    : null;
  return {
    ok: true, param, elapsedMs, material: { id: resolveMaterialId(matId), label: mat.label },
    materialAssumed: choice.materialAssumed, materialCarried: choice.materialCarried, materialNote: choice.materialNote,
    rows, lightestPassing,
    solvedCount: solved.length, passingCount: passing.length,
  };
}

export default function registerEngineeringActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  // ─── toleranceAnalysis (existing — kept) ─────────────────────────────────
  registerLensAction('engineering', 'toleranceAnalysis', (ctx, artifact, params) => {
    try {
      const parts = artifact?.data?.parts || params?.parts || [];
      if (parts.length === 0) {
        return { ok: true, result: { message: 'Add parts with nominal dimensions and tolerances.' } };
      }
      const r4 = (v) => Math.round(v * 10000) / 10000;
      const analyzed = parts.map((p) => {
        const nominal = parseFloat(p.nominal) || 0;
        const tolerance = parseFloat(p.tolerance) || 0.01;
        return {
          part: p.name, nominal, tolerance,
          min: r4(nominal - tolerance), max: r4(nominal + tolerance),
          toleranceClass: tolerance <= 0.001 ? 'precision' : tolerance <= 0.01 ? 'standard' : 'loose',
        };
      });
      const stackNominal = analyzed.reduce((s, p) => s + p.nominal, 0);
      const stackTolerance = analyzed.reduce((s, p) => s + p.tolerance, 0);
      const rss = Math.sqrt(analyzed.reduce((s, p) => s + p.tolerance ** 2, 0));
      return {
        ok: true,
        result: {
          parts: analyzed,
          stackUp: {
            nominal: r4(stackNominal), worstCaseTolerance: r4(stackTolerance),
            rssTolerance: r4(rss), worstCaseMin: r4(stackNominal - stackTolerance),
            worstCaseMax: r4(stackNominal + stackTolerance),
          },
          method: 'Worst-case + RSS statistical',
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── toleranceChain — directional stack-up visual chain ──────────────────
  // Each link has a direction (+1 / -1) so the chain models a real gap/fit.
  registerLensAction('engineering', 'toleranceChain', (ctx, artifact, params) => {
    try {
      const links = artifact?.data?.links || params?.links || [];
      if (links.length === 0) {
        return { ok: true, result: { message: 'Add chain links: { name, nominal, tolerance, direction }.' } };
      }
      // Normalize away -0 so the component never renders "-0.000", and round.
      const r4 = (v) => (Math.round(v * 10000) / 10000) + 0;
      // Coerce a numeric to a finite value or fall back — non-finite (NaN /
      // Infinity) poisoned input must never reach the computed output.
      const finiteOr = (v, fb) => {
        const n = parseFloat(v);
        return Number.isFinite(n) ? n : fb;
      };
      let cumNominal = 0;
      let cumWorst = 0;
      let sumSq = 0;
      const chain = links.map((l, i) => {
        const dir = finiteOr(l.direction, 1) >= 0 ? 1 : -1;
        const nominal = finiteOr(l.nominal, 0) * dir;
        const tol = Math.abs(finiteOr(l.tolerance, 0.01));
        cumNominal += nominal;
        cumWorst += tol;
        sumSq += tol * tol;
        return {
          index: i,
          name: l.name || `Link ${i + 1}`,
          direction: dir > 0 ? '+' : '-',
          nominal: r4(nominal),
          tolerance: r4(tol),
          cumulativeNominal: r4(cumNominal),
          cumulativeWorstCase: r4(cumWorst),
        };
      });
      const rss = Math.sqrt(sumSq);
      // The "gap" is the closing dimension of the chain.
      const targetGap = parseFloat(params?.targetGap ?? artifact?.data?.targetGap);
      let fitVerdict = null;
      if (Number.isFinite(targetGap)) {
        // The gap needed has to be there at the tightest build, not just possible.
        // Use rounded bounds so the verdict matches the displayed envelope and
        // doesn't flicker on floating-point dust when minGap is exactly 0.
        const minGap = r4(cumNominal - cumWorst);
        fitVerdict = {
          targetGap,
          worstCaseFits: minGap >= targetGap,
          interferenceRisk: minGap < 0,
        };
      }
      return {
        ok: true,
        result: {
          chain,
          closingDimension: {
            nominal: r4(cumNominal),
            worstCaseTolerance: r4(cumWorst),
            rssTolerance: r4(rss),
            worstCaseMin: r4(cumNominal - cumWorst),
            worstCaseMax: r4(cumNominal + cumWorst),
            rssMin: r4(cumNominal - rss),
            rssMax: r4(cumNominal + rss),
          },
          fitVerdict,
          method: 'Directional 1-D tolerance chain (worst-case + RSS)',
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── stressAnalysis (existing — kept) ────────────────────────────────────
  registerLensAction('engineering', 'stressAnalysis', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      // No assumed 250 MPa yield strength or 1 mm² section.
      const { values: _v, missing: _m } = needNums(data, ["forceNewtons>=0", "crossSectionMm2>0", "yieldStrengthMPa>0"]);
      if (_m.length) return notComputed(_m, "Stress check needs forceNewtons, crossSectionMm2 and the material's yieldStrengthMPa.");
      const force = _v.forceNewtons, area = _v.crossSectionMm2, yieldStrength = _v.yieldStrengthMPa;
      const stress = force / area;
      const safetyFactor = stress > 0 ? yieldStrength / stress : Infinity;
      return {
        ok: true,
        result: {
          appliedForce: `${force} N`,
          crossSection: `${area} mm²`,
          appliedStress: `${Math.round(stress * 100) / 100} MPa`,
          yieldStrength: `${yieldStrength} MPa`,
          safetyFactor: Math.round(safetyFactor * 100) / 100,
          status:
            safetyFactor >= 3 ? 'safe'
              : safetyFactor >= 1.5 ? 'acceptable'
              : safetyFactor >= 1 ? 'marginal'
              : 'FAILURE — stress exceeds yield',
          recommendation:
            safetyFactor < 2
              ? 'Increase cross-section or use stronger material'
              : 'Design is within safe limits',
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── unitConvert (existing — kept) ───────────────────────────────────────
  registerLensAction('engineering', 'unitConvert', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const value = parseFloat(data.value) || 0;
      const fromRaw = data.from == null || data.from === '' ? 'mm' : data.from;
      const toRaw = data.to == null || data.to === '' ? 'in' : data.to;
      if (typeof fromRaw !== 'string' || typeof toRaw !== 'string') {
        return { ok: false, error: 'invalid_input', reason: 'type_error' };
      }
      const from = fromRaw.toLowerCase();
      const to = toRaw.toLowerCase();
      const conversions = {
        'mm-in': (v) => v / 25.4, 'in-mm': (v) => v * 25.4,
        'm-ft': (v) => v * 3.28084, 'ft-m': (v) => v / 3.28084,
        'kg-lb': (v) => v * 2.20462, 'lb-kg': (v) => v / 2.20462,
        'n-lbf': (v) => v * 0.22481, 'lbf-n': (v) => v / 0.22481,
        'mpa-psi': (v) => v * 145.038, 'psi-mpa': (v) => v / 145.038,
        'c-f': (v) => (v * 9) / 5 + 32, 'f-c': (v) => ((v - 32) * 5) / 9,
        'nm-ftlb': (v) => v * 0.7376, 'ftlb-nm': (v) => v / 0.7376,
        'l-gal': (v) => v * 0.264172, 'gal-l': (v) => v / 0.264172,
      };
      const key = `${from}-${to}`;
      const converter = conversions[key];
      if (!converter) {
        return {
          ok: false,
          error: 'invalid_input',
          reason: 'unsupported_conversion',
          from,
          to,
        };
      }
      const result = converter(value);
      return {
        ok: true,
        result: {
          input: `${value} ${from}`,
          output: `${Math.round(result * 10000) / 10000} ${to}`,
          conversion: `${from} → ${to}`,
        },
      };
    } catch (e) {
      return handlerFailure(e);
    }
  });

  // ─── materialLibrary — mechanical property database ──────────────────────
  registerLensAction('engineering', 'materialLibrary', (ctx, artifact, params) => {
    try {
      const id = params?.id || artifact?.data?.id;
      if (id) {
        const m = MATERIAL_LIBRARY[id];
        if (!m) return { ok: false, error: `Unknown material: ${id}` };
        return { ok: true, result: { id, ...m } };
      }
      const category = params?.category;
      const materials = Object.entries(MATERIAL_LIBRARY)
        .filter(([, m]) => !category || m.category === category)
        .map(([k, m]) => ({ id: k, ...m }));
      const categories = [...new Set(Object.values(MATERIAL_LIBRARY).map((m) => m.category))];
      return { ok: true, result: { materials, categories, count: materials.length } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── parametricSolid — geometry/section props from parameters ────────────
  registerLensAction('engineering', 'parametricSolid', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const kind = egClean(data.kind || 'box', 24);
      const matId = data.material;
      const mat = matId ? MATERIAL_LIBRARY[matId] : null;
      const density = mat ? mat.density : parseFloat(data.density) || null;
      const geom = computePrimitive(kind, data.params || data, density);
      let structural = null;
      // If a beam-shaped primitive + span + load given, give a quick check.
      if (geom.section && data.span && data.pointLoad) {
        const span = parseFloat(data.span);
        const P = parseFloat(data.pointLoad);
        const E = mat ? mat.E * 1e6 : 200e9; // Pa
        const I = geom.section.Ix; // m^4
        const c = geom.boundingBox.y / 2;
        const maxMoment = (P * span) / 4; // simply supported, center load
        const maxStress = (maxMoment * c) / I / 1e6; // MPa
        const maxDeflection = (P * span ** 3) / (48 * E * I); // m
        const sf = mat ? mat.yield / Math.max(maxStress, 1e-9) : null;
        structural = {
          maxBendingMomentNm: Math.round(maxMoment * 100) / 100,
          maxBendingStressMPa: Math.round(maxStress * 1000) / 1000,
          maxDeflectionMm: Math.round(maxDeflection * 1e6) / 1000,
          safetyFactor: sf == null ? null : Math.round(sf * 100) / 100,
          loadCase: 'Simply supported beam, central point load',
        };
      }
      return {
        ok: true,
        result: {
          ...geom,
          material: mat ? { id: matId, label: mat.label, density: mat.density } : null,
          structural,
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── partMesh — triangle mesh for the 3-D parametric geometry viewer ─────
  // Returns a flat positions array + faces so a Three.js BufferGeometry can be
  // built client-side. Deterministic — same params always yield the same mesh.
  const partMeshHandler = (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const kind = egClean(data.kind || 'box', 24);
      // Sanitize geometry params to FINITE positive numbers — a poisoned
      // dimension (NaN / Infinity) must never reach a Three.js BufferGeometry
      // vertex, where it would corrupt the mesh / crash the renderer.
      const rawP = data.params || data;
      const p = {};
      for (const [k, v] of Object.entries(rawP || {})) {
        const n = parseFloat(v);
        p[k] = Number.isFinite(n) && n > 0 ? n : undefined;
      }
      const positions = []; // flat [x,y,z, x,y,z, ...]
      const indices = []; // triangle vertex indices
      const pushQuad = (a, b, c, d) => {
        const base = positions.length / 3;
        for (const v of [a, b, c, d]) positions.push(v[0], v[1], v[2]);
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      };
      let bbox = [0, 0, 0];
      if (kind === 'cylinder' || kind === 'tube') {
        const ro = p.radius || 0.05;
        const len = p.length || 0.2;
        const seg = 28;
        const h = len / 2;
        for (let i = 0; i < seg; i++) {
          const a0 = (i / seg) * Math.PI * 2;
          const a1 = ((i + 1) / seg) * Math.PI * 2;
          pushQuad(
            [Math.cos(a0) * ro, -h, Math.sin(a0) * ro],
            [Math.cos(a1) * ro, -h, Math.sin(a1) * ro],
            [Math.cos(a1) * ro, h, Math.sin(a1) * ro],
            [Math.cos(a0) * ro, h, Math.sin(a0) * ro],
          );
        }
        bbox = [2 * ro, len, 2 * ro];
      } else if (kind === 'sphere') {
        const r = p.radius || 0.05;
        const seg = 18;
        for (let i = 0; i < seg; i++) {
          for (let j = 0; j < seg; j++) {
            const t0 = (i / seg) * Math.PI;
            const t1 = ((i + 1) / seg) * Math.PI;
            const f0 = (j / seg) * Math.PI * 2;
            const f1 = ((j + 1) / seg) * Math.PI * 2;
            const sp = (t, f) => [
              r * Math.sin(t) * Math.cos(f),
              r * Math.cos(t),
              r * Math.sin(t) * Math.sin(f),
            ];
            pushQuad(sp(t0, f0), sp(t1, f0), sp(t1, f1), sp(t0, f1));
          }
        }
        bbox = [2 * r, 2 * r, 2 * r];
      } else if (kind === 'i-beam') {
        const bf = p.flangeWidth || 0.1;
        const dh = p.height || 0.2;
        const tf = p.flangeThickness || 0.012;
        const tw = p.webThickness || 0.008;
        const len = p.length || 1.0;
        const L = len / 2;
        // Approximate an I-beam as a stretched box for the preview silhouette.
        const aabb = (w, hh, dd) => {
          const x = w / 2, y = hh / 2, z = dd / 2;
          const v = [
            [-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z],
            [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z],
          ];
          pushQuad(v[0], v[1], v[2], v[3]);
          pushQuad(v[5], v[4], v[7], v[6]);
          pushQuad(v[4], v[0], v[3], v[7]);
          pushQuad(v[1], v[5], v[6], v[2]);
          pushQuad(v[3], v[2], v[6], v[7]);
          pushQuad(v[4], v[5], v[1], v[0]);
        };
        // top flange, web, bottom flange, all length-L
        const flange = (yc) => {
          const verts = [
            [-bf / 2, yc - tf / 2, -L], [bf / 2, yc - tf / 2, -L],
            [bf / 2, yc + tf / 2, -L], [-bf / 2, yc + tf / 2, -L],
            [-bf / 2, yc - tf / 2, L], [bf / 2, yc - tf / 2, L],
            [bf / 2, yc + tf / 2, L], [-bf / 2, yc + tf / 2, L],
          ];
          pushQuad(verts[0], verts[1], verts[2], verts[3]);
          pushQuad(verts[5], verts[4], verts[7], verts[6]);
          pushQuad(verts[4], verts[0], verts[3], verts[7]);
          pushQuad(verts[1], verts[5], verts[6], verts[2]);
          pushQuad(verts[3], verts[2], verts[6], verts[7]);
          pushQuad(verts[4], verts[5], verts[1], verts[0]);
        };
        flange(dh / 2 - tf / 2);
        flange(-dh / 2 + tf / 2);
        // web as a thin box
        const wy = (dh - 2 * tf) / 2;
        const webV = [
          [-tw / 2, -wy, -L], [tw / 2, -wy, -L], [tw / 2, wy, -L], [-tw / 2, wy, -L],
          [-tw / 2, -wy, L], [tw / 2, -wy, L], [tw / 2, wy, L], [-tw / 2, wy, L],
        ];
        pushQuad(webV[0], webV[1], webV[2], webV[3]);
        pushQuad(webV[5], webV[4], webV[7], webV[6]);
        pushQuad(webV[4], webV[0], webV[3], webV[7]);
        pushQuad(webV[1], webV[5], webV[6], webV[2]);
        void aabb;
        bbox = [bf, dh, len];
      } else {
        // box (default) — also covers 'rect-tube' (outer-shell mesh only,
        // same simplification the cylinder/tube case above uses: the visual
        // preview renders the outer surface, wall thickness only affects
        // the section/mass math above, not the mesh).
        const w = p.width || 0.1, h = p.height || 0.1, l = p.length || 0.1;
        const x = w / 2, y = h / 2, z = l / 2;
        const v = [
          [-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z],
          [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z],
        ];
        pushQuad(v[0], v[1], v[2], v[3]);
        pushQuad(v[5], v[4], v[7], v[6]);
        pushQuad(v[4], v[0], v[3], v[7]);
        pushQuad(v[1], v[5], v[6], v[2]);
        pushQuad(v[3], v[2], v[6], v[7]);
        pushQuad(v[4], v[5], v[1], v[0]);
        bbox = [w, h, l];
      }
      const round = (v) => Math.round(v * 1e6) / 1e6;
      return {
        ok: true,
        result: {
          kind,
          positions: positions.map(round),
          indices,
          vertexCount: positions.length / 3,
          triangleCount: indices.length / 3,
          boundingBox: { x: round(bbox[0]), y: round(bbox[1]), z: round(bbox[2]) },
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  };
  registerLensAction('engineering', 'partMesh', partMeshHandler);

  // ─── partStl — binary STL of a parametric part for fabrication ──────────
  // Same geometry as partMesh (metres), written in millimetres (the STL
  // convention slicers assume) times an optional scale. Returns the real
  // file bytes (base64) and their SHA-256.
  registerLensAction('engineering', 'partStl', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const scaleRaw = Number(data.scale ?? 1);
      if (!Number.isFinite(scaleRaw) || scaleRaw <= 0 || scaleRaw > 1000) return { ok: false, error: 'scale must be between 0 and 1000' };
      const mesh = partMeshHandler(ctx, artifact, params);
      if (!mesh?.ok) return mesh;
      const k = 1000 * scaleRaw;
      const positions = mesh.result.positions.map((v) => v * k);
      const stl = meshToSTL({ positions, indices: mesh.result.indices }, { header: `Concord ${mesh.result.kind} part (mm)` });
      if (!stl.ok) return { ok: false, error: stl.reason, detail: stl.detail };
      const sha256 = crypto.createHash('sha256').update(stl.buffer).digest('hex');
      const bb = mesh.result.boundingBox;
      return {
        ok: true,
        result: {
          kind: mesh.result.kind,
          filename: `${mesh.result.kind}-part.stl`,
          base64: stl.buffer.toString('base64'),
          byteLength: stl.buffer.length,
          sha256,
          triangleCount: stl.triangleCount,
          units: 'mm',
          boundingBoxMm: { x: +(bb.x * k).toFixed(3), y: +(bb.y * k).toFixed(3), z: +(bb.z * k).toFixed(3) },
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── model-get / model-save — the user's in-progress FEA frame model ─────
  // The Model / Loads tabs used to keep nodes, members, supports and loads
  // only in React state, so a refresh threw the user's model away. The lens
  // now saves it here (per user, persisted with the rest of engineeringLens)
  // and reloads it on open.
  const MODEL_LIMITS = { nodes: 500, members: 1000, loads: 1000, supports: 500 };
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  function cleanModel(raw) {
    const m = raw && typeof raw === 'object' ? raw : {};
    const arr = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
    const DOF = ['x', 'y', 'z', 'rx', 'ry', 'rz'];
    return {
      nodes: arr(m.nodes, MODEL_LIMITS.nodes).map((n) => ({
        id: egClean(n?.id, 40), x: num(n?.x), y: num(n?.y), z: num(n?.z),
      })),
      members: arr(m.members, MODEL_LIMITS.members).map((x) => ({
        id: egClean(x?.id, 40), nodeI: egClean(x?.nodeI, 40), nodeJ: egClean(x?.nodeJ, 40),
        area: num(x?.area), momentI: num(x?.momentI), depthIn: num(x?.depthIn), elasticModulus: num(x?.elasticModulus),
        allowableStress: num(x?.allowableStress), material: egClean(x?.material, 60),
      })),
      loads: arr(m.loads, MODEL_LIMITS.loads).map((l) => {
        const out = { nodeId: egClean(l?.nodeId, 40) };
        for (const k of ['Fx', 'Fy', 'Fz', 'Mx', 'My', 'Mz']) if (l?.[k] != null && l[k] !== '') out[k] = num(l[k]);
        return out;
      }),
      supports: arr(m.supports, MODEL_LIMITS.supports).map((sp) => ({
        nodeId: egClean(sp?.nodeId, 40),
        type: sp?.type === 'pinned' || sp?.type === 'roller' ? sp.type : 'fixed',
        fixedDOF: Array.isArray(sp?.fixedDOF) ? sp.fixedDOF.filter((d) => DOF.includes(d)) : DOF,
      })),
    };
  }

  registerLensAction('engineering', 'model-get', (ctx) => {
    try {
      const s = engState();
      if (!s) return { ok: true, result: { model: null } };
      const saved = s.models.get(egActor(ctx)) || null;
      return { ok: true, result: { model: saved ? saved.model : null, updatedAt: saved?.updatedAt || null } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction('engineering', 'model-save', (ctx, artifact, params) => {
    try {
      const s = engState();
      if (!s) return { ok: false, error: 'state unavailable' };
      const raw = params?.model ?? artifact?.data?.model;
      if (!raw || typeof raw !== 'object') return { ok: false, error: 'model required' };
      const model = cleanModel(raw);
      // Reference integrity at the persistence boundary: a member, load
      // or support pointing at a node that does not exist must never be
      // stored silently — the solver throws on it, and the surface used
      // to settle such references onto the first remaining node, so the
      // stored model quietly became a different structure. Refuse with
      // the dangling reference named; nothing is written.
      const nodeIds = new Set(model.nodes.map((n) => n.id));
      const dangling = [];
      for (const mb of model.members) {
        if (!nodeIds.has(mb.nodeI)) dangling.push(`member ${mb.id} → node ${mb.nodeI}`);
        if (!nodeIds.has(mb.nodeJ)) dangling.push(`member ${mb.id} → node ${mb.nodeJ}`);
      }
      for (const l of model.loads) if (!nodeIds.has(l.nodeId)) dangling.push(`load → node ${l.nodeId}`);
      for (const sp of model.supports) if (!nodeIds.has(sp.nodeId)) dangling.push(`support → node ${sp.nodeId}`);
      if (dangling.length > 0) {
        return { ok: false, error: `model has references to missing nodes: ${dangling.slice(0, 4).join('; ')}${dangling.length > 4 ? ` (+${dangling.length - 4} more)` : ''}` };
      }
      const updatedAt = new Date().toISOString();
      s.models.set(egActor(ctx), { model, updatedAt });
      persist();
      return {
        ok: true,
        result: {
          updatedAt,
          counts: { nodes: model.nodes.length, members: model.members.length, loads: model.loads.length, supports: model.supports.length },
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── workspace-get / workspace-save — Calcs / Multi-physics / Actions ────
  // Those tabs kept their inputs and last results in React state only, so a
  // reload lost the user's work. Each panel now saves one JSON blob per user
  // under a fixed key. Results stored here are the solver's own output from
  // when the user ran it; the panels show the time they were computed.
  const WORKSPACE_KEYS = new Set([
    'calcs.structural', 'calcs.thermal', 'calcs.electrical', 'calcs.hydraulic',
    'physics', 'bench', 'fea.latest', 'calcpad.sheets', 'tolerance', 'bom',
  ]);
  const WORKSPACE_MAX_BYTES = 64 * 1024;

  registerLensAction('engineering', 'workspace-get', (ctx, artifact, params) => {
    try {
      const key = String(params?.key ?? '');
      if (!WORKSPACE_KEYS.has(key)) return { ok: false, error: `unknown workspace key: ${key || '(none)'}` };
      const s = engState();
      if (!s) return { ok: true, result: { state: null, updatedAt: null } };
      const mine = s.workspaces.get(egActor(ctx)) || {};
      const entry = mine[key] || null;
      return { ok: true, result: { state: entry ? entry.state : null, updatedAt: entry?.updatedAt || null } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction('engineering', 'workspace-save', (ctx, artifact, params) => {
    try {
      const key = String(params?.key ?? '');
      if (!WORKSPACE_KEYS.has(key)) return { ok: false, error: `unknown workspace key: ${key || '(none)'}` };
      const raw = params?.state;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'state object required' };
      let json;
      try { json = JSON.stringify(raw); } catch { return { ok: false, error: 'state is not serializable' }; }
      // The saved FEA result is a full solve record (per-node
      // displacements, per-member stresses) and legitimately outgrows
      // the panel-state cap; it gets its own bounded allowance.
      const maxBytes = key === 'fea.latest' ? 512 * 1024 : WORKSPACE_MAX_BYTES;
      if (json.length > maxBytes) return { ok: false, error: `state too large (${json.length} bytes, max ${maxBytes})` };
      const s = engState();
      if (!s) return { ok: false, error: 'state unavailable' };
      const userId = egActor(ctx);
      const mine = s.workspaces.get(userId) || {};
      const updatedAt = new Date().toISOString();
      mine[key] = { state: JSON.parse(json), updatedAt };
      s.workspaces.set(userId, mine);
      persist();
      return { ok: true, result: { key, updatedAt, bytes: json.length } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── saveLoadCase / listLoadCases — load-case definition store ───────────
  registerLensAction('engineering', 'saveLoadCase', (ctx, artifact, params) => {
    try {
      const s = engState();
      if (!s) return { ok: false, error: 'state unavailable' };
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const userId = egActor(ctx);
      const cases = egList(s.loadCases, userId);
      const lc = {
        id: data.id && cases.find((c) => c.id === data.id) ? data.id : egId('lc'),
        name: egClean(data.name || 'Load Case', 80),
        loads: Array.isArray(data.loads) ? data.loads : [],
        supports: Array.isArray(data.supports) ? data.supports : [],
        gravity: !!data.gravity,
        note: egClean(data.note || '', 240),
        updatedAt: new Date().toISOString(),
      };
      const idx = cases.findIndex((c) => c.id === lc.id);
      if (idx >= 0) cases[idx] = { ...cases[idx], ...lc };
      else cases.push({ ...lc, createdAt: lc.updatedAt });
      persist();
      return { ok: true, result: { loadCase: lc, count: cases.length } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction('engineering', 'listLoadCases', (ctx) => {
    try {
      const s = engState();
      if (!s) return { ok: true, result: { loadCases: [] } };
      const cases = egList(s.loadCases, egActor(ctx));
      return { ok: true, result: { loadCases: cases, count: cases.length } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction('engineering', 'deleteLoadCase', (ctx, artifact, params) => {
    try {
      const s = engState();
      if (!s) return { ok: false, error: 'state unavailable' };
      const id = params?.id || artifact?.data?.id;
      const cases = egList(s.loadCases, egActor(ctx));
      const next = cases.filter((c) => c.id !== id);
      if (!id || next.length === cases.length) return { ok: false, error: "not_found" };
      s.loadCases.set(egActor(ctx), next);
      persist();
      return { ok: true, result: { deleted: 1, count: next.length } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── meshGenerate — beam-frame discretisation ────────────────────────────
  // Subdivides each member into N sub-elements so a deflection curve can be
  // plotted. Returns the refined node/element list ready to feed runFEA.
  registerLensAction('engineering', 'meshGenerate', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const model = data.model || data;
      const nodes = Array.isArray(model.nodes) ? model.nodes : [];
      const members = Array.isArray(model.members) ? model.members : [];
      if (nodes.length === 0 || members.length === 0) {
        return { ok: false, error: 'model must have nodes and members' };
      }
      const divisions = Math.max(1, Math.min(parseInt(params?.divisions ?? data.divisions) || 4, 20));
      const meshNodes = nodes.map((n) => ({ id: String(n.id), x: n.x, y: n.y, z: n.z || 0 }));
      const meshMembers = [];
      const byId = new Map(meshNodes.map((n) => [n.id, n]));
      let mi = 0;
      for (const m of members) {
        const ni = byId.get(String(m.nodeI));
        const nj = byId.get(String(m.nodeJ));
        if (!ni || !nj) continue;
        if (divisions === 1) {
          meshMembers.push({ ...m, id: `${m.id}` });
          continue;
        }
        let prev = ni.id;
        for (let k = 1; k <= divisions; k++) {
          const t = k / divisions;
          let nodeId;
          if (k === divisions) {
            nodeId = nj.id;
          } else {
            nodeId = `${m.id}_s${k}`;
            meshNodes.push({
              id: nodeId,
              x: ni.x + (nj.x - ni.x) * t,
              y: ni.y + (nj.y - ni.y) * t,
              z: (ni.z || 0) + ((nj.z || 0) - (ni.z || 0)) * t,
            });
          }
          meshMembers.push({
            id: `${m.id}_e${k}`,
            parent: m.id,
            nodeI: prev,
            nodeJ: nodeId,
            area: m.area,
            momentI: m.momentI,
            depthIn: m.depthIn,
            elasticModulus: m.elasticModulus,
            allowableStress: m.allowableStress,
            material: m.material,
          });
          mi++;
          prev = nodeId;
        }
      }
      const totalLen = members.reduce((s, m) => {
        const ni = byId.get(String(m.nodeI));
        const nj = byId.get(String(m.nodeJ));
        if (!ni || !nj) return s;
        return s + Math.hypot(nj.x - ni.x, nj.y - ni.y, (nj.z || 0) - (ni.z || 0));
      }, 0);
      return {
        ok: true,
        result: {
          mesh: { nodes: meshNodes, members: meshMembers },
          stats: {
            divisions,
            originalNodes: nodes.length,
            originalMembers: members.length,
            meshNodes: meshNodes.length,
            meshElements: meshMembers.length || mi,
            avgElementLength:
              meshMembers.length > 0
                ? Math.round((totalLen / meshMembers.length) * 1000) / 1000
                : 0,
          },
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── runFEA — full mesh+solve, persists a sim job ────────────────────────
  registerLensAction('engineering', 'runFEA', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const model = data.model || data;
      const nodes = Array.isArray(model.nodes) ? model.nodes : [];
      const members = Array.isArray(model.members) ? model.members : [];
      if (nodes.length === 0 || members.length === 0) {
        return { ok: false, error: 'model must have at least one node and one member' };
      }
      // Optional gravity body-load — distribute member self-weight to nodes.
      const loads = Array.isArray(model.loads) ? [...model.loads] : [];
      const supports = Array.isArray(model.supports) ? model.supports : [];
      const t0 = Date.now();
      // Honest ConKay HUD beats (K1): forward the real solve phases
      // (assemble → solve → postprocess) to the caller's macro:stage stream
      // when this ran via /api/lens/run with a run id. No-op otherwise.
      const fea = runFEA({ nodes, members, loads, supports, onStage: ctx?.emitMacroStage });
      const elapsedMs = Date.now() - t0;
      if (!fea.ok) return { ok: false, error: fea.error || 'FEA solve failed' };

      // Colour-mapped contour bands for the result overlay.
      const maxUtil = fea.summary.maxUtilization || 1e-9;
      const contour = (fea.utilization || []).map((u) => {
        const ratio = u.utilization / Math.max(maxUtil, 1e-9);
        const band =
          u.utilization > 1 ? 'overstressed'
            : u.utilization > 0.75 ? 'high'
            : u.utilization > 0.4 ? 'moderate'
            : 'low';
        return { id: u.id, utilization: u.utilization, ratio, band, pass: u.pass };
      });

      // Persist as a sim job for history.
      const s = engState();
      let jobId = null;
      if (s) {
        const jobs = egList(s.jobs, egActor(ctx));
        jobId = egId('sim');
        jobs.unshift({
          id: jobId,
          name: egClean(data.name || 'FEA run', 80),
          type: 'fea-frame',
          status: 'completed',
          elapsedMs,
          summary: fea.summary,
          createdAt: new Date().toISOString(),
        });
        if (jobs.length > 50) jobs.length = 50;
        persist();
      }
      return {
        ok: true,
        result: {
          jobId,
          elapsedMs,
          displacements: fea.displacements,
          memberForces: fea.memberForces,
          stresses: fea.stresses,
          utilization: fea.utilization,
          reactions: fea.reactions,
          contour,
          summary: fea.summary,
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── beamStudy — the ConKay workspace's parametric I-beam study ─────────
  // dims (mm) + material + support + one point load → real section
  // properties, a real beam-frame solve through the same runFEA solver, and
  // the textbook result for the same case (lib/conkay/beam-study.js). The run
  // is recorded in the sim-job history like runFEA, and kept as the user's
  // current study so the workspace reopens on it.
  // One current study per (user, ConKay workspace). The key always starts
  // with the session's user id, so a workspace id from the client can only
  // ever address that user's own studies.
  const beamStudyKey = (ctx, params) => {
    const ws = egClean(params?.workspaceId, 80);
    return ws ? `${egActor(ctx)}::${ws}` : egActor(ctx);
  };

  registerLensAction('engineering', 'beamStudy', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const solved = solveBeamStudy(data, { onStage: ctx?.emitMacroStage });
      if (!solved.ok) return { ok: false, error: solved.error, ...(solved.code ? { code: solved.code } : {}) };
      const { matId, study, fea, summary, elapsedMs, result } = solved;
      const name = egClean(data.name || 'I-beam study', 80);
      const updatedAt = new Date().toISOString();
      const s = engState();
      let jobId = null;
      let keptDtuId = null;
      if (s) {
        const userId = egActor(ctx);
        const jobs = egList(s.jobs, userId);
        jobId = egId('sim');
        jobs.unshift({ id: jobId, name, type: 'fea-beam-study', status: 'completed', elapsedMs, summary: fea.summary, createdAt: updatedAt });
        if (jobs.length > 50) jobs.length = 50;
        // Kept-state attaches to the STUDY, not the solve (ConKay F12a): the
        // solver is deterministic, so a re-solve with identical inputs IS
        // the solve the kept DTU records — carry its id over. Any input
        // change starts unkept, as before.
        const prev = s.beamStudies.get(beamStudyKey(ctx, data));
        const requiredSf = summary.safetyCheck?.stated ? summary.safetyCheck.requiredSafetyFactor : null;
        if (prev?.dtuId
          && prev.material === matId && prev.support === study.support && prev.loadN === study.loadN
          && (prev.requiredSafetyFactor ?? null) === requiredSf
          && prev.dims && Object.keys(study.dims).every((k) => prev.dims[k] === study.dims[k])) {
          keptDtuId = prev.dtuId;
        }
        s.beamStudies.set(beamStudyKey(ctx, data), {
          workspaceId: egClean(data.workspaceId, 80) || null, name, dims: study.dims, material: matId, support: study.support, loadN: study.loadN,
          requiredSafetyFactor: requiredSf,
          jobId, elapsedMs, summary, section: study.section, loadNode: study.loadNode,
          utilizationByMember: result.utilizationByMember, analysisReceipt: study.analysisReceipt, dtuId: keptDtuId, updatedAt,
        });
        persist();
      }
      return { ok: true, result: { jobId, name, updatedAt, ...result, dtuId: keptDtuId } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  /**
   * engineering.padCheck: works a whole beam sheet in one call, for a person or
   * an agent. Units are mm, kN and kN/m. Leave out what is not stated; a half
   * stated group is refused by name, never guessed.
   *   input: { shape, height, flangeWidth, flangeThickness, webThickness, spanMm, support, material, pointKn, spreadKnM, braceMm, axialKn, K, deflectionRatio, requiredSf, boltDiaIn, boltCount, boltGrade, boltPlanes, boltKn }
   * shape is an id from padShapes, or "custom" with the four sizes. support is
   * simply-supported, fixed or cantilever.
   */
  registerLensAction('engineering', 'padCheck', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const started = Date.now();
      const sheet = beamSheet(data, MATERIAL_LIBRARY);
      const s = engState();
      if (sheet.ok && s && egActor(ctx) !== 'anon') {
        const { verdict, governing, checks } = sheet.result;
        const jobs = egList(s.jobs, egActor(ctx));
        jobs.unshift({ id: egId('sim'), name: egClean(data.name, 80) || 'Beam check', type: 'calc-pad', status: 'completed', elapsedMs: Date.now() - started, summary: { verdict, governing, maxUtilization: checks.find((c) => c.id === governing).eta, maxDisplacement: sheet.result.loads.deflection / 25.4, allPass: verdict === 'PASS', memberCount: 1 }, createdAt: new Date().toISOString() });
        if (jobs.length > 50) jobs.length = 50;
        persist();
      }
      return sheet;
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  registerLensAction('engineering', 'padShapes', () => ({ ok: true, result: { shapes: SHAPES, source: 'AISC Manual nominal dimensions' } }));
  /**
   * engineering.padLightest: the lightest table section that passes the same sheet.
   *   input: { spanMm, support, material, pointKn, spreadKnM, braceMm, axialKn, K, deflectionRatio, requiredSf }
   */
  registerLensAction('engineering', 'padLightest', (_ctx, artifact, params) => {
    try {
      return lightestShape({ ...(artifact?.data || {}), ...(params || {}) }, MATERIAL_LIBRARY);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction('engineering', 'beamStudy-get', (ctx, artifact, params) => {
    try {
      const s = engState();
      const saved = s ? s.beamStudies.get(beamStudyKey(ctx, params)) || null : null;
      if (!saved) return { ok: true, result: { study: null } };
      const mat = MATERIAL_LIBRARY[saved.material];
      return { ok: true, result: { study: { ...saved, materialInfo: mat ? { id: saved.material, label: mat.label, E: mat.E, yield: mat.yield } : null } } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // Parameter sweep: solve the same study at several values of one input
  // (a dimension, or the load) and return each solve's numbers side by side.
  // Read-only for the current study — it records one sim job for the sweep
  // and never replaces what the workspace has open.
  registerLensAction('engineering', 'beamSweep', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const sweep = solveBeamSweep(data);
      if (!sweep.ok) return { ok: false, error: sweep.error, ...(sweep.code ? { code: sweep.code } : {}) };
      let jobId = null;
      const s = engState();
      if (s) {
        const jobs = egList(s.jobs, egActor(ctx));
        jobId = egId('sim');
        jobs.unshift({ id: jobId, name: `Sweep ${SWEEP_LABELS[sweep.param]}`, type: 'fea-beam-sweep', status: 'completed', elapsedMs: sweep.elapsedMs, summary: { runs: sweep.rows.length, solved: sweep.solvedCount, passing: sweep.passingCount }, createdAt: new Date().toISOString() });
        if (jobs.length > 50) jobs.length = 50;
        persist();
      }
      return { ok: true, result: { jobId, param: sweep.param, elapsedMs: sweep.elapsedMs, material: sweep.material, materialAssumed: sweep.materialAssumed, materialCarried: sweep.materialCarried, materialNote: sweep.materialNote, rows: sweep.rows, lightestPassing: sweep.lightestPassing } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ConKay workspace conversation, kept per (user, workspace) beside the
  // study so it follows the user across devices. Append-only from the
  // client; capped so one workspace cannot grow without bound.
  const LOG_MAX = 120;
  const cleanLogEntry = (m) => {
    if (!m || typeof m !== 'object') return null;
    const role = m.role === 'user' ? 'user' : m.role === 'assistant' ? 'assistant' : null;
    const id = egClean(m.id, 64);
    const text = String(m.text ?? '').slice(0, 8000);
    if (!role || !id) return null;
    const entry = { id, role, text, at: egClean(m.at, 40) || new Date().toISOString() };
    if (m.error === true) entry.error = true;
    for (const k of ['chips', 'tools', 'sweep']) {
      if (m[k] === undefined || m[k] === null) continue;
      try {
        const json = JSON.stringify(m[k]);
        if (json.length <= 20000) entry[k] = JSON.parse(json);
      } catch { /* unserialisable extras are dropped, the text is kept */ }
    }
    return entry;
  };

  registerLensAction('engineering', 'workspaceLog-get', (ctx, artifact, params) => {
    try {
      const s = engState();
      const log = s ? s.workspaceLogs.get(beamStudyKey(ctx, params)) || [] : [];
      return { ok: true, result: { messages: log } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction('engineering', 'workspaceLog-append', (ctx, artifact, params) => {
    try {
      const s = engState();
      if (!s) return { ok: false, error: 'state unavailable' };
      const incoming = (Array.isArray(params?.messages) ? params.messages : []).slice(0, 20).map(cleanLogEntry).filter(Boolean);
      if (incoming.length === 0) return { ok: false, error: 'messages required' };
      const key = beamStudyKey(ctx, params);
      const log = s.workspaceLogs.get(key) || [];
      const seen = new Set(log.map((m) => m.id));
      for (const m of incoming) if (!seen.has(m.id)) { log.push(m); seen.add(m.id); }
      if (log.length > LOG_MAX) log.splice(0, log.length - LOG_MAX);
      s.workspaceLogs.set(key, log);
      persist();
      return { ok: true, result: { count: log.length } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction('engineering', 'workspaceLog-clear', (ctx, artifact, params) => {
    try {
      const s = engState();
      if (!s) return { ok: false, error: 'state unavailable' };
      const had = (s.workspaceLogs.get(beamStudyKey(ctx, params)) || []).length;
      s.workspaceLogs.delete(beamStudyKey(ctx, params));
      persist();
      return { ok: true, result: { cleared: had } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // Record that the current study was kept as a DTU. The caller has already
  // created the DTU and read it back; the id is only attached to the study
  // whose sim job produced it, so a stale page cannot cite a newer run.
  registerLensAction('engineering', 'beamStudy-keep', (ctx, artifact, params) => {
    try {
      const s = engState();
      if (!s) return { ok: false, error: 'state unavailable' };
      const saved = s.beamStudies.get(beamStudyKey(ctx, params));
      if (!saved) return { ok: false, error: 'no study to keep — run one first' };
      const jobId = egClean(params?.jobId, 80);
      if (!jobId || jobId !== saved.jobId) return { ok: false, error: 'that run is no longer the current study' };
      const dtuId = egClean(params?.dtuId, 80);
      if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(dtuId)) return { ok: false, error: 'dtuId required' };
      saved.dtuId = dtuId;
      persist();
      return { ok: true, result: { jobId, dtuId } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── thermalStressCheck — ΔT-driven thermal stress, combined with the
  // existing mechanical FEA (Wave E, Cross-System Multi-Physics CAD) ───────
  // Sibling to `runFEA` above: accepts the identical nodes/members/loads/
  // supports model shape, plus a temperature swing (`deltaT`, °C) and a
  // MATERIAL_LIBRARY key (`material`). Returns BOTH the closed-form
  // fully-restrained thermal stress per member (a real textbook formula,
  // hand-verifiable, no solver call) and the REAL combined-vs-mechanical-
  // only utilization from two actual runFEA solves — never blended into a
  // single fabricated number. See server/lib/asset-gen/thermal-gate.js for
  // the full honesty/scope caveats (a statically-determinate free-ended
  // model can genuinely carry less thermal stress than the fully-restrained
  // bound — `combinedUtilization` is a conservative worst-case screening
  // check, not a certified indeterminate thermal-FE answer).
  registerLensAction('engineering', 'thermalStressCheck', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const model = data.model || data;
      const nodes = Array.isArray(model.nodes) ? model.nodes : [];
      const members = Array.isArray(model.members) ? model.members : [];
      if (nodes.length === 0 || members.length === 0) {
        return { ok: false, error: 'model must have at least one node and one member' };
      }
      const loads = Array.isArray(model.loads) ? model.loads : [];
      const supports = Array.isArray(model.supports) ? model.supports : [];
      const rawDeltaT = params?.deltaT ?? data.deltaT;
      const deltaT = rawDeltaT === undefined || rawDeltaT === null || rawDeltaT === ''
        ? DEFAULT_DELTA_T_C
        : Number(rawDeltaT);
      const material = params?.material ?? data.material ?? 'steel-a36';

      const check = checkThermalGate({ nodes, members, loads, supports }, { deltaT, material });
      // checkThermalGate never fabricates a pass: a hard precondition
      // failure (bad model, unknown material, non-finite ΔT, missing
      // supports, or a solver error) always carries `reason` and no
      // numeric utilization — surface that as an honest macro error
      // rather than wrapping it as a successful `result`.
      if (check.reason) {
        return { ok: false, error: check.reason, ...(check.error ? { detail: check.error } : {}) };
      }
      return { ok: true, result: check };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── circuitSolve — DC nodal-analysis circuit solver (Wave E, Cross-
  // System Multi-Physics CAD, electrical leg) ──────────────────────────────
  // Sibling to `thermalStressCheck` above: a genuine textbook KCL nodal
  // solve (see server/lib/simulation/circuit-solver.js for the full method)
  // over a caller-supplied resistor/voltage-source/current-source network.
  // Never fabricates a result — a singular matrix (floating sub-network,
  // no ground reference), a disconnected node, an unsupported floating
  // voltage source, or any malformed input surfaces as an honest
  // `ok:false, error` with a real reason, not a numeric guess.
  registerLensAction('engineering', 'circuitSolve', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const model = data.model || data;
      const nodes = Array.isArray(model.nodes) ? model.nodes : [];
      const elements = Array.isArray(model.elements) ? model.elements : [];
      const groundNodeId = params?.groundNodeId ?? data.groundNodeId ?? model.groundNodeId;

      const solved = solveCircuit({ nodes, elements, groundNodeId });
      if (!solved.ok) {
        return { ok: false, error: solved.reason, ...(solved.nodeId ? { nodeId: solved.nodeId } : {}) };
      }
      return { ok: true, result: solved };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── aeroLoadCheck — quadratic free-stream drag load, combined with the
  // existing mechanical FEA (Cross-System Multi-Physics CAD, aero leg) ─────
  // Sibling to `thermalStressCheck` above: accepts the identical
  // nodes/members/loads/supports model shape, plus a flow velocity
  // (`velocity`, m/s) and direction (`direction`, a radian angle or
  // {x,y,z} vector). Returns BOTH the dynamic pressure + per-member drag
  // force (real formula, hand-verifiable, no solver call) and the REAL
  // combined-vs-mechanical-only utilization from two actual runFEA
  // solves — never blended into a single fabricated number. See
  // server/lib/asset-gen/aero-gate.js for the full honesty/scope caveats
  // (a deliberate uniform-free-stream approximation with no wake,
  // turbulence, or member-to-member interference — a screening check,
  // not a certified CFD result).
  registerLensAction('engineering', 'aeroLoadCheck', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const model = data.model || data;
      const nodes = Array.isArray(model.nodes) ? model.nodes : [];
      const members = Array.isArray(model.members) ? model.members : [];
      if (nodes.length === 0 || members.length === 0) {
        return { ok: false, error: 'model must have at least one node and one member' };
      }
      const loads = Array.isArray(model.loads) ? model.loads : [];
      const supports = Array.isArray(model.supports) ? model.supports : [];
      const velocity = params?.velocity ?? data.velocity;
      const direction = params?.direction ?? data.direction;
      const airDensity = params?.airDensity ?? data.airDensity;
      const defaultCd = params?.defaultCd ?? data.defaultCd;
      const defaultArea = params?.defaultArea ?? data.defaultArea;

      const check = checkAeroGate(
        { nodes, members, loads, supports },
        {
          velocity: velocity === undefined || velocity === null || velocity === '' ? undefined : Number(velocity),
          ...(direction !== undefined && direction !== null ? { direction } : {}),
          ...(airDensity !== undefined && airDensity !== null && airDensity !== '' ? { airDensity: Number(airDensity) } : {}),
          ...(defaultCd !== undefined && defaultCd !== null && defaultCd !== '' ? { defaultCd: Number(defaultCd) } : {}),
          ...(defaultArea !== undefined && defaultArea !== null && defaultArea !== '' ? { defaultArea: Number(defaultArea) } : {}),
        }
      );
      // checkAeroGate never fabricates a pass: a hard precondition
      // failure (bad model, invalid velocity/direction/air density,
      // missing supports, missing per-member aero geometry, or a solver
      // error) always carries `reason` and no numeric utilization —
      // surface that as an honest macro error rather than wrapping it as
      // a successful `result`.
      if (check.reason) {
        return { ok: false, error: check.reason, ...(check.error ? { detail: check.error } : {}), ...(check.memberIds ? { memberIds: check.memberIds } : {}) };
      }
      return { ok: true, result: check };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── fsiCheck — non-Newtonian fluid-structure interaction gate (Wave
  // W1-B) ───────────────────────────────────────────────────────────────
  // A wall beam model (the SAME nodes/members/loads/supports shape this
  // file's own runFEA/thermalStressCheck/aeroLoadCheck accept — but,
  // unlike those, every member MUST lie along global X; see
  // fsi-gate.js's orientation-guard hazard note) plus a driving pressure
  // drop and a non-Newtonian fluid description. Iterates a real Picard
  // fixed-point coupling (flow on the current gap → wall load → real
  // runFEA deflection → gap update) rather than a one-shot overlay.
  // NEVER fabricates a pass: `did_not_converge`, `coupling_diverged`,
  // `gap_collapsed`, and `non_laminar_regime_unsupported` are all real,
  // reachable outcomes surfaced as honest macro errors, never silently
  // downgraded to a fabricated success.
  registerLensAction('engineering', 'fsiCheck', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const model = data.model || data;
      const nodes = Array.isArray(model.nodes) ? model.nodes : [];
      const members = Array.isArray(model.members) ? model.members : [];
      if (nodes.length === 0 || members.length === 0) {
        return { ok: false, error: 'model must have at least one node and one member' };
      }
      const loads = Array.isArray(model.loads) ? model.loads : [];
      const supports = Array.isArray(model.supports) ? model.supports : [];

      const num = (v) => (v === undefined || v === null || v === '' ? undefined : Number(v));
      const fluidModel = params?.fluidModel ?? data.fluidModel ?? 'powerLaw';
      const check = checkFsiGate(
        { nodes, members, loads, supports },
        {
          fluidModel,
          K: num(params?.K ?? data.K),
          n: num(params?.n ?? data.n),
          mu0: num(params?.mu0 ?? data.mu0),
          muInf: num(params?.muInf ?? data.muInf),
          lambda: num(params?.lambda ?? data.lambda),
          deltaP: num(params?.deltaP ?? data.deltaP),
          density: num(params?.density ?? data.density),
          nominalGap: Array.isArray(params?.nominalGap ?? data.nominalGap)
            ? (params?.nominalGap ?? data.nominalGap)
            : num(params?.nominalGap ?? data.nominalGap),
          channelWidth: num(params?.channelWidth ?? data.channelWidth),
          relaxation: num(params?.relaxation ?? data.relaxation),
          maxIters: num(params?.maxIters ?? data.maxIters),
          gapTolerance: num(params?.gapTolerance ?? data.gapTolerance),
        }
      );
      // checkFsiGate never fabricates a pass: any hard precondition
      // failure (bad model, unsupported member orientation, invalid
      // fluid/pressure/density input, non-laminar regime) or coupling
      // failure (did_not_converge / coupling_diverged / gap_collapsed)
      // always carries `reason` and no numeric utilization — surface
      // that as an honest macro error rather than wrapping it as a
      // successful `result`.
      if (check.reason) {
        return {
          ok: false,
          error: check.reason,
          ...(check.memberIds ? { memberIds: check.memberIds } : {}),
          ...(check.residualHistory ? { residualHistory: check.residualHistory } : {}),
          ...(check.Re !== undefined ? { Re: check.Re, regime: check.regime } : {}),
        };
      }
      return { ok: true, result: check };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── nonNewtonianFlow — standalone non-Newtonian pipe-flow primitive
  // (Wave W1-B) ───────────────────────────────────────────────────────────
  // The FLUID side of fsiCheck above, exposed on its own: a real
  // power-law (Rabinowitsch-Mooney closed form) or Carreau (bisection +
  // adaptive-quadrature numeric) laminar pipe-flow computation, plus the
  // generalized (Metzner-Reed) Reynolds number classification. Useful
  // for a caller who wants the flow-only number without a structural
  // model at all. See server/lib/simulation/non-newtonian-flow.js.
  registerLensAction('engineering', 'nonNewtonianFlow', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const fluidModel = params?.fluidModel ?? data.fluidModel ?? 'powerLaw';
      const num = (v) => (v === undefined || v === null || v === '' ? undefined : Number(v));
      const diameter = num(params?.diameter ?? data.diameter);
      const lengthM = num(params?.lengthM ?? data.lengthM);
      const pressureDropPa = num(params?.pressureDropPa ?? data.pressureDropPa);
      const n = num(params?.n ?? data.n);
      const density = num(params?.density ?? data.density);

      if (![diameter, lengthM, pressureDropPa, n].every((v) => Number.isFinite(v)) || diameter <= 0 || lengthM <= 0 || n <= 0) {
        return { ok: false, error: 'bad_flow_input' };
      }

      let flowRate;
      if (fluidModel === 'carreau') {
        const mu0 = num(params?.mu0 ?? data.mu0);
        const muInf = num(params?.muInf ?? data.muInf);
        const lambda = num(params?.lambda ?? data.lambda);
        if (![mu0, muInf, lambda].every((v) => Number.isFinite(v)) || mu0 <= 0 || muInf < 0 || lambda < 0) {
          return { ok: false, error: 'bad_fluid_params' };
        }
        flowRate = carreauPipeFlow({ mu0, muInf, lambda, n, diameter, lengthM, pressureDropPa });
      } else if (fluidModel === 'powerLaw') {
        const K = num(params?.K ?? data.K);
        if (!Number.isFinite(K) || K <= 0) return { ok: false, error: 'bad_fluid_params' };
        flowRate = powerLawPipeFlow({ K, n, diameter, lengthM, pressureDropPa });
      } else {
        return { ok: false, error: 'unsupported_fluid_model', fluidModel };
      }

      const meanVelocity = flowRate / (Math.PI * (diameter / 2) * (diameter / 2));
      let reynolds = null;
      if (Number.isFinite(density) && density > 0) {
        const K = params?.K ?? data.K ?? params?.mu0 ?? data.mu0; // reference viscosity index for the screening Re check
        const re = generalisedReynolds({ K: Number(K), n, density, velocity: meanVelocity, diameter });
        reynolds = { value: re.value, regime: re.regime };
      }

      return { ok: true, result: { flowRate, meanVelocity, reynolds, honestBoundary: HONEST_BOUNDARY } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── multiPhysicsCheck — unified multi-physics bundle over ONE beam-frame
  // model (Cross-System Multi-Physics CAD, closing leg) ────────────────────
  // Thin wrapper around runMultiPhysicsBundle, following the exact same
  // registration pattern as thermalStressCheck/aeroLoadCheck/circuitSolve
  // above. `params.legs` requests any of { thermal, aero } — each `true`
  // (module defaults) or an options object (deltaT/material for thermal;
  // velocity/direction/airDensity/defaultCd/defaultArea for aero) — against
  // the SAME model this file's own runFEA/thermalStressCheck/aeroLoadCheck
  // already accept. `params.electrical` is an entirely SEPARATE, optional
  // circuit-network request (its own {nodes,elements,groundNodeId} model) —
  // see multi-physics-bundle.js for why it is never folded into the
  // structural `allPass` or any structural utilization number: a circuit
  // solve and a beam-frame stress check are not commensurable (different
  // model shape, different units), so blending them would be exactly the
  // false-precision fabrication CLAUDE.md's honesty invariant forbids.
  // `params.simultaneous:true` (requires BOTH legs.thermal and legs.aero)
  // additionally runs a genuine simultaneous thermal+aero combined-loads
  // solve — real superposition through one real runFEA call, reported as
  // `simultaneous.simultaneousUtilization`, distinct from the independent
  // per-leg `ok`s. Never fabricates a pass: each leg's own honest failure
  // (bad model, unknown material, missing supports, missing aero geometry,
  // solver error) surfaces under that leg's own key without aborting
  // sibling legs that succeeded.
  registerLensAction('engineering', 'multiPhysicsCheck', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const model = data.model || data;
      const nodes = Array.isArray(model.nodes) ? model.nodes : [];
      const members = Array.isArray(model.members) ? model.members : [];
      const loads = Array.isArray(model.loads) ? model.loads : [];
      const supports = Array.isArray(model.supports) ? model.supports : [];
      const legs = params?.legs ?? data.legs;
      const electrical = params?.electrical ?? data.electrical;
      const simultaneous = (params?.simultaneous ?? data.simultaneous) === true;

      const needsStructuralModel = !!(legs && (legs.thermal || legs.aero));
      if (needsStructuralModel && (nodes.length === 0 || members.length === 0)) {
        return { ok: false, error: 'model must have at least one node and one member' };
      }

      const bundle = runMultiPhysicsBundle(
        { nodes, members, loads, supports },
        { legs, electrical, simultaneous }
      );
      // A bad bundle REQUEST (e.g. no legs at all) is an honest top-level
      // failure; a bad INDIVIDUAL leg still returns ok:true at the bundle
      // level with that leg's own failure nested under legs.<name> (or
      // under `electrical`) — see multi-physics-bundle.js.
      if (!bundle.ok) {
        return { ok: false, error: bundle.reason };
      }
      return { ok: true, result: bundle };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── feaScene — self-contained 3D-visualization payload (R5/E23) ────────
  // runFEA's own result (above) omits the input geometry — a caller that
  // already holds the model (the web engineering lens page, which built the
  // nodes/members client-side) merges them back in itself. A native/stateless
  // 3D client (the Godot world-lens-godot FEA scene builder, or any other
  // out-of-process renderer) has no such client-held model, so it needs one
  // JSON that carries BOTH the real geometry (node positions, member
  // connectivity) AND the real computed results (per-member stress/
  // utilization, reactions, displacements) in a single response.
  //
  // This is purely an assembly step: the SAME runFEA() call, the SAME
  // computed numbers — never reshaped, rounded, or approximated. Nodes/
  // members/supports/loads are echoed back verbatim from the input (the
  // real geometry the caller sent), merged by member id with the solver's
  // own stresses/utilization arrays (which runFEA guarantees are in 1:1
  // order with the input `members` array — see fea-solver.js's
  // computeMemberForces/computeStresses/checkUtilization, each a plain
  // `.map()` over `members`).
  registerLensAction('engineering', 'feaScene', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const model = data.model || data;
      const nodes = Array.isArray(model.nodes) ? model.nodes : [];
      const members = Array.isArray(model.members) ? model.members : [];
      const loads = Array.isArray(model.loads) ? model.loads : [];
      const supports = Array.isArray(model.supports) ? model.supports : [];
      if (nodes.length === 0 || members.length === 0) {
        return { ok: false, error: 'model must have at least one node and one member' };
      }

      const fea = runFEA({ nodes, members, loads, supports, onStage: ctx?.emitMacroStage });
      if (!fea.ok) return { ok: false, error: fea.error || 'FEA solve failed' };

      // Index the solver's per-member results by id (falling back to
      // positional index — same 1:1 order guarantee runFEA's own contour
      // block above relies on) so a member missing an id still merges.
      const utilById = new Map((fea.utilization || []).map((u) => [String(u.id), u]));
      const stressById = new Map((fea.stresses || []).map((s) => [String(s.id), s]));

      const sceneNodes = nodes.map((n) => ({
        id: String(n.id), x: n.x, y: n.y, z: n.z || 0,
      }));

      const sceneMembers = members.map((m, i) => {
        const util = utilById.get(String(m.id)) || fea.utilization?.[i] || null;
        const stress = stressById.get(String(m.id)) || fea.stresses?.[i] || null;
        const utilization = util ? util.utilization : 0;
        return {
          id: String(m.id),
          nodeI: String(m.nodeI),
          nodeJ: String(m.nodeJ),
          utilization,
          band: utilizationBand(utilization),
          pass: util ? !!util.pass : true,
          combinedStress: stress ? stress.combinedStress : 0,
          axialStress: stress ? stress.axialStress : 0,
          bendingStress: stress ? stress.bendingStress : 0,
          cIn: stress ? stress.cIn : null,
          cBasis: stress ? stress.cBasis : null,
          allowableStress: util ? util.allowableStress : null,
        };
      });

      return {
        ok: true,
        result: {
          format: 'concord-fea-scene/v1',
          nodes: sceneNodes,
          members: sceneMembers,
          supports,
          loads,
          displacements: fea.displacements,
          reactions: fea.reactions,
          summary: fea.summary,
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── listSimJobs — FEA run history ───────────────────────────────────────
  registerLensAction('engineering', 'listSimJobs', (ctx) => {
    try {
      const s = engState();
      if (!s) return { ok: true, result: { jobs: [] } };
      const jobs = egList(s.jobs, egActor(ctx));
      return { ok: true, result: { jobs, count: jobs.length } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── savePart / listParts / deletePart / renamePart — parametric part store
  // Ownership is the user id on the list key. deletePart and renamePart
  // refuse another account's id with status 403 (HTTP 403 via
  // httpErrorFromLensAction). A missing id is not a 403.
  registerLensAction('engineering', 'savePart', (ctx, artifact, params) => {
    try {
      const s = engState();
      if (!s) return { ok: false, error: 'state unavailable' };
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const userId = egActor(ctx);
      const parts = egList(s.parts, userId);
      const matId = data.material;
      const mat = matId ? MATERIAL_LIBRARY[matId] : null;
      const geom = computePrimitive(
        egClean(data.kind || 'box', 24),
        data.params || data,
        mat ? mat.density : parseFloat(data.density) || null,
      );
      const requestedId = egClean(data.id, 80);
      const id = requestedId && parts.find((p) => p.id === requestedId) ? requestedId : egId('part');
      const designType = egClean(data.designType || geom.kind, 40) || geom.kind;
      let name = egClean(data.name, 80);
      // The workspace used to send this placeholder for every save.
      if (!name || name.toLowerCase() === 'i-beam study') name = designTypeName(designType);
      name = uniquePartName(parts, name, id);
      let results = null;
      if (data.results != null) {
        results = egJsonObject(data.results, 20000);
        if (!results) return { ok: false, error: 'results must be a JSON object under 20KB' };
      }
      const solverVersion = typeof data.solverVersion === 'string' && data.solverVersion.trim()
        ? egClean(data.solverVersion, 80)
        : null;
      let study = null;
      if (data.study != null) {
        study = egJsonObject(data.study, 8000);
        if (!study) return { ok: false, error: 'study must be a JSON object under 8KB' };
      }
      const part = {
        id,
        name,
        kind: geom.kind,
        designType,
        params: data.params && typeof data.params === 'object' && !Array.isArray(data.params) ? data.params : {},
        material: matId || null,
        geometry: geom,
        results,
        solverVersion,
        study,
        updatedAt: new Date().toISOString(),
      };
      const idx = parts.findIndex((p) => p.id === part.id);
      if (idx >= 0) parts[idx] = { ...parts[idx], ...part };
      else parts.push({ ...part, createdAt: part.updatedAt });
      persist();
      return { ok: true, result: { part, count: parts.length } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction('engineering', 'listParts', (ctx) => {
    try {
      const s = engState();
      if (!s) return { ok: true, result: { parts: [] } };
      const parts = egList(s.parts, egActor(ctx));
      return { ok: true, result: { parts, count: parts.length } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction('engineering', 'deletePart', (ctx, artifact, params) => {
    try {
      const s = engState();
      if (!s) return { ok: false, error: 'state unavailable' };
      const id = params?.id || artifact?.data?.id;
      const userId = egActor(ctx);
      if (!id) {
        const parts = egList(s.parts, userId);
        return { ok: true, result: { deleted: 0, count: parts.length } };
      }
      const found = egFindPart(s, id);
      if (!found) {
        const parts = egList(s.parts, userId);
        return { ok: true, result: { deleted: 0, count: parts.length } };
      }
      if (found.userId !== userId) return egNotOwner();
      const next = found.parts.filter((p) => p.id !== id);
      s.parts.set(userId, next);
      persist();
      return { ok: true, result: { deleted: 1, count: next.length } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  registerLensAction('engineering', 'renamePart', (ctx, artifact, params) => {
    try {
      const s = engState();
      if (!s) return { ok: false, error: 'state unavailable' };
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const id = data.id;
      const name = egClean(data.name, 80);
      if (!id || !name) return { ok: false, error: 'id and name required' };
      const userId = egActor(ctx);
      const found = egFindPart(s, id);
      if (!found) return { ok: false, error: 'part not found' };
      if (found.userId !== userId) return egNotOwner();
      found.part.name = name;
      found.part.updatedAt = new Date().toISOString();
      persist();
      return { ok: true, result: { part: found.part } };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── bom (existing — kept) ───────────────────────────────────────────────
  registerLensAction('engineering', 'bom', (ctx, artifact, params) => {
    try {
      let items = artifact?.data?.bomItems || artifact?.data?.items || params?.items || [];
      let derivedFrom = null;
      // FIX-engineering-009: with no explicit items the BOM read as
      // empty even after the user had built a model and saved parts —
      // the two stores this lens already keeps. Derive the lines from
      // them: model members grouped by section (material + area +
      // moment of inertia), quantity = member count, total modelled
      // length in the description; saved parts one line each. Costs
      // stay 0/TBD — pricing is the BOM editor's job; this makes the
      // rollup list what the user actually built.
      if (!Array.isArray(items) || items.length === 0) {
        const s = engState();
        if (s) {
          const userId = egActor(ctx);
          const derived = [];
          const savedModel = s.models instanceof Map ? s.models.get(userId)?.model : null;
          if (savedModel && Array.isArray(savedModel.members) && savedModel.members.length > 0) {
            const nodesById = new Map((savedModel.nodes || []).map((n) => [n.id, n]));
            const groups = new Map();
            for (const mb of savedModel.members) {
              const key = `${mb.material || ''}|${mb.area || 0}|${mb.momentI || 0}`;
              if (!groups.has(key)) groups.set(key, { material: mb.material || '', area: mb.area || 0, momentI: mb.momentI || 0, count: 0, length: 0 });
              const g = groups.get(key);
              g.count += 1;
              const a = nodesById.get(mb.nodeI); const b = nodesById.get(mb.nodeJ);
              if (a && b) g.length += Math.hypot((b.x || 0) - (a.x || 0), (b.y || 0) - (a.y || 0), (b.z || 0) - (a.z || 0));
            }
            for (const g of groups.values()) {
              derived.push({
                partNumber: `Member · ${g.material || 'unspecified material'} · A=${g.area} · I=${g.momentI}`,
                description: `${g.count} model member${g.count === 1 ? '' : 's'}, total length ${Math.round(g.length * 1000) / 1000}`,
                quantity: g.count, unitCost: 0, supplier: 'TBD',
              });
            }
          }
          const parts = egList(s.parts, userId);
          for (const p of parts) {
            derived.push({
              partNumber: p.name,
              description: `${p.designType || p.kind || 'part'}${p.material ? ` · ${p.material}` : ''}`,
              quantity: 1, unitCost: 0, supplier: 'TBD',
            });
          }
          if (derived.length > 0) {
            items = derived;
            derivedFrom = { modelMemberGroups: derived.length - parts.length, savedParts: parts.length };
          }
        }
      }
      if (!Array.isArray(items) || items.length === 0) {
        return { ok: true, result: { message: 'Add BOM items with part number, quantity, and cost.' } };
      }
      const bom = items.map((i) => {
        const qty = parseInt(i.quantity) || 1;
        const cost = parseFloat(i.unitCost) || 0;
        return {
          partNumber: i.partNumber || i.name,
          description: i.description || '',
          quantity: qty, unitCost: cost,
          extendedCost: Math.round(qty * cost * 100) / 100,
          leadTime: i.leadTime || 'stock',
          supplier: i.supplier || 'TBD',
        };
      });
      const totalCost = bom.reduce((s, b) => s + b.extendedCost, 0);
      const totalParts = bom.reduce((s, b) => s + b.quantity, 0);
      const longestLead = bom
        .filter((b) => b.leadTime !== 'stock')
        .sort((a, b) => (parseInt(b.leadTime) || 0) - (parseInt(a.leadTime) || 0))[0];
      return {
        ok: true,
        result: {
          bom, totalLineItems: bom.length, totalParts,
          totalCost: Math.round(totalCost * 100) / 100,
          criticalPath: longestLead?.partNumber || 'All in stock',
          uniqueSuppliers: [...new Set(bom.map((b) => b.supplier))].length,
          ...(derivedFrom ? { derivedFrom } : {}),
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── bomRollup — cost rollup + supplier links + procurement summary ──────
  registerLensAction('engineering', 'bomRollup', (ctx, artifact, params) => {
    try {
      const items = artifact?.data?.items || params?.items || [];
      if (items.length === 0) {
        return { ok: true, result: { message: 'Add BOM items: { partNumber, quantity, unitCost, supplier, leadTimeDays }.' } };
      }
      // finiteOr coerces poisoned numeric (NaN / Infinity / overflow) input to a
      // finite fallback so no computed cost is ever a non-finite lie.
      const finiteOr = (v, fb) => {
        const n = parseFloat(v);
        return Number.isFinite(n) ? n : fb;
      };
      const intOr = (v, fb) => {
        const n = parseInt(v, 10);
        return Number.isFinite(n) ? n : fb;
      };
      const overheadRate = finiteOr(params?.overheadRate ?? 0.15, 0.15);
      const buildQty = Math.max(1, intOr(params?.buildQty ?? 1, 1));
      const r2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);
      const rows = items.map((i) => {
        const qty = (intOr(i.quantity, 1) || 1) * buildQty;
        const unit = finiteOr(i.unitCost, 0);
        const lead = intOr(i.leadTimeDays, 0);
        const supplier = egClean(i.supplier || 'TBD', 60);
        const ext = qty * unit;
        // Supplier link — search query against common distributors.
        const q = encodeURIComponent(i.partNumber || i.name || '');
        return {
          partNumber: i.partNumber || i.name || 'PART',
          description: egClean(i.description || '', 160),
          quantity: qty,
          unitCost: r2(unit),
          extendedCost: r2(ext),
          leadTimeDays: lead,
          supplier,
          supplierLinks: {
            mcmaster: `https://www.mcmaster.com/${q}`,
            digikey: `https://www.digikey.com/en/products/result?keywords=${q}`,
            grainger: `https://www.grainger.com/search?searchQuery=${q}`,
          },
        };
      });
      const materialCost = rows.reduce((s, r) => s + r.extendedCost, 0);
      const overhead = materialCost * overheadRate;
      const totalCost = materialCost + overhead;
      const leadDays = Math.max(0, ...rows.map((r) => r.leadTimeDays));
      const critical = rows
        .slice()
        .sort((a, b) => b.leadTimeDays - a.leadTimeDays)
        .filter((r) => r.leadTimeDays > 0)
        .slice(0, 3)
        .map((r) => ({ partNumber: r.partNumber, leadTimeDays: r.leadTimeDays }));
      // Per-supplier rollup.
      const bySupplier = {};
      for (const r of rows) {
        if (!bySupplier[r.supplier]) bySupplier[r.supplier] = { lineItems: 0, cost: 0 };
        bySupplier[r.supplier].lineItems += 1;
        bySupplier[r.supplier].cost += r.extendedCost;
      }
      return {
        ok: true,
        result: {
          rows,
          buildQty,
          rollup: {
            lineItems: rows.length,
            totalParts: rows.reduce((s, r) => s + r.quantity, 0),
            materialCost: r2(materialCost),
            overheadRate,
            overhead: r2(overhead),
            totalCost: r2(totalCost),
            costPerUnit: r2(totalCost / buildQty),
            procurementLeadDays: leadDays,
          },
          criticalPath: critical,
          bySupplier: Object.entries(bySupplier).map(([name, v]) => ({
            supplier: name, lineItems: v.lineItems, cost: r2(v.cost),
          })),
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });


  // ─── columnBucklingCheck — analytical Euler Pcr (NOT FEA eigenvalue) ───
  // Closed-form Pcr = π²EI/(KL)². Default pinned-pinned K=1.
  // Honesty label is ALWAYS `analytical_euler_not_fea_eigenvalue`.
  // Axial utilization here is P/Pcr (buckling), which is NOT the same as
  // FEA combined-stress utilization (σ/σ_allow) from runFEA — we surface
  // both when a pure-axial FEA column model is provided, never blended.
  registerLensAction('engineering', 'columnBucklingCheck', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const K = Number.isFinite(Number(data.K ?? data.kFactor)) ? Number(data.K ?? data.kFactor) : 1;

      // FIX-engineering-003 (CB-1451): the negative-load refusal runs
      // BEFORE the compute call — columnBuckling now also refuses a
      // negative load with its own per-calc error, and this action's
      // bounds-shape refusal (GB-1539) must stay the one that answers.
      const badLoadEarly = negativeLoadFailure("loadKips", data.loadKips) || negativeLoadFailure("loadN", data.loadN);
      if (badLoadEarly) return badLoadEarly;

      // Prefer SI inputs when present; else imperial (existing columnBuckling).
      const hasSi = [data.lengthM, data.E_Pa ?? data.E, data.I_m4 ?? data.I].every((v) => Number.isFinite(Number(v)));
      let pcrN = null;
      let pcrKips = null;
      let formulaInputs = null;
      let units = null;

      if (hasSi) {
        const L = Number(data.lengthM);
        const E = Number(data.E_Pa ?? data.E);
        const I = Number(data.I_m4 ?? data.I);
        if (!(L > 0 && E > 0 && I > 0 && K > 0)) {
          return { ok: false, error: 'positive lengthM, E (Pa), I (m^4), K required' };
        }
        pcrN = (Math.PI * Math.PI * E * I) / ((K * L) * (K * L));
        pcrKips = pcrN / 4448.2216152605; // N → kip
        formulaInputs = { lengthM: L, E_Pa: E, I_m4: I, K, system: 'SI' };
        units = { Pcr: 'N', length: 'm', E: 'Pa', I: 'm^4' };
      } else {
        const r = columnBuckling({
          loadKips: data.loadKips,
          lengthFt: data.lengthFt,
          modulusE: data.modulusE ?? data.E_psi ?? data.elasticModulus,
          momentI: data.momentI ?? data.I_in4,
          kFactor: K,
        });
        if (r.error) return { ok: false, error: r.error, inputs: r.inputs };
        pcrKips = r.value;
        pcrN = r.criticalLoadLb * 4.4482216152605; // lbf → N
        formulaInputs = { ...r.inputs, system: 'imperial' };
        units = { Pcr: 'kips', length: 'ft', E: 'psi', I: 'in^4' };
      }

      const loadN = Number.isFinite(Number(data.loadN)) ? Number(data.loadN) : null;
      const loadKips = Number.isFinite(Number(data.loadKips))
        ? Number(data.loadKips)
        : (loadN != null ? loadN / 4448.2216152605 : null);

      let axialUtilizationEuler = null;
      let eulerRatio = null;
      if (loadKips != null && loadKips > 0 && pcrKips > 0) {
        axialUtilizationEuler = loadKips / pcrKips;
        eulerRatio = pcrKips / loadKips;
      } else if (loadN != null && loadN > 0 && pcrN > 0) {
        axialUtilizationEuler = loadN / pcrN;
        eulerRatio = pcrN / loadN;
      }

      // Optional: pure-axial FEA column for honesty contrast (stress util ≠ Euler util).
      let feaAxialUtilization = null;
      let feaContrast = null;
      const wantFea = data.compareFeaAxial === true || data.feaModel;
      if (wantFea && hasSi && loadN != null && loadN > 0) {
        const L = Number(data.lengthM);
        const E = Number(data.E_Pa ?? data.E);
        const I = Number(data.I_m4 ?? data.I);
        const A = Number.isFinite(Number(data.A_m2 ?? data.area)) ? Number(data.A_m2 ?? data.area) : Math.sqrt(I) * 4; // crude if omitted
        const yieldPa = Number.isFinite(Number(data.yieldPa ?? data.allowableStress))
          ? Number(data.yieldPa ?? data.allowableStress)
          : (E * 0.001); // screening default — labeled below
        const model = data.feaModel || {
          nodes: [
            { id: 'N1', x: 0, y: 0, z: 0 },
            { id: 'N2', x: 0, y: L, z: 0 },
          ],
          members: [{
            id: 'COL', nodeI: 'N1', nodeJ: 'N2',
            area: A, momentI: I, elasticModulus: E, allowableStress: yieldPa,
          }],
          // Pure compression along member axis (global -Y for vertical column)
          loads: [{ nodeId: 'N2', Fy: -Math.abs(loadN) }],
          supports: [
            { nodeId: 'N1', type: 'pinned', fixedDOF: ['x', 'y', 'z'] },
            { nodeId: 'N2', type: 'roller', fixedDOF: ['x', 'z'] },
          ],
        };
        const fea = runFEA(model);
        if (fea.ok && fea.utilization?.[0]) {
          feaAxialUtilization = fea.utilization[0].utilization;
          const axialStress = fea.stresses?.[0]?.axialStress;
          feaContrast = {
            ok: true,
            feaAxialUtilization,
            axialStress,
            note: 'FEA utilization is combined-stress / allowable (linear-static) — NOT an eigenvalue buckling factor and NOT P/Pcr.',
          };
        } else {
          feaContrast = { ok: false, reason: fea.error || 'fea_unavailable', note: 'Euler Pcr still valid; FEA contrast skipped.' };
        }
      }

      // Euler ignores yielding, so it can fail a column but never pass one.
      // A pass and a factor of safety need the AISC E3 strength (area + Fy).
      const inPerM = 1 / 0.0254;
      const strength = steelColumnStrength(hasSi ? {
        loadKips: loadKips ?? undefined,
        lengthFt: Number(data.lengthM) / 0.3048,
        modulusE: Number(data.E_Pa ?? data.E) / 6894.757293168,
        momentI: Number(data.I_m4 ?? data.I) * inPerM ** 4,
        area: (data.A_m2 ?? data.area) == null ? undefined : Number(data.A_m2 ?? data.area) * inPerM ** 2,
        yieldKsi: data.yieldPa == null ? undefined : Number(data.yieldPa) / 6894757.293168,
        kFactor: K,
      } : {
        loadKips: loadKips ?? undefined,
        lengthFt: data.lengthFt,
        modulusE: data.modulusE ?? data.E_psi ?? data.elasticModulus,
        momentI: data.momentI ?? data.I_in4,
        area: data.area,
        yieldKsi: data.yieldKsi,
        kFactor: K,
      });
      const hasStrength = !strength.error;
      const factorOfSafety = hasStrength ? strength.factorOfSafety : null;
      let passBuckling = null;
      if (axialUtilizationEuler != null && axialUtilizationEuler > 1) passBuckling = false;
      else if (axialUtilizationEuler != null && hasStrength) passBuckling = loadKips <= strength.allowableKips;

      return {
        ok: true,
        result: {
          formula: 'Pcr = π²EI/(KL)²',
          K,
          endConditions: K === 1 ? 'pinned-pinned' : (data.endConditions || `K=${K}`),
          Pcr_N: pcrN,
          Pcr_kips: pcrKips,
          units,
          inputs: formulaInputs,
          loadN: loadN,
          loadKips: loadKips,
          axialUtilizationEuler,
          eulerRatio,
          factorOfSafety,
          factorOfSafetyNote: axialUtilizationEuler == null
            ? 'no positive axial load supplied — factor of safety not computed; Pcr is the load-independent Euler critical load'
            : hasStrength
              ? null
              : `factor of safety not computed: give the steel area and yield strength. Pcr is an elastic limit, not a safe load (${strength.error})`,
          steelStrength: hasStrength ? strength : null,
          passBuckling,
          feaAxialUtilization,
          feaContrast,
          honesty: {
            label: 'analytical_euler_not_fea_eigenvalue',
            note: 'Closed-form Euler critical load. Not an FEA eigenvalue buckling mode. Axial utilization is P/Pcr, distinct from FEA σ/σ_allow utilization.',
            not: [
              'fea_eigenvalue_buckling',
              'local_or_LTB_buckling',
            ],
          },
          label: 'analytical_euler_not_fea_eigenvalue',
        },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── connectionCheck — AISC bolted-connection allowable shear ────────────
  // Real math: R = Fv · Ab · n · planes (see boltedConnection() header). This
  // macro is a thin passthrough — no math is re-derived here. The compute fn
  // never throws; on invalid input it returns { error, inputs } instead of a
  // computed value, which this handler surfaces as an honest { ok:false }
  // rather than nesting a fabricated success around it.
  registerLensAction('engineering', 'connectionCheck', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const r = boltedConnection({
        boltDiameter: data.boltDiameter,
        boltGrade: data.boltGrade,
        numBolts: data.numBolts,
        loadType: data.loadType,
        threads: data.threads,
      });
      if (r.error) return { ok: false, error: r.error, inputs: r.inputs };
      return { ok: true, result: r };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── transformerSizing — ANSI kVA-ladder transformer selection ──────────
  // Real math: required = loadKva·growthFactor, selected = next standard
  // ANSI kVA size, primaryAmps from the selected size (see transformerSizing()
  // header). Thin passthrough, same honest-failure contract as above.
  registerLensAction('engineering', 'transformerSizing', (ctx, artifact, params) => {
    try {
      const data = { ...(artifact?.data || {}), ...(params || {}) };
      const r = transformerSizing({
        loadKva: data.loadKva,
        voltage: data.voltage,
        phase: data.phase,
        powerFactor: data.powerFactor,
        growthFactor: data.growthFactor,
      });
      if (r.error) return { ok: false, error: r.error, inputs: r.inputs };
      return { ok: true, result: r };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ─── Deterministic additions ─────────────────────────────────────────────
  // Pure calculators/lookups (compute risk on the MCP bridge, no sign-in
  // needed beyond the bridge actor) plus authenticated, per-user records.
  // Math lives in lib/engineering/deterministic.js; signing of
  // toleranceStack/calcSheet results happens only through the declaration
  // gate (lib/receipts/declarations.js) after the handler returns.
  const detData = (artifact, params) => ({ ...(artifact?.data || {}), ...(params || {}) });
  const detPass = (fn) => (ctx, artifact, params) => {
    try { return fn(detData(artifact, params)); } catch (e) { return handlerFailure(e); }
  };
  const detFile = (fn) => detPass((data) => {
    const r = fn(data);
    if (!r.ok) return r;
    const sha256 = crypto.createHash('sha256').update(r.result.content).digest('hex');
    return { ok: true, result: { ...r.result, sha256, byteLength: Buffer.byteLength(r.result.content) } };
  });
  registerLensAction('engineering', 'partStep', detFile(detPartStep));
  registerLensAction('engineering', 'partDxf', detFile(detPartDxf));
  registerLensAction('engineering', 'toleranceStack', detPass(detToleranceStack));
  registerLensAction('engineering', 'convertUnits', detPass(detConvertUnits));
  registerLensAction('engineering', 'handbookMaterials', detPass(detHandbookMaterials));
  registerLensAction('engineering', 'boltTorque', detPass(detBoltTorque));
  registerLensAction('engineering', 'iso286Fit', detPass(detIso286Fit));
  registerLensAction('engineering', 'fmeaScore', detPass(detFmeaScore));
  registerLensAction('engineering', 'calcSheet', detPass(detCalcSheet));

  registerLensAction('engineering', 'calcSheetPdf', async (ctx, artifact, params) => {
    try {
      const data = detData(artifact, params);
      const sheet = data.sheet;
      const receipt = data.receipt;
      if (!sheet || typeof sheet !== 'object' || Array.isArray(sheet)) {
        return { ok: false, error: 'invalid_input', field: 'sheet', message: 'sheet must be the calcSheet result object.' };
      }
      if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) || !receipt.signature?.signature) {
        return { ok: false, error: 'invalid_input', field: 'receipt', message: 'receipt must be the signed calc receipt from the calcSheet result; an unsigned sheet is never rendered as signed.' };
      }
      const verdict = verifyAttestation(receipt);
      if (!verdict.valid) {
        return { ok: false, error: 'invalid_input', field: 'receipt', message: `receipt does not verify (${verdict.reason || 'invalid'}); refusing to render.` };
      }
      if (!sheetFromReceipt(receipt)) {
        return { ok: false, error: 'invalid_input', field: 'receipt', message: 'receipt does not carry the full signed calc-sheet field set; re-run the calc sheet to issue a current receipt.' };
      }
      // Every printed field is checked against the signed receipt, and the
      // PDF is rendered from the receipt alone: a forged verdict, material,
      // checks, title or imperial field is refused, never printed as signed.
      const mismatch = calcSheetSheetMismatch(sheet, receipt);
      if (mismatch) {
        return { ok: false, error: 'invalid_input', field: 'sheet', message: `sheet ${mismatch} does not match the signed receipt; refusing to render.` };
      }
      const pdf = await renderCalcSheetPdf({ sheet, receipt });
      return {
        ok: true,
        result: {
          filename: 'calc-sheet.pdf', contentType: 'application/pdf',
          base64: pdf.toString('base64'), byteLength: pdf.length,
          sha256: crypto.createHash('sha256').update(pdf).digest('hex'),
          receiptDigest: receipt.signature.digest,
          verifyUrl: receipt.verification?.verifyUrl || null,
        },
      };
    } catch (e) {
      return handlerFailure(e);
    }
  });

  const detDtu = async (ctx, input) => {
    const runMacro = ctx?.runMacro || globalThis.__concordRunMacro;
    if (typeof runMacro !== 'function') return { dtuId: null, dtuError: 'dtu_create_unavailable' };
    try {
      const r = await runMacro('dtu', 'create', input, ctx);
      const id = r?.dtu?.id || r?.id || r?.result?.dtu?.id || null;
      return r?.ok && id ? { dtuId: id, dtuError: null } : { dtuId: null, dtuError: r?.error || r?.reason || 'dtu_create_failed' };
    } catch (e) {
      return { dtuId: null, dtuError: e instanceof Error ? e.message : 'dtu_create_failed' };
    }
  };
  const detText = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

  // Requirement traceability: requirement -> deterministic calc -> signed
  // receipt -> pass/fail verification record (+ private DTU). The receipt
  // signature is verified here and the pass/fail is re-derived from the
  // SIGNED results, so a tampered receipt cannot be filed as verified.
  registerLensAction('engineering', 'save-requirement-record', async (ctx, artifact, params) => {
    try {
      const s = engState();
      if (!s) return { ok: false, error: 'state unavailable' };
      const data = detData(artifact, params);
      const req = data.requirement;
      if (!req || typeof req !== 'object' || Array.isArray(req)) {
        return { ok: false, error: 'invalid_input', field: 'requirement', message: 'requirement must be { id, text, minGap?, maxGap?, requiredSafetyFactor? }.' };
      }
      const reqId = detText(req.id, 80);
      const reqText = detText(req.text, 500);
      if (!reqId) return { ok: false, error: 'invalid_input', field: 'requirement.id', message: 'requirement.id is required text.' };
      if (!reqText) return { ok: false, error: 'invalid_input', field: 'requirement.text', message: 'requirement.text is required text.' };
      for (const k of ['minGap', 'maxGap', 'requiredSafetyFactor']) {
        if (req[k] !== undefined && (typeof req[k] !== 'number' || !Number.isFinite(req[k]))) {
          return { ok: false, error: 'invalid_input', field: `requirement.${k}`, message: `requirement.${k} must be a number; values are not coerced.` };
        }
      }
      const calcKind = data.calcKind;
      const solverByKind = { toleranceStack: 'engineering.tolerance-stack', calcSheet: 'engineering.calc-sheet' };
      if (!solverByKind[calcKind]) {
        return { ok: false, error: 'invalid_input', field: 'calcKind', message: 'calcKind must be "toleranceStack" or "calcSheet".' };
      }
      const receipt = data.receipt;
      if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) || !receipt.signature?.signature) {
        return { ok: false, error: 'invalid_input', field: 'receipt', message: 'receipt must be the signed calc receipt for this calculation.' };
      }
      const verdict = verifyAttestation(receipt);
      if (!verdict.valid) {
        return { ok: false, error: 'invalid_input', field: 'receipt', message: `receipt does not verify (${verdict.reason || 'invalid'}); it cannot be filed as a verification record.` };
      }
      if (receipt.solver?.id !== solverByKind[calcKind]) {
        return { ok: false, error: 'invalid_input', field: 'receipt', message: `receipt solver ${receipt.solver?.id || 'unknown'} does not match calcKind ${calcKind}.` };
      }
      const results = receipt.results || {};
      let status; let detail;
      if (calcKind === 'toleranceStack' && req.unit !== undefined
        && (typeof req.unit !== 'string' || req.unit.toLowerCase() !== String(results.unit || 'mm').toLowerCase())) {
        return { ok: false, error: 'invalid_input', field: 'requirement.unit', message: `requirement.unit "${String(req.unit)}" does not match the signed receipt unit "${results.unit || 'mm'}"; convert the requirement or re-run the stack in that unit.` };
      }
      if (calcKind === 'toleranceStack') {
        const minGap = req.minGap ?? receipt.inputs?.requirement?.minGap;
        const maxGap = req.maxGap ?? receipt.inputs?.requirement?.maxGap;
        if (minGap === undefined && maxGap === undefined) {
          return { ok: false, error: 'invalid_input', field: 'requirement.minGap', message: 'Give requirement.minGap and/or requirement.maxGap to verify against.' };
        }
        if (typeof results.worstCaseMin !== 'number' || typeof results.worstCaseMax !== 'number') {
          return { ok: false, error: 'invalid_input', field: 'receipt', message: 'receipt results carry no worst-case gap.' };
        }
        status = (minGap === undefined || results.worstCaseMin >= minGap)
          && (maxGap === undefined || results.worstCaseMax <= maxGap) ? 'PASS' : 'FAIL';
        detail = `worst-case gap ${results.worstCaseMin}..${results.worstCaseMax} ${results.unit || 'mm'} vs requirement ${minGap ?? '-inf'}..${maxGap ?? '+inf'}`;
      } else {
        const required = req.requiredSafetyFactor ?? receipt.inputs?.requiredSafetyFactor;
        if (typeof required !== 'number') {
          return { ok: false, error: 'invalid_input', field: 'requirement.requiredSafetyFactor', message: 'Give requirement.requiredSafetyFactor to verify against.' };
        }
        if (typeof results.safetyFactor !== 'number') {
          return { ok: false, error: 'invalid_input', field: 'receipt', message: 'receipt results carry no safety factor.' };
        }
        status = results.safetyFactor >= required ? 'PASS' : 'FAIL';
        detail = `safety factor ${results.safetyFactor} vs required ${required}`;
      }
      const userId = egActor(ctx);
      const list = egList(s.traceRecords, userId);
      const idempotencyKey = detText(data.idempotencyKey, 120)
        || `${receipt.signature.digest}:${reqId}`;
      const existing = list.find((r) => r.idempotencyKey === idempotencyKey);
      if (existing) return { ok: true, result: { record: existing, deduped: true } };
      if (list.length >= 500) return { ok: false, error: 'record limit reached (500); no new record was filed' };
      const dtu = await detDtu(ctx, {
        title: `Requirement ${reqId}: ${status} (${calcKind})`.slice(0, 160),
        human: { summary: `${reqText}\n${detail}\nReceipt digest: ${receipt.signature.digest}` },
        core: { definitions: [reqText], claims: [`${reqId} verification ${status}: ${detail}`] },
        machine: {
          kind: 'engineering_requirement_verification', requirementId: reqId,
          calcKind, status, receiptDigest: receipt.signature.digest,
          solver: receipt.solver, results,
        },
        tags: ['engineering', 'traceability', 'requirement', status.toLowerCase()],
        source: 'engineering-lens:traceability',
        meta: { visibility: 'private', consent: { allowCitations: false }, createdFrom: 'engineering' },
      });
      const record = {
        id: egId('req'), requirement: { id: reqId, text: reqText, minGap: req.minGap ?? null, maxGap: req.maxGap ?? null, requiredSafetyFactor: req.requiredSafetyFactor ?? null },
        calcKind, status, detail, receiptDigest: receipt.signature.digest,
        receipt, dtuId: dtu.dtuId, dtuError: dtu.dtuError,
        idempotencyKey, createdAt: new Date().toISOString(),
      };
      list.unshift(record);
      persist();
      return { ok: true, result: { record, deduped: false } };
    } catch (e) {
      return handlerFailure(e);
    }
  });

  registerLensAction('engineering', 'list-requirement-records', (ctx) => {
    const no = refuseAnonWrite(ctx);
    if (no) return no;
    const s = engState();
    if (!s) return { ok: true, result: { records: [] } };
    const records = egList(s.traceRecords, egActor(ctx));
    return { ok: true, result: { records, count: records.length } };
  });

  registerLensAction('engineering', 'save-fmea', async (ctx, artifact, params) => {
    try {
      const s = engState();
      if (!s) return { ok: false, error: 'state unavailable' };
      const data = detData(artifact, params);
      const title = detText(data.title, 160);
      if (!title) return { ok: false, error: 'invalid_input', field: 'title', message: 'title is required text.' };
      const scored = detFmeaScore({ rows: data.rows });
      if (!scored.ok) return scored;
      const userId = egActor(ctx);
      const list = egList(s.fmeaRecords, userId);
      const contentHash = crypto.createHash('sha256')
        .update(JSON.stringify({ title, rows: scored.result.rows })).digest('hex');
      const idempotencyKey = detText(data.idempotencyKey, 120) || contentHash;
      const existing = list.find((r) => r.idempotencyKey === idempotencyKey);
      if (existing) return { ok: true, result: { record: existing, deduped: true } };
      if (list.length >= 200) return { ok: false, error: 'FMEA record limit reached (200)' };
      const dtu = await detDtu(ctx, {
        title: `FMEA: ${title}`.slice(0, 160),
        human: { summary: `${scored.result.summary.count} failure modes, max RPN ${scored.result.summary.maxRpn}, ${scored.result.summary.high} high priority.` },
        core: { definitions: [title], claims: [`FMEA ${title}: max RPN ${scored.result.summary.maxRpn}`] },
        machine: { kind: 'engineering_fmea', title, rows: scored.result.rows, summary: scored.result.summary },
        tags: ['engineering', 'fmea'],
        source: 'engineering-lens:fmea',
        meta: { visibility: 'private', consent: { allowCitations: false }, createdFrom: 'engineering' },
      });
      const record = {
        id: egId('fmea'), title, rows: scored.result.rows, summary: scored.result.summary,
        method: scored.result.method, dtuId: dtu.dtuId, dtuError: dtu.dtuError,
        idempotencyKey, createdAt: new Date().toISOString(),
      };
      list.unshift(record);
      persist();
      return { ok: true, result: { record, deduped: false } };
    } catch (e) {
      return handlerFailure(e);
    }
  });

  registerLensAction('engineering', 'list-fmea', (ctx) => {
    const no = refuseAnonWrite(ctx);
    if (no) return no;
    const s = engState();
    if (!s) return { ok: true, result: { records: [] } };
    const records = egList(s.fmeaRecords, egActor(ctx));
    return { ok: true, result: { records, count: records.length } };
  });

  // ─── mint-and-list — Program C's CAS→FEA→GLB pipeline → real marketplace ──
  // V1.2 Wave C (Creation → Economy Loop). Takes a COMPLETED, already-run
  // asset-gen output (`generateValidatedAsset` in
  // server/lib/asset-gen/generate-asset.js, or the equivalent fields off a
  // promoted evo_assets row: archetype/material/glbPath/massProps/feaResult)
  // plus a price, and does both steps every other real-money creative path
  // already does: mint a real DTU (via dtu.create — populates both the SQL
  // row and STATE.dtus, unlike forge-marketplace.js's raw-SQL insert), then
  // list it on the real marketplace (marketplace.list — the same macro the
  // Creator lens Listings tab uses, backed by purchaseWithRoyalties' 96%
  // creator pool / 4% marketplace fee royalty cascade). See
  // server/lib/asset-gen/asset-marketplace.js for the full honesty contract:
  // an asset with no passing FEA check is refused by default, never minted
  // with a fabricated "verified" claim.
  registerLensAction('engineering', 'mint-and-list', async (ctx, _artifact, params = {}) => {
    try {
      const { assetGenResult, price, currency, title, description, allowUnverified } = params || {};
      if (!assetGenResult || typeof assetGenResult !== 'object') {
        return { ok: false, error: 'assetGenResult (a completed generateValidatedAsset/asset-gen output) is required' };
      }
      const { mintAndListGeneratedAsset } = await import('../lib/asset-gen/asset-marketplace.js');
      const result = await mintAndListGeneratedAsset(ctx, assetGenResult, price, {
        currency, title, description, allowUnverified: allowUnverified === true,
      });
      if (!result.ok) return { ok: false, error: result.reason, ...result };
      return { ok: true, result };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}
