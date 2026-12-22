// server/lib/conkay/build/make.js
//
// From a checked design to something a person can go and make: what each part
// is made from and how, the file for it (STL to print, DXF to cut, STEP to
// machine), a stock list with the cuts laid out, weight and material cost, the
// order to put it together with where each part goes, and a load test to run
// before trusting it, with the movement the solver expects at each step.
//
// Everything is read from the compiled design and its solver runs. What the
// design does not say (bolts, weld sizes, tolerances) is listed as missing.

import AdmZip from "adm-zip";
import { CELLS } from "../physics/solvers/science-engines.js";
import { designIrParts, shapeSizeMm } from "../cad-glb.js";
import { profileBounds, PROFILE_SHAPES } from "../geometry/shapes.js";
import { geometryVolumeM3 } from "../physics/solvers/mass-cost.js";
import { getMaterial } from "../materials/index.js";
import { boxGap, framePoses, partBox } from "./place.js";
import { show, unitPreferences } from "./report.js";

const G = 9.80665;
const PRINTED = new Set(["polymer", "formulated polymer compound"]);
const PRINT_BED_MM = [220, 220, 250];
const STOCK = { metal: { length: 6, name: "6 m bar" }, wood: { length: 2.4, name: "2.4 m board" } };
const KERF = 0.003;
const SHEET_MAX = 0.0127; // 1/2 in: past this, plate is usually sawn or milled
const TOUCH = 0.002;
// Things people buy, drawn as a plain block so the layout and weight are right.
// The name must end in one of these ("rear wheel", "motor 2"): a "motor mount" or "battery tray" is made.
const PLACE = String.raw`(?:front|rear|back|left|right|top|bottom|upper|lower|inner|outer|[a-z]{1,2}|\d+)`;
const BOUGHT = new RegExp(String.raw`\b(?:(?:gear)?motor|engine|battery|battery pack|cell|wheel|tyre|tire|bearing|pump|fan|seat|servo|generator|controller|propeller|caster|spring|damper|sensor|display|bolt|screw|nut|batterie)s?(?:\s+${PLACE})*$`, "i");
const TRAILING_PLACE = new RegExp(String.raw`(?:\s+${PLACE})+$`, "i");

const slug = (s) => String(s || "part").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "part";
const csvCell = (v) => { const s = String(v ?? ""); const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };
const csv = (rows) => rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
const len3 = (v) => Math.hypot(v[0], v[1], v[2]);

/** A part's own sizes (m), largest first. */
function sizes(node) {
  const g = node.geometry;
  if (PROFILE_SHAPES.has(g.shape)) {
    const b = profileBounds(g, "x");
    return [b.x[1] - b.x[0], b.y[1] - b.y[0], b.z[1] - b.z[0]].sort((a, b2) => b2 - a);
  }
  const s = shapeSizeMm(g, "x");
  return s ? [s.x / 1000, s.y / 1000, s.z / 1000].sort((a, b) => b - a) : null;
}

/** How a part is made: "buy" | "cut-length" | "cut-sheet" | "print" | "machine". */
export function howMade(node, material, framed = false) {
  const g = node.geometry, d = sizes(node);
  if (node.props?.purchased === true || (node.props?.purchased !== false && !framed && BOUGHT.test(node.name || ""))) return "buy";
  if (PRINTED.has(material?.category)) return "print";
  const stock = STOCK[material?.category];
  if (stock) {
    if (["round-tube", "rect-tube", "i-beam", "rod"].includes(g.shape)) return "cut-length";
    if (g.shape === "extrude" && g.length > 3 * d[1] && g.length === d[0]) return "cut-length";
    if (g.shape === "box" && d[0] >= 4 * d[1]) return "cut-length";
  }
  const flat = g.shape === "extrude" ? g.length : ["plate", "box"].includes(g.shape) ? d[2] : null;
  if (flat != null && flat <= SHEET_MAX && flat <= d[1] / 4) return "cut-sheet";
  return "machine";
}

// ── files ────────────────────────────────────────────────────────────────────

