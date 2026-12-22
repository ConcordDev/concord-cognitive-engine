// server/lib/conkay/build/place.js
//
// Where each part of a build really sits. A frame part (a brace, a leg, a
// shaft, a control arm) runs between the joints the solver used, at whatever
// angle that is; the plan's own position only knew x, y and z axes, so a
// diagonal brace was drawn lying flat beside the bracket it was meant to hold
// up. Here a part takes its line, angle and section direction from its joints,
// with the same member axes the frame solver uses, so what is drawn, exported
// and checked is one shape.
//
// It also looks at the finished layout: parts that touch nothing, and parts
// drawn inside each other. Those are findings for the report and for Kay's
// next attempt, never a silent move of a part the plan placed.

import { memberAxes } from "../structural/frame-fe.js";
import { profileBounds, PROFILE_SHAPES } from "../geometry/shapes.js";
import { shapeSizeMm } from "../cad-glb.js";

/** Shapes with one length along one axis: the ones a frame member can be. */
const PRISMS = new Set(["box", "plate", "rod", "cylinder", "bolt", "round-tube", "rect-tube", "i-beam", "extrude"]);
const LINE_TOL = 0.01; // share of the length a joint may sit off the part's line

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const at = (n) => [n.x, n.y, n.z ?? 0];
const posOf = (node) => {
  const p = node?.position;
  return p && [p.x, p.y, p.z].every(Number.isFinite) ? [p.x, p.y, p.z] : null;
};
const nodeList = (nodes) => (nodes instanceof Map ? [...nodes.values()] : nodes || []);

/**
 * The members one part stands for, read as a single line through its joints.
 * Several members on one part are normal: a shaft split at its gears and
 * bearings. → { straight, a, b, dir, length } (a, b the outermost joints).
 */
export function partLine(frameModel, partId) {
  const byId = new Map((frameModel?.nodes || []).map((n) => [n.id, n]));
  const ends = [];
  for (const m of frameModel?.members || []) {
    if (m.part !== partId) continue;
    const i = byId.get(m.i), j = byId.get(m.j);
    if (i && j) ends.push([at(i), at(j)]);
  }
  if (!ends.length) return null;
  const pts = ends.flat();
  let a = pts[0], b = pts[1], far = -1;
  for (const p of pts) for (const q of pts) { const d = len(sub(p, q)); if (d > far) { far = d; a = p; b = q; } }
  if (!(far > 0)) return null;
  // point the line the way its first member runs, so the section matches the solver's
  if (dot(sub(b, a), sub(ends[0][1], ends[0][0])) < 0) [a, b] = [b, a];
  const dir = mul(sub(b, a), 1 / far);
  const straight = pts.every((p) => { const r = sub(p, a); return len(sub(r, mul(dir, dot(r, dir)))) <= LINE_TOL * far; });
  return { straight, a, b, dir, length: far, members: ends.length };
}

/** Joints and parts may be written about different origins; the shift most parts agree on, or null. */
function frameShift(lines, scale) {
  const shifts = lines.filter((l) => l.stated).map((l) => sub(l.stated, l.mid));
  if (!shifts.length) return [0, 0, 0];
  const tol = Math.max(0.02 * scale, 0.001);
  let best = null, votes = 0;
  for (const s of shifts) {
    const n = shifts.filter((t) => len(sub(s, t)) <= tol).length;
    if (n > votes) { votes = n; best = s; }
  }
  return votes * 2 > shifts.length ? best : null;
}

/**
 * Every frame part's pose: Map(partId → { at, rows, shift }) in metres; shift is what the joints'
 * own origin adds, null when the plan's positions and joints do not agree. rows are the
 * member's local axes in global coordinates (x along the part, y its section
 * height, z = x × y), exactly as the frame solver orients the section.
 */
