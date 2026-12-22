// server/lib/conkay/sheetmetal/duct.js
//
// HVAC duct takeoff for a sheet-metal shop estimator: each piece's flat
// patterns, the seam and connector allowances the shop sets, gauge and
// reinforcement from the shop's own chart (by duct size and pressure class),
// then sheets from a stock size (simple rectangular nesting), weight and scrap.
//
// Sources, in order, and nothing else:
//   - the shop's saved chart (gauge.js table with its ductConstruction rows):
//     gauge, thickness, weight per area, reinforcement, and the bend radius and
//     K-factor when the chart gives them;
//   - values the estimator enters for the job: pressure class, seam and
//     connector allowances, stock sheet, vane spacing, gore allowance, and any
//     radius / K-factor the chart lacks;
//   - geometry: the slice-1 bend engine (bend.js) for brake bends and rolled
//     arcs, and plane geometry for panels, cheeks and gores.
// No standard's table is built in. A missing input is returned as a need, with
// what to supply; nothing is computed in its place.
//
// Pieces (lengths in the chart's thickness units; sizes are inside, airway
// dimensions unless job.sizeBasis is "outside"):
//   rect_straight        { width, height, length }
//   round_straight       { diameter, length }
//   rect_elbow radius    { style: "radius", width (in the plane of the turn), height, throatRadius, angleDeg? = 90 }
//   rect_elbow square    { style: "square_throat", width, height, legIn? = 0, legOut? = 0, vaneSpacing? }
//   round_elbow          { diameter, angleDeg, centerlineRadius, gores }
//   rect_transition      { from: { width, height }, to: { width, height }, length, offset?: { x, y } }
//   rect_round_transition{ from: { width, height }, toDiameter, length, offset?: { x, y }, divisions? = 6 }
//   rect_offset          { width, height, length, offset: { x, y } }
//   round_offset         { diameter, offset, length, centerlineRadius, gores }
// Every piece takes qty (default 1) and an optional label.

import { bendGeometry, flatPattern, BendInputError } from "./bend.js";
import { lookupGauge } from "./gauge.js";
import { constructionFor, bandLabel } from "./duct-chart.js";

export class DuctInputError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const fail = (code, message) => { throw new DuctInputError(code, message); };

const DEG = Math.PI / 180;
const TOL = 1e-9;
const round = (x, d = 6) => Math.round(x * 10 ** d) / 10 ** d;
const pos = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
const nonNeg = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;

export const PIECE_KINDS = Object.freeze(["rect_straight", "round_straight", "rect_elbow", "round_elbow", "rect_transition", "rect_round_transition", "rect_offset", "round_offset"]);
export const SEAM_TYPES = Object.freeze(["pittsburgh", "snap_lock"]);
export const CONNECTOR_TYPES = Object.freeze(["slip_drive"]);
export const CONSTRUCTIONS = Object.freeze(["two_L", "one_piece"]);
const MAX_PIECES = 200;
const MAX_QTY = 1000;

export const DUCT_FORMULAS = Object.freeze({
  rectStraight: "across = flat length of the folded section (bend engine, inside mold lines) + seam pocket p + seam flange f; along = L + 2·e",
  roundStraight: "C = 4 · BA(90°, R = D/2, K_roll) = 2π·(D/2 + K_roll·T); across = C + p + f; along = L + 2·e",
  radiusElbowCheek: "cheek area = θ/2 · (ro² − ri²) + 2·e·(ro − ri), ri = rt − f, ro = rt + W + f (cheeks carry the seam flange)",
  radiusElbowHeel: "heel length = BA(θ, R = rt + W, K_roll) + 2·e = θ·(rt + W + K_roll·T) + 2·e; width = H + 2·p",
  radiusElbowThroat: "throat length = BA(θ, R = rt − T, K_roll) + 2·e = θ·(rt − T + K_roll·T) + 2·e; width = H + 2·p",
  squareElbowCheek: "cheek outline = W×W turn + W×a inlet leg + b×W outlet leg, heel and throat edges grown by f, ends by e; area by the shoelace formula",
  squareElbowHeel: "heel flat = bend engine, one 90° bend, flanges [W + a, W + b] to the inside mold line; length + 2·e; width = H + 2·p",
  squareElbowThroat: "throat flat = bend engine, one 90° bend, flanges [a, b] to the outside mold line (the airway is on the outside of this bend); length + 2·e",
  vanes: "vanes n = ⌊W·√2 ÷ s⌋, each H long; 2 rails each W·√2 long",
  goreFull: "full gore: h(φ) = 2·tan(α/2)·(CLR − r·cos φ) + 2·g, r = D/2 + K_roll·T; area = (C + p + f) · (2·tan(α/2)·CLR + 2·g)",
  goreEnd: "end gore: h(φ) = tan(α/2)·(CLR − r·cos φ) + g + e; area = (C + p + f) · (tan(α/2)·CLR + g + e); α = θ / (gores − 1)",
  panel: "flat panel between two parallel edges a (inlet) and b (outlet): d = |v − (v·u)u|, v = P2a − P1a, u = inlet edge direction; area = (a + b)/2 · d before allowances; each edge then moved out by its allowance",
  rectToRound: "triangulation: each rect corner fans to its quarter of the outlet circle (divisions per quarter), flat triangles join each rect edge to the circle; triangles unfolded edge to edge (true lengths kept); allowance strips = edge length × allowance",
  roundOffset: "(2R − d)·cos β + L·sin β = 2R → β = atan2(L, 2R − d) − acos(2R / √((2R − d)² + L²)); straight S = (L − 2R·sin β) / cos β",
  reinforcement: "intermediate reinforcement members = max(0, ⌈L ÷ spacing⌉ − 1) (chart spacing)",
  nesting: "shelf nesting, first fit by decreasing height, of each part's bounding rectangle on the stock sheet; 90° rotation allowed; no gap or kerf",
  weight: "part weight = part area × weight per area (chart); sheet weight = sheets × sheet area × weight per area; scrap = 1 − Σ part area ÷ (sheets × sheet area)",
});

const BASE_ASSUMPTIONS = Object.freeze([
  "a takeoff for estimating and cutting: it is not a check that the duct meets any construction standard, and nothing here certifies a design",
  "seam and connector allowances are the shop's values as entered; they are added to the flat patterns, not checked against tooling",
  "panels, cheeks and gores are developed on the airway (inside) surface; brake bends and rolled arcs use the bend engine's neutral fibre",
]);

// ── geometry helpers ─────────────────────────────────────────────────

const polyArea = (pts) => {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length]; a += x1 * y2 - x2 * y1; }
  return Math.abs(a) / 2;
};
const bbox = (pts) => {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
};
/** Shift a polygon so its bounding box starts at (0, 0); round for output. */
const normalise = (pts) => { const b = bbox(pts); return pts.map(([x, y]) => [round(x - b.minX), round(y - b.minY)]); };

/** Offset a convex counter-clockwise polygon outward, each edge i by d[i]. */
export function offsetConvex(pts, d) {
  const n = pts.length;
  const lines = pts.map((p, i) => {
    const q = pts[(i + 1) % n];
    const dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy);
    const nx = dy / len, ny = -dx / len; // outward normal of a CCW polygon
    return { p: [p[0] + nx * d[i], p[1] + ny * d[i]], dir: [dx / len, dy / len] };
  });
  return lines.map((l, i) => {
    const prev = lines[(i - 1 + n) % n];
    const den = prev.dir[0] * l.dir[1] - prev.dir[1] * l.dir[0];
    if (Math.abs(den) < TOL) return l.p; // parallel neighbours: the moved start point
    const t = ((l.p[0] - prev.p[0]) * l.dir[1] - (l.p[1] - prev.p[1]) * l.dir[0]) / den;
    return [prev.p[0] + prev.dir[0] * t, prev.p[1] + prev.dir[1] * t];
  });
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const triArea3 = (a, b, c) => len3(cross(sub(b, a), sub(c, a))) / 2;

