// server/lib/conkay/sculpt/hinge.js
//
// A hinge that can really be put together, built where a design asks for one:
// a fork on the piece it sits on, an eye on the piece that turns, and a pin of
// its own pushed through both. The design only says where, how wide and how big.

import { compile } from "./shapes.js";

/** One piece sitting on the end of the other and spinning there, rather than folding against it. */
function spins(base, arm, u) { const v = less(arm, base), l = Math.hypot(...v); return l > 1 && Math.abs(v[0] * u[0] + v[1] * u[1] + v[2] * u[2]) / l > 0.8; }

/** A peg on the base standing in a socket in the piece that spins. */
function swivel(base, arm, at, axis, w, r, middle) {
  const toArm = less(middle(arm), at), up = toArm[0] * axis[0] + toArm[1] * axis[1] + toArm[2] * axis[2] >= 0 ? 1 : -1, peg = r * 0.5, tall = Math.max(4, w / 2), collar = Math.max(3, w * 0.25);
  const rod = (from, to, radius) => ({ is: "rod", from: at.map((v, i) => v + axis[i] * up * from), to: at.map((v, i) => v + axis[i] * up * to), r: radius });
  base.shape = { is: "join", of: [{ is: "cut", from: { is: "join", of: [base.shape, rod(-collar, 0, r)] }, take: [rod(0, tall + collar + r, r * 1.5)] }, rod(-collar, tall, peg)] };
  arm.shape = { is: "cut", from: { is: "join", of: [{ is: "cut", from: arm.shape, take: [rod(-r * 2.5, ROOM.side, r * 1.5)] }, rod(ROOM.side, tall + collar, r)] }, take: [rod(-1, tall + ROOM.eye, peg + ROOM.eye)] };
}

/** Room between moving faces, round the turning eye, and round the pin where it is held, in mm. */
export const ROOM = Object.freeze({ side: 0.4, eye: 0.4, held: 0.15 });