/** Binary STL (mm), turned so the thinnest direction is up and set down on z = 0. */
export function stlFor(node) {
  const { parts } = designIrParts({ nodes: [{ ...node, position: { x: 0, y: 0, z: 0 } }] });
  const p = parts[0];
  if (!p) return null;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.positions.length; i++) { const k = i % 3; lo[k] = Math.min(lo[k], p.positions[i]); hi[k] = Math.max(hi[k], p.positions[i]); }
  const ext = hi.map((h, k) => h - lo[k]);
  const up = ext.indexOf(Math.min(...ext));
  const order = [(up + 1) % 3, (up + 2) % 3, up]; // a cyclic turn, so faces keep pointing outwards
  const at = (i) => order.map((k) => p.positions[3 * i + k] - (k === up ? lo[k] : (lo[k] + hi[k]) / 2));
  const n = p.indices.length / 3;
  const buf = Buffer.alloc(84 + 50 * n);
  buf.write(`ConKay ${slug(node.name || node.id)} mm`, 0, "latin1");
  buf.writeUInt32LE(n, 80);
  for (let t = 0; t < n; t++) {
    const [a, b, c] = [0, 1, 2].map((k) => at(p.indices[3 * t + k]));
    const u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]);
    const nrm = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = len3(nrm) || 1;
    [...nrm.map((v) => v / l), ...a, ...b, ...c].forEach((v, k) => buf.writeFloatLE(v, 84 + 50 * t + 4 * k));
  }
  return { stl: buf, size: order.map((k) => ext[k]), triangles: n };
}

/** The flat outline of a sheet part as DXF (mm): outline and holes on their own layers. */
export function dxfFor(node) {
  const g = node.geometry, mm = (v) => (v * 1000).toFixed(4);
  let outer, holes = [], circles = [];
  if (g.shape === "extrude") { outer = g.profile; holes = g.holes || []; circles = g.circles || []; }
  else {
    const [a, b] = sizes(node);
    outer = [[0, 0], [a, 0], [a, b], [0, b]];
  }
  const poly = (pts, layer) => ["0", "POLYLINE", "8", layer, "66", "1", "70", "1",
    ...pts.flatMap(([x, y]) => ["0", "VERTEX", "8", layer, "10", mm(x), "20", mm(y)]), "0", "SEQEND"];
  return ["0", "SECTION", "2", "HEADER", "9", "$ACADVER", "1", "AC1009", "9", "$INSUNITS", "70", "4", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES",
    ...poly(outer, "CUT_OUTSIDE"), ...holes.flatMap((h) => poly(h, "CUT_INSIDE")),
    ...circles.flatMap((c) => ["0", "CIRCLE", "8", "CUT_INSIDE", "10", mm(c.at[0]), "20", mm(c.at[1]), "40", mm(c.d / 2)]),
    "0", "ENDSEC", "0", "EOF"].join("\r\n") + "\r\n";
}

// ── stock ────────────────────────────────────────────────────────────────────

/** Lay cuts onto bars, longest first, each into the first bar with room. */
export function layCuts(cuts, stockLength, kerf = KERF) {
  const bars = [], tooLong = [];
  for (const c of [...cuts].sort((a, b) => b.length - a.length)) {
    if (c.length > stockLength + 1e-9) { tooLong.push(c); continue; }
    let bar = bars.find((b) => b.left + 1e-9 >= c.length);
    if (!bar) { bar = { cuts: [], left: stockLength }; bars.push(bar); }
    bar.cuts.push(c);
    bar.left = Math.max(0, bar.left - c.length - kerf);
  }
  return { bars, tooLong };
}

function sectionLabel(node, s) {
  const g = node.geometry;
  if (g.shape === "round-tube") return `round tube ${s(g.outerDiameter)} outside, ${s(g.wall)} wall`;
  if (g.shape === "rod") return `round bar ${s(g.diameter)}`;
  if (g.shape === "rect-tube") return `tube ${s(g.width)} x ${s(g.height)}, ${s(g.wall)} wall`;
  if (g.shape === "i-beam") return `I-beam ${s(g.height)} high`;
  const d = sizes(node);
  return g.shape === "extrude" ? "extruded section (see the DXF)" : `bar ${s(d[1])} x ${s(d[2])}`;
}

// ── putting it together ──────────────────────────────────────────────────────

