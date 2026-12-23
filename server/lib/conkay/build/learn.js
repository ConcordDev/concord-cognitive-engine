// server/lib/conkay/build/learn.js
//
// The real thing, against the prediction. A design is a set of beliefs: how
// stiff the metal is, how thick the wall came out, how heavy the load was. When
// a person builds it and measures it, the difference says which belief is off.
//
//   listPredictions(session)            what this build says you can measure
//   explain(ir, { id, measured, … })    does it agree, and if not, what single
//                                       change to one input would make the
//                                       solvers give the number they measured
//   correct(ir, cause)                  the design with that input corrected
//
// Every cause is found by re-running the solvers, never by a rule of thumb, and
// is graded by how unusual it would be against the scatter that input really
// has. One measurement can seldom tell two causes apart, so each names the
// check that would settle it. The person picks; nothing corrects itself.

import { applyEdits, listParameters } from "./edit.js";
import { show, unitPreferences } from "./report.js";
import { DEFAULT_SCATTER, solveScaled, solveSettled } from "./uncertainty.js";
import { parseAmount, parseUnit } from "../units/universal.js";

// How far real parts sit from the drawing (assumed, one standard deviation): outside sizes about 1 %,
// tube walls and sheet about 5 % (mills are allowed ± 10 % on tube wall, EN 10219-2), a test load someone set up 5 %.
const SIZE_COV = 0.01, WALL_COV = 0.05, LOAD_COV = 0.05;
// Settings of the other checks that a real build gets wrong: what is off, and how to settle it.
const SETTINGS = {
  "batteryPack.health": { cov: 0.05, text: "The cells hold less than new cells do", settle: "Charge one cell fully and measure its capacity with a battery tester. Used cells are often down to 80 %." },
  "batteryPack.power": { cov: LOAD_COV, load: true },
  "conduction.conductivity.value": { cov: 0.1, text: "The material passes heat differently from the book value", settle: "Check the maker's data sheet for the exact grade, and that it is dry." },
};
const FLAT = 0.02; // an input that moves the number less than this per 1 % explains nothing
const RANGE = Math.log(5); // look between a fifth and five times
const len3 = (v) => Math.hypot(...v);
const SKIP = /^(?:cost|gate|verify|requirements?|uq|surrogate|design|cad\.solid-check)/;
// what a person can read off an instrument: length, weight, temperature, time, electricity, speed, frequency
const UNITS = new Set(["m", "kg", "K", "degC", "°C", "s", "A", "V", "W", "Hz", "m/s", "L", "m^3/s", "m³/s", "Ah", "Wh"]);

/** Everything measurable the solvers predicted: [{ id, label, value (SI), unit, share? }]. */
export function listPredictions(graph, env) {
  const out = [], nameOf = (id) => graph.node(id)?.name || id;
  for (const e of env) {
    if (!e.outputs || e.status === "NOT_COMPUTED" || e.status === "ERROR") continue;
    const solver = e.solver?.id;
    if (solver === "structure.frame") {
      const fm = graph.node(e.target)?.props?.frameModel;
      const off = new Set((fm?.loadCases || []).filter((c) => c.stiffnessOnly).map((c) => c.id));
      for (const [k, o] of Object.entries(e.outputs)) {
        const c = k.endsWith(".nodeDisplacements") ? k.slice(0, -".nodeDisplacements".length) : null;
        if (!c || off.has(c) || !Array.isArray(o.value)) continue;
        const moves = o.value.map((d) => ({ joint: String(d.node), v: len3(d.u) })).filter((d) => d.v > 1e-6).sort((a, b) => b.v - a.v).slice(0, 3);
        for (const m of moves) {
          const at = [...new Set(fm.members.filter((x) => String(x.i) === m.joint || String(x.j) === m.joint).map((x) => nameOf(x.part)))].slice(0, 2).join(" and ");
          out.push({ id: `${solver}|${e.target}|${c}|${m.joint}`, label: `how far joint ${m.joint}${at ? ` (${at})` : ""} moves under ${c}`, value: m.v, unit: "m", share: true });
        }
      }
      continue;
    }
    if (!solver || SKIP.test(solver) || solver === "mass.cg") continue;
    const keys = solver === "mass.part" || solver === "mass.assembly" ? ["mass"] : Object.keys(e.outputs);
    for (const k of keys) {
      const o = e.outputs[k];
      if (!o || !(o.value > 0) || o.given || !UNITS.has(o.unit) || (o.unit === "K" && !Number.isFinite(o.above)) || (solver === "mass.part" && graph.nodes.size > 12)) continue;
      out.push({ id: `${solver}|${e.target}|${k}`, label: solver.startsWith("mass.") ? `weight of ${nameOf(e.target)}` : `${nameOf(e.target)}: ${k.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()}`, value: o.value, unit: o.unit, ...(Number.isFinite(o.above) ? { above: o.above } : {}) });
    }
  }
  return out.slice(0, 60);
}

