// server/lib/conkay/sculpt/checks.js
//
// What can be measured about a shape once it is made: is it closed, is it one
// solid lump, how thin does it get, do pieces run into each other at rest or
// while they move, does it stand up, what does it weigh. Everything here is
// worked out from the shape itself. Strength is not among these checks, and
// the result says so.

import { axisMatrix } from "./shapes.js";
import { openEdges } from "./mesh.js";

/** Density in g/cm³, and the thinnest wall that material is usually made with, in mm. */
export const MATERIALS = Object.freeze({
  pla: { name: "PLA plastic", density: 1.24, wall: 1.2 },
  petg: { name: "PETG plastic", density: 1.27, wall: 1.2 },
  abs: { name: "ABS plastic", density: 1.04, wall: 1.2 },
  tpu: { name: "TPU, a rubbery plastic", density: 1.21, wall: 1.6 },
  resin: { name: "printing resin", density: 1.15, wall: 0.8 },
  nylon: { name: "nylon", density: 1.01, wall: 1 },
  aluminium: { name: "aluminium", density: 2.7, wall: 1 },
  steel: { name: "steel", density: 7.85, wall: 0.8 },
  wood: { name: "wood", density: 0.6, wall: 3 },
});

const near = (v, n = 1) => Number(v.toFixed(n));

/** Volume (mm³), centre, and the separate lumps of a surface. */
export function measure({ positions: P, indices: X }) {
  const up = Int32Array.from({ length: P.length / 3 }, (_, i) => i), root = (i) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
  for (let i = 0; i < X.length; i += 3) { up[root(X[i])] = root(X[i + 1]); up[root(X[i + 1])] = root(X[i + 2]); }
  const lumps = new Map(), c = [0, 0, 0]; let volume = 0, area = 0;
  for (let i = 0; i < X.length; i += 3) {
    const [a, b, d] = [3 * X[i], 3 * X[i + 1], 3 * X[i + 2]], nx = P[b + 1] * P[d + 2] - P[b + 2] * P[d + 1], ny = P[b + 2] * P[d] - P[b] * P[d + 2], nz = P[b] * P[d + 1] - P[b + 1] * P[d], v = (P[a] * nx + P[a + 1] * ny + P[a + 2] * nz) / 6;
    volume += v; for (let k = 0; k < 3; k += 1) c[k] += (v * (P[a + k] + P[b + k] + P[d + k])) / 4;
    const u = [0, 1, 2].map((k) => P[b + k] - P[a + k]), w = [0, 1, 2].map((k) => P[d + k] - P[a + k]); area += Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
    const r = root(X[i]); lumps.set(r, (lumps.get(r) || 0) + v);
  }
  const sizes = [...lumps.values()];
  return { volume, area, centre: c.map((v) => v / (volume || 1)), lumps: sizes.filter((v) => v > 0).sort((a, b) => b - a), voids: sizes.filter((v) => v < 0).map((v) => -v) };
}

/**
 * Wall thickness, straight in from the surface at points spread over it by area.
 * Only where the far side faces the other way: a sharp corner is not a thin wall.
 * Thinnest first, with how many points were tried.
 */
export function thickness({ f }, { positions: P, indices: X }, count = 900) {
  const sum = new Float64Array(X.length / 3); let all = 0;
  const side = (t) => { const [a, b, d] = [3 * X[3 * t], 3 * X[3 * t + 1], 3 * X[3 * t + 2]], u = [0, 1, 2].map((k) => P[b + k] - P[a + k]), w = [0, 1, 2].map((k) => P[d + k] - P[a + k]); return { a, b, d, n: [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]] }; };
  for (let t = 0; t < sum.length; t += 1) { all += Math.hypot(...side(t).n) / 2; sum[t] = all; }
  const found = [];
  for (let i = 0, t = 0; i < count; i += 1) {
    const want = ((i + 0.5) / count) * all; while (sum[t] < want && t < sum.length - 1) t += 1;
    const s = side(t), l = Math.hypot(...s.n); if (!l) continue;
    // A different spot in each triangle, the same every time.
    let p = (i * 0.618034) % 1, q = (i * 0.381966) % 1; if (p + q > 1) { p = 1 - p; q = 1 - q; }
    const from = [0, 1, 2].map((k) => P[s.a + k] + p * (P[s.b + k] - P[s.a + k]) + q * (P[s.d + k] - P[s.a + k])), n = s.n.map((v) => v / l);
    let go = 0.05, d = f(from[0] - n[0] * go, from[1] - n[1] * go, from[2] - n[2] * go); if (d >= 0) { go = 0.25; d = f(from[0] - n[0] * go, from[1] - n[1] * go, from[2] - n[2] * go); if (d >= 0) continue; }
    for (let k = 0; k < 400 && d < 0; k += 1) { go += Math.max(-d * 0.9, 0.02); d = f(from[0] - n[0] * go, from[1] - n[1] * go, from[2] - n[2] * go); }
    const q3 = from.map((v, k) => v - n[k] * go), e = 0.02, g = [f(q3[0] + e, q3[1], q3[2]) - f(q3[0] - e, q3[1], q3[2]), f(q3[0], q3[1] + e, q3[2]) - f(q3[0], q3[1] - e, q3[2]), f(q3[0], q3[1], q3[2] + e) - f(q3[0], q3[1], q3[2] - e)], gl = Math.hypot(...g);
    if (gl && (g[0] * n[0] + g[1] * n[1] + g[2] * n[2]) / gl < -0.9) found.push({ mm: go, at: from });
  }
  return { found: found.sort((a, b) => a.mm - b.mm), tried: count };
}

