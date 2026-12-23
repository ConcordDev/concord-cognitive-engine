// server/lib/conkay/physics/solvers/science-engines.js
//
// Science engines as checks on a build. The engines (server/lib/conkay/engines)
// are separate programs, here or on the compute machine, so a solver queues the
// run (cad/kernel-queue.js) and DesignSession.settle() does it off the request
// path. An engine that is not installed is NOT_COMPUTED with that reason.
//
//   battery.pack       props.batteryPack = { cell, series, parallel, power, ambient, health?, heatTransfer?,
//                        minRuntime?, maxTemperature?, minVoltage? }            PyBaMM, Doyle-Fuller-Newman
//   chem.water         props.waterChemistry = { volume, temperature?, openToAir?, solutes: [{ salt, mass | amount | concentration }],
//                        pH?: { min?, max?, source }, conductivity?: { min?, max?, source }, noScale? }   PHREEQC
//   engine.run         props.engineRun = { engine, op, request, limits?: [{ output, min?, max?, source }] }  any installed engine

import { registerSolver } from "../registry.js";
import { parseAmount } from "../../units/universal.js";
import { forgetKernel, requestKernel } from "../../cad/kernel-queue.js";
import { getEngine, listEngines, runEngine } from "../../engines/index.js";
import { canonicalRequest, kernelHash, resolveEngineBinary } from "../../engines/run-engine.js";
import { resolveRpcEndpoint } from "../../engines/rpc.js";

const RUN_MS = 60_000;
const raw = (v) => (v && typeof v === "object" && !Array.isArray(v) && "value" in v ? v.value : v);
const sourceOf = (v, other = "stated in the design") => (v && typeof v === "object" && v.source ? String(v.source) : other);

/** SI number for a value of one kind, or null with the reason pushed to `errors`. */
function si(v, dim, what, errors) {
  if (v == null) return null;
  const r = parseAmount(raw(v), { expectDim: dim });
  if (r.ok && Number.isFinite(r.si)) return r.si;
  errors.push(`${what}: ${r.error || "not a number"}`);
  return null;
}

/** Is this engine reachable from here (installed, or a compute machine is set up for it)? */
export const engineReachable = (id) => { const e = getEngine(id); return Boolean(e && (resolveEngineBinary(e) || resolveRpcEndpoint(id))); };

function plainReason(id, r) {
  if (/^engine_unavailable/.test(r.reason || "")) return `${id} is not installed on this server or its compute machine, so this was not computed`;
  return `${id} did not give an answer: ${r.failures?.[0] || r.warnings?.[0] || r.reason}`;
}

/** An engine result, or the run queued for settle(). A refusal is not kept, so the next open tries again. */
function engineResult(id, op, request) {
  const key = `engine:${id}:${op}:${kernelHash(getEngine(id)) || "none"}:${canonicalRequest(request)}`;
  const r = requestKernel(key, () => runEngine(id, op, request, { timeoutMs: RUN_MS }), `${id} ${op}`);
  if (r.pending) return { notComputed: r.reason };
  if (r.status === "PASS") return { out: r.outputs, provenance: r.provenance };
  forgetKernel(key);
  return { notComputed: r.error ? `${id}: ${r.error}` : plainReason(id, r) };
}

const withProp = (key) => (g) => [...g.nodes.values()].filter((n) => n.props?.[key] && typeof n.props[key] === "object").map((n) => n.id);

/** Limits { min?, max?, source } on a number as margins. */
function bounds(margins, lim, value, unit, label, read = (v) => Number(raw(v))) {
  if (!lim || typeof lim !== "object") return;
  const lo = lim.min == null ? null : read(lim.min), hi = lim.max == null ? null : read(lim.max), basis = lim.source ? String(lim.source) : "stated in the design";
  if (hi > 0) margins.push({ check: `${label} at most the limit`, demand: value, capacity: hi, unit, basis });
  if (lo > 0) margins.push({ check: `${label} at least the minimum`, demand: lo, capacity: Math.max(value, 1e-12), unit, basis });
}

