// server/lib/compute/beam-sheet.js
//
// The Calc Pad's sheet: one steel or metal beam, worked end to end. Structural
// steel (A36, A992) is checked to AISC 360-16 allowable strength design:
// bending with side buckling (F2, F3), web shear (G2), axial load about the
// weaker axis (E3, E7), axial with bending (H1), bolts (J3.6) and a stated
// deflection limit. Other metals get a yield check only, and say so. The
// stiffness solver and the textbook formula must agree before anything passes.
//
// Units in: mm, kN, kN/m. Units inside and out: N, mm, MPa.

import { runFEA } from "../simulation/fea-solver.js";
import { boltedConnection } from "./engineering-compute.js";

const KN_PER_KIP = 4.4482216152605;
const OMEGA = 1.67;
const G = 77200; // MPa, AISC
const CODE_STEELS = new Set(["steel-a36", "steel-a992"]);

// AISC Manual nominal dimensions: depth, flange width, flange and web thickness (in).
const W = {
  W8x18: [8.14, 5.25, 0.33, 0.23], W8x24: [7.93, 6.5, 0.4, 0.245], W8x31: [8, 8, 0.435, 0.285],
  W10x22: [10.2, 5.75, 0.36, 0.24], W10x33: [9.73, 7.96, 0.435, 0.29], W10x49: [10, 10, 0.56, 0.34],
  W12x19: [12.2, 4.01, 0.35, 0.235], W12x26: [12.2, 6.49, 0.38, 0.23], W12x35: [12.5, 6.56, 0.52, 0.3],
  W12x50: [12.2, 8.08, 0.64, 0.37], W12x65: [12.1, 12, 0.605, 0.39],
  W14x22: [13.7, 5, 0.335, 0.23], W14x30: [13.8, 6.73, 0.385, 0.27], W14x48: [13.8, 8.03, 0.595, 0.34], W14x90: [14, 14.5, 0.71, 0.44],
  W16x26: [15.7, 5.5, 0.345, 0.25], W16x31: [15.9, 5.53, 0.44, 0.275], W16x40: [16, 7, 0.505, 0.305],
  W18x35: [17.7, 6, 0.425, 0.3], W18x50: [18, 7.5, 0.57, 0.355], W21x44: [20.7, 6.5, 0.45, 0.35], W21x62: [21, 8.24, 0.615, 0.4],
  W24x55: [23.6, 7.01, 0.505, 0.395], W24x76: [23.9, 8.99, 0.68, 0.44], W27x84: [26.7, 10, 0.64, 0.46], W30x99: [29.7, 10.5, 0.67, 0.52],
};
const mm = (inch) => Math.round(inch * 254) / 10;
export const SHAPES = Object.freeze(Object.entries(W).map(([id, [d, b, tf, tw]]) => ({
  id, lbPerFt: Number(id.split("x")[1]), height: mm(d), flangeWidth: mm(b), flangeThickness: Math.round(tf * 2540) / 100, webThickness: Math.round(tw * 2540) / 100,
})));

export const SUPPORTS = Object.freeze(["simply-supported", "cantilever", "fixed"]);
const NOT_CHECKED = ["Bearing, web crippling and stiffeners at supports and under the point load", "Load combinations: loads are used as you typed them", "Vibration, fatigue and seismic"];

/** Section properties of a doubly symmetric I shape (mm). Fillets are left out, which is on the safe side. */
export function sectionOf({ height: d, flangeWidth: b, flangeThickness: tf, webThickness: tw }) {
  const h = d - 2 * tf, A = 2 * b * tf + h * tw;
  const Ix = (b * d ** 3 - (b - tw) * h ** 3) / 12, Iy = (2 * tf * b ** 3 + h * tw ** 3) / 12;
  const ho = d - tf, Sx = (2 * Ix) / d;
  const Cw = (Iy * ho ** 2) / 4;
  return {
    A, Ix, Iy, Sx, Zx: b * tf * ho + (tw * h ** 2) / 4, rx: Math.sqrt(Ix / A), ry: Math.sqrt(Iy / A),
    J: (2 * b * tf ** 3 + ho * tw ** 3) / 3, Cw, rts: Math.sqrt(Math.sqrt(Iy * Cw) / Sx), ho, Aw: d * tw, webSlenderness: h / tw, flangeSlenderness: b / (2 * tf),
  };
}