/** Assembly order: what is made first, from the lowest part up through whatever touches it; bought parts go on last. */
function assemblyOrder(graph, nodes, bought) {
  const poses = framePoses(graph.nodes);
  const boxes = new Map(nodes.map((n) => [n.id, partBox(n, poses.get(n.id) || null)]).filter(([, b]) => b));
  const beside = new Map(nodes.map((n) => [n.id, new Set()]));
  const link = (a, b) => { if (a !== b && beside.has(a) && beside.has(b)) { beside.get(a).add(b); beside.get(b).add(a); } };
  const held = new Set();
  for (const f of graph.nodes.values()) {
    const fm = f.props?.frameModel;
    if (!fm?.members) continue;
    const at = new Map();
    for (const m of fm.members) for (const j of [m.i, m.j]) if (m.part) (at.get(j) || at.set(j, []).get(j)).push(m.part);
    for (const ps of at.values()) for (const a of ps) for (const b of ps) link(a, b);
    for (const s of fm.supports || []) for (const p of at.get(s.node) || []) held.add(p);
  }
  const list = [...boxes.values()];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (boxGap(list[i], list[j]) <= TOUCH) link(list[i].id, list[j].id);
  const low = (id) => { const b = boxes.get(id); return b ? b.c[2] - b.half.reduce((s, h, k) => s + h * Math.abs(b.axes[k][2]), 0) : Infinity; };
  const left = new Set(nodes.map((n) => n.id)), order = [];
  while (left.size) {
    const placed = new Set(order.map((o) => o.id));
    const ready = [...left].filter((id) => [...beside.get(id)].some((b) => placed.has(b)));
    const made = (ids) => { const m = ids.filter((id) => !bought.has(id)); return m.length ? m : null; };
    // the lowest part first; on a tie, one a support holds
    const next = (made(ready) || made([...left]) || (ready.length ? ready : [...left])).sort((a, b) => low(a) - low(b) || held.has(b) - held.has(a) || (a < b ? -1 : 1))[0];
    order.push({ id: next, onto: [...beside.get(next)].filter((b) => placed.has(b)) });
    left.delete(next);
  }
  return { order, boxes, poses };
}

// ── the test before you trust it ─────────────────────────────────────────────

function loadTest(graph, env, report, s) {
  if (!["passes_checked"].includes(report.verdict)) return { none: "This design does not pass its checks yet, so there is no load to test it at. Fix what fails first." };
  for (const n of graph.nodes.values()) {
    const fm = n.props?.frameModel, run = env.find((e) => e.target === n.id && e.solver?.id === "structure.frame");
    if (!fm || !run?.outputs) continue;
    const skip = new Set((fm.loadCases || []).filter((c) => c.stiffnessOnly).map((c) => c.id));
    const ids = Object.keys(run.outputs).filter((k) => k.endsWith(".maxVonMises")).map((k) => k.slice(0, -".maxVonMises".length)).filter((id) => !skip.has(id));
    const id = ids.sort((a, b) => (run.outputs[`${b}.maxVonMises`].value || 0) - (run.outputs[`${a}.maxVonMises`].value || 0))[0];
    const loads = run.outputs[`${id}.appliedLoads`]?.value;
    if (!loads) continue;
    const moves = (run.outputs[`${id}.nodeDisplacements`]?.value || []).map((d) => ({ joint: String(d.node), move: len3(d.u) })).filter((d) => d.move > 1e-6).sort((a, b) => b.move - a.move);
    if (!moves.length) continue;
    const meets = (j) => [...new Set(fm.members.filter((m) => String(m.i) === j || String(m.j) === j).map((m) => graph.node(m.part)?.name).filter(Boolean))];
    const spot = (j) => { const w = meets(String(j)); return w.length > 1 ? `where ${w.slice(0, 3).join(" and ")} meet` : w.length ? `at the end of ${w[0]}` : `joint ${j}`; };
    const DIR = [["towards +x", "towards -x"], ["towards +y", "towards -y"], ["up", "down"]];
    const applied = [
      ...loads.nodal.flatMap((l) => (l.F || []).flatMap((f, k) => (Math.abs(f) > 1e-9 ? [{ where: spot(l.node), force: Math.abs(f), way: DIR[k][f > 0 ? 0 : 1] }] : []))),
      ...loads.udl.flatMap((u) => { const m = fm.members.find((x) => x.id === u.member), a = fm.nodes.find((x) => x.id === m?.i), b = fm.nodes.find((x) => x.id === m?.j); if (!a || !b) return [];
        const L = Math.hypot(b.x - a.x, b.y - a.y, (b.z ?? 0) - (a.z ?? 0)); return u.w.flatMap((w, k) => (Math.abs(w) > 1e-9 ? [{ where: `spread along ${graph.node(m.part)?.name || m.id}`, force: Math.abs(w) * L, way: DIR[k][w > 0 ? 0 : 1] }] : [])); }),
    ];
    const watch = moves[0];
    const twisting = loads.nodal.some((l) => (l.M || []).some((v) => Math.abs(v) > 1e-9));
    return {
      build: n.name || n.id, target: n.id, case: id, joint: watch.joint, spot: spot(watch.joint), expected: watch.move,
      loads: applied.map((a) => `${s(a.force, "N")} ${a.way}, ${a.where}${a.way === "down" ? ` (${s(a.force / G, "kg")} of weight)` : ""}`),
      steps: [0.25, 0.5, 0.75, 1].map((f) => ({ share: f, move: f * watch.move, text: `${Math.round(f * 100)}% of the load: about ${s(f * watch.move, "m")} of movement` })),
      stop: `Stop if it moves more than ${s(1.5 * watch.move, "m")} in total, keeps moving under a steady load, creaks or cracks, or does not spring back when unloaded.`,
      safety: ["Test close to the ground, with nothing and nobody under it or in line with it.", "Add weight slowly and by something that cannot fall far (water jugs, sandbags). Never stand on it to test it.", `Measure ${spot(watch.joint)}, from a fixed point next to the build, before any load and at each step.`, ...(watch.move < 0.003 ? ["The movement is small: use a dial gauge or calipers, not a tape."] : [])],
      ...(twisting ? { note: "This load case also has twisting loads, which weights alone do not reproduce." } : {}),
      after: "Tell Kay what you measured. She compares it with this and corrects the design.",
    };
  }
  const pressure = [...graph.nodes.values()].some((n) => n.props?.pressureVessel);
  if (pressure) return { none: "A pressure vessel must be tested full of water, never with air or gas, and by someone qualified. ConKay does not give a home test for it." };
  return { none: "No load test: this design has no loaded frame to test. Compare its weight and sizes with the parts list instead." };
}

