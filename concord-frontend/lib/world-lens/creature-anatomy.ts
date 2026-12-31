// Creature bodies: one smooth skin per body plan, over a real joint skeleton.
//
// A body is a list of tapered limbs ("prims") blended into a single surface,
// meshed once per plan and shared by every creature of that plan. Each vertex
// follows the joints nearest to it, so legs bend at the knee instead of
// swinging like pegs. Shading is stored as multipliers on the coat colour, so
// one mesh serves every colour. No randomness: the same inputs give the same
// creature every time.

import type * as THREE_NS from 'three';

export type V3 = [number, number, number];

export interface Joint { name: string; parent: string | null; at: V3 }
/** A tapered limb from a to b. `flat` squashes it sideways (fish, tails). */
export interface Prim { a: V3; b: V3; ra: number; rb: number; joint: string; blend?: number; flat?: number }
/** A thin leaf: an outline in (along, across) placed on a joint. */
export interface Leaf {
  joint: string; from: V3; along: V3; across: V3;
  length: number; width: number; shade?: number; tipShade?: number; bow?: number;
  /** An even-width strip, for fins that run along a body. */
  strip?: boolean;
  /** 0 = rounded feather, 1 = pointed fin. */
  point?: number;
}
export interface Ball { joint: string; at: V3; r: number; squash?: V3; kind: 'eye' | 'pupil' | 'glint' | 'dark' | 'horn' }
export interface Plan {
  joints: Joint[]; prims: Prim[]; leaves: Leaf[]; balls: Ball[];
  /** Height the belly fades to light below, and the back darkens above. */
  belly: number; back: number;
  /** Below this height the skin darkens to socks (paws, feet). */
  socks?: number;
}
export type Pattern = 0 | 1 | 2 | 3;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (lo: number, hi: number, x: number) => { const t = clamp01((x - lo) / (hi - lo)); return t * t * (3 - 2 * t); };

