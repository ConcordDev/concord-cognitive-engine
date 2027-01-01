// server/lib/conkay/build/report.js
//
// What a build proved, in the person's own units (owner: "any unit in, yours
// back"; "build it, mark the gap"). Three lists, all read from solver runs:
//   checked   — a solver compared a demand with a capacity (PASS / FAIL / WARN)
//   computed  — a solver produced numbers but no limit was stated to check them
//   gaps      — what no solver could check, with its reason and what would check it
// plus the part tree and an overall verdict. Nothing here is the model's word.

import { scanAmounts, parseUnit, formatAmount, siSymbol } from "../units/universal.js";
import { listParameters, memberLengthMismatches } from "./edit.js";
import { buildGate } from "./gate.js";
import { framePoses, layoutFindings } from "./place.js";
import { idleParts, looseEnds } from "./joints.js";

// "mismatch" outranks fail: the checker modelled something other than the
// stated part, so even its failures are about the wrong thing (gate.js).
const RANK = { mismatch: 4, fail: 3, warn: 2, pass: 1, unchecked: 0 };

/** The frame member a check line is about, or null. */
const memberOf = (check) => /:\s*(?:panel\s+)?([A-Za-z0-9_.-]+)\s+(?:von Mises|thin-wall|shear)/.exec(check || "")?.[1] ?? null;

/**
 * Worst check per part (node id), for colouring the 3D model. A check on a
 * part counts directly; a frame check names its member, and the member names
 * its part. A part nothing checked is "unchecked".
 */
export function partStatuses(graph, checked, gaps, mismatchParts = []) {
  const status = {};
  const bump = (id, s) => { if (id && RANK[s] > (RANK[status[id]] ?? -1)) status[id] = s; };
  for (const n of graph.nodes.values()) if (n.geometry) status[n.id] = "unchecked";
  const memberPart = new Map();
  for (const n of graph.nodes.values()) for (const m of n.props?.frameModel?.members || []) if (m.part) memberPart.set(`${n.id}|${m.id}`, m.part);
  for (const c of checked) {
    const s = c.pass ? (c.status === "WARN" ? "warn" : "pass") : "fail";
    const member = memberOf(c.check);
    const viaMember = member ? memberPart.get(`${c.target}|${member}`) : null;
    if (c.part) bump(c.part, s);
    else if (viaMember) { bump(viaMember, s); c.part = viaMember; }
    else if (graph.node(c.target)?.geometry) { bump(c.target, s); c.part = c.target; }
  }
  for (const g of gaps) if (graph.node(g.target)?.geometry && !status[g.target]) status[g.target] = "unchecked";
  for (const id of mismatchParts) if (graph.node(id)?.geometry) bump(id, "mismatch");
  return status;
}

const DIM_ALIASES = { "fraction of supply": "ratio", fraction: "ratio", "1": "ratio" };