export function framePoses(nodes) {
  const list = nodeList(nodes);
  const byId = new Map(list.map((n) => [n.id, n]));
  const poses = new Map();
  for (const n of list) {
    const fm = n.props?.frameModel;
    if (!fm?.members?.length || !fm.nodes?.length) continue;
    const up = fm.up || [0, 0, 1];
    const lines = [];
    for (const id of new Set(fm.members.map((m) => m.part).filter(Boolean))) {
      const part = byId.get(id);
      if (!part?.geometry || !PRISMS.has(part.geometry.shape) || !(part.geometry.length > 0)) continue;
      const line = partLine(fm, id);
      if (!line?.straight) continue;
      lines.push({ id, part, line, mid: mul(add(line.a, line.b), 0.5), stated: posOf(part) });
    }
    if (!lines.length) continue;
    const scale = Math.max(...lines.map((l) => l.line.length));
    // A part longer than its joints (a shaft past its bearings) may be stated off-centre along its own
    // line. That is an overhang, not a different origin, so it has no say in the shift.
    const shift = frameShift(lines.map((l) => (l.part.geometry.length > 1.01 * l.line.length ? { ...l, stated: null } : l)), scale);
    for (const { id, part, line, mid, stated } of lines) {
      let rows;
      try { rows = memberAxes({ x: line.a[0], y: line.a[1], z: line.a[2] }, { x: line.b[0], y: line.b[1], z: line.b[2] }, up); } catch { continue; }
      let centre = shift ? add(mid, shift) : stated || mid;
      const spare = part.geometry.length - line.length;
      if (shift && stated && spare > 0.01 * line.length) {
        const along = dot(sub(stated, centre), line.dir);
        if (Math.abs(along) <= spare / 2 + 0.001) centre = add(centre, mul(line.dir, along));
      }
      poses.set(id, { at: centre, rows, shift });
    }
  }
  return poses;
}

/** The plan with every frame part moved onto its joints (solver-ready IR in, a copy out). */
export function placeOnJoints(ir) {
  const poses = framePoses(ir?.nodes);
  if (!poses.size) return { ir, poses };
  return {
    ir: { ...ir, nodes: ir.nodes.map((n) => { const p = poses.get(n.id); return p ? { ...n, position: { x: p.at[0], y: p.at[1], z: p.at[2] } } : n; }) },
    poses,
  };
}

/**
 * The node drawn along x at the origin, and the map from there to the world.
 * Section directions follow the solver: the height (a plate's thickness, a
 * tube's height) lies along local y. An I-beam is already drawn height-along-y;
 * the others are drawn height-along-z.
 */
export function localPart(node, pose) {
  const local = { ...node, position: { x: 0, y: 0, z: 0 }, props: { ...(node.props || {}), axis: "x" } };
  const [x, y, z] = pose.rows;
  // columns of the rotation: where the drawn part's own x, y, z point
  const cols = node.geometry.shape === "i-beam" ? [x, y, z] : [x, mul(z, -1), y];
  return { local, cols, at: pose.at };
}

/** Rotate and move flat [x, y, z, …] positions (cols unit vectors, origin in the positions' own unit). */
export function transformPositions(positions, cols, origin) {
  const out = new Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const a = positions[i], b = positions[i + 1], c = positions[i + 2];
    for (let k = 0; k < 3; k++) out[i + k] = cols[0][k] * a + cols[1][k] * b + cols[2][k] * c + origin[k];
  }
  return out;
}

// ── layout findings ──────────────────────────────────────────────────────────

/** A part's box: centre, unit axes, half sizes (metres). null when it has no drawable size. */
export function partBox(node, pose = null) {
  const g = node.geometry;
  const src = pose ? localPart(node, pose) : { local: node, cols: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], at: posOf(node) || [0, 0, 0] };
  const axis = src.local.props?.axis;
  let lo, hi;
  if (PROFILE_SHAPES.has(g.shape)) {
    const b = profileBounds(g, axis || "x");
    lo = [b.x[0], b.y[0], b.z[0]]; hi = [b.x[1], b.y[1], b.z[1]];
  } else {
    const s = shapeSizeMm(g, axis || "y");
    if (!s) return null;
    hi = [s.x / 2000, s.y / 2000, s.z / 2000]; lo = mul(hi, -1);
  }
  const mid = mul(add(lo, hi), 0.5), half = mul(sub(hi, lo), 0.5);
  if (![...mid, ...half].every(Number.isFinite)) return null;
  const c = add(src.at, [0, 1, 2].map((k) => src.cols[0][k] * mid[0] + src.cols[1][k] * mid[1] + src.cols[2][k] * mid[2]));
  return { id: node.id, name: node.name || node.id, shape: g.shape, c, axes: src.cols, half, size: 2 * len(half) };
}

/**
 * Gap between two boxes along the best separating direction (metres): positive
 * when they are apart, negative by how far they overlap.
 */