// A temperature is judged by how far it is above its surroundings: 60 °C is not "3 % more" than 50 °C.
const above = (p) => p.value - (p.above ?? 0);
const predict = async (ir, id, scale) => {
  const r = await solveSettled(ir, scale);
  const p = r.ok && listPredictions(r.graph, r.engine.results()).find((x) => x.id === id);
  return p ? above(p) : null;
};

/** Sizes, loads and material properties worth suspecting. Identical parts are suspected together: one batch, one mistake. */
function suspects(ir, graph, target) {
  const out = [], groups = new Map();
  for (const p of listParameters(ir)) {
    const last = p.path[p.path.length - 1];
    const setting = p.path[0] === "props" && p.node === target ? SETTINGS[p.path.slice(1).join(".")] : null;
    if (setting) {
      const v = p.dim === "ratio" ? { ok: true, si: Number(p.value) } : parseAmount(p.value, { expectDim: p.dim });
      if (v.ok && v.si > 0) out.push({ kind: setting.load ? "load" : "setting", setting, label: p.label, cov: setting.cov, params: [{ id: p.id, si: v.si, dim: p.dim, name: p.nodeName }] });
      continue;
    }
    const load = p.path[0] === "props" && ["force", "force_per_length", "mass"].includes(p.dim);
    const size = p.path[0] === "geometry" && p.dim === "length" && last !== "length";
    if (!load && !size) continue;
    const si = parseAmount(p.value, { expectDim: p.dim });
    if (!si.ok || !si.si) continue;
    const shape = graph.node(p.node)?.geometry?.shape;
    const key = load ? "load" : `${shape}|${graph.node(p.node)?.material}|${p.label}|${p.value}`;
    const g = groups.get(key) || groups.set(key, { kind: load ? "load" : "size", params: [], label: p.label }).get(key);
    g.params.push({ id: p.id, si: si.si, dim: p.dim, name: p.nodeName });
  }
  for (const g of groups.values()) out.push({ ...g, cov: g.kind === "load" ? LOAD_COV : /wall|thickness|skin/i.test(g.label) ? WALL_COV : SIZE_COV });
  const seen = new Set();
  for (const n of ir.nodes || []) {
    const m = n.geometry && typeof n.material === "string" ? graph.materialOf(n.id) : null;
    if (!m || seen.has(m.id)) continue;
    seen.add(m.id);
    const s = DEFAULT_SCATTER[m.category] || null;
    if (m.youngsModulusPa > 0) out.push({ kind: "stiffness", material: m, cov: s?.stiffness ?? null, source: s?.source || null });
    if (m.densityKgM3 > 0) out.push({ kind: "density", material: m, cov: s?.density ?? null, source: s?.source || null });
  }
  return out;
}

const SI_UNIT = { power: "W", ratio: "", thermal_conductivity: "W/(m·K)", force: "N", force_per_length: "N/m", mass: "kg", length: "m" };
const editsFor = (s, f) => s.params.map((p) => ({ id: p.id, value: `${Number((p.si * f).toPrecision(9))} ${SI_UNIT[p.dim]}`.trim() }));