// ── the pack ─────────────────────────────────────────────────────────────────

/** Everything needed to make a checked build. `step`: the whole build as STEP text, null when the kernel could not make one, undefined when it was not asked for. */
export function makePack({ session, report, name = "build", text = "", summary = "", step = undefined }) {
  const graph = session.graph, env = session.results(), prefs = unitPreferences(text);
  const s = (v, unit = "m") => show(v, unit, prefs);
  const nodes = [...graph.nodes.values()].filter((n) => n.geometry?.shape && sizes(n));
  const framed = new Set([...graph.nodes.values()].flatMap((n) => (n.props?.frameModel?.members || []).map((m) => m.part)));
  const files = [], groups = new Map(), bought = new Set(), missing = [];
  for (const n of nodes) {
    const material = graph.materialOf?.(n.id) || (n.material ? getMaterial(n.material) : null);
    const how = howMade(n, material, framed.has(n.id));
    if (how === "buy") bought.add(n.id);
    const g = { ...n.geometry }; delete g.derived;
    const key = JSON.stringify([how, how === "buy" ? (n.name || n.id).replace(TRAILING_PLACE, "") : "", n.material || "", g]);
    const vol = geometryVolumeM3(n.geometry);
    const mass = vol > 0 && material?.densityKgM3 > 0 ? vol * material.densityKgM3 : null;
    const e = groups.get(key) || groups.set(key, { how, node: n, material, ids: [], names: [], mass, cost: how !== "buy" && mass != null && material.costPerKgUsd != null ? mass * material.costPerKgUsd : null }).get(key);
    e.ids.push(n.id); e.names.push(n.name || n.id);
  }
  const used = new Set();
  const file = (base, ext, data) => { let f = `${base}.${ext}`; for (let k = 2; used.has(f); k++) f = `${base}-${k}.${ext}`; used.add(f); files.push({ name: f, data }); return f; };
  const parts = [...groups.values()].map((e) => {
    const g = e.node.geometry, qty = e.ids.length, base = slug(e.names[0]), notes = [], mine = [];
    if (e.how !== "buy" && !e.material) missing.push(`${e.names[0]}: no material chosen, so no weight or cost`);
    const mesh = e.how === "buy" ? null : stlFor(e.node);
    if (e.how === "print" && mesh) {
      mine.push(file(`print/${base}`, "stl", mesh.stl));
      const [x, y, z] = mesh.size;
      if (Math.max(x, y) > PRINT_BED_MM[0] || z > PRINT_BED_MM[2]) notes.push(`larger than a common ${PRINT_BED_MM.join(" x ")} mm printer: split it or send it out`);
    } else if (e.how === "cut-sheet") {
      mine.push(file(`cut/${base}`, "dxf", dxfFor(e.node)));
      notes.push(`cut from ${s(g.shape === "extrude" ? g.length : sizes(e.node)[2])} sheet; the DXF is the finished size, so set the kerf in the cutter`);
    } else if (e.how === "machine" && mesh) mine.push(file(`shape/${base}`, "stl", mesh.stl));
    if (e.how === "cut-length" && g.shape === "extrude") mine.push(file(`cut/${base}-section`, "dxf", dxfFor(e.node)));
    if (e.how === "buy") notes.push("drawn as a plain block: buy one that fits this size, and check its real weight");
    if (e.how === "machine") notes.push("the STL is for reference; give a machine shop the STEP file");
    const d = sizes(e.node);
    return {
      ids: e.ids, name: e.names[0], names: e.names, qty, how: e.how, material: e.material?.label || null,
      stock: e.how === "cut-length" ? sectionLabel(e.node, s) : null, size: d.map((v) => s(v)).join(" x "), length: e.how === "cut-length" ? d[0] : null,
      mass: e.mass != null ? s(e.mass, "kg") : null, massKg: e.mass, costUsd: e.cost != null ? Number(e.cost.toFixed(2)) : null, files: mine, notes,
    };
  });
  // things a check describes that have no shape: the cells of a pack, the salts in a tank
  const amount = (v) => String(v && typeof v === "object" ? v.value : v);
  const extra = (n, qty, what, size, note) => parts.push({ ids: [`${n.id}:${what}`], name: what, names: [what], qty, how: "buy", material: null, stock: null, size, length: null, mass: null, massKg: null, costUsd: null, files: [], notes: [note] });
  for (const n of graph.nodes.values()) {
    const b = n.props?.batteryPack, cell = CELLS[b?.cell];
    if (cell && b.series > 0 && b.parallel > 0) extra(n, b.series * b.parallel, `${cell.label} cell`, "", `for ${n.name || n.id}: ${b.parallel} side by side, ${b.series} of those groups in a row. It also needs a fuse and a battery management board`);
    for (const x of n.props?.waterChemistry?.solutes || []) if (x?.salt && (x.mass || x.amount || x.concentration)) extra(n, 1, String(x.salt), amount(x.mass || x.amount || x.concentration), `for ${n.name || n.id}`);
  }
  const costed = parts.filter((p) => p.costUsd != null), uncosted = parts.filter((p) => p.costUsd == null);

  // bars to buy, and which pieces come out of each
  const bars = new Map();
  for (const p of parts.filter((x) => x.how === "cut-length")) {
    const cat = graph.materialOf?.(p.ids[0])?.category || getMaterial(graph.node(p.ids[0]).material)?.category;
    const k = `${p.material}|${p.stock}`;
    const b = bars.get(k) || bars.set(k, { material: p.material, section: p.stock, stock: STOCK[cat], cuts: [] }).get(k);
    for (const nm of p.names) b.cuts.push({ name: nm, length: p.length });
  }
  const stock = [...bars.values()].map((b) => {
    const { bars: laid, tooLong } = layCuts(b.cuts, b.stock.length);
    for (const c of tooLong) missing.push(`${c.name} is ${s(c.length)} long, longer than a ${b.stock.name}: it needs a splice, which was not checked`);
    return { material: b.material, section: b.section, stockLength: s(b.stock.length), buy: laid.length, bars: laid.map((x) => ({ cuts: x.cuts.map((c) => ({ name: c.name, length: s(c.length) })), left: s(x.left) })) };
  });

  const { order, boxes, poses } = assemblyOrder(graph, nodes, bought);
  const lo = [0, 1, 2].map((k) => Math.min(...[...boxes.values()].map((b) => b.c[k] - b.half.reduce((t, h, i) => t + h * Math.abs(b.axes[i][k]), 0))));
  const at = (p) => p.map((v, k) => `${"xyz"[k]} ${s(v - lo[k])}`).join(", ");
  const nameOf = (id) => graph.node(id)?.name || id;
  const steps = order.map(({ id, onto }, i) => {
    const b = boxes.get(id), pose = poses.get(id);
    const where = !b ? "" : pose && Math.max(...pose.rows[0].map(Math.abs)) < 0.999
      ? `, one end at ${at(b.c.map((v, k) => v - pose.rows[0][k] * b.half[0]))} and the other at ${at(b.c.map((v, k) => v + pose.rows[0][k] * b.half[0]))}`
      : `, its centre at ${at(b.c)}`;
    return { n: i + 1, part: id, text: `${i === 0 ? "Start with" : onto.length ? "Fit" : "Set"} ${nameOf(id)}${where}${onto.length ? `. It meets ${onto.map(nameOf).join(", ")}` : i ? ". Nothing placed so far touches it, so hold it in place" : ""}.` };
  });

  if (step) files.push({ name: `${slug(name)}.step`, data: step });
  else if (step === null) missing.push("The STEP file: the CAD kernel is not installed on this server.");
  const joined = [...graph.nodes.values()].some((n) => n.props?.frameModel?.members?.length > 1);
  if (joined) missing.push("How the parts are fixed together (weld size, bolts, glue). The checks treat the joints as rigid and as strong as the parts.", "Tube and bar lengths run to the centre of each joint. Trim or shape the ends where parts meet.");
  missing.push("Tolerances and finish. The files are the exact design size.");
  for (const g of report.gaps.slice(0, 8)) missing.push(`Not checked: ${g.targetName}: ${g.reason}`);
  const test = loadTest(graph, env, report, s);
  const totalMass = parts.every((p) => p.massKg != null) ? s(parts.reduce((t, p) => t + p.massKg * p.qty, 0), "kg") : null;
  const pack = {
    name, summary, verdict: report.verdict, headline: report.headline, ready: report.verdict === "passes_checked",
    parts, stock, steps, test, missing, origin: "Positions are measured from the lowest, left, front corner of the whole build. z is up.",
    cost: { materialUsd: Number(costed.reduce((t, p) => t + p.costUsd * p.qty, 0).toFixed(2)), basis: "indicative material prices by weight; no waste, labour, shipping or bought parts", notPriced: uncosted.map((p) => p.name) },
    totalMass,
  };
  files.unshift({ name: "parts.csv", data: csv([["Part", "Qty", "How", "Material", "Stock", "Size", "Mass each", "Material cost each (USD, indicative)", "File", "Notes"],
    ...parts.map((p) => [p.names.join("; "), p.qty, HOW_TEXT[p.how], p.material || "", p.stock || "", p.size, p.mass || "", p.costUsd ?? "", p.files.join("; "), p.notes.join("; ")])]) });
  files.unshift({ name: "BUILD.md", data: buildSheet(pack) });
  return { pack, files };
}