/** Develop a flat panel bounded by two parallel 3D edges (inlet P1a→P1b, outlet P2a→P2b). CCW 2D quad. */
export function developPanel(P1a, P1b, P2a, P2b) {
  const e1 = sub(P1b, P1a), a = len3(e1), u = e1.map((x) => x / a);
  const b = len3(sub(P2b, P2a));
  const v = sub(P2a, P1a), along = dot(v, u);
  const perp = len3(sub(v, u.map((x) => x * along)));
  return { a, b, along, d: perp, quad: [[0, 0], [a, 0], [along + b, perp], [along, perp]], area: ((a + b) / 2) * perp };
}

/** Place a point at distances dp from p and dq from q, on the side of line pq away from `away`. */
function placeOpposite(p, q, dp, dq, away) {
  const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy);
  const x = (dp * dp - dq * dq + L * L) / (2 * L);
  const h = Math.sqrt(Math.max(0, dp * dp - x * x));
  const ux = dx / L, uy = dy / L;
  const base = [p[0] + ux * x, p[1] + uy * x];
  const c1 = [base[0] - uy * h, base[1] + ux * h], c2 = [base[0] + uy * h, base[1] - ux * h];
  const side = (pt) => Math.sign(dx * (pt[1] - p[1]) - dy * (pt[0] - p[0]));
  return side(c1) !== side(away) ? c1 : c2;
}

// ── nesting ──────────────────────────────────────────────────────────

/**
 * Shelf nesting of bounding rectangles on stock sheets (x along the sheet length, y across its width).
 * parts: [{ ref, w, l }] → { sheets, placements: [{ ref, sheet, x, y, dx, dy, rotated }], doesNotFit: [ref] }
 */
export function nestRectangles(parts, sheet) {
  const Ls = sheet.length, Ws = sheet.width;
  const oriented = [], doesNotFit = [];
  for (const p of parts) {
    const opts = [{ dx: p.l, dy: p.w, rotated: false }, { dx: p.w, dy: p.l, rotated: true }].filter((o) => o.dx <= Ls + TOL && o.dy <= Ws + TOL);
    if (!opts.length) { doesNotFit.push(p.ref); continue; }
    opts.sort((a, b) => a.dy - b.dy || a.dx - b.dx);
    oriented.push({ ...p, ...opts[0] });
  }
  oriented.sort((a, b) => b.dy - a.dy || b.dx - a.dx);
  const sheets = [], placements = [];
  for (const p of oriented) {
    let placed = false;
    for (let s = 0; s < sheets.length && !placed; s++) {
      const sh = sheets[s];
      for (const shelf of sh.shelves) {
        if (p.dy <= shelf.h + TOL && shelf.x + p.dx <= Ls + TOL) {
          placements.push({ ref: p.ref, sheet: s + 1, x: round(shelf.x), y: round(shelf.y), dx: round(p.dx), dy: round(p.dy), rotated: p.rotated });
          shelf.x += p.dx; placed = true; break;
        }
      }
      if (!placed && sh.y + p.dy <= Ws + TOL) {
        sh.shelves.push({ y: sh.y, h: p.dy, x: p.dx });
        placements.push({ ref: p.ref, sheet: s + 1, x: 0, y: round(sh.y), dx: round(p.dx), dy: round(p.dy), rotated: p.rotated });
        sh.y += p.dy; placed = true;
      }
    }
    if (!placed) {
      sheets.push({ shelves: [{ y: 0, h: p.dy, x: p.dx }], y: p.dy });
      placements.push({ ref: p.ref, sheet: sheets.length, x: 0, y: 0, dx: round(p.dx), dy: round(p.dy), rotated: p.rotated });
    }
  }
  return { sheets: sheets.length, placements, doesNotFit };
}

// ── units ────────────────────────────────────────────────────────────

/** Factor from (length unit)² to the area unit of a weight-per-area unit. */
export function areaFactor(lengthUnit, wpaUnit) {
  const w = String(wpaUnit || "").replace(/2/g, "²").replace(/\s/g, "");
  const table = { in: { "lb/ft²": 1 / 144, "kg/m²": 0.00064516 }, mm: { "lb/ft²": 1 / 92903.04, "kg/m²": 1e-6 } };
  return table[lengthUnit]?.[w] ?? null;
}

// ── input checks ─────────────────────────────────────────────────────

const req = (v, what) => { if (!pos(v)) fail("piece_input", `${what} must be a positive number`); return v; };
const opt0 = (v, what) => { if (v === undefined || v === null) return 0; if (!nonNeg(v)) fail("piece_input", `${what} must be a number ≥ 0`); return v; };

function checkPiece(p, i) {
  const at = `piece ${i + 1}`;
  if (!p || typeof p !== "object" || !PIECE_KINDS.includes(p.kind)) fail("piece_kind", `${at}: kind must be one of ${PIECE_KINDS.join(", ")}`);
  const qty = p.qty === undefined ? 1 : p.qty;
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) fail("piece_input", `${at}: qty must be a whole number from 1 to ${MAX_QTY}`);
  const label = typeof p.label === "string" && p.label.trim() ? p.label.trim().slice(0, 80) : null;
  const c = { kind: p.kind, qty, label };
  const off = (o) => ({ x: o?.x === undefined ? 0 : Number(o.x), y: o?.y === undefined ? 0 : Number(o.y) });
  switch (p.kind) {
    case "rect_straight": Object.assign(c, { width: req(p.width, `${at} width`), height: req(p.height, `${at} height`), length: req(p.length, `${at} length`) }); break;
    case "round_straight": Object.assign(c, { diameter: req(p.diameter, `${at} diameter`), length: req(p.length, `${at} length`) }); break;
    case "rect_elbow":
      if (p.style === "radius") {
        const angleDeg = p.angleDeg === undefined ? 90 : p.angleDeg;
        if (!(pos(angleDeg) && angleDeg < 180)) fail("piece_input", `${at}: angleDeg must be between 0 and 180`);
        Object.assign(c, { style: "radius", width: req(p.width, `${at} width`), height: req(p.height, `${at} height`), throatRadius: req(p.throatRadius, `${at} throatRadius`), angleDeg });
      } else if (p.style === "square_throat") {
        Object.assign(c, { style: "square_throat", width: req(p.width, `${at} width`), height: req(p.height, `${at} height`), legIn: opt0(p.legIn, `${at} legIn`), legOut: opt0(p.legOut, `${at} legOut`), vaneSpacing: p.vaneSpacing === undefined ? null : req(p.vaneSpacing, `${at} vaneSpacing`) });
      } else fail("piece_input", `${at}: rect_elbow style must be "radius" or "square_throat"`);
      break;
    case "round_elbow":
    case "round_offset": {
      const gores = p.gores;
      if (!Number.isInteger(gores) || gores < 2 || gores > 20) fail("piece_input", `${at}: gores must be a whole number from 2 to 20`);
      Object.assign(c, { diameter: req(p.diameter, `${at} diameter`), centerlineRadius: req(p.centerlineRadius, `${at} centerlineRadius`), gores });
      if (p.kind === "round_elbow") {
        if (!(pos(p.angleDeg) && p.angleDeg <= 180)) fail("piece_input", `${at}: angleDeg must be in (0, 180]`);
        c.angleDeg = p.angleDeg;
      } else Object.assign(c, { offset: req(p.offset, `${at} offset`), length: req(p.length, `${at} length`) });
      break;
    }
    case "rect_transition":
      Object.assign(c, { from: { width: req(p.from?.width, `${at} from.width`), height: req(p.from?.height, `${at} from.height`) }, to: { width: req(p.to?.width, `${at} to.width`), height: req(p.to?.height, `${at} to.height`) }, length: req(p.length, `${at} length`), offset: off(p.offset) });
      break;
    case "rect_round_transition": {
      const divisions = p.divisions === undefined ? 6 : p.divisions;
      if (!Number.isInteger(divisions) || divisions < 2 || divisions > 48) fail("piece_input", `${at}: divisions must be a whole number from 2 to 48`);
      Object.assign(c, { from: { width: req(p.from?.width, `${at} from.width`), height: req(p.from?.height, `${at} from.height`) }, toDiameter: req(p.toDiameter, `${at} toDiameter`), length: req(p.length, `${at} length`), offset: off(p.offset), divisions });
      break;
    }
    case "rect_offset":
      Object.assign(c, { width: req(p.width, `${at} width`), height: req(p.height, `${at} height`), length: req(p.length, `${at} length`), offset: off(p.offset) });
      break;
    default: break;
  }
  if (c.offset && typeof c.offset === "object" && ![c.offset.x, c.offset.y].every(Number.isFinite)) fail("piece_input", `${at}: offset x and y must be numbers`);
  return c;
}

