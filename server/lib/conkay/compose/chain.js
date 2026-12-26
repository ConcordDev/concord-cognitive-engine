// server/lib/conkay/compose/chain.js
//
// Solver composition: mix and match solvers through steps, plugging typed
// outputs into downstream inputs (owner, 2026-12-20: "It's gotta know when
// and how to mix and match solvers through steps and when to plug in inputs
// and where").
//
// A chain is a step graph. Each step runs one chainable check whose ports
// are typed quantities { name, dim, unit, required }: a plug
// { from: "stepId.outputName" } is accepted only when the output dimension
// matches the input port dimension, and the value is converted into the
// port's unit with provenance recorded (which step, value and unit fed
// where). Literal inputs are quantity strings with units ("5000 N") or
// { value, unit, source }; a bare nonzero number is refused naming the
// port — never read as SI by accident. Missing required inputs become
// questions, not defaults, unless the step declares a labelled default.
// Cycles and unknown solvers/ports are refused before anything runs.
// Each step is gated (FAIL when its margin fails, NOT_COMPUTED when it
// cannot answer); a failed step's outputs do not plug downstream.
//
// Chainable checks wrap real ConKay cores (mass/cost, conduction solve1D,
// pressure-vessel wall stress, Paris fatigue) and closed-form structural
// checks with cited formulas. The full registry catalogue (168 solvers)
// is exposed alongside with honest reachability: planner-taught,
// graph-capable, direct-call, engine-dependent — so the planner knows
// what exists and what it may not claim.

import { parseAmount, parseUnit, convertFromSI, siSymbol } from "../units/universal.js";
import { getMaterial, resolveMaterialName } from "../materials/index.js";
import { solve1D } from "../thermal/conduction.js";
import { wallStress, burstPressure } from "../knowledge/pressure-vessel.js";
import { parisLifeClosedForm } from "../../simulation/degradation-kinetics.js";
import { listSolvers } from "../physics/registry.js";
import { listTieredSolvers, engineAvailability, ENGINE_TIER_EXCEPTIONS } from "../select.js";
import { directChecks, directCatalogue, directSolverIds } from "./direct.js";
import { runEngine as defaultRunEngine } from "../engines/run-engine.js";
import { FAMILIES, taughtSolverIds } from "../build/catalogue.js";
import "../index.js"; // registers every solver, so catalogue counts are import-path independent

const port = (name, dim, unit, opts = {}) => ({ name, dim, unit, required: opts.required !== false, ...opts });

/**
 * One engine-tier call through runEngine (local binary or RPC to the
 * second machine — engines/rpc.js decides; the chain never knows).
 * Anything but a PASS with every declared field finite is NOT_COMPUTED
 * carrying runEngine's exact reason (engine_unavailable:<id>,
 * engine_failed:<id>:<detail>, engine_not_converged:<id>) — never a
 * fallback number, never a claimed PASS. ctx.runEngine is the test
 * override seam; production defaults to the real runEngine.
 */
async function callEngine(ctx, engine, op, request, fields) {
  const run = ctx?.runEngine || defaultRunEngine;
  let r;
  try {
    r = await run(engine, op, request);
  } catch (e) {
    return { notComputed: `engine_failed:${engine}:${e?.message || e}`,
      engine: { id: engine, op, provenance: null } };
  }
  const meta = { id: engine, op, provenance: r?.provenance ?? null,
    ...(r?.cached ? { cached: true } : {}),
    ...(Number.isFinite(r?.runtimeMs) ? { runtimeMs: r.runtimeMs } : {}) };
  if (!r || r.status !== "PASS") {
    return { notComputed: r?.reason || `engine_unavailable:${engine}`, engine: meta };
  }
  const outputs = r.outputs || {};
  const bad = fields.find((f) => !Number.isFinite(outputs[f]));
  if (bad) {
    return { notComputed: `engine_failed:${engine}:non-finite ${bad} in engine result — rejected, not plugged downstream`,
      engine: meta };
  }
  return { outputs, engine: meta,
    notes: [`engine ${engine} op ${op} via runEngine${meta.provenance?.version ? ` v${meta.provenance.version}` : ""}${meta.cached ? " (cached run)" : ""}`] };
}

/**
 * Chainable checks. inputs/outputs are typed ports; run(v) receives SI
 * values by port name and returns { outputs: {name: siValue}, status?,
 * margins?, notes? } or { notComputed: reason }.
 */