// ── battery packs ────────────────────────────────────────────────────────────
// Cells with a published, measured parameter set in PyBaMM. Limits are the maker's data sheet.
export const CELLS = Object.freeze({
  "lg-m50": { label: "LG M50 (21700, NMC, 5 Ah)", parameters: "Chen2020", cutoff: 2.5, full: 4.2, maxCurrent: 7.275, maxC: 60, thermal: true, source: "LG Chem INR21700 M50 product specification", study: "Chen et al., J. Electrochem. Soc. 167 080534 (2020)" },
  "a123-26650": { label: "A123 26650 (LFP, 2.3 Ah)", parameters: "Prada2013", cutoff: 2.0, full: 3.6, maxCurrent: 70, maxC: 60, thermal: false, source: "A123 ANR26650M1 data sheet", study: "Prada et al., J. Electrochem. Soc. 160 A616 (2013)" },
});
const STILL_AIR = 10; // W/(m²·K): natural convection plus radiation from a small surface

registerSolver({
  id: "battery.pack", version: "1.0.0", domain: "electrical.battery", domains: ["electrical.battery", "electrical.runtime", "thermal.battery"], fidelity: 3,
  method: "Doyle-Fuller-Newman cell model in PyBaMM at the cell's share of the pack's power, from full to the cut-off voltage, with a lumped cell temperature where the cell's thermal data is published",
  reference: "server/lib/conkay/engines/kernels/kernel-pybamm.py; tests/conkay-science-builds.test.js",
  regime: "constant power, new matched cells, every cell cooled alike; no resistance in links, wiring or protection board",
  units: { inputs: "W, K, W/(m^2·K)", outputs: "s, V, A, K, Wh" },
  targets: withProp("batteryPack"),
  run(ctx, id) {
    const p = ctx.get(id, "props.batteryPack"), errors = [];
    const cell = CELLS[p.cell];
    if (!cell) return { notComputed: `batteryPack.cell must be one of ${Object.keys(CELLS).join(", ")}: only cells with a published parameter set can be simulated` };
    const S = Number(p.series), P = Number(p.parallel);
    if (![S, P].every((n) => Number.isInteger(n) && n >= 1 && n <= 1000)) errors.push("series and parallel are whole numbers of cells");
    const W = si(p.power, "power", "power", errors), T = si(p.ambient ?? "25 °C", "temperature", "ambient", errors);
    const h = si(p.heatTransfer, "heat_transfer_coefficient", "heatTransfer", errors) ?? STILL_AIR;
    const health = p.health == null ? 1 : Number(raw(p.health));
    if (!(W > 0) && !errors.length) errors.push("power: what the pack must deliver, more than zero");
    if (!(health > 0.3 && health <= 1)) errors.push("health: the fraction of new capacity left, 0.3 to 1");
    if (T != null && !(T >= 253 && T <= 333)) errors.push("ambient: between -20 and 60 °C, where the cell data holds");
    if (errors.length) return { notComputed: errors.join("; ") };
    // A cell with less capacity left sees its share of the load as that much larger a rate.
    const perCell = W / (S * P * health);
    const r = engineResult("pybamm", "pack-cell", { parameters: cell.parameters, powerW: perCell, ambientK: T, heatTransfer: h, cutoffV: cell.cutoff, thermal: cell.thermal });
    if (r.notComputed) return r;
    const o = r.out, margins = [], warnings = [];
    if (o.maxCurrentA > cell.maxCurrent) warnings.push("the load is above the cell's rated current, where the model is less certain");
    margins.push({ check: "current in each cell at most its rating", demand: o.maxCurrentA * health, capacity: cell.maxCurrent, unit: "A", basis: cell.source });
    const rt = si(p.minRuntime, "time", "minRuntime", errors);
    if (rt > 0) margins.push({ check: "runs at least as long as asked", demand: rt, capacity: Math.max(o.runtimeS, 1e-6), unit: "s", basis: sourceOf(p.minRuntime) });
    const vmin = si(p.minVoltage, "voltage", "minVoltage", errors);
    if (vmin > 0) margins.push({ check: "pack voltage at cut-off at least the minimum", demand: vmin, capacity: cell.cutoff * S, unit: "V", basis: sourceOf(p.minVoltage) });
    const outputs = {
      runtime: { value: o.runtimeS, unit: "s", basis: `down to ${cell.cutoff} V per cell` },
      energyDelivered: { value: (W * o.runtimeS) / 3600, unit: "Wh" }, packVoltageFull: { value: cell.full * S, unit: "V", given: true }, packVoltageEmpty: { value: cell.cutoff * S, unit: "V", given: true },
      packCurrentPeak: { value: o.maxCurrentA * health * P, unit: "A" },
    };
    if (cell.thermal) {
      outputs.cellTemperaturePeak = { value: o.maxTemperatureK, unit: "K", above: T };
      const lim = si(p.maxTemperature, "temperature", "maxTemperature", errors) ?? cell.maxC + 273.15;
      if (lim > T) margins.push({ check: `cell warms to ${(o.maxTemperatureK - 273.15).toFixed(1)} °C, limit ${(lim - 273.15).toFixed(0)} °C`, demand: o.maxTemperatureK - T, capacity: lim - T, unit: "°C of warming", basis: p.maxTemperature ? sourceOf(p.maxTemperature) : cell.source });
      else errors.push("maxTemperature: must be above the surrounding temperature");
    } else warnings.push(`cell temperature was not computed: no thermal data is published with the ${cell.label} parameters`);
    if (errors.length) return { notComputed: errors.join("; ") };
    return {
      inputs: { cell: { value: cell.label, source: cell.study }, powerPerCell: { value: perCell, unit: "W", source: "design graph" }, ambient: { value: T, unit: "K", source: sourceOf(p.ambient) }, heatTransfer: { value: h, unit: "W/(m^2·K)", source: p.heatTransfer ? sourceOf(p.heatTransfer) : "assumed: still air" } },
      outputs, margins, warnings, assumptions: ["steady load from a full charge", "all cells alike", ...(cell.thermal ? ["every cell has open air around it: cells in the middle of a tight pack run hotter than this"] : []), ...(health < 1 ? [`cells at ${Math.round(health * 100)} % of new capacity`] : ["new cells"])], receipt: r.provenance,
    };
  },
});