/** The size the chart is read at, and the shape of chart rows to read. */
function chartKey(p) {
  switch (p.kind) {
    case "rect_straight": case "rect_elbow": case "rect_offset": return { shape: "rect", size: Math.max(p.width, p.height) };
    case "rect_transition": return { shape: "rect", size: Math.max(p.from.width, p.from.height, p.to.width, p.to.height) };
    case "rect_round_transition": return { shape: "rect", size: Math.max(p.from.width, p.from.height, p.toDiameter) };
    default: return { shape: "round", size: p.diameter };
  }
}

// ── the takeoff ──────────────────────────────────────────────────────

// What the chart is: the shop's own, or a labelled reference chart (duct-reference.js) a user picked.
const isReference = (table) => table?.source?.kind === "reference";
function chartAssumptions(table) {
  if (!isReference(table)) return ["gauge and reinforcement come only from the shop's chart, by the duct's longest side (or diameter) at exactly the job's pressure class"];
  return [
    "gauge comes only from the reference chart, by the duct's diameter (round) or longest side (rect) in a size band it prints, at a pressure it prints; nothing beyond its largest printed size or highest printed pressure is extrapolated",
    "toward the heavier spec, never lighter: a size between two printed bands takes the next band up, and a pressure under the lowest printed pressure takes that pressure's column; each piece says when this happened",
    "the reference chart covers only duct that needs no reinforcement; reinforcement and anything it does not print need the shop's own chart",
    ...(Array.isArray(table.source.notes) ? table.source.notes : []),
  ];
}

// ── explicitly-requested defaults ────────────────────────────────────
//
// Defaults are applied ONLY when the caller explicitly asks
// (job.useDefaults === true — the panel's "use suggested defaults"
// control, or an API/chat caller saying so). A missing input without
// that flag is still a need, exactly as before: nothing is ever
// defaulted silently. Every applied default is labelled in the result
// (defaultsApplied: [{ field, value, why }], plus an assumptions line),
// and an explicitly entered value always overrides its default.
// The values are estimating starting points to confirm against the
// shop's tooling and the job spec — not a standard's table.

export function ductSuggestedDefaults(units = "in") {
  return units === "mm"
    ? { seam: { type: "pittsburgh", pocket: 25, flange: 6 }, connector: { type: "slip_drive", endAllowance: 25, driveExtra: 25 }, stock: { width: 1220, length: 2440 }, vaneSpacing: 100, goreAllowance: 6 }
    : { seam: { type: "pittsburgh", pocket: 1, flange: 0.25 }, connector: { type: "slip_drive", endAllowance: 1, driveExtra: 1 }, stock: { width: 48, length: 96 }, vaneSpacing: 4, goreAllowance: 0.25 };
}

/** Suggested brake K-factor by gauge (heavier gauge, neutral fibre further out), for a ~1×thickness radius. */
export function ductDefaultKFactor(gauge) {
  const g = Number.parseInt(String(gauge), 10);
  if (!Number.isFinite(g)) return 0.4;
  if (g >= 26) return 0.38;
  if (g >= 24) return 0.39;
  if (g >= 22) return 0.4;
  if (g >= 20) return 0.41;
  if (g >= 18) return 0.42;
  if (g >= 16) return 0.43;
  return 0.44;
}

/**
 * Fill missing job inputs from the suggested defaults. Mutates `job`
 * (already a copy) and returns the labelled defaultsApplied list.
 * Only undefined/null fields are filled: an entered value — even a
 * wrong one — is never replaced, it is reported as a need instead.
 */
function applyDuctDefaults(job, { table, units, pieces }) {
  const applied = [];
  const d = ductSuggestedDefaults(units);
  const u = units;
  const fill = (obj, key, value, field, why) => {
    if (obj[key] === undefined || obj[key] === null) { obj[key] = value; applied.push({ field, value, why }); }
  };
  const chartPressures = [...new Set((table?.ductConstruction?.rows || []).map((r) => r.pressureClass).filter(pos))].sort((a, b) => a - b);
  fill(job, "pressureClass", chartPressures[0] ?? 1, "job.pressureClass",
    chartPressures.length ? `lowest pressure class in the chart (${chartPressures[0]} ${table.ductConstruction.pressureUnits}); confirm against the job's duct specification` : "1 (no chart to read a class from); confirm against the job's duct specification");
  job.seam = { ...(job.seam || {}) };
  fill(job.seam, "type", d.seam.type, "job.seam.type", "pittsburgh longitudinal seam; confirm against the shop's seam machine");
  fill(job.seam, "pocket", d.seam.pocket, "job.seam.pocket", `suggested pocket allowance ${d.seam.pocket} ${u}; confirm against the shop's seam machine`);
  fill(job.seam, "flange", d.seam.flange, "job.seam.flange", `suggested flange allowance ${d.seam.flange} ${u}; confirm against the shop's seam machine`);
  job.connector = { ...(job.connector || {}) };
  fill(job.connector, "type", d.connector.type, "job.connector.type", "slip-and-drive transverse connector");
  fill(job.connector, "endAllowance", d.connector.endAllowance, "job.connector.endAllowance", `suggested end allowance ${d.connector.endAllowance} ${u} at each piece end; confirm against the shop's connector practice`);
  fill(job.connector, "driveExtra", d.connector.driveExtra, "job.connector.driveExtra", `suggested drive turn-over ${d.connector.driveExtra} ${u} per drive cleat`);
  job.stock = { ...(job.stock || {}) };
  fill(job.stock, "width", d.stock.width, "job.stock.width", `suggested stock sheet ${d.stock.width} × ${d.stock.length} ${u}; confirm the sheet size on hand`);
  fill(job.stock, "length", d.stock.length, "job.stock.length", `suggested stock sheet ${d.stock.width} × ${d.stock.length} ${u}; confirm the sheet size on hand`);
  if (pieces.some((p) => p.kind === "rect_elbow" && p.style === "square_throat" && p.vaneSpacing === null)) {
    fill(job, "vaneSpacing", d.vaneSpacing, "job.vaneSpacing", `suggested turning-vane spacing ${d.vaneSpacing} ${u} along the elbow diagonal; confirm with the shop`);
  }
  if (pieces.some((p) => p.kind === "round_elbow" || p.kind === "round_offset")) {
    fill(job, "goreAllowance", d.goreAllowance, "job.goreAllowance", `suggested gore joint allowance ${d.goreAllowance} ${u}; confirm against the shop's adjustable-elbow lock`);
  }
  fill(job, "sizeBasis", "inside", "job.sizeBasis", "sizes read as inside (airway) dimensions");
  if (pieces.some((p) => p.kind === "rect_straight")) {
    fill(job, "construction", "two_L", "job.construction", "straight rectangular duct as two L-shaped halves");
  }
  job.bend = { ...(job.bend || {}) };
  fill(job.bend, "rollKFactor", 0.5, "job.bend.rollKFactor", "rolled arcs developed on mid-thickness (K = 0.5)");
  return applied;
}

const defaultAssumptions = (applied) => applied.map((a) => `DEFAULT (explicitly requested, to confirm): ${a.field} = ${typeof a.value === "object" ? JSON.stringify(a.value) : a.value} — ${a.why}`);

function needsResult({ needs, job, pieces, chart, assumptions = [], table = null, defaultsApplied = [] }) {
  return {
    status: "needs_input",
    ...(isReference(table) ? { label: table.source.label } : {}),
    needs,
    message: `The takeoff needs ${needs.length} more input${needs.length === 1 ? "" : "s"} before it can compute anything: ${needs.map((n) => n.field).join(", ")}. Nothing was estimated in their place.`,
    inputs: { job, pieces },
    defaultsApplied,
    chart,
    assumptions: [...(isReference(table) ? [table.source.label] : []), ...BASE_ASSUMPTIONS, ...(table ? chartAssumptions(table) : []), ...defaultAssumptions(defaultsApplied), ...assumptions],
  };
}

