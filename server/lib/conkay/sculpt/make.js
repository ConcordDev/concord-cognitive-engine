// server/lib/conkay/sculpt/make.js
//
// A design (plain data) → solid pieces with their surfaces and checks. Pure
// work with no database and no model, so it runs the same in a worker thread,
// in a test, and again tomorrow when a saved design is opened.

import { compile, ShapeError } from "./shapes.js";
import { meshOf, thin, withoutCrumbs } from "./mesh.js";
import { checkAll, MATERIALS } from "./checks.js";
import { withHinges, hingeFaults, settleHinges } from "./hinge.js";
import { fitFixed } from "./fit.js";
import { describe } from "./look.js";

export const MOST = Object.freeze({ pieces: 32, joints: 16, moves: 24, name: 40, triangles: 24_000 });
const COLOUR = /^#[0-9a-f]{6}$/i;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const text = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const numbers = (v, n) => Array.isArray(v) && v.length === n && v.every((x) => typeof x === "number" && Number.isFinite(x) && Math.abs(x) <= 3000);

/**
 * Hold a design to the rules. Collects what's wrong instead of stopping at the
 * first thing, so one answer from the model can fix all of it.
 * @returns {{ ok: true, design: object } | { ok: false, errors: string[] }}
 */
export function readDesign(raw) {
  const errors = [], no = (m) => { errors.push(m); };
  if (!isObj(raw)) return { ok: false, errors: ["the design must be an object with pieces"] };
  const material = raw.material === undefined ? "pla" : raw.material; if (!Object.hasOwn(MATERIALS, String(material))) no(`"material" must be one of ${Object.keys(MATERIALS).join(", ")}`);
  const pieces = [], names = new Set();
  if (!Array.isArray(raw.pieces) || !raw.pieces.length) no('"pieces" must be a list with at least one piece');
  else if (raw.pieces.length > MOST.pieces) no(`a design can have at most ${MOST.pieces} pieces, and this has ${raw.pieces.length}: join the ones that never move against each other`);
  else {raw.pieces.forEach((p, i) => {
    const name = text(p?.name, MOST.name); if (!name) { no(`pieces[${i}] needs a name`); return; } if (names.has(name)) { no(`two pieces are called "${name}"`); return; } names.add(name);
    try { compile(p.shape, name, { nodes: 0, filled: true }); } catch (e) { if (!(e instanceof ShapeError)) throw e; no(e.message); }
    pieces.push({ name, colour: COLOUR.test(p.colour ?? "") ? p.colour.toLowerCase() : null, shape: p.shape });
  });}
  if (errors.length) { return { ok: false, errors: errors.slice(0, 12) }; } // joints can only be read against pieces that are all there
  const joints = [], jointNames = new Set(), rawJoints = raw.joints ?? [];
  if (!Array.isArray(rawJoints) || rawJoints.length > MOST.joints) no(`"joints" must be a list of at most ${MOST.joints}`);
  else {rawJoints.forEach((j, i) => {
    const name = text(j?.name, MOST.name), here = `joint ${name || i}`; if (!name || jointNames.has(name)) { no(`${here} needs a name of its own`); return; } jointNames.add(name);
    if (j.kind !== "hinge" && j.kind !== "slide") no(`${here}: "kind" must be "hinge" or "slide"`);
    if (!numbers([j.from, j.to], 2) || j.from > j.to) no(`${here}: "from" and "to" must be numbers, with "from" the smaller`);
    else if (j.from > 0 || j.to < 0) no(`${here}: pieces are drawn with the joint at 0, so its travel has to include 0`);
    if (!Array.isArray(j.moves) || !j.moves.length || j.moves.length > MOST.moves) { no(`${here}: "moves" must list the pieces it moves`); return; }
    // One pivot for the whole joint; a piece that turns about another point, or the other way, says so itself.
    const moves = j.moves.map((entry) => {
      const m = { at: j.at, axis: j.axis, ...(typeof entry === "string" ? { piece: entry } : entry) };
      if (!names.has(m?.piece)) no(`${here} moves "${m?.piece}", and there is no such piece`);
      if (!numbers(m?.axis, 3) || !Math.hypot(...m.axis)) no(`${here}: "axis" must be a direction [x, y, z]`);
      if (j.kind === "hinge" && !numbers(m?.at, 3)) no(`${here}: a hinge needs "at", the point it turns about`);
      if (m?.ratio !== undefined && !numbers([m.ratio], 1)) no(`${here}: "ratio" must be a number`);
      return { piece: m?.piece, axis: m?.axis, at: m?.at ?? [0, 0, 0], ratio: m?.ratio ?? 1 };
    });
    let build = null;
    if (j.build !== undefined && j.build !== null) {
      const { on, width, r } = isObj(j.build) ? j.build : {};
      if (j.kind !== "hinge") { no(`${here}: only a hinge can have "build"`); } else if (!names.has(on) || moves.some((m) => m.piece === on)) { no(`${here}: "build.on" must name the piece the hinge sits on, which the joint doesn't move`); } else if (!(width >= 4 && width <= 300) || !(r >= 3 && r <= 150)) { no(`${here}: "build" needs "width" from 4 to 300 and "r" from 3 to 150`); } else { build = { on, width, r }; }
    }
    joints.push({ name, kind: j.kind, from: j.from, to: j.to, rest: 0, moves, ...(build ? { build } : {}) });
  });}
  if (errors.length) return { ok: false, errors: errors.slice(0, 12) };
  return { ok: true, design: { title: text(raw.title, 80) || "Untitled", about: text(raw.about, 600), material, stands: raw.stands !== false, pieces, joints } };
}