function hash3(x: number, y: number, z: number): number {
  let h = (Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function noise(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const s = (f: number) => f * f * (3 - 2 * f);
  const fx = s(x - ix), fy = s(y - iy), fz = s(z - iz);
  let out = 0;
  for (let c = 0; c < 8; c++) {
    const dx = c & 1, dy = (c >> 1) & 1, dz = c >> 2;
    out += hash3(ix + dx, iy + dy, iz + dz) * (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
  }
  return out;
}

function primDistance(p: Prim, x: number, y: number, z: number): number {
  const f = p.flat ?? 1;
  const pz = p.a[2] + (z - p.a[2]) / f;
  const bx = p.b[0] - p.a[0], by = p.b[1] - p.a[1], bz = p.b[2] - p.a[2];
  const ax = x - p.a[0], ay = y - p.a[1], az = pz - p.a[2];
  const len2 = bx * bx + by * by + bz * bz;
  const t = len2 > 0 ? clamp01((ax * bx + ay * by + az * bz) / len2) : 0;
  return (Math.hypot(ax - bx * t, ay - by * t, az - bz * t) - (p.ra + (p.rb - p.ra) * t)) * Math.min(1, f + 0.25);
}

function bodyDistance(prims: Prim[], x: number, y: number, z: number): number {
  let d = 1e3;
  for (const p of prims) {
    const e = primDistance(p, x, y, z);
    const k = p.blend ?? 0.07;
    const h = Math.max(k - Math.abs(d - e), 0) / k;
    d = Math.min(d, e) - h * h * k * 0.25;
  }
  return d;
}

/** Coat shading at a point, as multipliers on the coat colour. */
function coat(plan: Plan, pattern: Pattern, p: V3, n: V3): V3 {
  const under = smooth(-0.45, 0.55, -n[1]) * smooth(plan.back, plan.belly, p[1]);
  const top = smooth(0.35, 0.95, n[1]) * smooth(plan.belly, plan.back, p[1]);
  // Streaks run along the body, so they read as lie of the coat.
  const streak = noise(p[0] * 14, p[1] * 46, p[2] * 46) * 0.6 + noise(p[0] * 5 + 9, p[1] * 11, p[2] * 11) * 0.4;
  let k = 0.72 + streak * 0.52 - top * 0.26;
  if (plan.socks !== undefined) k *= 1 - 0.55 * smooth(plan.socks, plan.socks * 0.45, p[1]);
  if (pattern === 1) k *= 1 - 0.6 * smooth(0.25, 0.6, Math.sin(p[0] * 26 + noise(p[0] * 5, p[1] * 7, p[2] * 7) * 5)) * (1 - under);
  if (pattern === 2) k *= 1 - 0.62 * smooth(0.56, 0.66, noise(p[0] * 11 + 3, p[1] * 11, p[2] * 11)) * (1 - under);
  if (pattern === 3) k *= 1 + 0.75 * smooth(0.52, 0.64, noise(p[0] * 7, p[1] * 7 + 5, p[2] * 7));
  return [k * (1 + under * 0.95), k * (1 + under * 1.0), k * (1 + under * 1.05)];
}

/** Meshes the blended body with surface nets (one vertex per crossed cell). */
export function buildBodyGeometry(THREE: typeof THREE_NS, plan: Plan, pattern: Pattern, cell: number): THREE_NS.BufferGeometry {
  // A limb thinner than the sampling would break into beads.
  const prims = plan.prims.map((p) => ({ ...p, ra: Math.max(p.ra, cell * 0.62), rb: Math.max(p.rb, cell * 0.62) }));
  const lo: V3 = [1e3, 1e3, 1e3], hi: V3 = [-1e3, -1e3, -1e3];
  for (const p of prims) for (const [q, r] of [[p.a, p.ra], [p.b, p.rb]] as [V3, number][]) for (let i = 0; i < 3; i++) {
    lo[i] = Math.min(lo[i], q[i] - r - cell * 3); hi[i] = Math.max(hi[i], q[i] + r + cell * 3);
  }
  const nx = Math.ceil((hi[0] - lo[0]) / cell) + 1, ny = Math.ceil((hi[1] - lo[1]) / cell) + 1, nz = Math.ceil((hi[2] - lo[2]) / cell) + 1;
  const at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  const f = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const d = bodyDistance(prims, lo[0] + i * cell, lo[1] + j * cell, lo[2] + k * cell);
    f[at(i, j, k)] = d;
    // Far from the skin the next few samples cannot cross it.
    const skip = Math.min(nx - 1 - i, Math.floor(Math.abs(d) * 0.5 / cell) - 1);
    for (let s = 1; s <= skip; s++) f[at(i + s, j, k)] = d;
    if (skip > 0) i += skip;
  }

  const ids = new Int32Array(nx * ny * nz).fill(-1);
  const pos: number[] = [], nor: number[] = [], col: number[] = [], si: number[] = [], sw: number[] = [], idx: number[] = [];
  const jointIndex = new Map(plan.joints.map((j, i) => [j.name, i]));
  const eps = cell * 0.5;
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let sx = 0, sy = 0, sz = 0, n = 0;
    const corner = (c: number) => f[at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))];
    for (let c = 0; c < 8; c++) for (const bit of [1, 2, 4]) {
      if (c & bit) continue;
      const a = corner(c), b = corner(c | bit);
      if ((a < 0) === (b < 0)) continue;
      const t = a / (a - b);
      sx += (c & 1) + (bit === 1 ? t : 0); sy += ((c >> 1) & 1) + (bit === 2 ? t : 0); sz += (c >> 2) + (bit === 4 ? t : 0); n++;
    }
    if (!n) continue;
    const p: V3 = [lo[0] + (i + sx / n) * cell, lo[1] + (j + sy / n) * cell, lo[2] + (k + sz / n) * cell];
    const nn = unit([
      bodyDistance(prims, p[0] + eps, p[1], p[2]) - bodyDistance(prims, p[0] - eps, p[1], p[2]),
      bodyDistance(prims, p[0], p[1] + eps, p[2]) - bodyDistance(prims, p[0], p[1] - eps, p[2]),
      bodyDistance(prims, p[0], p[1], p[2] + eps) - bodyDistance(prims, p[0], p[1], p[2] - eps),
    ]);
    ids[at(i, j, k)] = pos.length / 3;
    pos.push(...p); nor.push(...nn); col.push(...coat(plan, pattern, p, nn));

    // Follow the nearest joints, falling off quickly so legs stay independent.
    const near = new Map<number, number>();
    let best = 1e3;
    const ds = prims.map((q) => { const d = primDistance(q, p[0], p[1], p[2]); best = Math.min(best, d); return d; });
    prims.forEach((q, qi) => {
      const w = Math.exp(-(ds[qi] - best) / 0.022);
      const ji = jointIndex.get(q.joint)!;
      if (w > (near.get(ji) ?? 0.01)) near.set(ji, w);
    });
    const four = [...near].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = four.reduce((s, x) => s + x[1], 0);
    for (let q = 0; q < 4; q++) { si.push(four[q]?.[0] ?? 0); sw.push((four[q]?.[1] ?? 0) / sum); }
  }

  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const a = f[at(i, j, k)] < 0;
    if (a !== f[at(i + 1, j, k)] < 0) quad(ids[at(i, j - 1, k - 1)], ids[at(i, j, k - 1)], ids[at(i, j, k)], ids[at(i, j - 1, k)], !a);
    if (a !== f[at(i, j + 1, k)] < 0) quad(ids[at(i - 1, j, k - 1)], ids[at(i - 1, j, k)], ids[at(i, j, k)], ids[at(i, j, k - 1)], !a);
    if (a !== f[at(i, j, k + 1)] < 0) quad(ids[at(i - 1, j - 1, k)], ids[at(i, j - 1, k)], ids[at(i, j, k)], ids[at(i - 1, j, k)], !a);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  g.setIndex(idx);
  return g;
}