async function tryWith(ir, id, s, f) {
  if (s.kind === "stiffness" || s.kind === "density") return predict(ir, id, { [s.material.id]: { strength: 1, stiffness: 1, density: 1, [s.kind]: f } });
  const ed = applyEdits(ir, editsFor(s, f));
  return ed.ok ? predict(ed.ir, id) : null;
}

/** The factor on one input that makes the solvers give `target`, or null when none in range does. */
async function solveFactor(ir, id, s, base, target) {
  const at = async (x) => { const v = await tryWith(ir, id, s, Math.exp(x)); return v > 0 ? Math.log(v / target) : NaN; };
  const f0 = Math.log(base / target);
  const h = -0.02, slope = (await at(h) - f0) / h;
  if (!Number.isFinite(slope) || Math.abs(slope) < FLAT) return { slope: Number.isFinite(slope) ? slope : 0, factor: null };
  let x0 = 0, y0 = f0, x1 = Math.max(-RANGE, Math.min(RANGE, -f0 / slope));
  for (let i = 0; i < 12; i++) {
    const y1 = await at(x1);
    if (!Number.isFinite(y1)) { x1 = (x0 + x1) / 2; continue; }
    if (Math.abs(y1) < 1e-3) return { slope, factor: Math.exp(x1) };
    const d = (y1 - y0) / (x1 - x0);
    if (!Number.isFinite(d) || Math.abs(d) < 1e-6) break;
    [x0, y0, x1] = [x1, y1, Math.max(-RANGE, Math.min(RANGE, x1 - y1 / d))];
    if (Math.abs(x1 - x0) < 1e-9) break;
  }
  return { slope, factor: null };
}

const grade = (z) => (z == null ? "unknown" : z <= 2 ? "likely" : z <= 4 ? "possible" : "unlikely");
const ORDER = { likely: 0, possible: 1, unknown: 2, unlikely: 3 };
const list = (names) => (names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(" and "));

/**
 * Compare a measurement with the prediction.
 * measured: "4 mm" (any unit of the right kind). share: the part of the load that was on (0.5 = half).
 */