/** The units the person used, per dimension; imperial lengths pull stress/force/pressure to US units. */
export function unitPreferences(text) {
  const prefs = {};
  for (const a of scanAmounts(text).amounts) if (a.dim && !prefs[a.dim] && a.unit) prefs[a.dim] = a.unit;
  const usLen = /^(?:in|ft|'|"|yd|mi|inch|inches|feet|foot)$/.test(prefs.length || "");
  if (usLen || /^(?:lb|lbs|oz)$/.test(prefs.mass || "")) {
    prefs.pressure ??= "psi";
    prefs.force ??= "lbf";
    prefs.mass ??= "lb";
  }
  if (prefs.temperature) prefs.temperature = /F/.test(prefs.temperature) ? "°F" : /C/.test(prefs.temperature) ? "°C" : prefs.temperature;
  return prefs;
}

/** SI value + unit label from a solver → { si, dim } (null when the label is not a unit). */
function toSI(value, unit) {
  if (!Number.isFinite(value)) return null;
  const u = String(unit || "");
  if (DIM_ALIASES[u]) return { si: value, dim: DIM_ALIASES[u] };
  if (/^[a-z_]+$/.test(u) && siSymbol(u) !== "SI") return { si: value, dim: u };
  const p = parseUnit(u.replace(/\^3/g, "³").replace(/\^2/g, "²"));
  if (!p.ok) return null;
  return { si: p.offset ? value * p.factor + p.offset : value * p.factor, dim: p.dim };
}

export const show = (value, unit, prefs) => {
  const s = toSI(value, unit);
  if (!s) return Number.isFinite(value) ? `${Number(value.toPrecision(4))} ${unit || ""}`.trim() : String(value);
  if (s.dim === "ratio" || /fraction/.test(s.dim)) return `${Number((s.si * 100).toPrecision(3))} %`;
  // angles read in degrees; times in the unit people think in
  if (s.dim === "angle" && !prefs.angle) return `${Number(((s.si * 180) / Math.PI).toPrecision(4))}°`;
  if (s.dim === "time" && !prefs.time) {
    const t = s.si;
    return t >= 7200 ? `${Number((t / 3600).toPrecision(3))} h` : t >= 120 ? `${Number((t / 60).toPrecision(3))} min` : `${Number(t.toPrecision(3))} s`;
  }
  // batteries are talked about in Wh, temperatures in degrees
  if (unit === "Wh" && !prefs.energy) return `${Number(value.toPrecision(4))} Wh`;
  if (s.dim === "temperature" && !prefs.temperature) return `${Number((s.si - 273.15).toFixed(1))} °C`;
  if (s.dim === "length" && !prefs.length && Math.abs(s.si) >= 1e-5 && Math.abs(s.si) < 1e-3) return `${Number((s.si * 1000).toPrecision(3))} mm`;
  if (s.dim === "time") return formatAmount(s.si, s.dim, prefs.time).replace(/ \([^)]*\)$/, "");
  // "74 mm (74 mm)": the person's unit is the display unit, so say it once
  return formatAmount(s.si, s.dim, prefs[s.dim]).replace(/^(.+?) \(\1\)$/, "$1");
};

function partTree(graph) {
  const contained = new Set();
  for (const n of graph.nodes.values()) for (const k of graph.children(n.id)) contained.add(k.id);
  const walk = (n, depth) => (depth > 8 ? null : {
    id: n.id, name: n.name || n.id, kind: n.kind,
    ...(n.material ? { material: n.material } : {}),
    ...(n.geometry?.shape ? { shape: n.geometry.shape } : {}),
    children: graph.children(n.id).map((k) => walk(k, depth + 1)).filter(Boolean),
  });
  return [...graph.nodes.values()].filter((n) => !contained.has(n.id) && n.kind !== "Material").map((n) => walk(n, 0));
}

/** What the solid model covered and what to know about it, in plain words. */
function deepSummary(deep, nameOf, prefs) {
  if (deep.status !== "done") return { status: deep.status, reason: deep.reason };
  const frames = deep.frames.map((f) => (f.reason ? { name: f.name, reason: f.reason } : {
    name: f.name, elements: f.elements, cases: f.cases, where: f.where, seconds: f.seconds,
    notes: [
      ...f.movement.filter((m) => m.ratio > 1.25 || m.ratio < 0.75).slice(0, 4).map((m) => `${m.case}: joint ${m.joint} moves ${show(m.solid, "m", prefs)} as solids and ${show(m.frame, "m", prefs)} as a frame of lines; ${m.ratio > 5 ? "as drawn the parts barely touch where they join: add a hub, housing or gusset there" : "trust the solids"}`),
      ...f.overYieldAtJoints.slice(0, 4).map((p) => `${p.case}: ${nameOf(p.part)} reaches ${show(p.peak, "Pa", prefs)} right at a joint, over its ${show(p.yield, "Pa", prefs)} yield. A sharp modelled corner overstates this; check the weld or add a fillet`),
      ...(f.connectors?.length ? [`${f.connectors.join(", ")} counted as solid metal joining the parts there`] : []),
      ...(f.otherCases > 0 ? [`the ${f.cases.length} worst load cases were run as solids, ${f.otherCases} milder ones were not`] : []),
    ],
  }));
  return { status: frames.some((f) => !f.reason) ? "done" : "not_run", engine: deep.engine, frames,
    ...(frames.every((f) => f.reason) ? { reason: frames[0].reason } : {}),
    assumes: "parts fully joined where they meet (welded or bonded), linear elastic, no contact or bolts" };
}