/** All leaves (feathers, fins, ears) as one skinned mesh. */
export function buildLeafGeometry(THREE: typeof THREE_NS, plan: Plan): THREE_NS.BufferGeometry | null {
  if (!plan.leaves.length) return null;
  const pos: number[] = [], nor: number[] = [], col: number[] = [], si: number[] = [], sw: number[] = [], idx: number[] = [];
  const jointIndex = new Map(plan.joints.map((j, i) => [j.name, i]));
  const ROWS = 9;
  for (const l of plan.leaves) {
    const along = unit(l.along), across = unit(sub(l.across, along.map((v) => v * dot(l.across, along)) as V3)), up = cross(along, across);
    const base = pos.length / 3, ji = jointIndex.get(l.joint)!;
    for (let r = 0; r <= ROWS; r++) {
      const t = r / ROWS;
      const round = Math.sqrt(Math.max(0, Math.sin(Math.PI * (0.12 + t * 0.88))));
      const w = l.strip ? l.width : l.width * ((l.point ?? 0) * (1 - t) + (1 - (l.point ?? 0)) * round);
      for (let c = 0; c < 3; c++) {
        const s = c - 1;
        const lift = (l.bow ?? 0.12) * l.length * t * t - Math.abs(s) * w * 0.12;
        let p = add(l.from, along, l.length * t);
        p = add(p, across, s * w * 0.5 - (l.point ?? 0) * t * l.width * 0.55); p = add(p, up, -lift);
        pos.push(...p); nor.push(...unit(add(up, across, s * 0.35)));
        const k = (l.shade ?? 0.9) + ((l.tipShade ?? 0.5) - (l.shade ?? 0.9)) * t - (c === 1 ? 0.1 : 0);
        col.push(k, k, k); si.push(ji, 0, 0, 0); sw.push(1, 0, 0, 0);
      }
      if (r < ROWS) for (const c of [0, 1]) { const a = base + r * 3 + c; idx.push(a, a + 3, a + 1, a + 1, a + 3, a + 4); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  g.setIndex(idx);
  return g;
}

// ── Body plans. Forward is +x, up is +y; feet stand on y = 0. ───────────────

const both = [1, -1] as const;
const side = (s: 1 | -1) => (s > 0 ? 'L' : 'R');

function face(head: string, eye: V3, r: number, nose?: V3, noseR = 0.03): Ball[] {
  const out: Ball[] = [];
  for (const s of both) {
    const e: V3 = [eye[0], eye[1], eye[2] * s];
    const look = unit([0.55, 0.1, s]);
    out.push({ joint: head, at: e, r, kind: 'eye' });
    out.push({ joint: head, at: add(e, look, r * 0.42), r: r * 0.66, kind: 'pupil' });
    out.push({ joint: head, at: add(add(e, look, r * 0.95), [0.1, 1, 0], r * 0.3), r: r * 0.17, kind: 'glint' });
  }
  if (nose) out.push({ joint: head, at: nose, r: noseR, squash: [0.8, 0.75, 1.15], kind: 'dark' });
  return out;
}

function wings(at: V3, span: number, parent: string): { joints: Joint[]; prims: Prim[]; leaves: Leaf[] } {
  const joints: Joint[] = [], prims: Prim[] = [], leaves: Leaf[] = [];
  for (const s of both) {
    const n = side(s);
    const a: V3 = [at[0], at[1], at[2] * s];
    const b = add(a, [-0.04, 0.2, 0.36 * s], span), c = add(b, [0.12, 0.04, 0.42 * s], span), d = add(c, [-0.1, -0.02, 0.2 * s], span);
    joints.push({ name: `wing1${n}`, parent, at: a }, { name: `wing2${n}`, parent: `wing1${n}`, at: b }, { name: `wing3${n}`, parent: `wing2${n}`, at: c });
    prims.push(
      { a, b, ra: 0.075 * span, rb: 0.05 * span, joint: `wing1${n}` },
      { a: b, b: c, ra: 0.05 * span, rb: 0.036 * span, joint: `wing2${n}` },
      { a: c, b: d, ra: 0.036 * span, rb: 0.018 * span, joint: `wing3${n}` });
    const row = (joint: string, from: V3, to: V3, count: number, len0: number, len1: number, out0: number, out1: number, width: number, shade: number, lift: number) => {
      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0 : i / (count - 1);
        const o = out0 + (out1 - out0) * t;
        leaves.push({
          joint, from: add(add(from, sub(to, from), t), [0, lift, 0]), along: [-Math.cos(o), -0.05, Math.sin(o) * s], across: [Math.sin(o), 0, Math.cos(o) * s],
          length: (len0 + (len1 - len0) * t) * span, width: width * span, shade, tipShade: shade * 0.68, bow: 0.07,
        });
      }
    };
    row(`wing1${n}`, a, b, 6, 0.4, 0.46, 0.05, 0.12, 0.13, 0.85, -0.012);
    row(`wing2${n}`, b, c, 8, 0.46, 0.54, 0.1, 0.35, 0.13, 0.8, -0.012);
    row(`wing3${n}`, c, d, 8, 0.58, 0.62, 0.4, 1.35, 0.12, 0.7, -0.01);
    row(`wing1${n}`, a, b, 5, 0.22, 0.22, 0.05, 0.15, 0.12, 1.15, 0.018);
    row(`wing2${n}`, b, c, 8, 0.22, 0.24, 0.1, 0.4, 0.11, 1.1, 0.016);
    row(`wing3${n}`, c, d, 5, 0.24, 0.24, 0.4, 1.2, 0.1, 1.0, 0.014);
  }
  return { joints, prims, leaves };
}

function quadruped(winged: boolean): Plan {
  const joints: Joint[] = [
    { name: 'body', parent: null, at: [0, 0.86, 0] },
    { name: 'chest', parent: 'body', at: [0.2, 0.88, 0] },
    { name: 'neck', parent: 'chest', at: [0.5, 0.98, 0] },
    { name: 'head', parent: 'neck', at: [0.74, 1.2, 0] },
    { name: 'tail1', parent: 'body', at: [-0.56, 0.92, 0] },
    { name: 'tail2', parent: 'tail1', at: [-0.76, 0.8, 0] },
    { name: 'tail3', parent: 'tail2', at: [-0.94, 0.64, 0] },
  ];
  const prims: Prim[] = [
    { a: [-0.4, 0.88, 0], b: [0.05, 0.84, 0], ra: 0.185, rb: 0.17, joint: 'body', blend: 0.12 },
    { a: [0.05, 0.84, 0], b: [0.38, 0.84, 0], ra: 0.17, rb: 0.225, joint: 'chest', blend: 0.12 },
    { a: [0.36, 0.93, 0], b: [0.7, 1.18, 0], ra: 0.165, rb: 0.105, joint: 'neck', blend: 0.12 },
    { a: [0.74, 1.215, 0], b: [0.82, 1.2, 0], ra: 0.115, rb: 0.1, joint: 'head', blend: 0.07 },
    { a: [0.86, 1.18, 0], b: [1.04, 1.13, 0], ra: 0.068, rb: 0.045, joint: 'head', blend: 0.06 },
    { a: [0.84, 1.125, 0], b: [1.0, 1.085, 0], ra: 0.045, rb: 0.028, joint: 'head', blend: 0.03 },
    { a: [-0.54, 0.93, 0], b: [-0.76, 0.8, 0], ra: 0.055, rb: 0.06, joint: 'tail1', blend: 0.08 },
    { a: [-0.76, 0.8, 0], b: [-0.94, 0.64, 0], ra: 0.06, rb: 0.055, joint: 'tail2', blend: 0.015 },
    { a: [-0.94, 0.64, 0], b: [-1.08, 0.52, 0], ra: 0.055, rb: 0.018, joint: 'tail3', blend: 0.015 },
  ];
  const leaves: Leaf[] = [];
  for (const s of both) {
    const n = side(s);
    const fz = 0.13 * s, hz = 0.125 * s;
    joints.push(
      { name: `f1${n}`, parent: 'chest', at: [0.36, 0.76, fz] }, { name: `f2${n}`, parent: `f1${n}`, at: [0.29, 0.47, fz] }, { name: `f3${n}`, parent: `f2${n}`, at: [0.34, 0.12, fz] },
      { name: `h1${n}`, parent: 'body', at: [-0.42, 0.8, hz] }, { name: `h2${n}`, parent: `h1${n}`, at: [-0.3, 0.5, hz] }, { name: `h3${n}`, parent: `h2${n}`, at: [-0.5, 0.16, hz] });
    prims.push(
      { a: [0.36, 0.84, 0.11 * s], b: [0.29, 0.47, fz], ra: 0.115, rb: 0.06, joint: `f1${n}`, blend: 0.08 },
      { a: [0.29, 0.47, fz], b: [0.34, 0.12, fz], ra: 0.056, rb: 0.036, joint: `f2${n}`, blend: 0.04 },
      { a: [0.34, 0.11, fz], b: [0.4, 0.045, fz], ra: 0.04, rb: 0.045, joint: `f3${n}`, blend: 0.04 },
      { a: [-0.42, 0.84, 0.1 * s], b: [-0.3, 0.5, hz], ra: 0.15, rb: 0.07, joint: `h1${n}`, blend: 0.08 },
      { a: [-0.3, 0.5, hz], b: [-0.5, 0.26, hz], ra: 0.066, rb: 0.038, joint: `h2${n}`, blend: 0.04 },
      { a: [-0.5, 0.26, hz], b: [-0.48, 0.12, hz], ra: 0.036, rb: 0.036, joint: `h2${n}`, blend: 0.03 },
      { a: [-0.49, 0.11, hz], b: [-0.42, 0.045, hz], ra: 0.04, rb: 0.047, joint: `h3${n}`, blend: 0.04 },
      { a: [0.71, 1.29, 0.066 * s], b: [0.685, 1.43, 0.095 * s], ra: 0.042, rb: 0.008, joint: 'head', blend: 0.03, flat: 0.8 });
  }
  const p: Plan = { joints, prims, leaves, balls: face('head', [0.855, 1.225, 0.078], 0.026, [1.08, 1.135, 0], 0.028), belly: 0.66, back: 1.02, socks: 0.26 };
  if (winged) { const w = wings([0.24, 1.02, 0.1], 1.15, 'chest'); joints.push(...w.joints); prims.push(...w.prims); leaves.push(...w.leaves); }
  return p;
}

function humanoid(): Plan {
  const joints: Joint[] = [
    { name: 'body', parent: null, at: [0, 0.82, 0] }, { name: 'chest', parent: 'body', at: [0.02, 1.05, 0] },
    { name: 'neck', parent: 'chest', at: [0.06, 1.36, 0] }, { name: 'head', parent: 'neck', at: [0.1, 1.47, 0] },
  ];
  const prims: Prim[] = [
    { a: [0, 0.84, 0.05], b: [0, 0.84, -0.05], ra: 0.14, rb: 0.14, joint: 'body', blend: 0.1 },
    { a: [0.01, 0.92, 0], b: [0.03, 1.12, 0], ra: 0.135, rb: 0.15, joint: 'body', blend: 0.1 },
    { a: [0.02, 1.22, 0.11], b: [0.02, 1.22, -0.11], ra: 0.15, rb: 0.15, joint: 'chest', blend: 0.1 },
    { a: [0.04, 1.32, 0], b: [0.09, 1.46, 0], ra: 0.075, rb: 0.065, joint: 'neck', blend: 0.08 },
    { a: [0.09, 1.56, 0], b: [0.13, 1.53, 0], ra: 0.115, rb: 0.105, joint: 'head', blend: 0.05 },
    { a: [0.15, 1.49, 0], b: [0.21, 1.475, 0], ra: 0.066, rb: 0.05, joint: 'head', blend: 0.06 },
    { a: [0.2, 1.525, 0], b: [0.245, 1.505, 0], ra: 0.02, rb: 0.022, joint: 'head', blend: 0.03 },
    { a: [0.185, 1.59, 0.05], b: [0.185, 1.59, -0.05], ra: 0.03, rb: 0.03, joint: 'head', blend: 0.04 },
  ];
  for (const s of both) {
    const n = side(s);
    joints.push(
      { name: `a1${n}`, parent: 'chest', at: [0.02, 1.27, 0.21 * s] }, { name: `a2${n}`, parent: `a1${n}`, at: [0, 0.99, 0.29 * s] }, { name: `a3${n}`, parent: `a2${n}`, at: [0.06, 0.74, 0.31 * s] },
      { name: `h1${n}`, parent: 'body', at: [0, 0.78, 0.09 * s] }, { name: `h2${n}`, parent: `h1${n}`, at: [0.03, 0.44, 0.1 * s] }, { name: `h3${n}`, parent: `h2${n}`, at: [-0.02, 0.085, 0.1 * s] });
    prims.push(
      { a: [0.02, 1.27, 0.2 * s], b: [0, 0.99, 0.29 * s], ra: 0.075, rb: 0.05, joint: `a1${n}` },
      { a: [0, 0.99, 0.29 * s], b: [0.06, 0.76, 0.31 * s], ra: 0.052, rb: 0.033, joint: `a2${n}`, blend: 0.04 },
      { a: [0.06, 0.74, 0.31 * s], b: [0.09, 0.66, 0.31 * s], ra: 0.04, rb: 0.036, joint: `a3${n}`, blend: 0.03 },
      { a: [0.1, 0.67, 0.3 * s], b: [0.14, 0.6, 0.295 * s], ra: 0.02, rb: 0.013, joint: `a3${n}`, blend: 0.02 },
      { a: [0.08, 0.64, 0.32 * s], b: [0.1, 0.56, 0.32 * s], ra: 0.022, rb: 0.014, joint: `a3${n}`, blend: 0.02 },
      { a: [0, 0.78, 0.09 * s], b: [0.03, 0.44, 0.1 * s], ra: 0.11, rb: 0.062, joint: `h1${n}` },
      { a: [0.03, 0.44, 0.1 * s], b: [-0.02, 0.1, 0.1 * s], ra: 0.062, rb: 0.04, joint: `h2${n}`, blend: 0.04 },
      { a: [-0.03, 0.06, 0.1 * s], b: [0.14, 0.035, 0.11 * s], ra: 0.048, rb: 0.036, joint: `h3${n}`, blend: 0.04 },
      { a: [0.08, 1.56, 0.105 * s], b: [0.02, 1.62, 0.2 * s], ra: 0.03, rb: 0.007, joint: 'head', blend: 0.03 });
  }
  return { joints, prims, leaves: [], balls: face('head', [0.2, 1.555, 0.045], 0.02), belly: 0.5, back: 1.7, socks: 0.1 };
}

function bird(): Plan {
  const joints: Joint[] = [
    { name: 'body', parent: null, at: [0, 0.72, 0] }, { name: 'chest', parent: 'body', at: [0.08, 0.78, 0] },
    { name: 'neck', parent: 'chest', at: [0.18, 0.95, 0] }, { name: 'head', parent: 'neck', at: [0.24, 1.13, 0] }, { name: 'tail1', parent: 'body', at: [-0.26, 0.66, 0] },
  ];
  const prims: Prim[] = [
    { a: [0.1, 0.8, 0], b: [-0.12, 0.7, 0], ra: 0.2, rb: 0.17, joint: 'chest', blend: 0.1 },
    { a: [-0.12, 0.7, 0], b: [-0.32, 0.64, 0], ra: 0.15, rb: 0.05, joint: 'body', blend: 0.1 },
    { a: [0.16, 0.92, 0], b: [0.23, 1.1, 0], ra: 0.12, rb: 0.08, joint: 'neck', blend: 0.1 },
    { a: [0.24, 1.15, 0], b: [0.27, 1.145, 0], ra: 0.1, rb: 0.088, joint: 'head', blend: 0.06 },
  ];
  const leaves: Leaf[] = [];
  for (let i = -3; i <= 3; i++) leaves.push({ joint: 'tail1', from: [-0.27, 0.665 - Math.abs(i) * 0.004, i * 0.018], along: [-1, -0.28, i * 0.15], across: [0, 0, 1], length: 0.46 - Math.abs(i) * 0.03, width: 0.1, shade: 0.75, tipShade: 0.35, bow: -0.06 });
  const balls: Ball[] = [...face('head', [0.305, 1.17, 0.066], 0.026)];
  for (const s of both) {
    const n = side(s);
    const z = 0.085 * s;
    joints.push({ name: `h1${n}`, parent: 'body', at: [-0.03, 0.6, z] }, { name: `h2${n}`, parent: `h1${n}`, at: [0.05, 0.4, z] }, { name: `h3${n}`, parent: `h2${n}`, at: [-0.03, 0.07, z] });
    prims.push(
      { a: [-0.03, 0.64, z], b: [0.05, 0.4, z], ra: 0.09, rb: 0.034, joint: `h1${n}` },
      { a: [0.05, 0.4, z], b: [-0.03, 0.07, z], ra: 0.024, rb: 0.018, joint: `h2${n}`, blend: 0.03 },
      { a: [-0.03, 0.05, z], b: [0.13, 0.016, z], ra: 0.018, rb: 0.01, joint: `h3${n}`, blend: 0.02 },
      { a: [-0.03, 0.05, z], b: [0.1, 0.016, z + 0.075], ra: 0.018, rb: 0.01, joint: `h3${n}`, blend: 0.02 },
      { a: [-0.03, 0.05, z], b: [0.1, 0.016, z - 0.075], ra: 0.018, rb: 0.01, joint: `h3${n}`, blend: 0.02 },
      { a: [-0.03, 0.05, z], b: [-0.12, 0.016, z], ra: 0.018, rb: 0.01, joint: `h3${n}`, blend: 0.02 });
  }
  balls.push({ joint: 'head', at: [0.37, 1.13, 0], r: 0.05, squash: [1.5, 0.75, 0.62], kind: 'horn' }, { joint: 'head', at: [0.435, 1.108, 0], r: 0.024, squash: [0.9, 1.5, 0.8], kind: 'horn' });
  const w = wings([0.08, 0.9, 0.12], 0.8, 'chest');
  return { joints: [...joints, ...w.joints], prims: [...prims, ...w.prims], leaves: [...leaves, ...w.leaves], balls, belly: 0.6, back: 0.92, socks: 0.42 };
}

export const SNAKE_SEGMENTS = 18;
function serpent(eel: boolean): Plan {
  const joints: Joint[] = [], prims: Prim[] = [], leaves: Leaf[] = [];
  const pt = (i: number): V3 => {
    const t = i / SNAKE_SEGMENTS;
    const x = 0.95 - t * 2.1;
    const raise = eel ? 0 : 0.42 * Math.pow(Math.max(0, 1 - t * 4.2), 1.6);
    return [x + (eel ? 0 : raise * 0.15), (eel ? 0.45 : 0.1) + raise, 0];
  };
  const rad = (i: number) => { const t = i / SNAKE_SEGMENTS; return (eel ? 0.1 : 0.105) * Math.min(1, 0.72 + t * 1.8) * Math.pow(1 - t, 0.45) + 0.008; };
  for (let i = 0; i < SNAKE_SEGMENTS; i++) {
    joints.push({ name: `s${i}`, parent: null, at: pt(i) });
    prims.push({ a: pt(i), b: pt(i + 1), ra: rad(i), rb: rad(i + 1), joint: `s${i}`, blend: 0.012, flat: eel ? 0.8 : 1 });
  }
  const h = pt(0);
  prims.push(
    { a: add(h, [0.02, 0.02, 0]), b: add(h, [0.1, 0.01, 0]), ra: 0.1, rb: 0.085, joint: 's0', blend: 0.06, flat: eel ? 0.85 : 1.15 },
    { a: add(h, [0.1, 0.005, 0]), b: add(h, [0.22, -0.025, 0]), ra: 0.075, rb: 0.048, joint: 's0', blend: 0.05, flat: eel ? 0.85 : 1.2 });
  if (eel) {
    for (let i = 3; i < SNAKE_SEGMENTS; i++) for (const up of both) {
      if (up < 0 && i < 7) continue;
      leaves.push({ joint: `s${i}`, from: add(pt(i), [0.06, rad(i) * 0.8 * up, 0]), along: [0, up, 0], across: [1, 0, 0], length: 0.02 + 0.075 * Math.min(1, (i - 2) / 3), width: 0.21, strip: true, shade: 0.75, tipShade: 0.45, bow: 0 });
    }
    for (const s of both) leaves.push({ joint: 's2', from: add(pt(2), [0, -0.01, 0.08 * s]), along: [-0.6, -0.15, s * 0.8], across: [1, 0, 0], length: 0.17, width: 0.1, shade: 0.8, tipShade: 0.45 });
  }
  const balls = face('s0', add(h, [0.11, 0.055, eel ? 0.058 : 0.082]), 0.021);
  const y = eel ? 0.45 : 0.1;
  return { joints, prims, leaves, balls, belly: y - 0.03, back: y + 0.07 };
}

export const FISH_SEGMENTS = 5;
function fish(shark: boolean): Plan {
  const k = shark ? 1.25 : 1;
  const y = 0.6;
  const xs = [0.42, 0.18, -0.08, -0.32, -0.54, -0.72].map((x) => x * k);
  const rs = shark ? [0.13, 0.205, 0.2, 0.135, 0.07, 0.034] : [0.12, 0.215, 0.215, 0.145, 0.075, 0.045];
  const joints: Joint[] = [], prims: Prim[] = [], leaves: Leaf[] = [];
  const flat = shark ? 0.8 : 0.52;
  for (let i = 0; i < FISH_SEGMENTS; i++) {
    joints.push({ name: `s${i}`, parent: i ? `s${i - 1}` : null, at: [xs[i], y, 0] });
    prims.push({ a: [xs[i], y, 0], b: [xs[i + 1], y, 0], ra: rs[i], rb: rs[i + 1], joint: `s${i}`, blend: 0.025, flat });
  }
  prims.push(shark
    ? { a: [xs[0], y + 0.01, 0], b: [xs[0] + 0.27, y + 0.035, 0], ra: 0.125, rb: 0.028, joint: 's0', blend: 0.08, flat: 1 }
    : { a: [xs[0], y, 0], b: [xs[0] + 0.12, y - 0.015, 0], ra: 0.11, rb: 0.055, joint: 's0', blend: 0.08, flat });
  const T: V3 = [xs[5] + 0.03, y, 0];
  if (shark) {
    leaves.push(
      { joint: 's4', from: T, along: [-0.6, 1, 0], across: [1, 0.3, 0], length: 0.42, width: 0.17, point: 1, shade: 0.7, tipShade: 0.45, bow: 0 },
      { joint: 's4', from: T, along: [-0.6, -1, 0], across: [1, -0.3, 0], length: 0.24, width: 0.13, point: 1, shade: 0.7, tipShade: 0.45, bow: 0 },
      { joint: 's2', from: [xs[2] + 0.08, y + 0.18, 0], along: [-0.35, 1, 0], across: [1, 0, 0], length: 0.3, width: 0.27, point: 1, shade: 0.7, tipShade: 0.5, bow: 0 },
      { joint: 's3', from: [xs[4] + 0.06, y + 0.06, 0], along: [-0.5, 1, 0], across: [1, 0, 0], length: 0.1, width: 0.1, point: 1, shade: 0.7, tipShade: 0.5, bow: 0 });
    for (const s of both) {
      leaves.push({ joint: 's1', from: [xs[1] + 0.05, y - 0.1, 0.13 * s], along: [-0.55, -0.32, s], across: [1, 0, 0], length: 0.44, width: 0.22, point: 1, shade: 0.75, tipShade: 0.45, bow: 0.05 });
      for (let g = 0; g < 4; g++) leaves.push({ joint: 's0', from: [xs[0] - 0.04 - g * 0.035, y + 0.055, 0.135 * s + s * g * 0.0095], along: [-0.2, -1, 0.02 * s], across: [1, 0, 0], length: 0.11, width: 0.009, shade: 0.12, tipShade: 0.12, bow: 0 });
    }
  } else {
    for (const up of both) for (let i = 0; i < 6; i++) leaves.push({ joint: 's4', from: T, along: [-1, up * (0.12 + i * 0.17), 0], across: [0, 1, 0], length: 0.28 + i * 0.018, width: 0.1, shade: 0.85, tipShade: 0.45, bow: 0 });
    for (let i = 0; i < 9; i++) leaves.push({ joint: i < 4 ? 's1' : i < 7 ? 's2' : 's3', from: [0.2 - i * 0.055, y + 0.185 - Math.pow(Math.max(0, i - 3), 1.6) * 0.0065, 0], along: [-0.8, 1, 0], across: [1, 0, 0], length: 0.2 - i * 0.012, width: 0.085, shade: 0.85, tipShade: 0.45, bow: 0 });
    for (let i = 0; i < 4; i++) leaves.push({ joint: 's3', from: [-0.26 - i * 0.045, y - 0.13 + i * 0.016, 0], along: [-0.8, -1, 0], across: [1, 0, 0], length: 0.13, width: 0.07, shade: 0.85, tipShade: 0.45, bow: 0 });
    for (const s of both) for (let i = 0; i < 4; i++) leaves.push({ joint: 's1', from: [0.23, y - 0.05 - i * 0.012, 0.105 * s], along: [-1, -0.15 - i * 0.25, s * 0.55], across: [0, 1, 0], length: 0.21 - i * 0.02, width: 0.06, shade: 0.95, tipShade: 0.55 });
  }
  const mouth: Ball = shark
    ? { joint: 's0', at: [xs[0] + 0.12, y - 0.062, 0], r: 0.06, squash: [1, 0.12, 0.95], kind: 'dark' }
    : { joint: 's0', at: [xs[0] + 0.165, y - 0.035, 0], r: 0.022, squash: [0.6, 0.5, 0.7], kind: 'dark' };
  const eye: V3 = shark ? [xs[0] + 0.1, y + 0.05, 0.088] : [0.5, y + 0.035, 0.05];
  return { joints, prims, leaves, balls: [...face('s0', eye, shark ? 0.02 : 0.034), mouth], belly: y - 0.14, back: y + 0.14 };
}

export const ARM_SEGMENTS = 6;
function cephalopod(): Plan {
  const joints: Joint[] = [{ name: 'body', parent: null, at: [0, 0.75, 0] }];
  const prims: Prim[] = [
    { a: [-0.16, 1.12, 0], b: [-0.05, 0.96, 0], ra: 0.2, rb: 0.215, joint: 'body', blend: 0.1 },
    { a: [-0.02, 0.86, 0], b: [0.04, 0.72, 0], ra: 0.15, rb: 0.14, joint: 'body', blend: 0.1 },
    { a: [0.09, 0.86, 0.1], b: [0.09, 0.86, 0.1], ra: 0.058, rb: 0.058, joint: 'body', blend: 0.06 },
    { a: [0.09, 0.86, -0.1], b: [0.09, 0.86, -0.1], ra: 0.058, rb: 0.058, joint: 'body', blend: 0.06 },
  ];
  for (let arm = 0; arm < 8; arm++) {
    const a = ((arm + 0.5) / 8) * Math.PI * 2, d: V3 = [Math.cos(a), 0, Math.sin(a)];
    let prev = add([0.03, 0.66, 0], d, 0.07);
    for (let i = 0; i < ARM_SEGMENTS; i++) {
      const t = (i + 1) / ARM_SEGMENTS;
      const next: V3 = add([0.03, 0.66 - 0.6 * Math.sin(t * Math.PI * 0.5), 0], d, 0.07 + 0.72 * Math.pow(t, 1.35));
      joints.push({ name: `t${arm}_${i}`, parent: i ? `t${arm}_${i - 1}` : 'body', at: prev });
      prims.push({ a: prev, b: next, ra: 0.062 * (1 - i / (ARM_SEGMENTS + 0.6)), rb: 0.062 * (1 - (i + 1) / (ARM_SEGMENTS + 0.6)), joint: `t${arm}_${i}`, blend: i ? 0.012 : 0.05 });
      prev = next;
    }
  }
  return { joints, prims, leaves: [], balls: face('body', [0.115, 0.875, 0.125], 0.036), belly: 0.3, back: 1.2 };
}

function polyped(): Plan {
  const joints: Joint[] = [{ name: 'body', parent: null, at: [0, 0.4, 0] }, { name: 'head', parent: 'body', at: [0.3, 0.42, 0] }, { name: 'tail1', parent: 'body', at: [-0.12, 0.44, 0] }];
  const prims: Prim[] = [
    { a: [0.16, 0.42, 0], b: [-0.02, 0.43, 0], ra: 0.14, rb: 0.13, joint: 'body', blend: 0.05 },
    { a: [-0.24, 0.46, 0], b: [-0.48, 0.42, 0], ra: 0.2, rb: 0.12, joint: 'tail1', blend: 0.05 },
    { a: [0.33, 0.42, 0], b: [0.39, 0.4, 0], ra: 0.095, rb: 0.08, joint: 'head', blend: 0.04 },
  ];
  const balls: Ball[] = face('head', [0.4, 0.455, 0.06], 0.03);
  for (const s of both) {
    const n = side(s);
    prims.push(
      { a: [0.44, 0.37, 0.04 * s], b: [0.55, 0.33, 0.035 * s], ra: 0.024, rb: 0.007, joint: 'head', blend: 0.02 },
      { a: [0.38, 0.49, 0.035 * s], b: [0.52, 0.66, 0.12 * s], ra: 0.011, rb: 0.009, joint: 'head', blend: 0.02 },
      { a: [0.52, 0.66, 0.12 * s], b: [0.68, 0.66, 0.19 * s], ra: 0.009, rb: 0.007, joint: 'head', blend: 0.02 });
    for (let i = 0; i < 3; i++) {
      const x0 = 0.18 - i * 0.12, fan = (1 - i) * 0.24;
      const hip: V3 = [x0, 0.38, 0.1 * s], knee: V3 = [x0 + fan * 0.6, 0.62, 0.36 * s], foot: V3 = [x0 + fan * 1.3, 0.015, 0.66 * s], shin: V3 = add(knee, sub(foot, knee), 0.55);
      joints.push({ name: `p${i}a${n}`, parent: 'body', at: hip }, { name: `p${i}b${n}`, parent: `p${i}a${n}`, at: knee });
      prims.push(
        { a: hip, b: knee, ra: 0.034, rb: 0.026, joint: `p${i}a${n}`, blend: 0.04 },
        { a: knee, b: shin, ra: 0.027, rb: 0.018, joint: `p${i}b${n}`, blend: 0.02 },
        { a: shin, b: foot, ra: 0.018, rb: 0.007, joint: `p${i}b${n}`, blend: 0.02 });
    }
  }
  return { joints, prims, leaves: [], balls, belly: 0.3, back: 0.6, socks: 0.12 };
}

export const BLOBS = 6;
function amorphous(): Plan {
  const joints: Joint[] = [{ name: 'body', parent: null, at: [0, 0, 0] }];
  const prims: Prim[] = [
    { a: [0, 0.34, 0], b: [0.04, 0.5, 0], ra: 0.33, rb: 0.25, joint: 'body', blend: 0.18 },
  ];
  prims.push({ a: [-0.16, 0.1, 0.1], b: [0.18, 0.1, -0.08], ra: 0.27, rb: 0.27, joint: 'body', blend: 0.22 });
  for (let i = 0; i < BLOBS; i++) {
    const a = (i / BLOBS) * Math.PI * 2 + 0.4, r = 0.3 + (i % 3) * 0.05;
    const c: V3 = [Math.cos(a) * r, 0.12 + ((i * 5) % 6) * 0.055, Math.sin(a) * r];
    joints.push({ name: `b${i}`, parent: 'body', at: c });
    prims.push({ a: c, b: c, ra: 0.12 + (i % 2) * 0.035, rb: 0.12, joint: `b${i}`, blend: 0.16 });
  }
  const balls = face('body', [0.27, 0.53, 0.1], 0.05);
  balls.push({ joint: 'body', at: [0.318, 0.4, 0], r: 0.045, squash: [0.35, 0.3, 1.5], kind: 'dark' });
  return { joints, prims, leaves: [], balls, belly: 0.1, back: 0.7 };
}

export function planFor(topology: string): Plan {
  switch (topology) {
    case 'quadruped': return quadruped(false);
    case 'winged_quadruped': return quadruped(true);
    case 'humanoid': return humanoid();
    case 'winged_biped': return bird();
    case 'serpentine': return serpent(false);
    case 'eel': return serpent(true);
    case 'fish': return fish(false);
    case 'shark': return fish(true);
    case 'cephalopod': return cephalopod();
    case 'polyped': return polyped();
    default: return amorphous();
  }
}