const BASE_CHECKS = {
  "geometry.plate-mass": {
    title: "Plate mass and volume",
    solver: "mass.part", reference: "m = V·ρ (mass-cost.js geometryMassKg pattern)",
    inputs: [port("length", "length", "mm"), port("width", "length", "mm"), port("thickness", "length", "mm"),
      port("density", "density", "kg/m3", { required: false, defaultFrom: "material" }),
      port("holes", "ratio", "1", { required: false }), port("holeDiameter", "length", "mm", { required: false })],
    outputs: [port("volume", "volume", "m3"), port("mass", "mass", "kg"), port("weight", "force", "N"), port("area", "area", "m2")],
    run(v) {
      const holeVol = (v.holes || 0) * Math.PI * ((v.holeDiameter || 0) / 2) ** 2 * v.thickness;
      const volume = v.length * v.width * v.thickness - holeVol;
      if (!(volume > 0)) return { notComputed: "holes remove the whole plate — check hole count/diameter against the plate" };
      const mass = volume * v.density;
      return { outputs: { volume, mass, weight: mass * 9.80665, area: v.length * v.width } };
    },
  },
  "cost.material": {
    title: "Material cost",
    solver: "cost.part", reference: "cost = mass × price per kg (raw material only)",
    inputs: [port("mass", "mass", "kg"), port("pricePerKg", "price_per_mass", "USD/kg", { required: false, defaultFrom: "material" })],
    outputs: [port("cost", "money", "USD")],
    run(v) { return { outputs: { cost: v.mass * v.pricePerKg } }; },
  },
  "structural.plate-bending": {
    title: "Cantilever plate bending (end load)",
    solver: "structural.bending", reference: "σ = 6PL/(bt²), δ = PL³/(3EI), I = bt³/12 (Roark, cantilever end load)",
    inputs: [port("load", "force", "N"), port("span", "length", "mm"), port("width", "length", "mm"), port("thickness", "length", "mm"),
      port("yield", "pressure", "MPa", { required: false, defaultFrom: "material" }),
      port("youngsModulus", "pressure", "GPa", { required: false, defaultFrom: "material" })],
    outputs: [port("maxStress", "pressure", "MPa"), port("deflection", "length", "mm"), port("safetyFactor", "ratio", "1")],
    run(v) {
      const I = (v.width * v.thickness ** 3) / 12;
      const stress = (6 * v.load * v.span) / (v.width * v.thickness ** 2);
      const deflection = (v.load * v.span ** 3) / (3 * v.youngsModulus * I);
      const sf = v.yield / stress;
      return { outputs: { maxStress: stress, deflection, safetyFactor: sf },
        margins: [{ check: "bending stress ≤ yield", demand: stress, capacity: v.yield, unit: "Pa" }] };
    },
  },
  "structural.buckling": {
    title: "Euler column buckling",
    solver: "beam.euler-buckling", reference: "Pcr = π²EI/(KL)² (Euler; inelastic regime flagged)",
    inputs: [port("load", "force", "N"), port("length", "length", "mm"), port("width", "length", "mm"), port("thickness", "length", "mm"),
      port("youngsModulus", "pressure", "GPa", { required: false, defaultFrom: "material" }),
      port("kFactor", "ratio", "1", { required: false })],
    outputs: [port("criticalLoad", "force", "N"), port("safetyFactor", "ratio", "1"), port("slenderness", "ratio", "1")],
    run(v) {
      const I = Math.min(v.width * v.thickness ** 3, v.thickness * v.width ** 3) / 12;
      const A = v.width * v.thickness;
      const Le = (v.kFactor ?? 1) * v.length;
      const pcr = (Math.PI ** 2 * v.youngsModulus * I) / Le ** 2;
      const r = Math.sqrt(I / A);
      return { outputs: { criticalLoad: pcr, safetyFactor: pcr / v.load, slenderness: Le / r },
        margins: [{ check: "axial load ≤ Euler critical", demand: v.load, capacity: pcr, unit: "N" }],
        notes: Le / r < 80 ? ["slenderness under 80: Euler overstates capacity in the inelastic regime — screening only"] : [] };
    },
  },
  "joint.bolt-shear": {
    title: "Bolt shear capacity (screening)",
    solver: "structural.shear", reference: "φRn = 0.75 · 0.563 · Ab · Fu per shear plane (AISC 360 Table J3.2 pattern, threads excluded)",
    inputs: [port("load", "force", "N"), port("boltDiameter", "length", "mm"),
      port("ultimate", "pressure", "MPa", { required: false, defaultFrom: "material" }),
      port("bolts", "ratio", "1", { required: false }), port("shearPlanes", "ratio", "1", { required: false })],
    outputs: [port("capacity", "force", "N"), port("safetyFactor", "ratio", "1"), port("loadPerBolt", "force", "N")],
    run(v) {
      const bolts = v.bolts ?? 1, planes = v.shearPlanes ?? 1;
      const Ab = Math.PI * (v.boltDiameter / 2) ** 2;
      const capacity = 0.75 * 0.563 * Ab * v.ultimate * planes * bolts;
      return { outputs: { capacity, safetyFactor: capacity / v.load, loadPerBolt: v.load / bolts },
        margins: [{ check: "shear demand ≤ φRn", demand: v.load, capacity, unit: "N" }],
        notes: ["screening: bearing, tearout and block shear are separate registry checks (joint.*)"] };
    },
  },
  "thermal.conduction": {
    title: "Heat conduction through a plate/wall",
    solver: "thermal.conduction-1d", reference: "1D conduction solve1D (thermal/conduction.js)",
    inputs: [port("thickness", "length", "mm"), port("area", "area", "m2"),
      port("conductivity", "thermal_conductivity", "W/(m·K)", { required: false, defaultFrom: "material" }),
      port("hotTemperature", "temperature", "K"), port("coldTemperature", "temperature", "K"),
      port("maxTemperature", "temperature", "K", { required: false })],
    outputs: [port("heatFlow", "power", "W"), port("maxTemperature", "temperature", "K"), port("temperatureDrop", "temperature", "K")],
    run(v) {
      const r = solve1D({ L: v.thickness, n: 50, k: v.conductivity, area: v.area,
        left: { type: "T", T: v.hotTemperature }, right: { type: "T", T: v.coldTemperature } });
      const heatFlow = Math.abs(r.heatIn.left);
      const maxT = Math.max(...r.T);
      return { outputs: { heatFlow, maxTemperature: maxT, temperatureDrop: v.hotTemperature - v.coldTemperature },
        ...(v.maxTemperature != null ? { margins: [{ check: "hot face ≤ stated max", demand: maxT, capacity: v.maxTemperature, unit: "K" }] } : {}) };
    },
  },
  "vessel.pressure": {
    title: "Pressure vessel hoop stress and burst",
    solver: "vessel.hoop-stress", reference: "wallStress/burstPressure (knowledge/pressure-vessel.js)",
    inputs: [port("pressure", "pressure", "MPa"), port("innerRadius", "length", "mm"), port("wallThickness", "length", "mm"),
      port("strength", "pressure", "MPa", { required: false, defaultFrom: "material" })],
    outputs: [port("hoopStress", "pressure", "MPa"), port("burstPressure", "pressure", "MPa"), port("burstRatio", "ratio", "1")],
    run(v) {
      const w = wallStress({ p: v.pressure, innerRadius: v.innerRadius, thickness: v.wallThickness });
      const hoop = typeof w === "object" ? (w.hoop ?? w.hoopStress ?? w.stress) : w;
      const burst = burstPressure({ innerRadius: v.innerRadius, thickness: v.wallThickness, strength: v.strength });
      const burstPa = typeof burst === "object" ? (burst.burstPressure ?? burst.pressure ?? burst.value) : burst;
      if (!Number.isFinite(hoop) || !Number.isFinite(burstPa)) return { notComputed: "pressure-vessel core returned no hoop/burst value for these inputs" };
      return { outputs: { hoopStress: hoop, burstPressure: burstPa, burstRatio: burstPa / v.pressure },
        margins: [{ check: "hoop stress ≤ strength", demand: hoop, capacity: v.strength, unit: "Pa" }] };
    },
  },
  "fatigue.paris": {
    title: "Paris-law fatigue crack life",
    solver: "fatigue", reference: "parisLifeClosedForm (degradation-kinetics.js); Δσ in MPa, crack in m",
    inputs: [port("stressRange", "pressure", "MPa"), port("parisC", "ratio", "1"), port("parisM", "ratio", "1"),
      port("geometryFactor", "ratio", "1", { required: false }),
      port("initialCrack", "length", "mm"), port("finalCrack", "length", "mm"),
      port("requiredCycles", "ratio", "1", { required: false })],
    outputs: [port("cycles", "ratio", "1")],
    run(v) {
      const r = parisLifeClosedForm({ C: v.parisC, m: v.parisM, deltaSigma: v.stressRange / 1e6,
        Y: v.geometryFactor ?? 1.12, a0: v.initialCrack, af: v.finalCrack });
      if (!r.valid) return { notComputed: `Paris closed form invalid: ${r.reason}` };
      return { outputs: { cycles: r.cycles },
        ...(v.requiredCycles != null ? { margins: [{ check: "required cycles ≤ Paris life", demand: v.requiredCycles, capacity: r.cycles, unit: "cycles" }] } : {}),
        notes: ["C/m must carry their source and units (MPa·√m basis); screening, not a fracture assessment"] };
    },
  },
};