// ── water chemistry ──────────────────────────────────────────────────────────
const ATOM = { H: 1.008, C: 12.011, N: 14.007, O: 15.999, Na: 22.990, Mg: 24.305, P: 30.974, S: 32.06, Cl: 35.45, K: 39.098, Ca: 40.078, Fe: 55.845 };
/** What one unit of a solute puts in the water, as PHREEQC totals, and its atoms (for its molar mass). */
const SALTS = {
  NaCl: [{ Na: 1, Cl: 1 }, { Na: 1, Cl: 1 }], KCl: [{ K: 1, Cl: 1 }, { K: 1, Cl: 1 }],
  CaCl2: [{ Ca: 1, Cl: 2 }, { Ca: 1, Cl: 2 }], "CaCl2·2H2O": [{ Ca: 1, Cl: 2 }, { Ca: 1, Cl: 2, H: 4, O: 2 }],
  MgCl2: [{ Mg: 1, Cl: 2 }, { Mg: 1, Cl: 2 }], "MgCl2·6H2O": [{ Mg: 1, Cl: 2 }, { Mg: 1, Cl: 2, H: 12, O: 6 }],
  "MgSO4·7H2O": [{ Mg: 1, "S(6)": 1 }, { Mg: 1, S: 1, O: 11, H: 14 }], "CaSO4·2H2O": [{ Ca: 1, "S(6)": 1 }, { Ca: 1, S: 1, O: 6, H: 4 }],
  Na2SO4: [{ Na: 2, "S(6)": 1 }, { Na: 2, S: 1, O: 4 }], K2SO4: [{ K: 2, "S(6)": 1 }, { K: 2, S: 1, O: 4 }],
  NaHCO3: [{ Na: 1, "C(4)": 1 }, { Na: 1, H: 1, C: 1, O: 3 }], KHCO3: [{ K: 1, "C(4)": 1 }, { K: 1, H: 1, C: 1, O: 3 }],
  Na2CO3: [{ Na: 2, "C(4)": 1 }, { Na: 2, C: 1, O: 3 }], CaCO3: [{ Ca: 1, "C(4)": 1 }, { Ca: 1, C: 1, O: 3 }],
  "Ca(NO3)2·4H2O": [{ Ca: 1, "N(5)": 2 }, { Ca: 1, N: 2, O: 10, H: 8 }], KNO3: [{ K: 1, "N(5)": 1 }, { K: 1, N: 1, O: 3 }],
  KH2PO4: [{ K: 1, P: 1 }, { K: 1, H: 2, P: 1, O: 4 }], K2HPO4: [{ K: 2, P: 1 }, { K: 2, H: 1, P: 1, O: 4 }],
  "(NH4)2SO4": [{ "N(-3)": 2, "S(6)": 1 }, { N: 2, H: 8, S: 1, O: 4 }], NH4Cl: [{ "N(-3)": 1, Cl: 1 }, { N: 1, H: 4, Cl: 1 }],
  NaOH: [{ Na: 1 }, { Na: 1, O: 1, H: 1 }], KOH: [{ K: 1 }, { K: 1, O: 1, H: 1 }], HCl: [{ Cl: 1 }, { H: 1, Cl: 1 }], H3PO4: [{ P: 1 }, { H: 3, P: 1, O: 4 }],
};
export const SALT_NAMES = Object.freeze(Object.keys(SALTS));
const saltKey = (s) => { const k = String(s || "").replace(/\s+/g, "").replace(/[.*:•]/g, "·"); return SALT_NAMES.find((n) => n === k) || null; };
const molarMass = (atoms) => Object.entries(atoms).reduce((t, [e, n]) => t + n * ATOM[e], 0) / 1000; // kg/mol
const SCALE = { Calcite: "limescale (calcite)", Gypsum: "gypsum", Hydroxyapatite: "calcium phosphate", Halite: "salt" };

