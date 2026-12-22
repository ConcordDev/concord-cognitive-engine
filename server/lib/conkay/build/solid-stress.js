// server/lib/conkay/build/solid-stress.js
//
// The deep check: the whole assembly as real solids, joined where they meet,
// solved in CalculiX (engines/kernels/calculix_assembly.py) with the same
// joints, supports and resolved loads the frame check used. It answers what a
// line model cannot: does the actual metal, at the actual angles, carry it.
//
// It runs where CalculiX is: this machine, or the engine host. Where it is
// nowhere, the report says so and the frame check stands on its own.

import { createHash } from "node:crypto";
import fs from "node:fs";
import { runEngine, resolveEngineBinary, getEngine, resolveRpcEndpoint } from "../engines/index.js";
import { solidRequest } from "../geometry/solids.js";
import { getMaterial } from "../materials/index.js";
import { materialProps } from "../physics/solvers/frame-structure.js";
import { boxHolds, framePoses, partBox } from "./place.js";

const REV = ["../engines/kernels/calculix_assembly.py", "../geometry/conkay_solids_occ.py"]
  .reduce((h, f) => h.update(fs.readFileSync(new URL(f, import.meta.url))), createHash("sha256")).digest("hex").slice(0, 16);
export const SOLID_TIMEOUT_MS = 45_000;
const MIN_TIME_MS = 8_000;
const MAX_CASES = 3;
const MAX_ELEMENTS = 80_000;
const ALL = ["x", "y", "z", "rx", "ry", "rz"];
const fixes = (f) => (f === "fixed" ? ALL : f === "pinned" ? ALL.slice(0, 3) : Array.isArray(f) ? f : []);
const add = (a, b) => a.map((v, i) => v + b[i]);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** A part's cross-section: its largest reach across, and its thinnest metal (m). */
function sectionSizes(g) {
  const d = g.diameter || g.outerDiameter;
  if (d) return { across: d, thin: g.wall || d };
  if (g.profile) {
    const xs = g.profile.map((p) => p[0]), ys = g.profile.map((p) => p[1]);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    // mean metal thickness of any profile: area over half its perimeter
    const A = Math.abs(g.profile.reduce((s, p, i, a) => { const q = a[(i + 1) % a.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
    const P = g.profile.reduce((s, p, i, a) => { const q = a[(i + 1) % a.length]; return s + Math.hypot(p[0] - q[0], p[1] - q[1]); }, 0);
    return { across: Math.hypot(w, h), thin: Math.min(w, h, (2 * A) / P) };
  }
  const h = g.height ?? g.thickness;
  return { across: Math.hypot(g.width, h), thin: g.wall || Math.min(g.width, h) };
}

/** Each frame of a compiled build as a solid job, or why it cannot be one. */
export function solidStressJobs(session) {
  const graph = session.graph, poses = framePoses(graph.nodes), env = session.results();
  const jobs = [];
  for (const n of graph.nodes.values()) {
    const fm = n.props?.frameModel;
    if (!fm?.members?.length) continue;
    const base = { target: n.id, name: n.name || n.id };
    const refuse = (reason) => jobs.push({ ...base, reason });
    const run = env.find((e) => e.target === n.id && e.solver?.id === "structure.frame");
    if (!run?.outputs) { refuse("the frame check gave no loads to apply"); continue; }
    if (fm.panels?.length) { refuse("thin sheet panels are not modelled as solids"); continue; }
    if (fm.members.some((m) => m.endSprings)) { refuse("flexible joints are not modelled as solids"); continue; }
    if (fm.members.some((m) => !m.part || m.section)) { refuse("a member has no solid part of its own"); continue; }
    const ids = [...new Set(fm.members.map((m) => m.part))];
    const pose = ids.map((id) => poses.get(id));
    if (pose.some((p) => !p)) { refuse(`${graph.node(ids[pose.findIndex((p) => !p)])?.name || "a part"} does not lie along one straight line of joints`); continue; }
    if (pose.some((p) => !p.shift)) { refuse("the parts and the joints are not stated about one origin"); continue; }
    const shift = pose[0].shift;
    const parts = [], limits = {}, reach = {};
    let bad = null, perTurn = 12;
    for (const id of ids) {
      const node = graph.node(id), mat = elastic(node);
      const req = solidRequest(node, poses.get(id));
      if (!req || !mat) { bad = `${node?.name || id} has no solid or no material`; break; }
      const s = sectionSizes(node.geometry);
      reach[id] = s.across / 2;
      // facets around a tube: the flat of the outer wall must stay well clear of the inner one
      const d = node.geometry.outerDiameter;
      if (d && s.thin < d) perTurn = Math.max(perTurn, Math.min(48, Math.ceil(Math.PI / Math.acos(1 - (0.6 * s.thin) / d))));
      limits[id] = mat.fy;
      parts.push({ ...req, E: mat.E, nu: mat.nu ?? 0.3, thin: s.thin, size: Math.min(Math.max(4 * s.thin, s.across / 5), s.across / 2 + s.thin) });
    }
    if (bad) { refuse(bad); continue; }
    // A hub, housing or gusset the plan put around a joint is what holds the parts together there.
    const spots = fm.nodes.map((j) => add([j.x, j.y, j.z ?? 0], shift))
      .filter((_, k) => new Set(fm.members.filter((m) => m.i === fm.nodes[k].id || m.j === fm.nodes[k].id).map((m) => m.part)).size > 1);
    const connectors = [];
    for (const node of graph.nodes.values()) {
      if (ids.includes(node.id) || poses.has(node.id) || !node.geometry?.shape || !node.position) continue;
      const box = partBox(node), mat = elastic(node), req = solidRequest(node);
      if (!box || !req || !(mat?.E > 0) || !spots.some((p) => boxHolds(box, p))) continue;
      const least = 2 * Math.min(...box.half);
      connectors.push(node.name || node.id);
      limits[node.id] = mat.fy;
      parts.push({ ...req, E: mat.E, nu: mat.nu ?? 0.3, thin: node.geometry.wall || least, size: Math.max(least / 4, 0.001) });
    }
    const caseIds = Object.keys(run.outputs).filter((k) => k.endsWith(".appliedLoads")).map((k) => k.slice(0, -".appliedLoads".length));
    const stiffnessOnly = new Set((fm.loadCases || []).filter((c) => c.stiffnessOnly).map((c) => c.id));
    const worst = (id) => run.outputs[`${id}.maxVonMises`]?.value || 0;
    const chosen = caseIds.filter((id) => !stiffnessOnly.has(id)).sort((a, b) => worst(b) - worst(a)).slice(0, MAX_CASES);
    if (!chosen.length) { refuse("no load case to check"); continue; }
    const at = new Map(fm.nodes.map((j) => [String(j.id), add([j.x, j.y, j.z ?? 0], shift)]));
    const cases = chosen.map((id) => {
      const lc = (fm.loadCases || []).find((c) => c.id === id), loads = run.outputs[`${id}.appliedLoads`].value;
      return {
        id,
        supports: (lc?.supports || fm.supports).map((s) => ({ joint: String(s.node), fix: fixes(s.fix) })),
        loads: loads.nodal.map((l) => ({ joint: String(l.node), F: l.F || [0, 0, 0], M: l.M || [0, 0, 0] })),
        spread: loads.udl.map((u) => {
          const m = fm.members.find((x) => x.id === u.member), a = at.get(String(m.i)), b = at.get(String(m.j)), L = dist(a, b);
          return { part: m.part, a, b, F: u.w.map((w) => w * L) };
        }),
      };
    });
    const held = new Set(cases.flatMap((c) => c.supports.map((x) => x.joint)));
    const supported = [...new Set(fm.members.filter((m) => held.has(String(m.i)) || held.has(String(m.j))).map((m) => m.part))];
    const bound = new Set(cases.flatMap((c) => [...c.supports, ...c.loads].map((x) => x.joint)));
    const joints = [...at].map(([id, p]) => {
      const r = Math.max(...fm.members.filter((m) => String(m.i) === id || String(m.j) === id).map((m) => reach[m.part]), 0);
      const near = Math.min(...[...at].filter(([k]) => k !== id && bound.has(k)).map(([, q]) => dist(p, q)));
      return { id, at: p, r: bound.has(id) ? Math.min(r, 0.4 * near) : r, bound: bound.has(id) };
    }).filter((j) => j.r > 0);
    jobs.push({ ...base, limits, connectors, fs: fm.factorOfSafety?.value ?? 1, frame: run.outputs,
      otherCases: caseIds.length - stiffnessOnly.size - chosen.length,
      request: { parts, joints, cases, supported, perTurn, rev: REV, maxElements: MAX_ELEMENTS, timeoutS: SOLID_TIMEOUT_MS / 1000 } });
  }
  return jobs;
}

/** E, ν and yield of a part, read the way the frame check reads them. */
function elastic(node) {
  const m = node?.material ? getMaterial(node.material) : null;
  const p = m ? materialProps(m) : null;
  return p && !p.error ? p : null;
}

/** CalculiX here or on the engine host? */
export function solidEngineReady(env = process.env) {
  return !!(resolveEngineBinary(getEngine("calculix"), env) || resolveRpcEndpoint("calculix", env));
}

/**
 * Run the deep check on every frame of a build.
 * → { status: "done" | "not_run", reason?, frames: [...], rows: [checked rows in SI] }
 */
export async function solidStress(session, { run = runEngine, ready = solidEngineReady(), timeoutMs = SOLID_TIMEOUT_MS, onStart = null } = {}) {
  const jobs = solidStressJobs(session);
  if (!jobs.length) return null;
  if (!ready) return { status: "not_run", reason: "CalculiX is not installed on this server, so the parts were checked as a frame of lines only", frames: [], rows: [] };
  if (timeoutMs < MIN_TIME_MS) return { status: "not_run", reason: "no time was left for the solid stress check in this answer", frames: [], rows: [] };
  const frames = [], rows = [];
  let version = "";
  if (jobs.some((j) => j.request)) onStart?.();
  for (const j of jobs) {
    if (!j.request) { frames.push({ target: j.target, name: j.name, reason: j.reason }); continue; }
    const r = await run("calculix", "assembly", { ...j.request, timeoutS: timeoutMs / 1000 }, { timeoutMs: timeoutMs + 20_000 });
    if (r.status !== "PASS" || r.outputs?.refused) {
      frames.push({ target: j.target, name: j.name, reason: r.outputs?.refused || r.failures?.[0] || r.reason });
      continue;
    }
    const o = r.outputs;
    version = o.ccxVersion || version;
    const notes = [], movement = [];
    for (const c of o.cases) {
      const lines = new Map((j.frame[`${c.id}.nodeDisplacements`]?.value || []).map((d) => [String(d.node), d.u]));
      for (const [pid, s] of Object.entries(c.parts)) {
        const fy = j.limits[pid];
        if (!(fy > 0)) continue;
        if (s.away) rows.push({ target: j.target, part: pid, case: c.id, demand: s.away.value, capacity: fy / j.fs, at: s.away.at, fs: j.fs });
        if (s.peak && s.peak.value > fy) notes.push({ part: pid, case: c.id, peak: s.peak.value, yield: fy });
      }
      for (const l of j.request.cases.find((x) => x.id === c.id).loads) {
        const u = c.joints[l.joint], f = lines.get(l.joint);
        if (!u || !Array.isArray(f)) continue;
        const solid = Math.hypot(...u.slice(0, 3)), line = Math.hypot(...f.slice(0, 3));
        if (solid > 1e-9 && line > 1e-9) movement.push({ case: c.id, joint: l.joint, solid, frame: line, ratio: solid / line });
      }
    }
    frames.push({ target: j.target, name: j.name, elements: o.elements, nodes: o.nodes, connectors: j.connectors, cases: o.cases.map((c) => c.id), otherCases: j.otherCases,
      movement, overYieldAtJoints: notes, where: r.via === "engine-rpc" ? "engine host" : "this server", seconds: Math.round((r.runtimeMs || 0) / 100) / 10 });
  }
  return { status: "done", engine: ["CalculiX", version].filter(Boolean).join(" "), frames, rows };
}