/**
 * Engine-tier checks (async: true) — typed plugs around the live kernel
 * contracts in engines/kernels/, read field-for-field. Only outputs a
 * kernel actually returns are declared: the OpenFOAM cavity kernel
 * serves centreline velocities (no drag force/pressure), the Code_Aster
 * kernel is a uniaxial tension bar (no cantilever, no stress field —
 * axialStress below is the derived F/A, labelled derived), the SWMM
 * kernel serves outfall volume (no peak flow), and the Elmer kernel is
 * a magnetodynamics coil scalar with no temperature/heat-flux output,
 * so no engine.elmer.thermal check exists until a thermal kernel does.
 * These run only via runChainAsync; sync runChain refuses them as
 * NOT_COMPUTED. An absent engine is NOT_COMPUTED engine_unavailable.
 */
const ENGINE_CHECKS = {
  "engine.openfoam.cavity": {
    title: "OpenFOAM lid-driven cavity centreline (fixed Re=100 benchmark case)",
    solver: "engine.openfoam", async: true, engine: "openfoam", op: "cavity",
    reference: "kernel-openfoam.py cavity: unit square, lid 1 m/s, nu=0.01, centreline u vs Ghia et al. 1982; fixed case, endTime is the only input",
    inputs: [port("endTime", "time", "s", { required: false })],
    outputs: [port("uY08516", "velocity", "m/s"), port("uY06172", "velocity", "m/s"),
      port("uY04531", "velocity", "m/s"), port("uY01719", "velocity", "m/s"),
      port("uLid", "velocity", "m/s"), port("maxDeviation", "ratio", "1")],
    async run(v, _step, ctx) {
      const endTime = v.endTime ?? 10;
      if (!(endTime >= 1 && endTime <= 60)) {
        return { notComputed: `endTime ${endTime} s is outside the cavity kernel's [1, 60] s range` };
      }
      const r = await callEngine(ctx, "openfoam", "cavity", { endTime },
        ["uY08516", "uY06172", "uY04531", "uY01719", "uLid", "maxDeviation"]);
      if (r.notComputed) return r;
      const o = r.outputs;
      return { outputs: { uY08516: o.uY08516, uY06172: o.uY06172, uY04531: o.uY04531,
          uY01719: o.uY01719, uLid: o.uLid, maxDeviation: o.maxDeviation },
        margins: [{ check: "centreline deviation vs Ghia reference ≤ 0.05", demand: o.maxDeviation, capacity: 0.05, unit: "1" }],
        notes: [...r.notes, "fixed benchmark case (Re=100, lid 1 m/s, unit square): velocities are this case's, not a general drag/pressure result"],
        engine: r.engine };
    },
  },
  "engine.code-aster.tension": {
    title: "Code_Aster uniaxial tension bar (tip displacement)",
    solver: "engine.code-aster", async: true, engine: "code-aster", op: "tension",
    reference: "kernel-code-aster.py tension: single HEXA8 bar, delta vs exact PL/(EA); axialStress is derived F/A, not an engine field",
    inputs: [port("length", "length", "m"), port("area", "area", "m2"),
      port("youngsModulus", "pressure", "GPa", { required: false, defaultFrom: "material" }),
      port("force", "force", "N"),
      port("yield", "pressure", "MPa", { required: false, defaultFrom: "material" })],
    outputs: [port("displacement", "length", "m"), port("expectedDisplacement", "length", "m"),
      port("relError", "ratio", "1"), port("axialStress", "pressure", "MPa")],
    async run(v, _step, ctx) {
      for (const name of ["length", "area", "youngsModulus", "force"]) {
        if (!(v[name] > 0)) return { notComputed: `${name} must be positive for the tension kernel, got ${v[name]}` };
      }
      const r = await callEngine(ctx, "code-aster", "tension",
        { lengthM: v.length, areaM2: v.area, ePa: v.youngsModulus, forceN: v.force },
        ["tipDisplacement", "expectedDisplacement", "relError"]);
      if (r.notComputed) return r;
      const o = r.outputs;
      const axialStress = v.force / v.area;
      return { outputs: { displacement: o.tipDisplacement, expectedDisplacement: o.expectedDisplacement,
          relError: o.relError, axialStress },
        margins: [
          { check: "engine displacement vs exact PL/(EA), relError ≤ 1e-3", demand: o.relError, capacity: 1e-3, unit: "1" },
          ...(v.yield != null ? [{ check: "axial stress (derived F/A) ≤ yield", demand: axialStress, capacity: v.yield, unit: "Pa" }] : []),
        ],
        notes: [...r.notes, "axialStress is derived F/A for the uniaxial bar, not a Code_Aster stress field; displacement/relError are the engine's"],
        engine: r.engine };
    },
  },
  "engine.swmm.runoff": {
    title: "EPA SWMM runoff (fixed 1 ha impervious catchment, outfall volume)",
    solver: "engine.swmm", async: true, engine: "swmm", op: "runoff",
    reference: "kernel-swmm.py runoff: 1 ha, 100% impervious, zero depression storage, 1 h design storm; volume vs analytic rain×area",
    inputs: [port("rainDepth", "length", "mm")],
    outputs: [port("outfallVolume", "volume", "m3"), port("expectedVolume", "volume", "m3"),
      port("relError", "ratio", "1")],
    async run(v, _step, ctx) {
      if (!(v.rainDepth > 0)) return { notComputed: `rainDepth must be positive for the runoff kernel, got ${v.rainDepth} m` };
      const r = await callEngine(ctx, "swmm", "runoff", { rainMm: v.rainDepth * 1000 },
        ["outfallVolumeM3", "expectedVolumeM3", "relError"]);
      if (r.notComputed) return r;
      const o = r.outputs;
      return { outputs: { outfallVolume: o.outfallVolumeM3, expectedVolume: o.expectedVolumeM3, relError: o.relError },
        margins: [{ check: "outfall volume vs analytic rain×area, relError ≤ 0.15", demand: o.relError, capacity: 0.15, unit: "1" }],
        notes: [...r.notes, "fixed catchment (1 ha, 100% impervious, no losses): volume is this case's, and the kernel returns no peak flow"],
        engine: r.engine };
    },
  },
};