/** AISC F2/F3: nominal moment (N·mm), with the brace spacing that decides which limit applies. */
export function momentStrength(s, E, Fy, Lb) {
  const root = Math.sqrt(E / Fy);
  if (s.webSlenderness > 3.76 * root) return { error: "The web is too thin for this check (AISC F4 and F5 are not covered). Use a thicker web." };
  const Mp = Fy * s.Zx, Myr = 0.7 * Fy * s.Sx;
  const jc = s.J / (s.Sx * s.ho), Lp = 1.76 * s.ry * root;
  const Lr = 1.95 * s.rts * (E / (0.7 * Fy)) * Math.sqrt(jc + Math.sqrt(jc ** 2 + 6.76 * ((0.7 * Fy) / E) ** 2));
  let Mn = Mp, limit = "full plastic strength";
  if (Lb > Lr) {
    const k = (Lb / s.rts) ** 2;
    Mn = Math.min(Mp, ((Math.PI ** 2 * E) / k) * Math.sqrt(1 + 0.078 * jc * k) * s.Sx); limit = "side buckling";
  } else if (Lb > Lp) { Mn = Mp - ((Mp - Myr) * (Lb - Lp)) / (Lr - Lp); limit = "side buckling"; }
  const lp = 0.38 * root, lr = root, l = s.flangeSlenderness;
  if (l > lp) {
    const kc = Math.min(0.76, Math.max(0.35, 4 / Math.sqrt(s.webSlenderness)));
    const flange = l <= lr ? Mp - ((Mp - Myr) * (l - lp)) / (lr - lp) : (0.9 * E * kc * s.Sx) / l ** 2;
    if (flange < Mn) { Mn = flange; limit = "flange buckling"; }
  }
  return { Mn, Mp, Lp, Lr, limit };
}

/** AISC G2.1: nominal web shear (N). A rolled shape with a stocky web may use the smaller safety factor. */
export function shearStrength(s, E, Fy, rolled) {
  const root = Math.sqrt(E / Fy), l = s.webSlenderness;
  if (rolled && l <= 2.24 * root) return { Vn: 0.6 * Fy * s.Aw, omega: 1.5 };
  const edge = 1.1 * Math.sqrt(5.34) * root;
  return { Vn: 0.6 * Fy * s.Aw * (l <= edge ? 1 : edge / l), omega: OMEGA };
}

/** AISC E3 with E7 for thin webs and flanges: nominal axial strength (N) about the weaker axis. */
export function axialStrength(s, dims, E, Fy, KL) {
  const slenderness = KL / Math.min(s.rx, s.ry), Fe = (Math.PI ** 2 * E) / slenderness ** 2;
  const Fcr = Fy / Fe <= 2.25 ? 0.658 ** (Fy / Fe) * Fy : 0.877 * Fe;
  const root = Math.sqrt(E / Fy);
  const lost = (width, t, l, lr, c1, c2) => {
    if (l <= lr * Math.sqrt(Fy / Fcr)) return 0;
    const q = Math.sqrt(((c2 * lr) / l) ** 2 * (Fy / Fcr));
    return Math.max(0, width - width * (1 - c1 * q) * q) * t;
  };
  const web = lost(dims.height - 2 * dims.flangeThickness, dims.webThickness, s.webSlenderness, 1.49 * root, 0.18, 1.31);
  const flanges = 4 * lost(dims.flangeWidth / 2, dims.flangeThickness, s.flangeSlenderness, 0.56 * root, 0.22, 1.49);
  return { Pn: Fcr * (s.A - web - flanges), slenderness, Fcr, weakAxis: s.ry <= s.rx };
}