/**
 * The takeoff. table: the shop's validated gauge table (with ductConstruction), or null when the shop has none.
 * chartRef: { tableId?, name } for the result. job: see the file header. pieces: the list above.
 * Returns { status: "complete", ... } or { status: "needs_input", needs: [{ field, why }], ... }.
 */
export function ductTakeoff({ table = null, chartRef = null, job = {}, pieces = [], missingChartMessage = null } = {}) {
  if (!Array.isArray(pieces) || pieces.length === 0) fail("pieces_required", "give at least one piece");
  if (pieces.length > MAX_PIECES) fail("pieces_required", `at most ${MAX_PIECES} pieces`);
  const ps = pieces.map(checkPiece);
  job = job && typeof job === "object" ? job : {};
  const chart = table ? { ...(chartRef || {}), name: table.name, material: table.material, source: table.source, units: table.units, role: isReference(table) ? "reference" : "shop", ...(isReference(table) ? { label: table.source.label } : {}) } : null;
  const units = table?.units?.thickness ?? null;
  // Explicit defaults only (job.useDefaults === true), on a copy so the
  // caller's job object is never mutated; each one labelled in the result.
  job = { ...job };
  const useDefaults = job.useDefaults === true;
  const defaultsApplied = useDefaults ? applyDuctDefaults(job, { table, units: units || "in", pieces: ps }) : [];
  if (table && job.units !== undefined && job.units !== units) fail("units_mismatch", `the shop chart is in ${units}; give the duct sizes in ${units} (job.units)`);
  const sizeBasis = job.sizeBasis === undefined ? "inside" : job.sizeBasis;
  if (!["inside", "outside"].includes(sizeBasis)) fail("job_input", 'job.sizeBasis must be "inside" (airway) or "outside"');
  const construction = job.construction === undefined ? "two_L" : job.construction;
  if (!CONSTRUCTIONS.includes(construction)) fail("job_input", `job.construction must be one of ${CONSTRUCTIONS.join(", ")}`);

  const needs = [];
  if (!table) needs.push({ field: "chart", why: missingChartMessage || "no shop chart: save your shop's galvanized chart, with its duct construction rows, using save-table" });
  else if (!table.ductConstruction) needs.push({ field: "chart.ductConstruction", why: `"${table.name}" has gauge rows but no duct construction rows (gauge and reinforcement by duct size and pressure class). Add them from your shop's chart and save the table again.` });
  if (!pos(job.pressureClass)) needs.push({ field: "job.pressureClass", why: `the pressure class the duct is built for${table?.ductConstruction ? ` (${table.ductConstruction.pressureUnits})` : ""}: it picks the gauge and reinforcement row in the shop's chart` });
  const seam = job.seam;
  if (!seam || !SEAM_TYPES.includes(seam.type) || !nonNeg(seam.pocket) || !nonNeg(seam.flange)) {
    needs.push({ field: "job.seam", why: `the longitudinal seam: { type: ${SEAM_TYPES.map((s) => `"${s}"`).join(" | ")}, pocket, flange }, the shop's allowance added on the female (pocket) and male (flange) edges` });
  }
  const conn = job.connector;
  if (!conn || !CONNECTOR_TYPES.includes(conn.type) || !nonNeg(conn.endAllowance) || (conn.driveExtra !== undefined && !nonNeg(conn.driveExtra))) {
    needs.push({ field: "job.connector", why: 'the transverse connector: { type: "slip_drive", endAllowance (added at each end of every piece), driveExtra? (added to each drive cleat\'s length) }' });
  }
  const stock = job.stock;
  if (!stock || !pos(stock.width) || !pos(stock.length)) needs.push({ field: "job.stock", why: "the stock sheet size { width, length } the parts are nested on" });
  if (ps.some((p) => p.kind === "rect_elbow" && p.style === "square_throat" && p.vaneSpacing === null) && !pos(job.vaneSpacing)) {
    needs.push({ field: "job.vaneSpacing", why: "the shop's turning-vane spacing along the elbow diagonal (or vaneSpacing on each square-throat elbow)" });
  }
  if (ps.some((p) => p.kind === "round_elbow" || p.kind === "round_offset") && !nonNeg(job.goreAllowance)) {
    needs.push({ field: "job.goreAllowance", why: "the allowance added at each gore-to-gore joint edge of a round elbow (the shop's adjustable-elbow lock)" });
  }
  if (isReference(table) && job.reinforcement !== undefined && job.reinforcement !== null && job.reinforcement !== false) {
    needs.push({ field: "chart", why: `this job asks for reinforcement; "${table.name}" covers only duct that needs none. Save your shop's own chart (gauge and reinforcement by size and pressure class) with save-table and run it on that` });
  }
  if (needs.length) return needsResult({ needs, job, pieces: ps, chart, table, defaultsApplied });

  // Chart rows for every piece; a class or size the chart does not cover is a need.
  const pc = job.pressureClass;
  const pu = table.ductConstruction.pressureUnits;
  const rowFor = ps.map((p) => {
    const key = chartKey(p);
    const toHeavier = isReference(table) ? { roundUpBetweenBands: true, lowestPressureBelow: true } : {};
    return { key, r: constructionFor(table, { shape: key.shape, pressureClass: pc, size: key.size }, toHeavier) };
  });
  rowFor.forEach(({ key, r }, i) => {
    const at = `piece ${i + 1} (${ps[i].kind}, ${key.shape} ${round(key.size, 4)} ${units})`;
    if (isReference(table) && r.status !== "ok") {
      // Beyond what the reference prints: never extrapolated; this job needs the shop's own chart.
      const covers = r.status === "no_rows_for_shape" ? `has no ${key.shape} rows`
        : r.status === "pressure_class_not_in_chart" ? `prints ${key.shape} duct only at ${r.available.join(" and ")} ${pu}, not ${pc} ${pu}`
          : r.status === "size_between_bands" ? `prints ${key.shape} duct at ${pc} ${pu} only in the size bands ${r.bands.join(", ")} (${units}); ${round(key.size, 4)} ${units} is between them`
            : `covers ${key.shape} duct only up to ${r.largest} ${units} at ${pc} ${pu}`;
      needs.push({ field: "chart", why: `${at}: "${table.name}" ${covers}, without reinforcement. Nothing beyond it is extrapolated: save your shop's own chart with save-table and run the takeoff on that` });
      return;
    }
    if (r.status === "no_rows_for_shape") needs.push({ field: `chart.ductConstruction.${key.shape}`, why: `${at}: the shop chart has no ${key.shape} rows` });
    if (r.status === "pressure_class_not_in_chart") needs.push({ field: "job.pressureClass", why: `${at}: the shop chart has no ${key.shape} rows at ${pc} ${pu}; it lists ${r.available.join(", ")} ${pu}` });
    if (r.status === "size_beyond_chart") needs.push({ field: `chart.ductConstruction.${key.shape}`, why: `${at}: the shop chart at ${pc} ${pu} covers ${key.shape} up to ${r.largest} ${units}` });
    if (r.status === "size_between_bands") needs.push({ field: `chart.ductConstruction.${key.shape}`, why: `${at}: the shop chart at ${pc} ${pu} has ${key.shape} bands ${r.bands.join(", ")} (${units}); this size is between them` });
  });
  if (needs.length) return needsResult({ needs: dedupe(needs), job, pieces: ps, chart, table, defaultsApplied });

  // Gauge rows: thickness, weight, and the bend radius / K-factor (job values first, then the chart).
  const gaugeInfo = new Map();
  for (const { r } of rowFor) {
    const g = r.row.gauge;
    if (gaugeInfo.has(g)) continue;
    const look = lookupGauge({ table, gauge: g });
    let R = job.bend?.insideRadius ?? look.results.minInsideRadius;
    let K = job.bend?.kFactor ?? look.results.kFactor;
    let rFrom = job.bend?.insideRadius !== undefined ? "job.bend.insideRadius" : "chart minInsideRadius";
    let kFrom = job.bend?.kFactor !== undefined ? "job.bend.kFactor" : "chart kFactor";
    if (useDefaults && !nonNeg(R)) {
      R = look.results.thickness; // 1× thickness
      rFrom = "default (explicitly requested): 1× thickness";
      defaultsApplied.push({ field: `job.bend.insideRadius (gauge ${g})`, value: R, why: `suggested brake inside radius 1× thickness for gauge ${g} (${R} ${units}); confirm against the brake tooling` });
    }
    if (useDefaults && !(pos(K) && K <= 0.5)) {
      K = ductDefaultKFactor(g);
      kFrom = `default (explicitly requested): K-factor for gauge ${g}`;
      defaultsApplied.push({ field: `job.bend.kFactor (gauge ${g})`, value: K, why: `suggested K-factor ${K} for gauge ${g} at a ~1×thickness radius; calibrate-k finds the shop's from a test bend` });
    }
    gaugeInfo.set(g, { look, T: look.results.thickness, R, K, rFrom, kFrom });
    if (!nonNeg(R)) needs.push({ field: "job.bend.insideRadius", why: `gauge ${g}: the chart gives no minimum inside radius; enter the radius your brake forms` });
    if (!(pos(K) && K <= 0.5)) needs.push({ field: "job.bend.kFactor", why: `gauge ${g}: the chart gives no K-factor; enter your shop's (calibrate-k finds it from a test bend)` });
  }
  if (needs.length) return needsResult({ needs: dedupe(needs), job, pieces: ps, chart, table, defaultsApplied });

  const kRoll = job.bend?.rollKFactor ?? 0.5;
  if (!(pos(kRoll) && kRoll <= 0.5)) fail("job_input", "job.bend.rollKFactor must be in (0, 0.5]");
  const env = { seam, e: conn.endAllowance, driveExtra: conn.driveExtra ?? null, construction, sizeBasis, units, kRoll, goreAllowance: job.goreAllowance ?? 0, vaneSpacing: job.vaneSpacing ?? null };

  const outPieces = ps.map((p, i) => {
    const { row, roundedUp, pressureUsed } = rowFor[i].r;
    const gi = gaugeInfo.get(row.gauge);
    let built;
    try { built = buildPiece(p, { ...env, T: gi.T, R: gi.R, K: gi.K }); } catch (e) {
      if (e instanceof BendInputError || e instanceof DuctInputError) fail(e.code, `piece ${i + 1} (${p.kind}): ${e.message}`);
      throw e;
    }
    const rf = row.reinforcement || null;
    const runLength = p.kind === "rect_straight" || p.kind === "round_straight" ? p.length : null;
    const reinforcement = rf
      ? { ...rf, ...(rf.spacing && runLength ? { intermediateMembers: Math.max(0, Math.ceil(runLength / rf.spacing - TOL) - 1), formula: DUCT_FORMULAS.reinforcement } : {}), from: "shop chart" }
      : { none: true, from: isReference(table) ? "reference chart (covers only duct that needs no reinforcement)" : "shop chart (no reinforcement listed for this row)" };
    return {
      piece: i + 1, kind: p.kind, ...(p.style ? { style: p.style } : {}), label: p.label, qty: p.qty, inputs: p,
      gauge: { gauge: row.gauge, thickness: gi.T, insideRadius: gi.R, kFactor: gi.K, radiusFrom: gi.rFrom, kFactorFrom: gi.kFrom, chartRow: { shape: row.shape, pressureClass: row.pressureClass, maxSize: row.maxSize, pressureUnits: pu, band: bandLabel(row), ...(row.minThickness !== undefined ? { minThickness: row.minThickness } : {}), ...(row.lightestGauge ? { lightestGauge: row.lightestGauge } : {}),
        ...(roundedUp ? { roundedUp: `${round(roundedUp.size, 4)} ${units} is between printed bands; rounded up to the "${roundedUp.band}" band (heavier)` } : {}),
        ...(pressureUsed !== undefined ? { pressureRoundedUp: `${pc} ${pu} is under the lowest printed pressure; used the ${pressureUsed} ${pu} column (heavier)` } : {}) } },
      reinforcement,
      parts: built.parts.map((part) => ({ ...part, qtyTotal: part.qty * p.qty })),
      ...(built.vanes ? { vanes: built.vanes } : {}),
      ...(built.solution ? { solution: built.solution } : {}),
      ends: built.ends,
      formulas: built.formulas.map((k) => ({ name: k, formula: DUCT_FORMULAS[k] })),
      assumptions: built.assumptions,
    };
  });

  // Cleats: half a joint set per rectangular end (one S-slip on the width, one drive on the height).
  const cleats = { sSlips: [], drives: [] };
  for (const op of outPieces) {
    for (const end of op.ends) {
      if (end.shape !== "rect") continue;
      for (let q = 0; q < op.qty; q++) {
        cleats.sSlips.push(round(end.width));
        cleats.drives.push(round(end.height + (env.driveExtra ?? 0)));
      }
    }
  }
  const cleatSummary = {
    sSlip: { count: cleats.sSlips.length, totalLength: round(cleats.sSlips.reduce((s, x) => s + x, 0)) },
    drive: { count: cleats.drives.length, totalLength: round(cleats.drives.reduce((s, x) => s + x, 0)), ...(env.driveExtra === null ? { note: "no drive turn-over added (connector.driveExtra not given)" } : { driveExtra: env.driveExtra }) },
    basis: "per rectangular piece end: one S-slip as long as the end's width and one drive as long as its height (+ driveExtra); two ends meeting make one joint's set (2 S-slips + 2 drives). Cleats are listed by length, not nested.",
  };

  // Nesting, weight and scrap, per gauge.
  const byGauge = new Map();
  for (const op of outPieces) {
    for (const part of op.parts) {
      if (!byGauge.has(op.gauge.gauge)) byGauge.set(op.gauge.gauge, []);
      for (let q = 0; q < part.qtyTotal; q++) byGauge.get(op.gauge.gauge).push({ ref: `${op.piece}:${part.name}${part.qtyTotal > 1 ? `#${q + 1}` : ""}`, w: part.blank.width, l: part.blank.length, area: part.area });
    }
  }
  const nesting = [];
  let partsWeight = 0, sheetsWeight = 0, weightUnits = null, weightKnown = true;
  for (const [gauge, list] of byGauge) {
    const gi = gaugeInfo.get(gauge);
    const n = nestRectangles(list, stock);
    const placedRefs = new Set(n.placements.map((p) => p.ref));
    const partArea = list.filter((p) => placedRefs.has(p.ref)).reduce((s, p) => s + p.area, 0);
    const sheetArea = n.sheets * stock.width * stock.length;
    const wpa = gi.look.results.weightPerArea;
    const f = wpa ? areaFactor(units, wpa.units) : null;
    const allArea = list.reduce((s, p) => s + p.area, 0);
    let weight = null;
    if (wpa && f !== null) {
      weight = { parts: round(allArea * f * wpa.value, 3), sheets: round(sheetArea * f * wpa.value, 3), units: wpa.units.replace(/\/.*$/, ""), weightPerArea: wpa, areaFactor: f };
      partsWeight += weight.parts; sheetsWeight += weight.sheets; weightUnits = weightUnits ?? weight.units;
      if (weightUnits !== weight.units) weightKnown = false;
    } else weightKnown = false;
    nesting.push({
      gauge, thickness: gi.T, sheet: { width: stock.width, length: stock.length },
      sheets: n.sheets, placements: n.placements, doesNotFit: n.doesNotFit,
      partArea: round(partArea), sheetArea: round(sheetArea), scrapPercent: sheetArea > 0 ? round((1 - partArea / sheetArea) * 100, 2) : null,
      weight: weight ?? { unavailable: true, reason: wpa ? `the chart's weight units (${wpa.units}) do not convert from ${units}²` : `"${table.name}" gives no weight per area (or density) for gauge ${gauge}` },
    });
  }
  const totalSheetArea = nesting.reduce((s, n) => s + n.sheetArea, 0);
  const totalPartArea = nesting.reduce((s, n) => s + n.partArea, 0);
  const doesNotFit = nesting.flatMap((n) => n.doesNotFit);

  return {
    status: "complete",
    ...(isReference(table) ? { label: table.source.label } : {}),
    chart,
    defaultsApplied,
    inputs: { job: { ...job, sizeBasis, construction, bend: { ...(job.bend || {}), rollKFactor: kRoll } }, pieces: ps },
    pieces: outPieces,
    cleats: cleatSummary,
    nesting,
    totals: {
      sheets: nesting.reduce((s, n) => s + n.sheets, 0),
      partArea: round(totalPartArea), sheetArea: round(totalSheetArea),
      scrapPercent: totalSheetArea > 0 ? round((1 - totalPartArea / totalSheetArea) * 100, 2) : null,
      weight: weightKnown && weightUnits ? { parts: round(partsWeight, 3), sheets: round(sheetsWeight, 3), units: weightUnits } : { unavailable: true, reason: "at least one gauge has no weight per area in the chart, or the units differ; see nesting[].weight" },
      ...(doesNotFit.length ? { doesNotFit, note: "these parts are larger than the stock sheet in both directions and are not in the sheet count" } : {}),
    },
    units: { length: units, area: `${units}²`, pressure: pu },
    formulas: { nesting: DUCT_FORMULAS.nesting, weight: DUCT_FORMULAS.weight },
    assumptions: [
      ...(isReference(table) ? [table.source.label] : []),
      ...BASE_ASSUMPTIONS,
      ...chartAssumptions(table),
      ...defaultAssumptions(defaultsApplied),
      `sizes are ${sizeBasis} dimensions${sizeBasis === "outside" ? " (converted to inside by subtracting 2·T)" : " (the airway)"}`,
      `straight rectangular duct is built as ${construction === "two_L" ? "two L-shaped halves, each with a pocket edge and a flange edge" : "one piece with three bends and one seam"}`,
      `rolled arcs (round duct, elbow wrappers, gores) use K_roll = ${kRoll}${job.bend?.rollKFactor === undefined ? " (mid-thickness, for a rolled radius much larger than the thickness)" : " (entered)"}`,
      "nesting places each part's bounding rectangle: true shapes (cheeks, gores, transitions) could nest tighter; no gap or kerf between parts",
    ],
    validation: {
      mathematical: { status: "checked", by: "server/tests/conkay-sheetmetal-duct.test.js", what: "hand-worked straight, round, elbow, gore, transition, offset and nesting cases; developed transitions keep their 3D true lengths and areas" },
      publishedReference: { status: "not_yet", reason: "no published worked takeoff has been read from its source and added to the benchmark suite" },
      shop: table.source.kind === "shop" ? { status: "shop_chart", citation: table.source.citation }
        : isReference(table) ? { status: "reference_values", citation: table.source.citation, note: table.source.label }
          : { status: "not_confirmed", note: "the chart is not marked as the shop's own" },
    },
  };
}

function dedupe(needs) {
  const seen = new Set();
  return needs.filter((n) => { const k = `${n.field}|${n.why}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

const rectPart = (name, qty, width, length, extra = {}) => ({
  name, qty, blank: { width: round(width), length: round(length) }, area: round(width * length),
  outline: { type: "polygon", points: [[0, 0], [round(width), 0], [round(width), round(length)], [0, round(length)]] }, ...extra,
});

/** One piece's parts. Throws DuctInputError / BendInputError on geometry that cannot be built. */
function buildPiece(p, c) {
  const { T, R, K, seam, e, units, kRoll } = c;
  const inside = (x) => (c.sizeBasis === "outside" ? x - 2 * T : x);
  const pf = seam.pocket + seam.flange;
  const assumptions = [];
  const sectionPart = (name, qty, flanges, alongLen) => {
    const fp = flatPattern({ thickness: T, insideRadius: R, kFactor: K, dimensionedTo: "inside", flanges, bends: flanges.slice(1).map(() => ({ bendAngleDeg: 90 })), units });
    const across = fp.results.blankLength + pf;
    return rectPart(name, qty, across, alongLen, {
      flatPattern: { blankLength: fp.results.blankLength, flats: fp.results.flats, bends: fp.results.bends, formula: fp.formulas.used },
      allowances: { pocket: seam.pocket, flange: seam.flange, endEach: e },
      bendLines: fp.results.bendLines.map((b) => ({ bend: b.bend, at: round(seam.pocket + b.centre), from: "pocket edge" })),
    });
  };

  switch (p.kind) {
    case "rect_straight": {
      const W = inside(p.width), H = inside(p.height);
      const along = p.length + 2 * e;
      const parts = c.construction === "two_L"
        ? [sectionPart("L-half", 2, [W, H], along)]
        : [sectionPart("wrap", 1, [W, H, W, H], along)];
      return { parts, ends: [{ shape: "rect", width: W, height: H }, { shape: "rect", width: W, height: H }], formulas: ["rectStraight"], assumptions };
    }
    case "round_straight": {
      const D = inside(p.diameter);
      const q = bendGeometry({ thickness: T, insideRadius: D / 2, kFactor: kRoll, bendAngleDeg: 90 });
      const C = 4 * q.BA;
      return { parts: [rectPart("round-body", 1, C + pf, p.length + 2 * e, { circumference: round(C), allowances: { pocket: seam.pocket, flange: seam.flange, endEach: e } })], ends: [{ shape: "round", diameter: D }, { shape: "round", diameter: D }], formulas: ["roundStraight"], assumptions: ["round duct ends carry the connector end allowance; slip-and-drive cleats are for rectangular ends only"] };
    }
    case "rect_elbow":
      return p.style === "radius" ? radiusElbow(p, c, inside) : squareElbow(p, c, inside);
    case "round_elbow": {
      const D = inside(p.diameter);
      return { parts: goredElbowParts(D, p.angleDeg, p.centerlineRadius, p.gores, c, "elbow"), ends: [{ shape: "round", diameter: D }, { shape: "round", diameter: D }], formulas: ["goreFull", "goreEnd"], assumptions: [] };
    }
    case "rect_transition":
      return transition({ W1: inside(p.from.width), H1: inside(p.from.height), W2: inside(p.to.width), H2: inside(p.to.height), L: p.length, ox: p.offset.x, oy: p.offset.y }, c);
    case "rect_offset": {
      const W = inside(p.width), H = inside(p.height);
      return transition({ W1: W, H1: H, W2: W, H2: H, L: p.length, ox: p.offset.x, oy: p.offset.y }, c);
    }
    case "rect_round_transition":
      return rectToRound({ W: inside(p.from.width), H: inside(p.from.height), D: inside(p.toDiameter), L: p.length, ox: p.offset.x, oy: p.offset.y, n: p.divisions }, c);
    case "round_offset": {
      const D = inside(p.diameter), Rc = p.centerlineRadius, d = p.offset, L = p.length;
      const rho = Math.hypot(2 * Rc - d, L);
      if (2 * Rc > rho + TOL) fail("offset_infeasible", `an offset of ${d} in ${L} cannot be made with ${Rc} centreline-radius elbows (it needs (2R − d)² + L² ≥ (2R)²)`);
      const beta = Math.atan2(L, 2 * Rc - d) - Math.acos(Math.min(1, (2 * Rc) / rho));
      const S = (L - 2 * Rc * Math.sin(beta)) / Math.cos(beta);
      if (!(beta > TOL) || S < -TOL) fail("offset_infeasible", `an offset of ${d} in ${L} with ${Rc} centreline-radius elbows needs a negative straight between the elbows: use a smaller radius or a longer run`);
      const betaDeg = beta / DEG;
      const parts = goredElbowParts(D, betaDeg, Rc, p.gores, c, "offset-elbow", 2);
      if (S > TOL) {
        const q = bendGeometry({ thickness: T, insideRadius: D / 2, kFactor: kRoll, bendAngleDeg: 90 });
        parts.push(rectPart("offset-straight", 1, 4 * q.BA + pf, S + 2 * e, { circumference: round(4 * q.BA) }));
      }
      return { parts, solution: { elbowAngleDeg: round(betaDeg, 4), straightLength: round(Math.max(0, S)) }, ends: [{ shape: "round", diameter: D }, { shape: "round", diameter: D }], formulas: ["roundOffset", "goreFull", "goreEnd", "roundStraight"], assumptions: ["the offset is two equal gored elbows with a straight between them, centrelines tangent"] };
    }
    default: fail("piece_kind", `unknown piece ${p.kind}`);
  }
  return null;
}

function radiusElbow(p, c, inside) {
  const { T, seam, e, kRoll, units } = c;
  const W = inside(p.width), H = inside(p.height), rt = p.throatRadius, th = p.angleDeg * DEG;
  if (rt - seam.flange <= TOL) fail("piece_input", `the throat radius (${rt}) must exceed the cheek's seam flange allowance (${seam.flange})`);
  if (rt - T <= TOL) fail("piece_input", `the throat radius (${rt}) must exceed the sheet thickness (${T})`);
  const rh = rt + W, ri = rt - seam.flange, ro = rh + seam.flange;
  const area = (th / 2) * (ro * ro - ri * ri) + 2 * e * (ro - ri);
  const N = 90;
  const arc = (r, a0, a1) => Array.from({ length: N + 1 }, (_, k) => { const a = a0 + ((a1 - a0) * k) / N; return [r * Math.cos(a), r * Math.sin(a)]; });
  const pts = [
    [ri, -e], [ro, -e], ...arc(ro, 0, th),
    [ro * Math.cos(th) - e * Math.sin(th), ro * Math.sin(th) + e * Math.cos(th)],
    [ri * Math.cos(th) - e * Math.sin(th), ri * Math.sin(th) + e * Math.cos(th)],
    ...arc(ri, th, 0),
  ];
  const b = bbox(pts);
  const heel = bendGeometry({ thickness: T, insideRadius: rh, kFactor: kRoll, bendAngleDeg: p.angleDeg });
  const throat = bendGeometry({ thickness: T, insideRadius: rt - T, kFactor: kRoll, bendAngleDeg: p.angleDeg });
  const wrapW = H + 2 * seam.pocket;
  return {
    parts: [
      { name: "cheek", qty: 2, blank: { width: round(b.maxX - b.minX), length: round(b.maxY - b.minY) }, area: round(area), outline: { type: "polygon", points: normalise(pts), shape: "annular_sector", innerRadius: round(ri), outerRadius: round(ro), angleDeg: p.angleDeg, endExtension: e }, allowances: { flange: seam.flange, endEach: e } },
      rectPart("heel-wrapper", 1, wrapW, heel.BA + 2 * e, { arcLength: round(heel.BA), allowances: { pocket: seam.pocket, endEach: e } }),
      rectPart("throat-wrapper", 1, wrapW, throat.BA + 2 * e, { arcLength: round(throat.BA), allowances: { pocket: seam.pocket, endEach: e } }),
    ],
    ends: [{ shape: "rect", width: W, height: H }, { shape: "rect", width: W, height: H }],
    formulas: ["radiusElbowCheek", "radiusElbowHeel", "radiusElbowThroat"],
    assumptions: [`the elbow turns in the plane of its width (${W} ${units}); the cheeks are W deep and the wrappers H wide`, "cheeks carry the seam flange on both curved edges, wrappers the pocket on both long edges"],
  };
}

function squareElbow(p, c, inside) {
  const { T, R, K, seam, e, units } = c;
  const W = inside(p.width), H = inside(p.height), a = p.legIn, b = p.legOut, f = seam.flange;
  const s = p.vaneSpacing ?? c.vaneSpacing;
  const pts = [[-f, -a - e], [W + f, -a - e], [W + f, -f], [W + b + e, -f], [W + b + e, W + f], [-f, W + f]];
  const bb = bbox(pts);
  const heel = flatPattern({ thickness: T, insideRadius: R, kFactor: K, dimensionedTo: "inside", flanges: [W + a, W + b], bends: [{ bendAngleDeg: 90 }], units });
  const wrapW = H + 2 * seam.pocket;
  const parts = [
    { name: "cheek", qty: 2, blank: { width: round(bb.maxX - bb.minX), length: round(bb.maxY - bb.minY) }, area: round(polyArea(pts)), outline: { type: "polygon", points: normalise(pts) }, allowances: { flange: f, endEach: e } },
    rectPart("heel-wrapper", 1, wrapW, heel.results.blankLength + 2 * e, { flatPattern: { blankLength: heel.results.blankLength, flats: heel.results.flats, bends: heel.results.bends, formula: heel.formulas.used }, bendLines: heel.results.bendLines.map((x) => ({ bend: x.bend, at: round(e + x.centre), from: "inlet end" })), allowances: { pocket: seam.pocket, endEach: e } }),
  ];
  const assumptions = [`the elbow turns in the plane of its width (${W} ${units}); legs: ${a} in, ${b} out`, "cheeks carry the seam flange on heel and throat edges, wrappers the pocket on both long edges"];
  if (a > TOL && b > TOL) {
    const throat = flatPattern({ thickness: T, insideRadius: R, kFactor: K, dimensionedTo: "outside", flanges: [a, b], bends: [{ bendAngleDeg: 90 }], units });
    parts.push(rectPart("throat-wrapper", 1, wrapW, throat.results.blankLength + 2 * e, { flatPattern: { blankLength: throat.results.blankLength, flats: throat.results.flats, bends: throat.results.bends, formula: throat.formulas.used }, bendLines: throat.results.bendLines.map((x) => ({ bend: x.bend, at: round(e + x.centre), from: "inlet end" })), allowances: { pocket: seam.pocket, endEach: e } }));
  } else if (a + b > TOL) {
    parts.push(rectPart("throat-wrapper", 1, wrapW, a + b + e, { allowances: { pocket: seam.pocket, endEach: e } }));
    assumptions.push("with one leg zero the throat wrapper is a flat strip along the other leg; the connector allowance is added at its open end only");
  } else assumptions.push("with no legs the throat is a corner and needs no wrapper");
  const diag = W * Math.SQRT2;
  const n = Math.floor(diag / s + TOL);
  return {
    parts,
    vanes: { count: n, length: round(H), spacing: s, diagonal: round(diag), rails: { count: 2, length: round(diag) }, note: "vanes and rails are listed by count and length (usually run on a vane machine), not nested" },
    ends: [{ shape: "rect", width: W, height: H }, { shape: "rect", width: W, height: H }],
    formulas: ["squareElbowCheek", "squareElbowHeel", "squareElbowThroat", "vanes"],
    assumptions,
  };
}

/** Gores of a round elbow: 2 end gores + (gores − 2) full gores, for `copies` elbows. */
function goredElbowParts(D, angleDeg, CLR, gores, c, name, copies = 1) {
  const { T, seam, e, kRoll, goreAllowance: g } = c;
  const q = bendGeometry({ thickness: T, insideRadius: D / 2, kFactor: kRoll, bendAngleDeg: 90 });
  const C = 4 * q.BA, r = D / 2 + kRoll * T;
  if (CLR <= r + TOL) fail("piece_input", `the centreline radius (${CLR}) must exceed the pipe's radius (${round(r, 4)})`);
  const alpha = (angleDeg / (gores - 1)) * DEG;
  const t = Math.tan(alpha / 2);
  const W = C + seam.pocket + seam.flange;
  const M = 72;
  // φ = 0 at the throat; the longitudinal seam is at the side (φ = 90°), where the pattern starts.
  const curve = (hOf) => Array.from({ length: M + 1 }, (_, k) => { const s = (C * k) / M; const phi = s / r + Math.PI / 2; return [seam.pocket + s, hOf(phi)]; });
  const fullH = (phi) => 2 * t * (CLR - r * Math.cos(phi)) + 2 * g;
  const endH = (phi) => t * (CLR - r * Math.cos(phi)) + g + e;
  const outline = (hOf, centred) => {
    const top = curve((phi) => (centred ? hOf(phi) / 2 : hOf(phi)));
    const bottom = curve((phi) => (centred ? -hOf(phi) / 2 : 0)).reverse();
    const side = hOf(Math.PI / 2);
    return normalise([[0, centred ? -side / 2 : 0], ...bottom.reverse(), [W, centred ? -side / 2 : 0], [W, centred ? side / 2 : side], ...top.reverse(), [0, centred ? side / 2 : side]]);
  };
  const parts = [{
    name: `${name}-end-gore`, qty: 2 * copies,
    blank: { width: round(W), length: round(t * (CLR + r) + g + e) }, area: round(W * (t * CLR + g + e)),
    outline: { type: "polygon", points: outline(endH, false) },
    gore: { cutAngleDeg: round(alpha / 2 / DEG, 6), circumference: round(C), neutralRadius: round(r) },
    allowances: { pocket: seam.pocket, flange: seam.flange, goreEdge: g, endEach: e },
  }];
  if (gores > 2) {
    parts.push({
      name: `${name}-gore`, qty: (gores - 2) * copies,
      blank: { width: round(W), length: round(2 * t * (CLR + r) + 2 * g) }, area: round(W * (2 * t * CLR + 2 * g)),
      outline: { type: "polygon", points: outline(fullH, true) },
      gore: { cutAngleDeg: round(alpha / DEG, 6), circumference: round(C), neutralRadius: round(r) },
      allowances: { pocket: seam.pocket, flange: seam.flange, goreEdge: g },
    });
  }
  return parts;
}

function transition({ W1, H1, W2, H2, L, ox, oy }, c) {
  const { seam, e } = c;
  const P = (x, y, z) => [x, y, z];
  const A1 = P(-W1 / 2, -H1 / 2, 0), B1 = P(W1 / 2, -H1 / 2, 0), C1 = P(W1 / 2, H1 / 2, 0), D1 = P(-W1 / 2, H1 / 2, 0);
  const A2 = P(ox - W2 / 2, oy - H2 / 2, L), B2 = P(ox + W2 / 2, oy - H2 / 2, L), C2 = P(ox + W2 / 2, oy + H2 / 2, L), D2 = P(ox - W2 / 2, oy + H2 / 2, L);
  const panels = [["bottom", A1, B1, A2, B2, seam.pocket], ["right", B1, C1, B2, C2, seam.flange], ["top", C1, D1, C2, D2, seam.pocket], ["left", D1, A1, D2, A2, seam.flange]];
  const parts = panels.map(([name, p1a, p1b, p2a, p2b, side]) => {
    const dp = developPanel(p1a, p1b, p2a, p2b);
    const grown = offsetConvex(dp.quad, [e, side, e, side]);
    const b = bbox(grown);
    return {
      name: `panel-${name}`, qty: 1,
      blank: { width: round(b.maxX - b.minX), length: round(b.maxY - b.minY) }, area: round(polyArea(grown)),
      outline: { type: "polygon", points: normalise(grown) },
      panel: { inletEdge: round(dp.a), outletEdge: round(dp.b), height: round(dp.d), shift: round(dp.along), areaBeforeAllowances: round(dp.area), cornerTrueLengths: [round(len3(sub(p2a, p1a))), round(len3(sub(p2b, p1b)))] },
      allowances: { sideEdges: side, endEach: e },
    };
  });
  return {
    parts,
    ends: [{ shape: "rect", width: W1, height: H1 }, { shape: "rect", width: W2, height: H2 }],
    formulas: ["panel"],
    assumptions: ["the four panels are flat and joined at the corners by the longitudinal seam: top and bottom carry the pocket on their slanted edges, the sides the flange", `outlet centre offset (${ox}, ${oy}) from the inlet centre`],
  };
}

function rectToRound({ W, H, D, L, ox, oy, n }, c) {
  const { seam, e } = c;
  const r = D / 2, N4 = 4 * n;
  const Q = (k) => { const psi = (2 * Math.PI * (((k % N4) + N4) % N4)) / N4; return [ox + r * Math.cos(psi), oy + r * Math.sin(psi), L]; };
  const corner = { B: [W / 2, -H / 2, 0], C: [W / 2, H / 2, 0], D: [-W / 2, H / 2, 0], A: [-W / 2, -H / 2, 0] };
  const M = [0, -H / 2, 0];
  const pts3 = new Map(), pts2 = new Map();
  const put = (key, p3, p2) => { pts3.set(key, p3); pts2.set(key, p2); };
  const d3 = (a, b) => len3(sub(pts3.get(a), pts3.get(b)));
  // Seam: from the middle of the bottom edge to the circle point straight above it (ψ = 270°).
  put("Ms", M, [0, 0]);
  const Qs3 = Q(3 * n);
  put("Qs", Qs3, [0, len3(sub(Qs3, M))]);
  pts3.set("B", corner.B);
  const bPos = placeOpposite(pts2.get("Ms"), pts2.get("Qs"), d3("Ms", "B"), len3(sub(corner.B, Qs3)), [-1, len3(sub(Qs3, M)) / 2]);
  pts2.set("B", bPos);
  const triangles = [["Ms", "Qs", "B"]];
  const place = (p, q, key, p3, away) => {
    pts3.set(key, p3);
    pts2.set(key, placeOpposite(pts2.get(p), pts2.get(q), d3(p, key), d3(q, key), pts2.get(away)));
    triangles.push([p, q, key]);
  };
  const order = [["B", 3 * n, 4 * n, "C"], ["C", 0, n, "D"], ["D", n, 2 * n, "A"], ["A", 2 * n, 3 * n, null]];
  const qKey = (k, cornerName) => (cornerName === "B" && k === 3 * n ? "Qs" : cornerName === "A" && k === 3 * n ? "Qe" : `Q${k % N4}`);
  let away = "Ms";
  for (const [cn, k0, k1, next] of order) {
    for (let k = k0; k < k1; k++) {
      const from = qKey(k, cn), to = qKey(k + 1, cn);
      place(cn, from, to, Q(k + 1), away);
      away = from;
    }
    const last = qKey(k1, cn);
    if (next) { place(cn, last, next, corner[next], away); away = cn; }
    else place(cn, last, "Me", M, away);
  }
  const triArea = triangles.reduce((s, [a, b, k]) => s + triArea3(pts3.get(a), pts3.get(b), pts3.get(k)), 0);
  const seamLen = len3(sub(Qs3, M));
  const chordSum = Array.from({ length: N4 }, (_, k) => len3(sub(Q(k + 1), Q(k)))).reduce((s, x) => s + x, 0);
  const rectPerim = 2 * (W + H);
  const area = triArea + pf(seam) * seamLen + e * (rectPerim + chordSum);
  const rectChain = ["Ms", "B", "C", "D", "A", "Me"];
  const circleChain = ["Qe", ...Array.from({ length: N4 - 1 }, (_, i) => `Q${(3 * n - 1 - i + N4) % N4}`), "Qs"];
  const outline = [...rectChain, ...circleChain].map((k) => pts2.get(k));
  const grow = Math.max(e, seam.pocket, seam.flange);
  const b = bbox(outline);
  const cornerLines = ["A", "B", "C", "D"].map((cn) => ({ corner: cn, trueLengths: Array.from({ length: n + 1 }, (_, i) => round(len3(sub(corner[cn], Q(({ B: 3 * n, C: 0, D: n, A: 2 * n })[cn] + i))))) }));
  return {
    parts: [{
      name: "rect-to-round", qty: 1,
      blank: { width: round(b.maxX - b.minX + 2 * grow), length: round(b.maxY - b.minY + 2 * grow) }, area: round(area),
      outline: { type: "polygon", points: normalise(outline), note: "outline before allowances; seam from the middle of the bottom edge to the circle" },
      development: { divisionsPerQuarter: n, triangles: triangles.length, triangulatedArea: round(triArea), seamLength: round(seamLen), cornerLines },
      allowances: { pocket: seam.pocket, flange: seam.flange, endEach: e, boundingGrowth: grow },
    }],
    ends: [{ shape: "rect", width: W, height: H }, { shape: "round", diameter: D }],
    formulas: ["rectToRound"],
    assumptions: [
      `the round end is divided into ${n} parts per quarter; the triangulated surface is slightly smaller than the true one (more divisions converge on it)`,
      "made in one piece with one seam; allowance strips are counted as edge length × allowance, and the bounding rectangle is grown by the largest allowance on every side",
      `outlet centre offset (${ox}, ${oy}) from the inlet centre`,
    ],
  };
}

const pf = (seam) => seam.pocket + seam.flange;