export function boxGap(p, q) {
  const d = sub(q.c, p.c);
  const dirs = [...p.axes, ...q.axes];
  for (const a of p.axes) for (const b of q.axes) { const n = cross(a, b), l = len(n); if (l > 1e-6) dirs.push(mul(n, 1 / l)); }
  let gap = -Infinity;
  for (const n of dirs) {
    const reach = (o) => o.half.reduce((s, h, i) => s + h * Math.abs(dot(o.axes[i], n)), 0);
    gap = Math.max(gap, Math.abs(dot(d, n)) - reach(p) - reach(q));
  }
  return gap;
}

/** Is a point inside a part's box? */
export const boxHolds = (box, p) => box.axes.every((a, i) => Math.abs(dot(sub(p, box.c), a)) <= box.half[i] + 1e-6);

const SOLID_BLOCKS = new Set(["box", "plate"]);
const MAX_LAYOUT_PARTS = 400;

/**
 * What is wrong with the layout, by part id:
 *   loose     — groups that touch nothing in the main body
 *   stacked   — parts with no position, all drawn at the origin
 *   buried    — solid blocks more than half inside one another
 * Round, turned and lofted parts are compared by the box around them, so a gap
 * is only ever missed on them, never invented.
 */
export function layoutFindings(nodes, poses = framePoses(nodes)) {
  const list = nodeList(nodes).filter((n) => n?.geometry?.shape);
  const empty = { loose: [], stacked: [], buried: [] };
  if (list.length < 2 || list.length > MAX_LAYOUT_PARTS) return empty;
  const unplaced = list.filter((n) => !poses.has(n.id) && !posOf(n));
  const stacked = unplaced.length > 1 || (unplaced.length === 1 && list.length > 1 && list.some((n) => n !== unplaced[0] && (poses.has(n.id) || posOf(n))))
    ? unplaced.map((n) => ({ id: n.id, name: n.name || n.id })) : [];
  const boxes = list.filter((n) => !unplaced.includes(n)).map((n) => partBox(n, poses.get(n.id))).filter(Boolean);
  if (boxes.length < 2) return { ...empty, stacked };
  const spread = Math.max(...boxes.flatMap((p) => boxes.map((q) => len(sub(p.c, q.c)))), ...boxes.map((b) => b.size));
  const touch = Math.max(0.002, 0.005 * spread); // a joint drawn to its centreline is not a gap
  const root = boxes.map((_, i) => i);
  const find = (i) => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
  const nearest = boxes.map(() => ({ gap: Infinity, to: null }));
  const buried = [];
  const inFrame = (id) => poses.has(id);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const gap = boxGap(boxes[i], boxes[j]);
      if (gap < nearest[i].gap) nearest[i] = { gap, to: boxes[j].name };
      if (gap < nearest[j].gap) nearest[j] = { gap, to: boxes[i].name };
      if (gap <= touch) root[find(i)] = find(j);
      const small = boxes[i].size <= boxes[j].size ? boxes[i] : boxes[j];
      // members meet at their centrelines by construction; anything else sunk past its own middle is misplaced
      if (SOLID_BLOCKS.has(boxes[i].shape) && SOLID_BLOCKS.has(boxes[j].shape) && !(inFrame(boxes[i].id) && inFrame(boxes[j].id)) && -gap > 1.001 * Math.min(...small.half) && -gap > touch) {
        buried.push({ id: small.id, name: small.name, inside: (small === boxes[i] ? boxes[j] : boxes[i]).name, depth: -gap });
      }
    }
  }
  const groups = new Map();
  boxes.forEach((_, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(i); });
  const main = [...groups.values()].sort((a, b) => b.length - a.length || boxes[b[0]].size - boxes[a[0]].size)[0];
  const loose = [];
  for (const g of groups.values()) {
    if (g === main) continue;
    // the pair in this group closest to something outside it
    let best = { gap: Infinity };
    for (const i of g) for (let j = 0; j < boxes.length; j++) if (!g.includes(j)) { const gap = boxGap(boxes[i], boxes[j]); if (gap < best.gap) best = { gap, from: boxes[i], to: boxes[j] }; }
    loose.push({ ids: g.map((i) => boxes[i].id), names: g.map((i) => boxes[i].name), nearest: best.to.name, gap: best.gap });
  }
  return { loose, stacked, buried };
}