/** Moment (N·mm), shear (N), deflection (mm) at x for a point load P (N) and a spread load w (N/mm). */
function textbook(support, L, P, w, EI) {
  const at = {
    "simply-supported": (x) => { const a = Math.min(x, L - x); return { M: (P * a) / 2 + (w * x * (L - x)) / 2, V: (x < L / 2 ? P / 2 : -P / 2) + w * (L / 2 - x), d: (P * a * (3 * L ** 2 - 4 * a ** 2)) / (48 * EI) + (w * x * (L ** 3 - 2 * L * x ** 2 + x ** 3)) / (24 * EI) }; },
    cantilever: (x) => ({ M: -P * (L - x) - (w * (L - x) ** 2) / 2, V: P + w * (L - x), d: (P * x ** 2 * (3 * L - x)) / (6 * EI) + (w * x ** 2 * (6 * L ** 2 - 4 * L * x + x ** 2)) / (24 * EI) }),
    fixed: (x) => { const a = Math.min(x, L - x); return { M: P * (a / 2 - L / 8) + w * ((x * (L - x)) / 2 - L ** 2 / 12), V: (x < L / 2 ? P / 2 : -P / 2) + w * (L / 2 - x), d: (P * a ** 2 * (3 * L - 4 * a)) / (48 * EI) + (w * x ** 2 * (L - x) ** 2) / (24 * EI) }; },
  }[support];
  const points = Array.from({ length: 41 }, (_, i) => (L * i) / 40).map((x) => ({ x, ...at(x) }));
  // the shear steps at a midspan load, so that point is given twice: just before and at it
  if (P > 0 && support !== "cantilever") points.splice(20, 0, { ...points[20], V: points[20].V + P });
  const peak = (k) => Math.max(...points.map((p) => Math.abs(p[k])));
  return { points, M: peak("M"), V: peak("V"), d: peak("d") };
}

/** The same beam through the stiffness solver: 40 elements, spread load carried at the nodes. */
function solverPeaks(support, L, P, w, s, E) {
  const n = 40, m = (v) => v / 1000;
  const nodes = Array.from({ length: n + 1 }, (_, i) => ({ id: `N${i}`, x: m((L * i) / n), y: 0, z: 0 }));
  const members = Array.from({ length: n }, (_, i) => ({
    id: `M${i}`, nodeI: `N${i}`, nodeJ: `N${i + 1}`, area: s.A * 1e-6, momentI: s.Ix * 1e-12, Iy: s.Iy * 1e-12, elasticModulus: E * 1e6, allowableStress: 1e9, depthIn: m(s.Ix / s.Sx) * 2,
  }));
  const hold = ["x", "y", "z", "rx", "ry"], all = [...hold, "rz"];
  const supports = support === "cantilever" ? [{ nodeId: "N0", fixedDOF: all }]
    : support === "fixed" ? [{ nodeId: "N0", fixedDOF: all }, { nodeId: `N${n}`, fixedDOF: all }]
      : [{ nodeId: "N0", fixedDOF: hold }, { nodeId: `N${n}`, fixedDOF: ["y", "z", "rx", "ry"] }];
  const pointAt = support === "cantilever" ? n : n / 2;
  const loads = nodes.map((node, i) => ({ nodeId: node.id, Fy: -((w * L) / n) * (i === 0 || i === n ? 0.5 : 1) - (i === pointAt ? P : 0) }));
  const fea = runFEA({ nodes, members, loads, supports });
  if (!fea.ok) return { error: fea.error || "The solver could not solve this beam" };
  return { stress: Math.max(...fea.stresses.map((x) => x.combinedStress)) / 1e6, d: Math.max(...fea.displacements.map((x) => x.magnitude)) * 1000 };
}

const given = (v) => v !== undefined && v !== null && String(v).trim() !== "";
const refuse = (field, error) => ({ ok: false, field, error });