export function buildReport(session, { text = "", plan = {}, deep = null } = {}) {
  const prefs = unitPreferences(text);
  const graph = session.graph;
  const nameOf = (id) => graph.node(id)?.name || id;
  const env = session.results();
  const checked = []; const computed = []; const gaps = [];
  for (const e of env) {
    const base = { solver: e.solver?.id, method: e.solver?.method || null, target: e.target, targetName: nameOf(e.target), status: e.status };
    if (e.status === "NOT_COMPUTED" || e.status === "ERROR") {
      gaps.push({ ...base, reason: String(e.reason || e.error || "not computed"), needs: /needs? (.+)$/i.exec(String(e.reason || ""))?.[1] || null });
      continue;
    }
    const every = Array.isArray(e.margins) ? e.margins : [];
    // A frame part no load reaches was not tested, whatever its 0 % says.
    const idle = e.solver?.id === "structure.frame" ? idleParts(graph.node(e.target)?.props?.frameModel, e.outputs) : { members: new Set(), parts: [] };
    for (const p of idle.parts) gaps.push({ ...base, target: graph.node(p) ? p : e.target, targetName: nameOf(p), idle: true, reason: "carries nothing in any load checked, so its strength wasn't tested" });
    const margins = idle.members.size ? every.filter((m) => !idle.members.has(memberOf(m.check))) : every;
    if (margins.length) {
      for (const m of margins) {
        const ok = Number(m.demand) <= Number(m.capacity);
        checked.push({
          ...base, check: m.check, pass: ok, basis: m.basis || null,
          demand: show(Number(m.demand), m.unit, prefs), capacity: show(Number(m.capacity), m.unit, prefs),
          utilization: Number(m.capacity) > 0 ? Number((m.demand / m.capacity).toPrecision(3)) : null,
        });
      }
      if (e.status === "WARN" && e.warnings?.length) for (const w of e.warnings) computed.push({ ...base, note: String(w) });
    } else {
      const outs = Object.entries(e.outputs || {}).filter(([, o]) => o && typeof o === "object" && Number.isFinite(o.value)).slice(0, 6)
        .map(([k, o]) => ({ name: k, value: show(o.value, o.unit, prefs) }));
      computed.push({ ...base, outputs: outs, note: (e.warnings || []).join("; ") || "computed; no limit was stated to check it against" });
    }
  }
  // The solid-model stress check (solid-stress.js): each part against its own yield, away from the joints.
  for (const r of deep?.rows || []) {
    checked.push({
      solver: "fea.assembly-solid", method: `${deep.engine}: the parts as real solids, joined and meshed with 10-node tetrahedra`, target: r.target, targetName: nameOf(r.part), part: r.part,
      status: r.demand <= r.capacity ? "PASS" : "FAIL", pass: r.demand <= r.capacity,
      check: `${r.case}: solid-model stress away from joints ≤ yield / ${r.fs}`, basis: "CalculiX on the joined solids",
      demand: show(r.demand, "Pa", prefs), capacity: show(r.capacity, "Pa", prefs), utilization: Number((r.demand / r.capacity).toPrecision(3)),
    });
  }
  // Domains a part needs that no solver covers at all.
  for (const row of session.coverage()) {
    for (const d of row.domains || []) {
      if (d.status === "not computed" && /^no .+ solver yet$/.test(d.reason || "")) gaps.push({ target: row.node, targetName: nameOf(row.node), domain: d.domain, reason: d.reason, needs: `a ${d.domain} solver` });
    }
  }
  const memberMismatches = memberLengthMismatches(graph);
  for (const mm of memberMismatches) {
    gaps.push({ target: mm.part, targetName: nameOf(mm.part), reason: `the frame check models member ${mm.member} as ${show(mm.spanM, "m", prefs)} long but the part is ${show(mm.lengthM, "m", prefs)}: move its joints or change the part so they agree` });
  }
  // The layout: parts that touch nothing, have no place, or sit inside each other.
  const layout = layoutFindings(graph.nodes, framePoses(graph.nodes));
  for (const l of layout.loose) gaps.push({ target: l.ids[0], targetName: l.names.slice(0, 4).join(", ") + (l.names.length > 4 ? ` and ${l.names.length - 4} more` : ""), layout: "loose", reason: `not attached to anything: the nearest part is ${l.nearest}, ${show(l.gap, "m", prefs)} away` });
  for (const s of layout.stacked) gaps.push({ target: s.id, targetName: s.name, layout: "unplaced", reason: "has no position, so it is drawn at the origin" });
  for (const b of layout.buried) gaps.push({ target: b.id, targetName: b.name, layout: "buried", reason: `is drawn ${show(b.depth, "m", prefs)} inside ${b.inside}` });
  for (const j of looseEnds(graph.nodes)) gaps.push({ target: j.part ?? j.frame, targetName: nameOf(j.part ?? j.frame), layout: "unjoined", reason: `ends inside ${nameOf(j.touches)} but isn't joined to it in the frame check (joint ${j.joint} is ${show(j.off, "m", prefs)} off its centre line), so no load passes between them there` });
  // The gate: built geometry/mass vs the stated spec, the independent
  // recompute vs the solver outputs, and checker geometry
  // vs the part. A mismatch is the verdict, however the checks came out —
  // a PASS on a 1000x plate is not a pass (gate.js).
  const gate = buildGate({ planIr: plan.ir || null, graph, env, memberMismatches });
  const adrift = layout.loose.reduce((n, l) => n + l.ids.length, 0);
  const adriftNote = adrift ? `; ${adrift} ${adrift === 1 ? "part is" : "parts are"} not attached` : "";
  const fails = checked.filter((c) => !c.pass).length;
  const passes = checked.filter((c) => c.pass).length;
  const masses = env.filter((e) => e.solver?.id === "mass.part" && e.status !== "NOT_COMPUTED")
    .map((e) => ({ id: e.target, name: nameOf(e.target), mass: Number.isFinite(e.outputs?.mass?.value) ? show(e.outputs.mass.value, e.outputs.mass.unit || "kg", prefs) : null }));
  return {
    verdict: gate.verdict === "mismatch" ? "mismatch" : fails ? "fails" : passes ? "passes_checked" : "unchecked",
    headline: gate.verdict === "mismatch"
      ? `built does not match the spec: ${gate.reasons[0]}${gate.reasons.length > 1 ? ` (+${gate.reasons.length - 1} more)` : ""}`
      : fails ? `${fails} of ${checked.length} checks fail${adriftNote}` : passes ? `all ${passes} checks pass; ${gaps.length} not checked${gate.recomputeAgrees === true ? "; independent recompute agrees" : gate.recomputeAgrees === null ? "; not independently recomputed (see gate.recomputeReason)" : ""}${adriftNote}` : `nothing was checked against a limit yet${adriftNote}`,
    gate,
    units: prefs,
    parts: partTree(graph), masses,
    partStatus: partStatuses(graph, checked, gaps, gate.parts),
    parameters: plan.ir ? listParameters(plan.ir) : [],
    checked, computed, gaps, layout,
    ...(deep ? { deepCheck: deepSummary(deep, nameOf, prefs) } : {}),
    questions: plan.questions || [], assumptions: plan.assumptions || [], sources: plan.sources || [],
  };
}