export async function explain(ir, { id, measured, share = 1, text = "" }) {
  const prefs = unitPreferences(`${text} ${measured}`), s = (v, u) => show(v, u, prefs);
  const run = await solveSettled(ir);
  if (!run.ok) return { ok: false, error: "compile", errors: run.errors };
  const all = listPredictions(run.graph, run.engine.results());
  const p = all.find((x) => x.id === id);
  if (!p) return { ok: false, error: "unknown_quantity", message: "This build does not predict that. Pick one of the listed quantities.", quantities: all.map((x) => ({ id: x.id, label: x.label, predicted: s(x.value, x.unit) })) };
  const part = p.share ? Number(share) : 1;
  if (!(part > 0 && part <= 1.5)) return { ok: false, error: "bad_share", message: "Say what part of the load was on: 0.5 for half, 1 for all of it." };
  const dim = parseUnit(p.unit).dim;
  // "4" could be 4 mm or 4 in: a bare number is refused, never guessed
  const got = /[a-z°µ"']/i.test(String(measured).replace(/^[\s\d.,+-]*e[+-]?\d+/i, "")) ? parseAmount(measured, { expectDim: dim }) : { ok: false };
  const ref = p.above ?? 0;
  if (!got.ok || !(got.si > ref)) return { ok: false, error: "bad_measurement", message: `Give the measured value with its unit${ref ? `, above the ${s(ref, p.unit)} around it` : ""} (${s(p.value, p.unit)} was predicted).` };
  const predicted = above(p) * part, target = (got.si - ref) / part; // the solvers are linear in the load, so scale the reading up to the full load
  const ratio = (got.si - ref) / predicted;

  const causes = []; let spread = 0;
  for (const c of suspects(ir, run.graph, id.split("|")[1])) {
    await new Promise((r) => { setImmediate(r); });
    const { slope, factor } = await solveFactor(ir, id, c, above(p), target);
    if (c.cov != null) spread += (slope * c.cov) ** 2;
    if (factor == null || Math.abs(Math.log(factor)) < 1e-6) continue;
    const z = c.cov > 0 ? Math.abs(Math.log(factor)) / c.cov : null;
    const pct = `${Math.round(Math.abs(factor - 1) * 100)} % ${factor < 1 ? "less" : "more"}`;
    const base = { kind: c.kind, factor: Number(factor.toPrecision(6)), chance: grade(z) };
    if (c.kind === "size") {
      const q = c.params[0], names = [...new Set(c.params.map((x) => x.name))];
      causes.push({ ...base, params: c.params.map((x) => x.id), was: s(q.si, "m"), would: s(q.si * factor, "m"),
        text: `The ${c.label} of ${list(names)} is ${s(q.si * factor, "m")}, not ${s(q.si, "m")}`, settle: `Measure the ${c.label} of ${names[0]} with calipers.` });
    } else if (c.kind === "setting") {
      if (c.params[0].dim === "ratio" && c.params[0].si * factor > 1) continue; // nothing holds more than all of it
      causes.push({ ...base, params: c.params.map((x) => x.id), text: `${c.setting.text}: ${c.label} is ${c.params[0].dim === "ratio" ? Number((c.params[0].si * factor).toPrecision(3)) : s(c.params[0].si * factor, SI_UNIT[c.params[0].dim])}, not ${c.params[0].dim === "ratio" ? c.params[0].si : s(c.params[0].si, SI_UNIT[c.params[0].dim])}`, settle: c.setting.settle });
    } else if (c.kind === "load") {
      causes.push({ ...base, params: c.params.map((x) => x.id), text: `The load was ${pct} than planned`, settle: c.setting ? "Put a power meter between the pack and the load." : "Weigh what you loaded it with." });
    } else if (c.kind === "stiffness") {
      causes.push({ ...base, material: c.material.id, was: s(c.material.youngsModulusPa, "Pa"), would: s(c.material.youngsModulusPa * factor, "Pa"),
        text: `The ${c.material.label} is ${pct} stiff than the book value`, settle: "Bend a plain offcut of the same stock with a known weight and tell Kay how far it moved." });
    } else {
      causes.push({ ...base, material: c.material.id, was: s(c.material.densityKgM3, "kg/m^3"), would: s(c.material.densityKgM3 * factor, "kg/m^3"),
        text: `The ${c.material.label} weighs ${pct} than the book value`, settle: "Weigh one plain part on its own." });
    }
  }
  // No solver input stands for a joint that gives, so it is offered as a suspicion with no number.
  if (p.share && ratio > 1) causes.push({ kind: "joints", factor: null, chance: ratio > 1.15 ? "likely" : "possible", text: "The joints give: loose bolts, small welds or glue that creeps. The design assumed rigid joints", settle: "Hold a gauge across one joint while someone adds the load. If the joint opens or turns, stiffen it and measure again." });
  causes.sort((a, b) => ORDER[a.chance] - ORDER[b.chance] || (a.factor == null) - (b.factor == null) || Math.abs(Math.log(a.factor || 1)) - Math.abs(Math.log(b.factor || 1)));
  const band = Math.max(0.03, 2 * Math.sqrt(spread));
  const agrees = Math.abs(Math.log(ratio)) <= band;
  return {
    ok: true, id, label: p.label, unit: p.unit, share: part, predictedSi: predicted + ref, measuredSi: got.si, ratio: Number(ratio.toPrecision(4)),
    predicted: s(predicted + ref, p.unit), measured: s(got.si, p.unit), agrees, expectedSpread: `± ${Math.round((Math.exp(band) - 1) * 100)} %`,
    headline: agrees
      ? `Measured ${s(got.si, p.unit)}, predicted ${s(predicted + ref, p.unit)}. That agrees, within the ± ${Math.round((Math.exp(band) - 1) * 100)} % real parts and loads vary by.`
      : `Measured ${s(got.si, p.unit)}, predicted ${s(predicted + ref, p.unit)}: ${ratio > 1 ? `${Number(ratio.toPrecision(3))} times` : `${Math.round(ratio * 100)} % of`} the predicted ${ref ? "warming" : "value"}. ${causes.some((c) => c.factor != null) ? "Something in the design is not how it was built." : "No single value in the design explains that, so look for something the design leaves out."}`,
    danger: p.share && ratio > 1.5 ? "It moves much more than it should. Take the load off and do not use it until you know why." : null,
    causes: agrees ? [] : causes.slice(0, 6),
  };
}

/** The design with one cause accepted. Loads are never corrected: a wrong test weight says nothing about the design. */
export function correct(ir, cause, note) {
  if (cause.kind === "load") return { ok: false, error: "load_not_design", message: "The test load was off, not the design. Weigh the load and measure again." };
  if (cause.kind === "joints") return { ok: false, error: "fix_the_joint", message: "The design assumes rigid joints. Stiffen the joint on the real build and measure again." };
  if (cause.kind === "size" || cause.kind === "setting") {
    const now = new Map(listParameters(ir).map((p) => [p.id, p.dim === "ratio" ? { ok: Number(p.value) > 0, si: Number(p.value) } : parseAmount(p.value, { expectDim: p.dim })]));
    if (cause.params.some((id) => !now.get(id)?.ok)) return { ok: false, error: "changed", message: "The design changed since that measurement. Measure again." };
    if (cause.kind === "setting") {
      const dims = new Map(listParameters(ir).map((p) => [p.id, p.dim]));
      const r = applyEdits(ir, cause.params.map((id) => ({ id, value: `${Number((now.get(id).si * cause.factor).toPrecision(4))} ${SI_UNIT[dims.get(id)]}`.trim() })));
      for (const id of r.ok ? cause.params : []) { // a corrected value is no longer the book's
        const [node, path] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1).split(".")];
        const box = path.slice(0, -1).reduce((o, k) => o?.[k], r.ir.nodes.find((n) => n.id === node));
        if (path.at(-1) === "value" && box?.source) box.source = `${note} (was: ${box.source})`;
      }
      return r;
    }
    return applyEdits(ir, cause.params.map((id) => ({ id, value: `${Number((now.get(id).si * cause.factor * 1000).toPrecision(5))} mm` })));
  }
  const run = solveScaled(ir);
  const users = run.ok ? ir.nodes.filter((n) => run.graph.materialOf(n.id)?.id === cause.material) : [];
  if (!users.length) return { ok: false, error: "changed", message: "The design changed since that measurement. Measure again." };
  const m = run.graph.materialOf(users[0].id), id = /-measured$/.test(m.id) ? m.id : `${m.id.slice(0, 54)}-measured`;
  const f = (k) => (cause.kind === k ? cause.factor : 1), src = m.source || "library value";
  const q = (v, unit, by) => (v == null ? undefined : { value: `${Number((v * by).toPrecision(6))} ${unit}`, source: by === 1 ? src : `${note} (book value ${Number(v.toPrecision(4))} ${unit})` });
  const def = {
    label: /as measured/.test(m.label) ? m.label : `${m.label}, as measured`, category: m.category, source: src,
    density: q(m.densityKgM3, "kg/m^3", f("density")), youngsModulus: q(m.youngsModulusPa, "Pa", f("stiffness")), poisson: m.poisson == null ? undefined : { value: m.poisson, source: src },
    yield: q(m.yieldPa, "Pa", 1), ultimate: q(m.ultimatePa, "Pa", 1), allowableStress: q(m.allowableStressPa, "Pa", 1),
    specificHeat: q(m.specificHeatJkgK, "J/(kg·K)", 1), conductivity: q(m.conductivityWmK, "W/(m·K)", 1), costPerKg: q(m.costPerKgUsd, "USD/kg", 1),
  };
  for (const k of Object.keys(def)) if (def[k] === undefined) delete def[k];
  const hit = new Set(users.map((n) => n.id));
  return { ok: true, ir: { ...ir, materials: { ...(ir.materials || {}), [id]: def }, nodes: ir.nodes.map((n) => (hit.has(n.id) ? { ...n, material: id } : n)) },
    applied: users.map((n) => ({ id: `${n.id}:material`, node: n.id, label: `${n.name || n.id} material`, from: m.label, to: def.label })) };
}