/** Read what was typed. Anything half stated is refused by name, never guessed or skipped. */
function readInputs(raw, materials) {
  const need = (key, label, lo, hi) => {
    const v = Number(raw[key]);
    if (!given(raw[key]) || !Number.isFinite(v)) throw Object.assign(new Error(`Give the ${label}.`), { field: key });
    if (v < lo || v > hi) throw Object.assign(new Error(`The ${label} should be between ${lo} and ${hi}.`), { field: key });
    return v;
  };
  const maybe = (key, label, lo, hi) => (given(raw[key]) ? need(key, label, lo, hi) : null);
  const bad = (field, msg) => { throw Object.assign(new Error(msg), { field }); };
  const spanMm = need("spanMm", "span (mm)", 100, 50000);
  if (!SUPPORTS.includes(raw.support)) bad("support", "Choose how the beam is held.");
  const material = materials[raw.material];
  if (!material) bad("material", "Choose a material.");
  if (material.category !== "metal") bad("material", `${material.label} is not checked here. This sheet covers metals; concrete, wood and plastics need their own rules.`);
  const shape = given(raw.shape) && raw.shape !== "custom" ? SHAPES.find((x) => x.id === raw.shape) : null;
  if (given(raw.shape) && raw.shape !== "custom" && !shape) bad("shape", "That section is not in the table.");
  if (!given(raw.shape) && !given(raw.height)) bad("shape", "Choose a section, or type your own sizes.");
  const dims = shape || { height: need("height", "section depth (mm)", 40, 3000), flangeWidth: need("flangeWidth", "flange width (mm)", 10, 2000), flangeThickness: need("flangeThickness", "flange thickness (mm)", 1, 200), webThickness: need("webThickness", "web thickness (mm)", 1, 200) };
  if (2 * dims.flangeThickness >= dims.height) bad("flangeThickness", "The two flanges are thicker than the beam is tall.");
  if (dims.webThickness >= dims.flangeWidth) bad("webThickness", "The web is wider than the flanges.");
  if (spanMm < 2 * dims.height) bad("spanMm", "The span is less than twice the depth, so this is not a beam. Check the units.");
  const pointKn = maybe("pointKn", "point load (kN)", 0, 1e6) || 0, spreadKnM = maybe("spreadKnM", "spread load (kN/m)", 0, 1e5) || 0;
  if (!(pointKn > 0) && !(spreadKnM > 0)) bad("pointKn", "Give a point load, a spread load, or both.");
  const braceMm = maybe("braceMm", "side brace spacing (mm)", 1, 50000);
  const axialKn = maybe("axialKn", "axial load (kN)", 0, 1e6), K = maybe("K", "K factor", 0.5, 3);
  const code = CODE_STEELS.has(raw.material);
  if (axialKn > 0 && K === null) bad("K", "An axial load needs a K factor. 1.0 is pinned at both ends, 2.0 is free at one end.");
  if (axialKn > 0 && !code) bad("axialKn", "The axial check covers A36 and A992 steel only.");
  const boltKeys = ["boltDiaIn", "boltCount", "boltKn"];
  let bolts = null;
  if (boltKeys.some((k) => given(raw[k]))) {
    bolts = { diameterIn: need("boltDiaIn", "bolt diameter (in)", 0.5, 1.5), count: need("boltCount", "number of bolts", 1, 200), demandKn: need("boltKn", "shear on the bolts (kN)", 0.001, 1e6), grade: String(raw.boltGrade || ""), planes: String(raw.boltPlanes || "") };
    if (!Number.isInteger(bolts.count)) bad("boltCount", "The number of bolts must be a whole number.");
    if (!["a307", "a325", "a490"].includes(bolts.grade)) bad("boltGrade", "Choose the bolt grade.");
    if (!["single", "double"].includes(bolts.planes)) bad("boltPlanes", "Choose single or double shear.");
  }
  return { shape, dims, spanMm, support: raw.support, materialId: raw.material, material, code, pointKn, spreadKnM, braceMm, axialKn: axialKn || 0, K, deflectionRatio: maybe("deflectionRatio", "deflection limit", 50, 2000), requiredSf: maybe("requiredSf", "required safety factor", 1, 20), bolts };
}

