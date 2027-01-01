// server/lib/conkay/build/joints.js
//
// Are the parts of a frame really joined? The frame solver only connects
// members that name the same joint. A brace whose end lies on a post, but
// whose joint the post's member never names, looked attached in the drawing,
// carried nothing in the solver, and "passed" at 0 % of its strength.
//
//   joinFrames  — a joint lying on another member's line splits that member
//                 there, and two joints at one point become one. Every change
//                 is returned in words, to be listed with the assumptions.
//   looseEnds   — ends that stop inside another part's body but off its line:
//                 not moved, reported.
//   idleParts   — parts no load case puts any stress in: their strength check
//                 says nothing, so it is not counted as a pass.

const at = (n) => [n.x, n.y, n.z ?? 0];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(...a);

/** A joint this close to a line (or to another joint) is on it: 1 mm, or 0.1 % of a long member. */
const tolerance = (L) => Math.max(0.001, 0.001 * L);
/** Stress below this share of the frame's worst is rounding, not load. */
const NO_STRESS = 1e-6;
const MAX_MEMBERS = 2000;

/** Where a point sits against a member's line: its distance off it, and how far along (metres). */
function against(p, a, b) {
  const d = sub(b, a), L = len(d);
  if (!(L > 0)) return null;
  const r = sub(p, a), s = dot(r, d) / L;
  return { off: len(sub(r, d.map((v) => (v * s) / L))), s, L };
}

const readable = (fm) => Array.isArray(fm?.nodes) && Array.isArray(fm?.members) && fm.members.length > 0 && fm.members.length <= MAX_MEMBERS
  && fm.nodes.every((n) => n && n.id != null && at(n).every(Number.isFinite)) && fm.members.every((m) => m && m.id != null);

const casesOf = (fm) => fm.loadCases || [];
const supportsOf = (fm) => [...(fm.supports || []), ...casesOf(fm).flatMap((c) => c.supports || [])];
const loadedJoints = (fm) => casesOf(fm).flatMap((c) => [...(c.nodal || []), ...(c.weight || []), ...(c.forces || [])].map((l) => l.node).filter((n) => n != null));

/** Joints something uses: a member, a panel, a support or a load. */
function usedJoints(fm) {
  return new Set([
    ...fm.members.flatMap((m) => [m.i, m.j]), ...(fm.panels || []).flatMap((p) => p.nodes || []),
    ...supportsOf(fm).map((s) => s.node), ...loadedJoints(fm),
  ].map(String));
}

const fixes = (f) => (f === "fixed" ? ["x", "y", "z", "rx", "ry", "rz"] : f === "pinned" ? ["x", "y", "z"] : Array.isArray(f) ? f : []);
/** Two supports that now hold one joint hold it every way either did. */
function mergeSupports(list) {
  const by = new Map();
  for (const s of list) {
    const k = String(s.node), had = by.get(k);
    by.set(k, had ? { ...had, fix: [...new Set([...fixes(had.fix), ...fixes(s.fix)])] } : s);
  }
  return [...by.values()];
}

/** Two joints at one point become the first of them, everywhere they are named. */
function mergeJoints(fm, notes, label) {
  const used = usedJoints(fm), kept = [], to = new Map();
  for (const n of fm.nodes) {
    const twin = used.has(String(n.id)) ? kept.find((k) => used.has(String(k.id)) && len(sub(at(k), at(n))) <= tolerance(0)) : null;
    if (!twin) { kept.push(n); continue; }
    // A short member between the two is a real part, not a repeated joint.
    if (fm.members.some((m) => [m.i, m.j].map(String).sort().join("|") === [n.id, twin.id].map(String).sort().join("|"))) { kept.push(n); continue; }
    to.set(String(n.id), twin.id);
    notes.push(`${label}: joints ${twin.id} and ${n.id} are at the same point, so the parts there were checked as joined.`);
  }
  if (!to.size) return fm;
  const j = (id) => to.get(String(id)) ?? id;
  const moved = (l) => (l?.node != null ? { ...l, node: j(l.node) } : l);
  const supports = (list) => mergeSupports(list.map(moved));
  return {
    ...fm, nodes: kept,
    members: fm.members.map((m) => ({ ...m, i: j(m.i), j: j(m.j) })),
    ...(fm.panels ? { panels: fm.panels.map((p) => ({ ...p, nodes: (p.nodes || []).map(j) })) } : {}),
    ...(fm.supports ? { supports: supports(fm.supports) } : {}),
    ...(fm.loadCases ? { loadCases: fm.loadCases.map((c) => ({
      ...c, ...(c.supports ? { supports: supports(c.supports) } : {}),
      ...Object.fromEntries(["nodal", "weight", "forces"].filter((k) => Array.isArray(c[k])).map((k) => [k, c[k].map(moved)])),
    })) } : {}),
    ...(fm.stiffness ? { stiffness: fm.stiffness.map((s) => ({ ...moved(s), ...(s.profile ? { profile: s.profile.map((p) => ({ ...p, nodes: p.nodes.map(j) })) } : {}) })) } : {}),
  };
}