// Dimension-typed direct-call solvers join as checks too (props.material
// per property, von Mises, mesh-convergence GCI) — same typed plugs.
export const CHECKS = Object.freeze({ ...BASE_CHECKS, ...directChecks(), ...ENGINE_CHECKS });

const MATERIAL_PORTS = {
  density: (m) => m.densityKgM3, pricePerKg: (m) => m.costPerKgUsd,
  yield: (m) => m.yieldPa, ultimate: (m) => m.ultimatePa, strength: (m) => m.ultimatePa ?? m.yieldPa,
  youngsModulus: (m) => m.youngsModulusPa, conductivity: (m) => m.thermalConductivityWmK ?? m.conductivityWmK,
};

const isBare = (v) => typeof v === "number" ||
  (typeof v === "string" && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/.test(v.trim()));

/** Parse a literal input into SI for a port; bare nonzero refused. */
function literalSI(spec, p, where, errors) {
  const raw = spec && typeof spec === "object" && "value" in spec ? spec : { value: spec };
  if (!raw.unit && isBare(raw.value) && Number(raw.value) !== 0 && p.dim !== "ratio") {
    errors.push(`${where}: bare number ${raw.value} for ${p.name} has no unit — write "${raw.value} ${p.unit}" or plug an output`);
    return null;
  }
  const text = raw.unit ? `${raw.value} ${raw.unit}` : String(raw.value);
  const r = parseAmount(text, { expectDim: p.dim });
  if (!r.ok) { errors.push(`${where}: ${r.error} (port ${p.name} expects ${p.dim} in ${p.unit})`); return null; }
  return { si: r.si, display: text, source: raw.source || "stated" };
}