function work(inp) {
  const { dims, material, spanMm: L, support } = inp;
  const E = material.E, Fy = material.yield, s = sectionOf(dims);
  const selfKnM = (s.A * 1e-6 * material.density * 9.80665) / 1000;
  const P = inp.pointKn * 1000, w = inp.spreadKnM + selfKnM; // kN/m is N/mm
  const load = textbook(support, L, P, w, E * s.Ix);
  const Lb = Math.min(inp.braceMm || L, L), stress = load.M / s.Sx;
  const checks = [], notChecked = [...NOT_CHECKED];
  const add = (id, label, clause, demand, capacity, unit, note, values = {}) => checks.push({ id, label, clause, demand, capacity, unit, eta: demand / capacity, pass: demand <= capacity, note, values });
  let Mc = null;
  if (inp.code) {
    const m = momentStrength(s, E, Fy, Lb);
    if (m.error) return { error: m.error, field: "webThickness" };
    Mc = m.Mn / OMEGA;
    add("bending", "Bending", "AISC 360 F2, F3", load.M, Mc, "moment", `Limited by ${m.limit}`, { Mp: m.Mp, Mn: m.Mn, Lb, Lp: m.Lp, Lr: m.Lr, omega: OMEGA, limit: m.limit, braced: inp.braceMm != null });
    const v = shearStrength(s, E, Fy, !!inp.shape);
    add("shear", "Shear in the web", "AISC 360 G2", load.V, v.Vn / v.omega, "force", "0.6 Fy on the web area", { Vn: v.Vn, omega: v.omega, Aw: s.Aw });
  } else {
    add("bending", "Bending stress", "Yield only", stress, Fy, "stress", "No safety factor in this number", { M: load.M, Sx: s.Sx });
    add("shear", "Shear stress", "Yield only", load.V / s.Aw, 0.577 * Fy, "stress", "No safety factor in this number", { V: load.V, Aw: s.Aw });
    notChecked.unshift("Side buckling and flange buckling, which can fail a beam before it yields");
  }
  if (inp.axialKn > 0) {
    const Pr = inp.axialKn * 1000, a = axialStrength(s, dims, E, Fy, inp.K * L), Pc = a.Pn / OMEGA;
    add("axial", "Axial load", "AISC 360 E3, E7", Pr, Pc, "force", `Buckles ${a.weakAxis ? "sideways, about the weak axis" : "about the strong axis"}`, { K: inp.K, KL: inp.K * L, slenderness: a.slenderness, Fcr: a.Fcr, Pn: a.Pn, omega: OMEGA });
    const Pe = (Math.PI ** 2 * E * s.Ix) / (inp.K * L) ** 2, room = 1 - (1.6 * Pr) / Pe, B1 = room > 0 ? 1 / room : Infinity;
    const p = Pr / Pc, b = (B1 * load.M) / Mc, sum = p >= 0.2 ? p + (8 / 9) * b : p / 2 + b;
    add("combined", "Axial with bending", "AISC 360 H1", Number.isFinite(sum) ? sum : 99, 1, "ratio", "Both loads act together, bending grown by the axial load", { axialShare: p, bendingShare: b, B1: Number.isFinite(B1) ? B1 : null });
  }
  if (inp.requiredSf) add("sf", "Safety factor you asked for", "Your limit", inp.requiredSf, Fy / stress, "ratio", "Yield strength over bending stress", { stress });
  if (inp.deflectionRatio) add("deflection", "Deflection", `Your limit, L/${inp.deflectionRatio}`, load.d, L / inp.deflectionRatio, "length", "Under all the loads on the sheet", { ratio: L / load.d });
  else notChecked.unshift("Deflection: you gave no limit");
  if (inp.bolts) {
    const b = boltedConnection({ boltDiameter: inp.bolts.diameterIn, boltGrade: inp.bolts.grade, numBolts: inp.bolts.count, loadType: inp.bolts.planes, threads: "included" });
    if (b.error) return { error: b.error, field: "boltDiaIn" };
    add("bolts", "Bolts in shear", "AISC 360 J3.6", inp.bolts.demandKn * 1000, b.allowableKips * KN_PER_KIP * 1000, "force", "Threads taken as in the shear plane", { perBolt: b.perBoltKips * KN_PER_KIP * 1000, count: inp.bolts.count });
    notChecked.unshift("Bearing, tear-out and block shear in the bolted plates");
  }
  return { s, selfKnM, load, stress, checks, notChecked, E, Fy, P, w };
}