const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((n) => n / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const less = (a, b) => a.map((v, i) => v - b[i]), across = (v, u) => { const k = v[0] * u[0] + v[1] * u[1] + v[2] * u[2]; return v.map((n, i) => n - k * u[i]); };
/** The way from the pivot into the piece it sits on, square to the axis. */
function towards(base, arm, at, u) {
  const options = [across(less(base, at), u), across(less(at, arm), u), across([0, 0, -1], u), across([0, -1, 0], u)]; return unit(options.find((v) => Math.hypot(...v) > 1) || options.find((v) => Math.hypot(...v) > 0.1));
}

/** The thickness of each cheek beside the eye. */
export const cheekOf = (width) => Math.max(3, width * 0.25);

/**
 * A pivot drawn a few millimetres off its pieces, moved to the nearest spot they both reach.
 * Everything that turns about the same point goes with it. Too far off, and it is left for hingeFaults to name.
 */
export function settleHinges({ pieces, joints }) {
  const solid = new Map(pieces.map((p) => [p.name, compile(p.shape, p.name)])), to = new Map(), settled = [];
  for (const j of joints) {
    if (!j.build) { continue; }
    for (const mv of j.moves.slice(0, 1)) {
      const two = [solid.get(j.build.on), solid.get(mv.piece)], near = j.build.r * 0.5, off = (p) => two.map((s) => s.f(...p)); if (Math.max(...off(mv.at)) <= j.build.r) { continue; }
      let p = [...mv.at];
      for (let n = 0; n < 40; n += 1) {
        const d = off(p), far = d[0] > d[1] ? 0 : 1; if (d[far] <= near) { break; }
        const g = [0, 1, 2].map((a) => { const q = [...p], o = [...p]; q[a] += 0.05; o[a] -= 0.05; return two[far].f(...q) - two[far].f(...o); }), l = Math.hypot(...g); if (!l) { break; }
        p = p.map((v, a) => v - (g[a] / l) * (d[far] - near * 0.9));
      }
      const moved = Math.hypot(...p.map((v, a) => v - mv.at[a])); if (Math.max(...off(p)) > j.build.r || moved > Math.max(25, 3 * j.build.r)) { continue; }
      to.set(mv.at.join(), p.map((v) => Math.round(v * 10) / 10)); settled.push(`${j.name} by ${Math.round(moved)} mm`);
    }
  }
  return { joints: to.size ? joints.map((j) => ({ ...j, moves: j.moves.map((m) => ({ ...m, at: to.get(m.at.join()) || m.at })) })) : joints, settled };
}

/** Hinges put where one of their pieces doesn't reach. */
export function hingeFaults({ pieces, joints }) {
  const solid = new Map(pieces.map((p) => [p.name, compile(p.shape, p.name)])), faults = [];
  for (const j of joints) {
    if (!j.build) { continue; }
    const seen = new Set();
    for (const mv of j.moves) {
      const key = mv.at.join(); if (seen.has(key)) { continue; } seen.add(key);
      for (const name of [j.build.on, mv.piece]) { const away = solid.get(name).f(...mv.at); if (away > j.build.r) { faults.push(`joint ${j.name}: its "at" [${key}] is ${Math.round(away)} mm away from ${name}. Put it where ${j.build.on} and ${mv.piece} meet`); } }
    }
  }
  return faults;
}

/**
 * @param {{ pieces: Array<{ name: string, colour: string|null, shape: object }>, joints: object[] }} design
 * @returns the same design with every asked-for hinge cut into its pieces, and a pin added for each
 */
export function withHinges({ pieces, joints }) {
  const made = pieces.map((p) => ({ ...p })), by = new Map(made.map((p) => [p.name, p])), moved = joints.map((j) => ({ ...j, moves: [...j.moves] }));
  const middle = (p) => { const c = compile(p.shape, p.name); return c.lo.map((v, i) => (v + c.hi[i]) / 2); };
  for (const j of joints) {
    if (!j.build) { continue; }
    const { on, width: w, r } = j.build, cheek = cheekOf(w), pin = Math.max(1.5, r * 0.4), seen = new Set();
    for (const mv of j.moves) {
      const key = mv.at.join(); if (seen.has(key)) { continue; } seen.add(key); // pieces that share a pivot share its hinge: the first one holds the eye
      const base = by.get(on), arm = by.get(mv.piece), u = unit(mv.axis); if (spins(middle(base), middle(arm), u)) { swivel(base, arm, mv.at, u, w, r, middle); continue; }
      const d = towards(middle(base), middle(arm), mv.at, u), e = cross(d, u);
      const half = w / 2, out = half + ROOM.side + cheek, head = Math.max(1.5, pin * 0.5), floor = r + 0.6;
      const spot = (x, y, z) => mv.at.map((v, i) => v + u[i] * x + e[i] * y + d[i] * z), rod = (from, to, radius) => ({ is: "rod", from: spot(from, 0, 0), to: spot(to, 0, 0), r: radius });
      // A block lined up with the hinge: across the axis, along it, and down into the base.
      const block = ([x, y], z0, z1) => ({ is: "box", size: [x, y, z1 - z0], at: spot(0, 0, (z0 + z1) / 2), frame: [0, 1, 2].flatMap((i) => [u[i], e[i], d[i]]) });
      base.shape = { is: "cut", from: { is: "join", of: [base.shape, rod(-out, out, r), block([2 * out, 2 * r], 0, floor + cheek * 1.2)] },
        take: [block([w + 2 * ROOM.side, r * 3.4], -1.8 * r, floor), rod(-out - 5, out + 5, pin + ROOM.held), rod(out, out + head + 5, pin * 1.5 + 0.5)] };
      // What runs past the pivot into the fork goes, and the eye takes its place.
      arm.shape = { is: "cut", from: { is: "join", of: [{ is: "cut", from: arm.shape, take: [block([2 * out + 4, r * 4], 0, 2.5 * r)] }, rod(-half, half, r)] },
        take: [rod(-out - 5, out + 5, pin + ROOM.eye), rod(half, out + ROOM.side, r + 0.6), rod(-out - ROOM.side, -half, r + 0.6)] };
      let name = `${mv.piece} pin`; for (let n = 2; by.has(name); n += 1) name = `${mv.piece} pin ${n}`;
      const piece = { name, colour: "#c9ced6", shape: { is: "join", of: [rod(-out, out, pin), rod(out, out + head, pin * 1.5)] } }; made.push(piece); by.set(name, piece);
      // The pin goes wherever the piece it is held by goes.
      for (const k of moved) { const same = k.moves.find((m) => m.piece === on); if (same) k.moves.push({ ...same, piece: name }); }
    }
  }
  return { pieces: made, joints: moved };
}