/**
 * Validate a chain without running it: unknown checks/ports, plug
 * dimension mismatches, cycles, missing required inputs (as questions).
 * steps: [{ id, check, material?, inputs: { port: "5000 N" | {value,unit,source} | {from:"step.output"} | {default:"…", source} } }]
 */
export function validateChain(steps) {
  const errors = [], questions = [];
  if (!Array.isArray(steps) || !steps.length) return { ok: false, errors: ["chain has no steps"], questions, order: [] };
  const byId = new Map();
  for (const s of steps) {
    if (!s?.id) { errors.push("a step has no id"); continue; }
    if (byId.has(s.id)) errors.push(`duplicate step id "${s.id}"`);
    byId.set(s.id, s);
    if (!CHECKS[s.check]) errors.push(`step ${s.id}: unknown check "${s.check}" (chainable: ${Object.keys(CHECKS).join(", ")})`);
  }
  const deps = new Map([...byId.keys()].map((id) => [id, new Set()]));
  for (const s of steps) {
    const check = CHECKS[s.check]; if (!check) continue;
    const inputs = s.inputs || {};
    for (const name of Object.keys(inputs)) {
      if (!check.inputs.some((p) => p.name === name)) errors.push(`step ${s.id}: check ${s.check} has no input port "${name}" (ports: ${check.inputs.map((p) => p.name).join(", ")})`);
    }
    for (const p of check.inputs) {
      const spec = inputs[p.name];
      const where = `step ${s.id}.${p.name}`;
      if (spec == null) {
        if (p.defaultFrom === "material" && s.material) continue;
        if (p.required) questions.push({ step: s.id, port: p.name, ask: `What is ${p.name} for step ${s.id} (${check.title})? Give it with a unit, e.g. "${p.unit}".` });
        continue;
      }
      if (typeof spec === "object" && spec.from) {
        const [srcId, outName] = String(spec.from).split(".");
        const src = byId.get(srcId);
        if (!src) { errors.push(`${where}: plug from unknown step "${srcId}"`); continue; }
        const srcCheck = CHECKS[src.check];
        const out = srcCheck?.outputs.find((o) => o.name === outName);
        if (!out) { errors.push(`${where}: step ${srcId} (${src.check}) has no output "${outName}" (outputs: ${srcCheck?.outputs.map((o) => o.name).join(", ")})`); continue; }
        if (out.dim !== p.dim) {
          errors.push(`${where}: incompatible plug — ${srcId}.${outName} is ${out.dim} (${out.unit}) but port ${p.name} expects ${p.type && p.type !== "quantity" ? `a ${p.type} literal` : `${p.dim} (${p.unit})`}; refused, not converted`);
          continue;
        }
        deps.get(s.id).add(srcId);
      } else if (p.type && p.type !== "quantity") {
        // Non-quantity literal port (array/string/object from a direct
        // solver check): type-checked, never unit-converted, and a
        // plug into it was already refused above on dimension.
        const okType = p.type === "array" ? Array.isArray(spec)
          : p.type === "string" ? typeof spec === "string" && spec.trim().length > 0
          : p.type === "object" ? spec != null && typeof spec === "object" && !Array.isArray(spec)
          : p.type === "boolean" ? typeof spec === "boolean"
          : p.type === "number" ? Number.isFinite(spec) : spec != null;
        if (!okType) errors.push(`${where}: expected ${p.type}${p.note ? ` (${p.note})` : ""}, got ${Array.isArray(spec) ? "array" : typeof spec}`);
      } else if (typeof spec === "object" && spec.default != null) {
        literalSI({ value: spec.default, unit: spec.unit }, p, where, errors);
        if (!spec.source) errors.push(`${where}: a default must carry its source (labelled default, never silent)`);
      } else {
        literalSI(spec, p, where, errors);
      }
    }
    if (s.material && !resolveMaterialName(s.material) && !getMaterial(s.material)) {
      errors.push(`step ${s.id}: unknown material "${s.material}"`);
    }
  }
  // Topological order; a cycle is refused naming the loop.
  const order = [], state = new Map();
  const visit = (id, stack) => {
    if (state.get(id) === "done") return;
    if (state.get(id) === "open") { errors.push(`cycle in chain: ${[...stack, id].join(" → ")} — steps must form a DAG`); return; }
    state.set(id, "open");
    for (const d of deps.get(id) || []) visit(d, [...stack, id]);
    state.set(id, "done"); order.push(id);
  };
  for (const id of byId.keys()) visit(id, []);
  return { ok: errors.length === 0, errors, questions, order };
}

/**
 * Shared chain core: validation gate, per-step input plugging (typed
 * conversion + provenance), and result finishing (margins, FAIL /
 * NOT_COMPUTED gating) are identical for runChain and runChainAsync —
 * the only difference is whether an async engine check may run.
 */