const worstOf = (checks) => checks.reduce((a, b) => (b.eta > a.eta ? b : a));

/** Work the whole sheet. Returns { ok:false, field, error } when an input is missing or outside the method. */
export function beamSheet(raw = {}, materials = {}) {
  let inp;
  try { inp = readInputs(raw, materials); } catch (e) { return refuse(e.field || null, e.message); }
  const r = work(inp);
  if (r.error) return refuse(r.field, r.error);
  const fea = solverPeaks(inp.support, inp.spanMm, r.P, r.w, r.s, r.E);
  if (fea.error) return refuse(null, fea.error);
  const off = Math.max(Math.abs(fea.stress / r.stress - 1), Math.abs(fea.d / r.load.d - 1));
  const governing = worstOf(r.checks), agrees = off <= 0.02;
  const verdict = governing.eta > 1 ? "FAIL" : !agrees ? "RECHECK" : inp.code ? "PASS" : "YIELD_ONLY";
  const { A, Ix, Iy, Sx, Zx, rx, ry, J } = r.s;
  return {
    ok: true,
    result: {
      verdict, governing: governing.id, checks: r.checks, notChecked: r.notChecked,
      inputs: { shape: inp.shape?.id || "custom", dims: { height: inp.dims.height, flangeWidth: inp.dims.flangeWidth, flangeThickness: inp.dims.flangeThickness, webThickness: inp.dims.webThickness }, spanMm: inp.spanMm, support: inp.support, material: inp.materialId, pointKn: inp.pointKn, spreadKnM: inp.spreadKnM, braceMm: inp.braceMm, axialKn: inp.axialKn, K: inp.K, deflectionRatio: inp.deflectionRatio, requiredSf: inp.requiredSf, bolts: inp.bolts },
      section: { A, Ix, Iy, Sx, Zx, rx, ry, J, kgPerM: A * 1e-6 * inp.material.density },
      material: { id: inp.materialId, label: inp.material.label, E: r.E, Fy: r.Fy },
      loads: { selfKnM: r.selfKnM, M: r.load.M, V: r.load.V, deflection: r.load.d, stress: r.stress },
      diagram: r.load.points,
      solver: { stress: fea.stress, deflection: fea.d, differencePct: off * 100, agrees },
      basis: inp.code ? "AISC 360-16, allowable strength (ASD)" : "Yield only, no design code",
    },
  };
}

/** Lightest table section that passes every check on the sheet, with the lighter ones that came closest. */
export function lightestShape(raw = {}, materials = {}) {
  if (!CODE_STEELS.has(raw.material)) return refuse("material", "Finding a section works for A36 and A992 steel.");
  const tried = [];
  for (const shape of [...SHAPES].sort((a, b) => a.lbPerFt - b.lbPerFt || a.height - b.height)) {
    let inp;
    try { inp = readInputs({ ...raw, shape: shape.id }, materials); } catch (e) {
      if (e.field === "spanMm" && tried.length) continue;
      return refuse(e.field || null, e.message);
    }
    const r = work(inp);
    if (r.error) continue;
    const g = worstOf(r.checks);
    tried.push({ id: shape.id, kgPerM: r.s.A * 1e-6 * inp.material.density, eta: g.eta, governing: g.label, pass: g.eta <= 1 });
  }
  const i = tried.findIndex((t) => t.pass);
  if (i < 0) {
    const bolts = given(raw.boltKn) && tried.length > 0 && tried.every((t) => t.governing === "Bolts in shear");
    return { ok: true, result: { pick: null, tried: tried.length, reason: bolts ? "No section can pass while the bolts are too weak. Fix the bolts first." : "No section in the table passes. Shorten the span, add side braces, or enter a custom section." } };
  }
  return { ok: true, result: { pick: tried[i], lighter: tried.slice(0, i).sort((a, b) => a.eta - b.eta).slice(0, 2), next: tried.slice(i + 1).filter((t) => t.pass).slice(0, 2), tried: tried.length } };
}