/** The cube size for a piece: fine enough for its thinnest part, within what there is time for. */
export function stepFor(solid, fine) {
  const span = Math.max(...solid.hi.map((v, a) => v - solid.lo[a])), smallest = span / 180, usual = span / 90;
  return { step: Math.max(smallest, Math.min(usual, fine / 2.5)), lost: fine < smallest * 1.3 };
}

const pack = (view) => Buffer.from(view.buffer, view.byteOffset, view.byteLength).toString("base64");
/** Corners as 16-bit steps across the piece's own box: a few hundredths of a mm at most, and a fifth of the size. */
export function packMesh({ positions: P, indices: X }) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (let i = 0; i < P.length; i += 1) { const a = i % 3; lo[a] = Math.min(lo[a], P[i]); hi[a] = Math.max(hi[a], P[i]); }
  const Q = new Uint16Array(P.length); for (let i = 0; i < P.length; i += 1) { const a = i % 3; Q[i] = Math.round(((P[i] - lo[a]) / (hi[a] - lo[a] || 1)) * 65535); }
  const wide = P.length / 3 > 65535; return { lo, hi, corners: pack(Q), faces: pack(wide ? X : Uint16Array.from(X)), wide };
}

/** Make and check a design that readDesign has passed. */
export async function makeDesign(design) {
  const { joints: met, settled } = settleHinges(design), drawn = { ...design, joints: met };
  const made = [], early = hingeFaults(drawn), { pieces: hinged, joints } = withHinges(drawn), { pieces, fitted, buried } = fitFixed(hinged, joints);
  early.push(...buried);
  for (const p of pieces) {
    const ctx = { nodes: 0 }, solid = compile(p.shape, p.name, ctx), { step, lost } = stepFor(solid, ctx.fine ?? Infinity);
    if (lost) early.push(`${p.name}: it asks for something ${Number(ctx.fine.toFixed(2))} mm thin, too fine to make on a piece this big`);
    const rough = meshOf(solid, step); if (!rough.indices.length) { early.push(`${p.name}: nothing is left of it after the cuts`); continue; }
    made.push({ name: p.name, colour: p.colour, solid, mesh: await thin(withoutCrumbs(rough), step * 0.06, MOST.triangles) });
  }
  if (made.length < pieces.length) return { ok: false, faults: early, pieces: [] };
  const report = checkAll({ pieces: made, joints, material: design.material, stands: design.stands });
  if (settled.length) { report.notes.push(`Hinges moved to where their pieces meet: ${settled.join(", ")}`); }
  if (fitted.length) { report.notes.push(`Cut to fit together: ${fitted.slice(0, 6).join("; ")}${fitted.length > 6 ? `; and ${fitted.length - 6} more` : ""}`); }
  return { ok: true, ...report, faults: [...early, ...report.faults].slice(0, 12), look: describe(made, report.facts), joints, pieces: made.map((m) => ({ name: m.name, colour: m.colour, ...packMesh(m.mesh) })) };
}