function chainGate(steps) {
  const v = validateChain(steps);
  if (!v.ok) return { refusal: { ok: false, errors: v.errors, questions: v.questions, steps: [] } };
  if (v.questions.length) {return { refusal: { ok: false, error: "missing_inputs", questions: v.questions, steps: [],
    message: `Missing inputs — ask, don't assume: ${v.questions.map((q) => q.ask).join(" ")}` }};}
  return { v, byId: new Map(steps.map((s) => [s.id, s])) };
}

function stepInputs(id, s, check, byId, results) {
  const values = {}, plugs = [];
  let blocked = null;
  const mat = s.material ? getMaterial(resolveMaterialName(s.material)?.id || s.material) : null;
  for (const p of check.inputs) {
    const spec = (s.inputs || {})[p.name];
    if (spec?.from) {
      const [srcId, outName] = String(spec.from).split(".");
      const srcRes = results.get(srcId);
      const srcOut = CHECKS[byId.get(srcId).check].outputs.find((o) => o.name === outName);
      if (!srcRes || srcRes.status === "FAIL" || srcRes.status === "NOT_COMPUTED" || srcRes.outputs[outName] == null) {
        blocked = `input ${p.name} plugs from ${spec.from}, but step ${srcId} ${srcRes ? `ended ${srcRes.status}` : "did not run"} — downstream not computed on a failed step`;
        break;
      }
      const si = srcRes.outputs[outName].si;
      values[p.name] = si;
      plugs.push({ port: p.name, si, unit: p.unit, display: `${convertFromSI(si, p.unit)} ${p.unit}`,
        from: `${spec.from} (${srcRes.outputs[outName].display} → ${convertFromSI(si, p.unit)} ${p.unit})` });
    } else if (spec != null && p.type && p.type !== "quantity") {
      values[p.name] = spec;
      plugs.push({ port: p.name, type: p.type, display: Array.isArray(spec) ? `[${spec.length} entries]` : String(spec).slice(0, 60), from: "stated" });
    } else if (spec != null) {
      const errs = [];
      const lit = literalSI(spec.default != null ? { value: spec.default, unit: spec.unit } : spec, p, `step ${id}.${p.name}`, errs);
      values[p.name] = lit.si;
      plugs.push({ port: p.name, si: lit.si, unit: p.unit, display: lit.display,
        from: spec.default != null ? `default: ${spec.source}` : (spec.source || "stated") });
    } else if (p.defaultFrom === "material" && mat && MATERIAL_PORTS[p.name]?.(mat) != null) {
      const si = MATERIAL_PORTS[p.name](mat);
      values[p.name] = si;
      plugs.push({ port: p.name, si, unit: p.unit, display: `${convertFromSI(si, p.unit)} ${p.unit}`, from: `material:${mat.id}` });
    } else if (p.required) {
      blocked = `missing required input ${p.name}`;
      break;
    }
  }
  return { values, plugs, blocked };
}

function finishStep(id, s, check, plugs, raw) {
  const meta = check.async ? { async: true, engine: check.engine, op: check.op } : {};
  const missingOut = raw.notComputed ? null
    : check.outputs.find((o) => !Number.isFinite(raw.outputs?.[o.name]));
  if (raw.notComputed || missingOut) {
    // A check that returns NaN/missing for a declared output (e.g.
    // conduction with no conductivity on the material) is
    // NOT_COMPUTED naming the output — never a PASS with holes.
    return { id, check: s.check, solver: check.solver, ...meta, status: "NOT_COMPUTED",
      reason: raw.notComputed || `${s.check} returned no finite ${missingOut.name} (a required input value was absent — e.g. the named material carries no such property; state it or plug it)`,
      inputs: plugs, outputs: {}, ...(raw.engine ? { engineRun: raw.engine } : {}) };
  }
  const outputs = {};
  for (const o of check.outputs) {
    const si = raw.outputs[o.name];
    if (Number.isFinite(si)) outputs[o.name] = { si, unit: o.unit, dim: o.dim, display: `${Number(convertFromSI(si, o.unit).toPrecision(6))} ${o.unit}` };
  }
  const margins = (raw.margins || []).map((m) => ({ ...m, utilization: m.demand / m.capacity }));
  return { id, check: s.check, solver: check.solver, reference: check.reference, ...meta,
    status: margins.some((m) => m.utilization > 1) ? "FAIL" : "PASS",
    inputs: plugs, outputs, margins, notes: raw.notes || [],
    ...(raw.engine ? { engineRun: raw.engine } : {}) };
}

function chainResult(v, out) {
  const verdict = out.some((r) => r.status === "FAIL") ? "FAIL"
    : out.some((r) => r.status === "NOT_COMPUTED") ? "NOT_COMPUTED" : "PASS";
  return { ok: true, verdict, order: v.order, steps: out,
    trace: out.flatMap((r) => r.inputs.map((i) => `${r.id}.${i.port} ← ${i.from}`)) };
}

/**
 * Run a chain in dependency order. Returns per-step envelopes with
 * provenance plugs: every input records { port, si, unit, display, from }
 * where from is "stated", "default: <source>", "material:<id>", or
 * "stepId.output (value unit → converted)".
 *
 * Synchronous and unchanged for in-process checks: an async engine
 * check in a sync chain is NOT_COMPUTED naming runChainAsync, and its
 * downstream plugs block exactly like any NOT_COMPUTED step.
 */