registerSolver({
  id: "chem.water", version: "1.0.0", domain: "chem.water", domains: ["chem.water", "chem.ph", "chem.solubility"], fidelity: 3,
  method: "PHREEQC aqueous speciation (phreeqc.dat): pH from charge balance, specific conductance from the ions, saturation index of common scales",
  reference: "server/lib/conkay/engines/kernels/kernel-phreeqc.py; tests/conkay-science-builds.test.js",
  regime: "everything dissolved in pure water, at equilibrium, ionic strength up to about 1 mol/kg; organic acids and chelates not covered",
  units: { inputs: "kg, mol, m^3, K", outputs: "pH, mS/cm, saturation index, kg/m^3" },
  targets: withProp("waterChemistry"),
  run(ctx, id) {
    const w = ctx.get(id, "props.waterChemistry"), errors = [], totals = {};
    const V = si(w.volume ?? "1 L", "volume", "volume", errors), T = si(w.temperature ?? "25 °C", "temperature", "temperature", errors);
    if (V != null && !(V > 0)) errors.push("volume: more than zero");
    if (T != null && !(T > 273 && T < 373)) errors.push("temperature: between 0 and 100 °C");
    if (!Array.isArray(w.solutes) || !w.solutes.length) errors.push("solutes: at least one salt and how much of it");
    for (const s of w.solutes || []) {
      const k = saltKey(s?.salt);
      if (!k) { errors.push(`"${s?.salt}" is not a solute this check knows (${SALT_NAMES.join(", ")})`); continue; }
      const M = molarMass(SALTS[k][1]);
      const mol = s.amount != null ? si(s.amount, "amount", k, errors) : s.mass != null ? (si(s.mass, "mass", k, errors) ?? 0) / M : s.concentration != null ? ((si(s.concentration, "mass_concentration", k, errors) ?? 0) * V) / M : null;
      if (!(mol > 0)) { if (!errors.length) errors.push(`${k}: how much (mass, amount or concentration)`); continue; }
      for (const [e, n] of Object.entries(SALTS[k][0])) totals[e] = (totals[e] || 0) + (n * mol) / (V * 1000); // mol per litre of water
    }
    if (errors.length) return { notComputed: errors.join("; ") };
    const r = engineResult("phreeqc", "water", { totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, Number(v.toPrecision(9))])), tempC: Number((T - 273.15).toFixed(4)), openToAir: w.openToAir === true });
    if (r.notComputed) return r;
    const o = r.out, margins = [], warnings = [], mS = o.conductivityUScm / 1000;
    if (o.ionicStrength > 1) warnings.push("this is saltier than the model is good for: treat the numbers as rough");
    bounds(margins, w.pH, o.ph, "pH", "pH");
    bounds(margins, w.conductivity, mS, "mS/cm", "conductivity", (v) => Number(String(raw(v)).replace(/\s*mS\/cm$/i, "")));
    const over = Object.entries(SCALE).filter(([k]) => o.saturation[k] > 0).map(([k, name]) => `${name} (saturation index ${o.saturation[k].toFixed(2)})`);
    if (w.noScale) {
      for (const [k, name] of Object.entries(SCALE)) {
        if (o.saturation[k] > -90) margins.push({ check: `${name} stays dissolved`, demand: 10 ** o.saturation[k], capacity: 1, unit: "times saturated", basis: "PHREEQC phreeqc.dat solubility" });
      }
    } else if (over.length) warnings.push(`can come out of solution: ${over.join(", ")}`);
    return {
      inputs: { water: { value: V, unit: "m^3", source: sourceOf(w.volume) }, temperature: { value: T, unit: "K", source: sourceOf(w.temperature) }, dissolved: { value: totals, unit: "mol/L", source: "from the listed solutes" } },
      outputs: { pH: { value: o.ph, unit: "pH" }, conductivity: { value: mS, unit: "mS/cm" }, density: { value: o.densityKgL * 1000, unit: "kg/m^3" } },
      margins, warnings, receipt: r.provenance,
      assumptions: ["starts from pure water: tap water adds its own hardness and alkalinity", w.openToAir === true ? "carbon dioxide in balance with outdoor air" : "sealed from the air", "all of every solute dissolves"],
    };
  },
});