export const HOW_TEXT = { buy: "buy", print: "3D print", "cut-length": "cut to length", "cut-sheet": "cut from sheet", machine: "machine or cast" };

function buildSheet(p) {
  const L = [`# ${p.name}`, "", p.summary || "", "", `**Checks:** ${p.headline}`];
  if (!p.ready) L.push("", "**This design does not pass yet. Do not build it to carry a load.**");
  L.push("", "## Parts", "", ...p.parts.map((x) => `- ${x.qty} x ${x.names.join(", ")}: ${[HOW_TEXT[x.how], x.stock, x.size].filter(Boolean).join(", ")}${x.material ? `, ${x.material}` : ""}${x.mass ? `, ${x.mass} each` : ""}${x.files.length ? ` (${x.files.join(", ")})` : ""}${x.notes.length ? `. ${x.notes.join(". ")}` : ""}`));
  L.push("", `Weight: ${p.totalMass || "not known for every part"}. Material: about $${p.cost.materialUsd.toFixed(2)} (${p.cost.basis}).${p.cost.notPriced.length ? ` Not priced: ${p.cost.notPriced.join(", ")}.` : ""}`);
  if (p.stock.length) {
    L.push("", "## Bars to buy and how to cut them", "");
    for (const b of p.stock) L.push(`- ${b.buy} x ${b.stockLength} ${b.section}, ${b.material}`, ...b.bars.map((x, i) => `  - bar ${i + 1}: ${x.cuts.map((c) => `${c.name} ${c.length}`).join(", ")} (${x.left} left)`));
  }
  L.push("", "## Putting it together", "", p.origin, "", ...p.steps.map((s) => `${s.n}. ${s.text}`));
  L.push("", "## Test it before you trust it", "");
  if (p.test.none) L.push(p.test.none);
  else L.push(`Load to reach: ${p.test.loads.join("; ")}.`, "", ...p.test.safety.map((x) => `- ${x}`), "", ...p.test.steps.map((x) => `- ${x.text}`), "", p.test.stop, ...(p.test.note ? ["", p.test.note] : []), "", p.test.after);
  L.push("", "## Not in this pack", "", ...p.missing.map((m) => `- ${m}`), "");
  return L.join("\n");
}

/** The pack as one zip. */
export function zipPack(files) {
  const zip = new AdmZip();
  for (const f of files) zip.addFile(f.name, Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, "utf8"));
  return zip.toBuffer();
}