export function runChain(steps) {
  const gate = chainGate(steps);
  if (gate.refusal) return gate.refusal;
  const { v, byId } = gate;
  const results = new Map();
  const out = [];
  for (const id of v.order) {
    const s = byId.get(id), check = CHECKS[s.check];
    const { values, plugs, blocked } = stepInputs(id, s, check, byId, results);
    let result;
    if (blocked) {
      result = { id, check: s.check, solver: check.solver,
        ...(check.async ? { async: true, engine: check.engine, op: check.op } : {}),
        status: "NOT_COMPUTED", reason: blocked, inputs: plugs, outputs: {} };
    } else if (check.async) {
      result = finishStep(id, s, check, plugs,
        { notComputed: `engine check requires runChainAsync (${s.check} runs engine ${check.engine} op ${check.op}; the synchronous runChain cannot await it)` });
    } else {
      let raw;
      try { raw = check.run(values, s); } catch (e) { raw = { notComputed: e.message }; }
      result = finishStep(id, s, check, plugs, raw);
    }
    results.set(id, result); out.push(result);
  }
  return chainResult(v, out);
}

/**
 * Async twin of runChain: identical validation, typed-port conversion,
 * provenance trace, and FAIL / NOT_COMPUTED gating, but async engine
 * checks are awaited — check.run(values, step, ctx) with
 * ctx.runEngine defaulting to engines/run-engine.js (local binary or
 * RPC to the second machine). opts.runEngine overrides it so tests can
 * mock engine calls without live binaries. Sync checks run as before.
 */
export async function runChainAsync(steps, opts = {}) {
  const gate = chainGate(steps);
  if (gate.refusal) return gate.refusal;
  const { v, byId } = gate;
  const ctx = { runEngine: opts.runEngine || defaultRunEngine };
  const results = new Map();
  const out = [];
  for (const id of v.order) {
    const s = byId.get(id), check = CHECKS[s.check];
    const { values, plugs, blocked } = stepInputs(id, s, check, byId, results);
    let result;
    if (blocked) {
      result = { id, check: s.check, solver: check.solver,
        ...(check.async ? { async: true, engine: check.engine, op: check.op } : {}),
        status: "NOT_COMPUTED", reason: blocked, inputs: plugs, outputs: {} };
    } else {
      let raw;
      try { raw = await check.run(values, s, ctx); } catch (e) { raw = { notComputed: e.message }; }
      result = finishStep(id, s, check, plugs, raw || { notComputed: `${s.check} returned no result` });
    }
    results.set(id, result); out.push(result);
  }
  return chainResult(v, out);
}

/**
 * The full solver catalogue for planning: every registry solver with
 * honest reachability, plus the chainable checks with typed ports.
 * Reachability is counted at source: planner-taught = in a catalogue
 * family example/guide; direct = targets [] with a typed port schema,
 * reachable via conkay_design.solve.direct; graph = runs on a design
 * graph (openDesign) when its targets match. Engine tiers and their
 * availability come from select.js (declared tiers + manifest
 * binaries present on this host); an unavailable engine tier is
 * NOT_COMPUTED engine_unavailable:<id>, never a claimed result.
 */
export function solverCatalogue() {
  // Taught counted at source from the catalogue families (was a stale
  // hardcoded 21 from the inventory; families now teach every graph solver).
  const taught = new Set(taughtSolverIds());
  const direct = new Set(directSolverIds());
  const tiered = new Map(listTieredSolvers().map((t) => [t.id, t]));
  const solvers = listSolvers().map((s) => ({
    id: s.id, domain: s.domain, fidelity: `L${s.fidelity}`, screening: s.screening ?? null,
    unitsDeclared: Boolean(s.units), reference: s.reference,
    reachability: direct.has(s.id) ? "direct" : taught.has(s.id) ? "planner-taught" : "graph",
    ...(direct.has(s.id) ? { route: "conkay_design.solve.direct" } : {}),
    engineDependent: tiered.get(s.id)?.engineDependent ?? false,
    tiers: tiered.get(s.id)?.tiers ?? [],
  }));
  const engines = engineAvailability();
  const directCat = directCatalogue();
  return {
    solvers, total: solvers.length,
    counts: {
      total: solvers.length,
      direct: solvers.filter((s) => s.reachability === "direct").length,
      plannerTaught: solvers.filter((s) => s.reachability === "planner-taught").length,
      // graph = graph-capable but untaught (0 when catalogue coverage is
      // complete); graphCapable = every non-direct solver, taught or not.
      graph: solvers.filter((s) => s.reachability === "graph").length,
      graphCapable: solvers.filter((s) => s.reachability !== "direct").length,
      chainableChecks: Object.keys(CHECKS).length,
      engineDependent: solvers.filter((s) => s.engineDependent).length,
      enginesPresent: engines.present, enginesTotal: engines.total,
      unreachableDirect: directCat.unreachable.length,
    },
    families: FAMILIES.map((f) => f.id),
    chainable: Object.entries(CHECKS).map(([id, c]) => ({
      id, title: c.title, solver: c.solver, reference: c.reference,
      async: Boolean(c.async), engine: c.engine ?? null, op: c.op ?? null,
      inputs: c.inputs, outputs: c.outputs,
    })),
    direct: directCat,
    engines,
    engineTierExceptions: ENGINE_TIER_EXCEPTIONS,
    note: "Chainable checks compose via runChain (sync) / runChainAsync (async engine checks, marked async with engine+op) with typed plugs. Direct-call solvers run via conkay_design.solve.direct "
      + "{ solver, target, inputs, tier? } with typed port schemas (see direct). Graph solvers run on a design graph "
      + "(openDesign) when their targets match. " + engines.note
      + " Per-target engine classes (engineTierExceptions) refuse in run() as NOT_COMPUTED requires_engine_tier:* — route around them the same way.",
  };
}