const IDENTITY = { m: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] };
const turn = (m, [x, y, z]) => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
const then = (a, b) => ({ m: [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => a.m[3 * r] * b.m[c] + a.m[3 * r + 1] * b.m[3 + c] + a.m[3 * r + 2] * b.m[6 + c])), t: turn(a.m, b.t).map((v, i) => v + a.t[i]) });

/**
 * Where a piece is when the joints are set to `at` ({ joint name: value }).
 * Joints are listed from the base outward, so an earlier one carries the later.
 */
export function placeOf(piece, joints, at = {}) {
  let out = IDENTITY;
  for (const j of joints) {for (const mv of j.moves) {
    if (mv.piece !== piece) continue; const v = (at[j.name] ?? 0) * (mv.ratio ?? 1);
    if (j.kind === "slide") { const l = Math.hypot(...mv.axis); out = then(out, { m: IDENTITY.m, t: mv.axis.map((q) => (q / l) * v) }); } else { const m = axisMatrix(mv.axis, v), c = turn(m, mv.at); out = then(out, { m, t: mv.at.map((q, i) => q - c[i]) }); }
  }}
  return out;
}
const back = ({ m, t }, x, y, z) => { const p = x - t[0], q = y - t[1], r = z - t[2]; return [m[0] * p + m[3] * q + m[6] * r, m[1] * p + m[4] * q + m[7] * r, m[2] * p + m[5] * q + m[8] * r]; };
const boxAt = (s, { m, t }) => { const c = Array.from({ length: 8 }, (_, i) => turn(m, [0, 1, 2].map((a) => ((i >> a) & 1 ? s.hi[a] : s.lo[a]))).map((v, a) => v + t[a])); return { lo: [0, 1, 2].map((a) => Math.min(...c.map((p) => p[a]))), hi: [0, 1, 2].map((a) => Math.max(...c.map((p) => p[a]))) }; };

const CLASH = 0.15, TOUCH = 0.6;

/**
 * How deep two pieces run into each other, in mm (0 when they only touch), and
 * where. The space both could be in is halved again and again. A distance can't
 * change faster than you move, so a box whose middle is too far out is dropped whole.
 */
export function overlapOf(A, pa, B, pb) {
  const a = boxAt(A, pa), b = boxAt(B, pb), lo = a.lo.map((v, i) => Math.max(v, b.lo[i])), hi = a.hi.map((v, i) => Math.min(v, b.hi[i])); if (lo.some((v, i) => v >= hi[i])) { return { deep: 0, at: null }; }
  let half = hi.map((v, i) => (v - lo[i]) / 2), cells = [lo.map((v, i) => v + half[i])], best = 0, at = null;
  for (let go = 0; go < 24 && cells.length; go += 1) {
    const r = Math.hypot(...half), keep = [];
    for (const p of cells) { const d = Math.max(A.f(...back(pa, ...p)), B.f(...back(pb, ...p))); if (d < best) { best = d; at = p; } if (d - r < -CLASH) { keep.push([d, p]); } }
    const close = Math.max(0.03, -best * 0.05), live = keep.filter(([d]) => d - r < best - close).sort((u, v) => u[0] - v[0]).slice(0, 400), ax = half.indexOf(Math.max(...half));
    half = half.map((v, i) => (i === ax ? v / 2 : v)); cells = live.flatMap(([, p]) => [-1, 1].map((s) => p.map((v, i) => (i === ax ? v + s * half[i] : v))));
  }
  return { deep: -best, at };
}