/** One frame with every joint that lies on a member's line joined to that member. */
export function joinFrame(frameModel, { label = "Frame", nameOf = (id) => id } = {}) {
  if (!readable(frameModel)) return { frameModel, notes: [] };
  const notes = [];
  const fm = mergeJoints(frameModel, notes, label);
  const byId = new Map(fm.nodes.map((n) => [String(n.id), n]));
  const used = usedJoints(fm);
  const ids = new Set(fm.members.map((m) => String(m.id)));
  const pieces = new Map();
  for (const m of fm.members) {
    const a = byId.get(String(m.i)), b = byId.get(String(m.j));
    if (!a || !b) continue; // the solver names a missing joint
    const on = [];
    for (const n of fm.nodes) {
      if (n === a || n === b || !used.has(String(n.id))) continue;
      const w = against(at(n), at(a), at(b));
      if (w && w.off <= tolerance(w.L) && w.s > tolerance(w.L) && w.s < w.L - tolerance(w.L)) on.push({ n, s: w.s });
    }
    if (!on.length) continue;
    on.sort((p, q) => p.s - q.s);
    const stops = [m.i, ...on.map((o) => o.n.id), m.j];
    const list = stops.slice(1).map((end, k) => {
      let id = `${m.id}.${k + 1}`;
      while (ids.has(id)) id += "x";
      ids.add(id);
      const piece = { ...m, id, i: stops[k], j: end };
      if (m.endSprings) {
        const springs = { ...(k === 0 && m.endSprings.i ? { i: m.endSprings.i } : {}), ...(k === stops.length - 2 && m.endSprings.j ? { j: m.endSprings.j } : {}) };
        if (Object.keys(springs).length) piece.endSprings = springs; else delete piece.endSprings;
      }
      return piece;
    });
    pieces.set(String(m.id), list);
    for (const o of on) {
      const others = [...new Set(fm.members.filter((x) => x !== m && [x.i, x.j].map(String).includes(String(o.n.id))).map((x) => nameOf(x.part ?? x.id)))].filter((x) => x !== nameOf(m.part ?? m.id));
      notes.push(`${label}: joint ${o.n.id} lies on ${nameOf(m.part ?? m.id)}, so ${others.length ? `${others.join(" and ")} ${others.length > 1 ? "were" : "was"} checked as joined to it there` : "it was checked as part of it"}.`);
    }
  }
  if (!pieces.size) return { frameModel: notes.length ? fm : frameModel, notes };
  const spread = (id) => pieces.get(String(id)) || null;
  return {
    notes,
    frameModel: {
      ...fm,
      members: fm.members.flatMap((m) => spread(m.id) || [m]),
      loadCases: casesOf(fm).map((c) => ({
        ...c,
        ...(c.udl ? { udl: c.udl.flatMap((l) => spread(l.member)?.map((p) => ({ ...l, member: p.id })) || [l]) } : {}),
        ...(c.weight ? { weight: c.weight.map((w) => (w.members ? { ...w, members: w.members.flatMap((id) => spread(id)?.map((p) => p.id) || [id]) } : w)) } : {}),
      })),
    },
  };
}

/** Every frame of a solver-ready plan, joined. Returns a copy and what was assumed. */
export function joinFrames(ir) {
  const notes = [];
  const names = new Map((ir?.nodes || []).map((n) => [n?.id, n?.name || n?.id]));
  const nodes = (ir?.nodes || []).map((n) => {
    if (!n?.props?.frameModel) return n;
    const r = joinFrame(n.props.frameModel, { label: n.name || n.id, nameOf: (id) => names.get(id) || id });
    notes.push(...r.notes);
    return r.frameModel === n.props.frameModel ? n : { ...n, props: { ...n.props, frameModel: r.frameModel } };
  });
  return { ir: notes.length ? { ...ir, nodes } : ir, notes };
}