/** Planner-facing text: chainable checks with ports, for the system prompt. */
export function composeCatalogueText() {
  const lines = Object.entries(CHECKS).map(([id, c]) =>
    `- ${id} (${c.title})${c.async ? ` [async engine:${c.engine} op:${c.op} — runChainAsync only; absent engine is NOT_COMPUTED engine_unavailable:${c.engine}]` : ""}: in [${c.inputs.map((p) => `${p.name}:${p.dim || p.type}${p.unit ? ` ${p.unit}` : ""}${p.required ? "" : "?"}`).join(", ")}] → out [${c.outputs.map((p) => `${p.name}:${p.dim || p.type}${p.unit ? ` ${p.unit}` : ""}`).join(", ")}]`);
  const engines = engineAvailability();
  const direct = directSolverIds();
  return [
    "## Solver composition (mix and match through steps)",
    "When a brief needs several checks, compose a chain: each step is one check, and an input may plug from an earlier step's output { from: \"stepId.output\" } only when dimensions match — the system converts units and records provenance. State literal inputs as quantity strings with units; missing inputs are questions, defaults must carry a source. A failed step's outputs never plug downstream.",
    ...lines,
    "## Direct-call solvers and engine availability (route around what cannot run)",
    `Direct-call solvers (${direct.length}: ${direct.join(", ")}) run one at a time via solve.direct with typed inputs; the dimension-typed ones are already chain checks above, the rest are dimensionless/expression/array-shaped and do not plug into chains.`,
    engines.note,
    "Engine chain checks (marked async above) run only through runChainAsync entrypoints and only serve the fixed kernel cases their references name — never generalise one into a drag/stress/peak-flow claim it does not return. When the engine is absent the step is NOT_COMPUTED (not checked) engine_unavailable:<id> and downstream plugs block; say that plainly rather than implying it passed. For every other engine tier, never plan a result that needs an absent engine (FEA/CFD/Meep/FEniCSx/Cantera/OCC tiers and the per-target engine classes): use the in-process tier, a screening check, or a sync chain instead.",
  ].join("\n");
}

/**
 * Plan a chain with a model: the model proposes steps (checks + plugs),
 * validation errors feed one repair round, then the chain runs. The model
 * never states a result — every number comes from runChainAsync. chat(messages)
 * is injected (mock in tests); brains-off returns honest no_model with the
 * chainable catalogue so a person can state steps directly.
 */
export async function planChain({ brief, chat, runEngine } = {}) {
  if (!String(brief || "").trim()) return { ok: false, error: "empty_brief", message: "Tell me what to check, with sizes, loads and units." };
  if (typeof chat !== "function") {return { ok: false, error: "no_model",
    message: "I need my language model to compose a novel solver chain, and I can't reach it right now. State the steps directly, or use a known design phrasing.",
    catalogue: solverCatalogue().chainable };}
  const system = [
    "You compose ConKay solver chains. Reply with ONE JSON object: { \"summary\": \"…\", \"steps\": [{ \"id\", \"check\", \"material\"?, \"inputs\": { port: \"quantity with unit\" | { \"from\": \"stepId.output\" } | { \"default\": \"…\", \"source\": \"…\" } } }], \"questions\": [{ \"ask\", \"blocking\" }], \"assumptions\": [] }.",
    "Plug an output into a downstream input only when dimensions match. Never state a result. Missing inputs are questions, not inventions.",
    composeCatalogueText(),
  ].join("\n\n");
  const messages = [{ role: "system", content: system }, { role: "user", content: `Compose checks for: ${brief}` }];
  for (let attempt = 1; attempt <= 2; attempt++) {
    let r;
    try { r = await chat(messages); } catch (e) { return { ok: false, error: "no_model", message: `Planner unavailable: ${e.message}` }; }
    if (!r?.ok) return { ok: false, error: "no_model", message: "I can't reach my language model right now, so no chain was composed.", detail: r?.error };
    let plan = null;
    try { plan = JSON.parse(String(r.text || "").replace(/^```(?:json)?|```$/g, "").trim()); } catch { /* repair below */ }
    if (!plan?.steps) {
      if (attempt === 2) return { ok: false, error: "planner_format", message: "The model did not return a chain JSON object." };
      messages.push({ role: "user", content: "That was not one JSON object with steps. Reply with only that object." });
      continue;
    }
    const v = validateChain(plan.steps);
    if (!v.ok) {
      if (attempt === 2) return { ok: false, error: "plan_invalid", errors: v.errors, steps: plan.steps };
      messages.push({ role: "assistant", content: JSON.stringify(plan) },
        { role: "user", content: `Chain validation refused:\n${v.errors.map((e) => `- ${e}`).join("\n")}\nFix the plugs/ports and reply with the full JSON object.` });
      continue;
    }
    const ran = await runChainAsync(plan.steps, { runEngine });
    return { ok: ran.ok, summary: String(plan.summary || "").slice(0, 400),
      questions: [...(plan.questions || []), ...(ran.questions || [])],
      assumptions: plan.assumptions || [], steps: plan.steps, result: ran, attempts: attempt };
  }
}