/** The narrowest gap from a piece to any of the others, as near as matters: anything that touches will do. */
function gapTo(p, others, where, enough) {
  const away = (x, y) => Math.hypot(...[0, 1, 2].map((a) => Math.max(0, x.lo[a] - y.hi[a], y.lo[a] - x.hi[a]))), own = boxAt(p.solid, where(p)); let least = Infinity;
  const near1 = (from, to) => { const P = from.mesh.positions, every = Math.max(1, Math.floor(P.length / 3 / 1500)), pa = where(from), pb = where(to); for (let i = 0; i < P.length / 3 && least > enough; i += every) { const w = turn(pa.m, [P[3 * i], P[3 * i + 1], P[3 * i + 2]]).map((v, a) => v + pa.t[a]); least = Math.min(least, to.solid.f(...back(pb, ...w))); } };
  for (const [far, q] of others.map((o) => [away(own, boxAt(o.solid, where(o))), o]).sort((x, y) => x[0] - y[0])) { if (far >= least || least <= enough) { break; } near1(p, q); near1(q, p); }
  return least;
}

/** The same string for pieces that always move as one. */
export const rides = (name, joints) => JSON.stringify(joints.map((j) => j.moves.filter((m) => m.piece === name).map((m) => [m.at, m.axis, m.ratio])));