// ── any other engine ─────────────────────────────────────────────────────────
/** The engine operations a build can use from here: { engine, op, request, result }. */
export function reachableOps() {
  return listEngines().filter((e) => engineReachable(e.id)).flatMap((e) => e.ops.filter((op) => op !== e.healthOp && e.opSchemas?.[op]?.result).map((op) => ({ engine: e.id, op, request: e.opSchemas[op].request || {}, result: e.opSchemas[op].result })));
}

registerSolver({
  id: "engine.run", version: "1.0.0", domain: "science.engine", domains: ["science.engine"], fidelity: 4,
  method: "One declared operation of an installed science engine, its request checked against the engine's own schema, its numbers compared with the limits the design states",
  reference: "server/lib/conkay/engines; docs/conkay/engines/", regime: "that engine operation's own (docs/conkay/engines)",
  units: { inputs: "as the engine operation declares", outputs: "as the engine operation declares" },
  targets: withProp("engineRun"),
  run(ctx, id) {
    const p = ctx.get(id, "props.engineRun"), entry = getEngine(p.engine);
    if (!entry) return { notComputed: `there is no engine called ${JSON.stringify(p.engine)}` };
    if (!entry.ops.includes(p.op)) return { notComputed: `${entry.id} has no operation ${JSON.stringify(p.op)} (it has ${entry.ops.join(", ")})` };
    const r = engineResult(entry.id, p.op, p.request && typeof p.request === "object" ? p.request : {});
    if (r.notComputed) return r;
    const numbers = Object.entries(r.out).filter(([, v]) => typeof v === "number" && Number.isFinite(v)), margins = [], warnings = [];
    for (const l of Array.isArray(p.limits) ? p.limits : []) {
      const v = r.out[l?.output];
      if (typeof v !== "number") return { notComputed: `${entry.id} ${p.op} gives no number called ${JSON.stringify(l?.output)} (it gives ${numbers.map(([k]) => k).join(", ")})` };
      if ((l.min != null && !(Number(l.min) > 0)) || (l.max != null && !(Number(l.max) > 0)) || !(v > 0)) return { notComputed: `the limit on ${l.output} cannot be judged as a ratio: limits and result must be above zero` };
      bounds(margins, l, v, "", l.output);
    }
    if (!margins.length) warnings.push("no limit was stated, so this is computed but not checked");
    return { inputs: { engine: { value: `${entry.id} ${entry.version}`, source: entry.licence }, operation: { value: p.op, source: "design graph" } }, outputs: Object.fromEntries(numbers.map(([k, v]) => [k, { value: v, unit: "" }])), margins, warnings, assumptions: [], receipt: r.provenance };
  },
});