/** Half the depth of a part across its length (metres): how far its body reaches from its line. */
function reach(g) {
  if (!g) return 0;
  const across = [g.outerDiameter, g.od, g.diameter, g.width, g.height, g.thickness, g.flangeWidth].filter((v) => Number.isFinite(v) && v > 0);
  if (!across.length) return 0;
  // the smaller side: a wide plate does not reach its width through its thin direction
  return Math.min(...across) / 2;
}

/**
 * Ends that stop inside another part without a joint to it.
 * @returns {{ frame, joint, part, touches, off }[]} part and touches are part ids, off is metres.
 */
export function looseEnds(nodes) {
  const list = nodes instanceof Map ? [...nodes.values()] : nodes || [];
  const geometry = new Map(list.map((n) => [n.id, n.geometry]));
  const out = [];
  for (const f of list) {
    const fm = f.props?.frameModel;
    if (!readable(fm)) continue;
    const byId = new Map(fm.nodes.map((n) => [String(n.id), n]));
    const held = new Set(supportsOf(fm).map((s) => String(s.node)));
    const panelled = new Set((fm.panels || []).flatMap((p) => p.nodes || []).map(String));
    const count = new Map();
    for (const m of fm.members) for (const e of [m.i, m.j]) count.set(String(e), (count.get(String(e)) || 0) + 1);
    for (const own of fm.members) {for (const end of [own.i, own.j].map(String)) {
      if (count.get(end) !== 1 || held.has(end) || panelled.has(end) || !byId.has(end)) continue;
      const p = at(byId.get(end));
      let best = null;
      for (const m of fm.members) {
        if (m === own || !m.part || m.part === own.part) continue;
        const a = byId.get(String(m.i)), b = byId.get(String(m.j));
        const w = a && b ? against(p, at(a), at(b)) : null;
        // a hair past the body still counts: parts are drawn face to face
        if (w && w.s >= 0 && w.s <= w.L && w.off <= reach(geometry.get(m.part)) * 1.02 + 0.0005 && (!best || w.off < best.off)) best = { off: w.off, touches: m.part };
      }
      // Already joined to that part by its other end: a short stub inside it, not a missing joint.
      const other = String(own.i) === end ? String(own.j) : String(own.i);
      if (best && !fm.members.some((m) => m.part === best.touches && [m.i, m.j].map(String).includes(other))) out.push({ frame: f.id, joint: end, part: own.part ?? null, ...best });
    }}
  }
  return out;
}

/**
 * The parts of one frame run that no load case stresses: a Set of member ids,
 * and the parts they make up. A piece held at every joint (a leg bolted to the
 * wall top and bottom) is left out: its zero is the answer, not a missing joint.
 */
export function idleParts(frameModel, outputs) {
  const worst = new Map();
  let top = 0;
  for (const [k, o] of Object.entries(outputs || {})) {
    if (!k.endsWith(".members") || !Array.isArray(o?.value)) continue;
    for (const r of o.value) {
      if (!Number.isFinite(r.vonMisesPa)) continue;
      worst.set(String(r.id), Math.max(worst.get(String(r.id)) || 0, r.vonMisesPa));
      top = Math.max(top, r.vonMisesPa);
    }
  }
  const members = new Set(), parts = [];
  if (!(top > 0)) return { members, parts };
  const held = new Set(supportsOf(frameModel || {}).map((s) => String(s.node)));
  const byPart = new Map();
  for (const m of frameModel?.members || []) { const k = m.part ?? `member ${m.id}`; (byPart.get(k) || byPart.set(k, []).get(k)).push(String(m.id)); }
  for (const [part, ids] of byPart) {
    if (frameModel.members.filter((m) => ids.includes(String(m.id))).every((m) => held.has(String(m.i)) && held.has(String(m.j)))) continue;
    if (!ids.every((id) => worst.has(id) && worst.get(id) <= NO_STRESS * top)) continue;
    parts.push(part);
    for (const id of ids) members.add(id);
  }
  return { members, parts };
}