/** How far it can lean before it falls, in degrees; 0 if it is already falling. */
export function leanOf(points, centre) {
  const low = points.reduce((m, p) => Math.min(m, p[2]), Infinity), feet = points.filter((p) => p[2] < low + 0.4).map((p) => [p[0], p[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list) => { const h = []; for (const p of list) { while (h.length > 1 && (h.at(-1)[0] - h.at(-2)[0]) * (p[1] - h.at(-2)[1]) - (h.at(-1)[1] - h.at(-2)[1]) * (p[0] - h.at(-2)[0]) <= 1e-9) h.pop(); h.push(p); } return h.slice(0, -1); };
  const hull = [...half(feet), ...half([...feet].reverse())]; if (hull.length < 3) return 0;
  let room = Infinity; hull.forEach((p, i) => { const q = hull[(i + 1) % hull.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; room = Math.min(room, ((q[0] - p[0]) * (centre[1] - p[1]) - (q[1] - p[1]) * (centre[0] - p[0])) / l); });
  return room <= 0 ? 0 : (Math.atan2(room, Math.max(centre[2] - low, 0.01)) * 180) / Math.PI;
}

/**
 * @param {{ pieces: Array<{ name: string, solid: object, mesh: object }>, joints: object[], material: string, stands: boolean, bed?: number[] }} made
 * @returns {{ facts: object, faults: string[], notes: string[], checked: string[], notChecked: string[] }}
 */
export function checkAll({ pieces, joints = [], material = "pla", stands = true, bed = [220, 220, 250] }) {
  const M = MATERIALS[material], faults = [], notes = [], facts = { pieces: [] }, rest = Object.fromEntries(joints.map((j) => [j.name, j.rest ?? 0]));
  const world = [], middle = [0, 0, 0]; let grams = 0;
  for (const p of pieces) {
    const m = measure(p.mesh), size = p.solid.hi.map((_, a) => { let lo = Infinity, hi = -Infinity; for (let i = a; i < p.mesh.positions.length; i += 3) { lo = Math.min(lo, p.mesh.positions[i]); hi = Math.max(hi, p.mesh.positions[i]); } return hi - lo; });
    const closed = openEdges(p.mesh.indices) === 0, thickAt = thickness(p.solid, p.mesh), thin = thickAt.found[Math.floor(thickAt.tried * 0.01)], g = (m.volume / 1000) * M.density;
    if (!closed) faults.push(`${p.name}: the surface isn't closed`);
    const bits = m.lumps.slice(1).filter((v) => v > 0.5); if (bits.length) faults.push(`${p.name}: it is ${bits.length + 1} separate lumps that don't touch. Join them, or make each its own piece`);
    if (thin && thin.mm < M.wall * 0.92) faults.push(`${p.name}: it gets down to ${near(thin.mm)} mm thick near [${thin.at.map((v) => Math.round(v)).join(", ")}], and ${M.name} should be at least ${M.wall} mm`);
    if (m.voids.some((v) => v > 5)) notes.push(`${p.name} has a closed hollow inside. Nothing can get out of it, so add a hole if it's printed in resin`);
    const sorted = [...size].sort((a, b) => a - b), bedSorted = [...bed].sort((a, b) => a - b); if (sorted.some((v, i) => v > bedSorted[i])) notes.push(`${p.name} is ${size.map((v) => Math.round(v)).join(" × ")} mm, too big for a ${bed.join(" × ")} mm printer`);
    const at = placeOf(p.name, joints, rest), c = turn(at.m, m.centre).map((v, a) => v + at.t[a]); grams += g; c.forEach((v, a) => { middle[a] += v * g; });
    for (let i = 0; i < p.mesh.positions.length; i += 3) world.push(turn(at.m, [p.mesh.positions[i], p.mesh.positions[i + 1], p.mesh.positions[i + 2]]).map((v, a) => v + at.t[a]));
    facts.pieces.push({ name: p.name, size: size.map((v) => near(v)), grams: near(g), cm3: near(m.volume / 1000, 2), thinnest: thin ? near(thin.mm) : null, closed, triangles: p.mesh.indices.length / 3 });
  }
  facts.grams = near(grams); facts.size = [0, 1, 2].map((a) => near(world.reduce((m, p) => Math.max(m, p[a]), -Infinity) - world.reduce((m, p) => Math.min(m, p[a]), Infinity)));
  const pairs = pieces.flatMap((a, i) => pieces.slice(i + 1).map((b) => [a, b])), withAt = (j, v) => ` with ${j.name} at ${Math.round(v)}${j.kind === "slide" ? " mm" : "°"}`, hits = [], bad = new Set();
  const hit = (list, at, when) => {
    for (const [a, b] of list) {
      const key = `${a.name}|${b.name}`; if (bad.has(key)) { continue; } const o = overlapOf(a.solid, placeOf(a.name, joints, at), b.solid, placeOf(b.name, joints, at));
      if (o.deep > CLASH) { bad.add(key); hits.push([o.deep + (when ? 0 : 1000), `${a.name} and ${b.name} run ${near(o.deep)} mm into each other${when} near [${o.at.map((v) => Math.round(v)).join(", ")}]`]); }
    }
  };
  hit(pairs, rest, "");
  const movedBy = (j, p) => JSON.stringify(j.moves.filter((m) => m.piece === p.name).map((m) => [m.at, m.axis, m.ratio]));
  for (const j of joints) { const apart = pairs.filter(([a, b]) => movedBy(j, a) !== movedBy(j, b)); for (let i = 0; i <= 6; i += 1) { const v = j.from + ((j.to - j.from) * i) / 6; if (v) { hit(apart, { ...rest, [j.name]: v }, withAt(j, v)); } } }
  faults.push(...hits.sort((a, b) => b[0] - a[0]).map(([, text]) => text));
  const loose = new Set(), floats = (list, at, when) => {
    for (const p of list) {
      if (loose.has(p.name)) { continue; }
      const enough = Math.max(TOUCH, 2 * p.mesh.step), gap = gapTo(p, pieces.filter((q) => q !== p), (q) => placeOf(q.name, joints, at), enough);
      if (gap > enough) { loose.add(p.name); faults.push(when ? `${p.name} comes away from the rest${when}: it is ${near(gap)} mm from anything` : `${p.name} floats: the nearest other piece is ${near(gap)} mm away`); }
    }
  };
  if (pieces.length > 1) {
    floats(pieces, rest, "");
    for (const j of joints) { for (const v of [j.from, j.to]) { if (v) { floats(pieces.filter((p) => movedBy(j, p) !== "[]"), { ...rest, [j.name]: v }, withAt(j, v)); } } }
  }
  if (stands) { const lean = leanOf(world, middle.map((v) => v / (grams || 1))); facts.leanDegrees = near(lean); if (lean <= 0) faults.push("it falls over when it's put down: its weight is outside what it stands on"); else if (lean < 8) notes.push(`It tips over if it leans more than ${near(lean)}°`); }
  const checked = ["every piece is closed and in one lump", "wall thickness", ...(pieces.length > 1 ? ["pieces don't run into each other, and none float"] : []), ...(joints.length ? ["each joint, through its whole travel"] : []), ...(stands ? ["it stands up"] : []), "size and weight"];
  return { facts, faults, notes, checked, notChecked: ["how strong it is", "heat, wear and fit against real parts you have"] };
}
