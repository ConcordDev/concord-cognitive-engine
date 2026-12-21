// server/lib/conkay/compose/direct.js
//
// solve.direct — the route for direct-call solvers (targets: () => []).
// These 33 registry solvers never run on a design graph: they take
// ctx.inputs and a target (operation / property) and answer through the
// same registry envelope as every graph solver. Until now they had no
// API route at all, so the catalogue had to label them unavailable.
//
// This module is the typed port schema for each of them, derived from
// the solver descriptors (units/method/reference ride along from the
// registry at read time) and the input fields each run() actually
// reads. The gates are the same as the other one-shot surfaces
// (compose / solve): no sign-in (nothing is saved), unknown
// solver/target/input refused by name before anything runs, missing
// required inputs are questions, quantity ports accept a quantity
// string or { value, unit } and convert to SI (a bare number is SI,
// as the descriptors declare; a wrong dimension is refused), and the
// run itself goes through solver.select (runSelected) so fidelity
// tiers and engine availability gate it exactly like the graph path.
// A NOT_COMPUTED envelope is a labelled answer, not an error.
//
// Dimension-typed direct solvers also join compose chains as checks
// (directChecks): props.material per property, von Mises stress, and
// mesh-convergence GCI. The rest are dimensionless, expression- or
// array-shaped: they are reachable here, but their outputs carry no
// dimension a chain plug could type-check, so they do not plug into
// chains — that is a named exception, not a silent gap.

import { getSolver, listSolvers } from "../physics/registry.js";
import { runSelected, listTieredSolvers } from "../select.js";
import { parseAmount } from "../units/universal.js";

const q = (name, dim, unit, opts = {}) => ({ name, type: "quantity", dim, unit, required: Boolean(opts.required), ...(opts.note ? { note: opts.note } : {}) });
const num = (name, opts = {}) => ({ name, type: "number", dim: "ratio", unit: "1", required: Boolean(opts.required), ...(opts.note ? { note: opts.note } : {}) });
const str = (name, opts = {}) => ({ name, type: "string", required: Boolean(opts.required), ...(opts.note ? { note: opts.note } : {}) });
const arr = (name, opts = {}) => ({ name, type: "array", required: Boolean(opts.required), ...(opts.note ? { note: opts.note } : {}) });
const obj = (name, opts = {}) => ({ name, type: "object", required: Boolean(opts.required), ...(opts.note ? { note: opts.note } : {}) });
const bool = (name, opts = {}) => ({ name, type: "boolean", required: Boolean(opts.required), ...(opts.note ? { note: opts.note } : {}) });
const any = (name, opts = {}) => ({ name, type: "any", required: Boolean(opts.required), ...(opts.note ? { note: opts.note } : {}) });

export const PROPS_PROPERTIES = Object.freeze({
  E: q("E", "pressure", "Pa"), nu: num("nu"),
  yieldStrength: q("yieldStrength", "pressure", "Pa"),
  ultimateStrength: q("ultimateStrength", "pressure", "Pa"),
  density: q("density", "density", "kg/m3"),
  thermalConductivity: q("thermalConductivity", "thermal_conductivity", "W/(m·K)"),
  specificHeat: q("specificHeat", "specific_heat", "J/(kg·K)"),
  thermalExpansion: q("thermalExpansion", "inverse_temperature", "1/K"),
});

/**
 * Port schemas per direct solver. `targets` are the operations run()
 * serves; `engineTargets` are operations it refuses by name as an
 * engine tier (they still route here so the refusal is the solver's
 * own labelled NOT_COMPUTED, never an invented answer). Required =
 * required for every target; per-target requirements stay the
 * solver's own missing_input refusal, named in the envelope.
 */
export const DIRECT_SCHEMAS = Object.freeze({
  "props.material": {
    targets: Object.keys(PROPS_PROPERTIES),
    inputs: [str("material", { required: true, note: "props table id: al-6061-t6, steel-a36, ti-6al-4v" }),
      q("temperature", "temperature", "K", { note: "bare number = kelvin (SI, per descriptor); quantity strings convert; absent = declared 293.15 K default, echoed" })],
    outputs: Object.values(PROPS_PROPERTIES),
    chain: "props.material.<property> checks (output dimension typed per property)",
  },
  "refdata.lookup": {
    targets: ["value"],
    inputs: [str("recordId"), str("sourceUrl"), any("literal", { required: true, note: "the literal to re-find in the record" })],
    outputs: [bool("found"), num("occurrences"), str("sha256"), str("sourceUrl"), str("provenance")],
  },
  "verify.mesh-convergence": {
    targets: ["gci"],
    inputs: [arr("solutions", { required: true, note: "[fine, medium, coarse] in the quantity's own unit" }),
      num("refinementRatio", { required: true }), num("tolerance"), num("r21"), num("r32")],
    outputs: [num("observedOrder"), num("gciFine"), num("gciCoarse"), any("extrapolatedValue", { note: "in the solutions' own unit — dimension is the caller's, so it does not plug into chains" })],
    chain: "verify.mesh-convergence check (GCI/order ratio outputs only)",
  },
  "math.symbolic": {
    targets: ["simplify", "differentiate", "integrate", "evaluate"],
    engineTargets: { solve: "sympy", limit: "sympy", series: "sympy", dsolve: "sympy", laplace: "sympy", fourier: "sympy", matrices: "sympy" },
    inputs: [str("expression", { required: true }), str("variable"), num("point")],
    outputs: [str("result"), num("value")],
  },
  "math.units-dimensional": {
    targets: ["dimension", "convert", "check", "pi-groups"],
    inputs: [str("unit"), num("value"), str("from"), str("to"), arr("terms"), arr("variables")],
    outputs: [str("dimensions"), num("result"), bool("homogeneous"), arr("groups")],
  },
  "math.linsolve": {
    targets: ["solve", "inverse", "det"],
    engineTargets: { qr: "petsc", sparse: "petsc", iterative: "petsc" },
    inputs: [arr("A", { required: true, note: "dimensionless coefficient matrix" }), arr("b"), str("method"), bool("acceptIllConditioned")],
    outputs: [arr("x"), num("determinant"), arr("inverse"), num("condition1"), num("residualInf")],
  },
  "math.eigen": {
    targets: ["eig", "dominant"],
    inputs: [arr("A", { required: true, note: "dimensionless square matrix; non-symmetric full spectrum is the petsc/SLEPc engine tier" })],
    outputs: [arr("eigenvalues"), arr("eigenvectors"), num("residual")],
  },
  "math.svd-lsq": {
    targets: ["svd", "lsq", "rank", "tikhonov", "tls"],
    inputs: [arr("A", { required: true }), arr("b"), num("lambda"), num("rcond")],
    outputs: [arr("singularValues"), arr("x"), num("rank"), num("residual")],
  },
  "math.roots": {
    targets: ["brent", "newton", "roots", "system"],
    inputs: [arr("coefficients"), arr("bracket"), any("x0"), arr("equations")],
    outputs: [num("root"), arr("roots"), arr("x"), num("residual")],
  },
  "math.quadrature": {
    targets: ["integrate", "simpson"],
    inputs: [str("expression", { required: true }), str("variable"), num("a", { required: true }), num("b", { required: true }), num("tol")],
    outputs: [num("value"), num("errorEstimate")],
  },
  "math.dae": {
    targets: ["dae", "pendulum"],
    inputs: [any("f"), any("g"), arr("y0"), arr("z0"), num("t0"), num("t1"), num("tol"), num("outputSamples"),
      q("length", "length", "m"), q("gravity", "acceleration", "m/s2"), num("theta0"), num("omega0")],
    outputs: [arr("y"), arr("z"), num("energyDrift")],
  },
  "math.bvp": {
    targets: ["solve", "blasius"],
    inputs: [any("f"), num("a"), num("b"), any("bcLeft"), any("bcRight"), arr("guess"), num("mesh"), num("tol"), num("etaMax")],
    outputs: [arr("x"), arr("y"), num("meshErrorEstimate")],
  },
  "math.pde-fem": {
    targets: ["poisson1d", "poisson2d"],
    inputs: [str("f"), str("exact"), str("boundary"), obj("domain"), num("a"), num("b"), num("uA"), num("uB"), num("mesh"), num("tol")],
    outputs: [arr("u"), num("meshErrorEstimate"), num("observedOrder")],
  },
  "math.pde-fdm-fvm": {
    targets: ["sod", "advection", "heat-cn"],
    inputs: [num("t"), num("cfl"), num("mesh"), num("tol"), num("speed"), any("profile"), num("alpha")],
    outputs: [arr("u"), num("l1Error")],
  },
  "math.integral-eq": {
    targets: ["fredholm", "volterra", "sphere-capacitance"],
    inputs: [str("kernel"), str("f"), num("a"), num("b"), num("lambda"), num("mesh"), num("panels"), num("tol"),
      q("radius", "length", "m"), num("nTheta"), num("nPhi"), num("order")],
    outputs: [arr("u"), num("residual"), num("capacitanceRatio")],
  },
  "math.interp-fit": {
    targets: ["spline", "pchip", "chebyshev", "rbf", "fit"],
    inputs: [arr("xs"), arr("ys"), arr("points"), str("f"), num("a"), num("b"), num("degree"), obj("bc"),
      arr("pointsIn"), arr("values"), str("kernel"), num("shape")],
    outputs: [arr("values"), num("rms"), num("r2")],
  },
  "math.transforms": {
    targets: ["fft", "ifft", "hilbert", "dct", "laplace", "inverse-laplace", "dwt"],
    inputs: [arr("signal"), str("f"), arr("t"), str("F"), arr("s"), num("tol")],
    outputs: [arr("values"), num("parsevalError"), num("roundTripError")],
  },
  "math.special": {
    targets: ["gamma", "log-gamma", "erf", "bessel-j", "bessel-i", "beta", "elliptic-k", "elliptic-e", "lambertw", "hypergeometric", "airy"],
    inputs: [arr("points"), num("order"), num("a"), num("b"), num("c"), num("z"), num("branch")],
    outputs: [arr("values")],
  },
  "math.series-asymptotic": {
    targets: ["taylor", "pade", "asymptotic", "accelerate"],
    inputs: [str("f"), str("variable"), num("center"), num("order"), num("m"), num("n"), str("name"), arr("points"), arr("sequence"), num("tol")],
    outputs: [arr("coefficients"), arr("values"), num("estimate")],
  },
  "math.sde": {
    targets: ["simulate", "strong-order"],
    inputs: [str("drift"), str("diffusion"), num("x0", { required: true }), num("t1", { required: true }),
      num("steps"), num("paths"), num("seed"), str("method"), num("mu"), num("sigma")],
    outputs: [num("mean"), num("variance"), num("standardError"), arr("quantiles")],
  },
  "math.dde": {
    targets: ["solve"],
    inputs: [any("f", { required: true }), arr("tau"), any("history"), num("historyValue"),
      num("t0"), num("t1", { required: true }), arr("points"), num("stepsPerDelay"), num("tol")],
    outputs: [arr("values"), num("errorEstimate")],
  },
  "math.arbitrary-precision": {
    targets: ["eval"],
    inputs: [str("expression", { required: true }), obj("vars", { note: "decimal strings" }), num("digits")],
    outputs: [str("value")],
  },
  "math.number-theory": {
    targets: ["is-prime", "factor", "phi", "gcd-lcm", "modpow", "modinv", "crt", "jacobi", "discrete-log"],
    inputs: [any("n"), any("a"), any("b"), any("base"), any("exp"), any("mod"), any("p"), any("g"), any("h"),
      arr("residues"), arr("moduli")],
    outputs: [any("result"), str("value")],
  },
  "math.graph": {
    targets: ["shortest-path", "bellman-ford", "mst", "topo-sort", "max-flow", "matching", "spectral"],
    inputs: [arr("nodes", { required: true }), arr("edges", { required: true }), bool("directed"),
      any("source"), any("dest"), any("sink"), arr("left"), arr("right")],
    outputs: [any("distances"), any("path"), num("flow"), any("matching"), arr("order")],
  },
  "math.logic-sat": {
    targets: ["sat", "count"],
    engineTargets: { smt: "z3" },
    inputs: [arr("clauses", { required: true, note: "literal arrays, DIMACS signs" }), num("variables")],
    outputs: [bool("satisfiable"), arr("model"), str("count")],
  },
  "math.geometry-comp": {
    targets: ["convex-hull-2d", "convex-hull-3d", "delaunay", "point-in-polygon", "closest-pair", "segment-intersection"],
    engineTargets: { boolean: "occ" },
    inputs: [arr("points"), arr("polygon"), arr("point"), arr("p1"), arr("p2"), arr("p3"), arr("p4")],
    outputs: [arr("hull"), num("area"), num("volume"), str("verdict"), num("distance")],
  },
  "math.tensor-continuum": {
    targets: ["invariants", "principal", "von-mises", "transform", "strain"],
    engineTargets: { symbolic: "sxe-02" },
    inputs: [arr("tensor"), arr("stress", { note: "3x3, Pa" }), arr("rotation"), arr("F", { note: "deformation gradient, dimensionless" })],
    outputs: [q("vonMises", "pressure", "Pa"), q("hydrostatic", "pressure", "Pa"), q("maxShear", "pressure", "Pa"),
      arr("principalValues"), num("I1"), num("I2"), num("I3")],
    chain: "structural.von-mises check (stress tensor literal in Pa, pressure outputs plug)",
  },
  "verify.mms": {
    targets: ["mms"],
    engineTargets: { "symbolic-source": "sxe-02", engine: "sxe-02" },
    inputs: [str("problem", { required: true }), str("solution"), arr("meshes")],
    outputs: [arr("errors"), arr("observedOrders")],
  },
  "uq.propagate": {
    targets: ["propagate"],
    engineTargets: { engine: "sxe-22" },
    inputs: [str("model", { required: true }), arr("variables", { required: true }), arr("coefficients"),
      num("intercept"), str("method"), num("samples"), num("seed")],
    outputs: [num("mean"), num("variance"), num("std"), arr("sobolIndices")],
  },
  "surrogate.build": {
    targets: ["build-predict", "pod"],
    engineTargets: { engine: "sxe-01" },
    inputs: [obj("trainingData"), arr("queries"), str("method"), num("degree"), obj("validationData"),
      num("tolerance"), arr("snapshots"), arr("queryParameters"), num("modes")],
    outputs: [arr("predictions"), arr("errorBars"), arr("energyFractions")],
  },
  "cosim.fmi": {
    targets: ["cosim"],
    engineTargets: { fmu: "sxe-15" },
    inputs: [q("m1", "mass", "kg", { required: true }), q("m2", "mass", "kg", { required: true }),
      num("k1", { note: "stiffness N/m" }), num("kc", { note: "coupling stiffness N/m" }),
      num("cc"), num("c1"), num("c2"), obj("initial"), q("tEnd", "time", "s", { required: true }),
      q("stepSize", "time", "s", { required: true }), str("method"), obj("adaptive"), obj("iterate")],
    outputs: [arr("trajectory"), num("deviation")],
  },
  "multiphysics.couple": {
    targets: ["cht", "thermo-elastic"],
    engineTargets: { precice: "sxe-11", engine: "sxe-11" },
    inputs: [obj("domainA"), obj("domainB"), num("dt"), num("tEnd"), num("initialTemp"), num("maxIterations"),
      num("relaxation"), num("tolerance"), obj("bar"), arr("temperatureValues"), obj("temperatureProfile"), str("constraint")],
    outputs: [arr("fieldA"), arr("fieldB"), obj("interface"), q("stress", "pressure", "Pa"), q("freeExpansion", "length", "m")],
  },
  "design.optimize-loop": {
    targets: ["optimize", "pareto"],
    engineTargets: { engine: "sxe-21" },
    inputs: [str("model", { required: true }), arr("start"), arr("bounds"), str("method"),
      num("maxEvaluations"), num("tolerance"), arr("matrix"), arr("vector"), arr("terms"),
      arr("batteryRange"), num("weights")],
    outputs: [arr("x"), num("objective"), arr("paretoFront")],
  },
});

const EMPTY_GRAPH = Object.freeze({
  nodes: new Map(), requirements: [], loadCases: [],
  nodesOfKind: () => [], edges: () => [], children: () => [], loadsOn: () => [], node: () => null, get: () => undefined,
});

/** Direct solvers present in the registry, verified targets-empty. */
export function directSolverIds() {
  return Object.keys(DIRECT_SCHEMAS).filter((id) => {
    const s = getSolver(id);
    if (!s) return false;
    try { return Array.isArray(s.targets(EMPTY_GRAPH)) && s.targets(EMPTY_GRAPH).length === 0; }
    catch { return false; }
  });
}

/** One solver's schema merged with its registry descriptor. */
export function directSchema(id) {
  const schema = DIRECT_SCHEMAS[id];
  const s = getSolver(id);
  if (!schema || !s) return null;
  const tiered = listTieredSolvers().find((t) => t.id === id);
  return {
    id, domain: s.domain, fidelity: `L${s.fidelity}`, method: s.method,
    reference: s.reference || null, screening: s.screening ?? null,
    unitsDeclared: s.units || null,
    targets: schema.targets,
    engineTargets: schema.engineTargets || {},
    inputs: schema.inputs, outputs: schema.outputs,
    chain: schema.chain || null,
    engineDependent: tiered?.engineDependent ?? false,
    tiers: tiered?.tiers ?? [],
    route: "conkay_design.solve.direct { solver, target, inputs, tier? }",
  };
}

export function directCatalogue() {
  const ids = directSolverIds();
  return {
    total: ids.length,
    unreachable: Object.keys(DIRECT_SCHEMAS).filter((id) => !ids.includes(id)),
    solvers: ids.map((id) => directSchema(id)),
    note: "Every direct-call solver is reachable via conkay_design.solve.direct with the typed ports above. "
      + "Dimension-typed ones also join compose chains as checks (see chain field); dimensionless/expression/array "
      + "solvers do not plug into chains because their outputs carry no dimension to type-check — named exception, "
      + "not a gap. Engine targets refuse by name (NOT_COMPUTED requires_engine_tier:*) until that engine is provisioned and wired.",
  };
}

const typeOk = (port, v) => {
  switch (port.type) {
    case "number": return Number.isFinite(v);
    case "string": return typeof v === "string" && v.trim().length > 0;
    case "array": return Array.isArray(v);
    case "object": return v != null && typeof v === "object" && !Array.isArray(v);
    case "boolean": return typeof v === "boolean";
    default: return v != null;
  }
};

/**
 * Validate + convert direct inputs against the port schema.
 * Returns { ok, errors, questions, inputs (SI-converted), plugs }.
 */
export function validateDirectInputs(id, inputs = {}) {
  const schema = DIRECT_SCHEMAS[id];
  const errors = [], questions = [], out = {}, plugs = [];
  if (!schema) return { ok: false, errors: [`unknown direct solver "${id}"`], questions, inputs: out, plugs };
  if (inputs == null || typeof inputs !== "object" || Array.isArray(inputs)) {
    return { ok: false, errors: ["inputs must be an object keyed by port name"], questions, inputs: out, plugs };
  }
  const ports = new Map(schema.inputs.map((p) => [p.name, p]));
  for (const name of Object.keys(inputs)) {
    if (!ports.has(name)) errors.push(`solver ${id} has no input port "${name}" (ports: ${schema.inputs.map((p) => p.name).join(", ")}) — refused, not ignored`);
  }
  for (const p of schema.inputs) {
    const v = inputs[p.name];
    if (v == null) {
      if (p.required) questions.push({ solver: id, port: p.name, ask: `What is ${p.name} for ${id}? (${p.type}${p.dim ? `, ${p.dim} in ${p.unit}` : ""}${p.note ? `; ${p.note}` : ""})` });
      continue;
    }
    if (p.type === "quantity") {
      // Bare number = SI, as the descriptors declare; a quantity
      // string / {value, unit} converts; wrong dimension refused.
      if (typeof v === "number" && !Number.isFinite(v)) { errors.push(`${id}.${p.name}: not a finite number`); continue; }
      const r = parseAmount(v, { expectDim: p.dim === "inverse_temperature" ? undefined : p.dim });
      if (!r.ok) { errors.push(`${id}.${p.name}: ${r.error} (port expects ${p.dim} in ${p.unit})`); continue; }
      if (p.dim === "inverse_temperature" && typeof v !== "number" && r.dim !== "[0,0,0,0,-1,0,0]") {
        errors.push(`${id}.${p.name}: expected inverse temperature (1/K), got ${r.dim}`); continue;
      }
      out[p.name] = r.si;
      plugs.push({ port: p.name, si: r.si, unit: p.unit, dim: p.dim,
        from: typeof v === "number" ? "stated (bare SI, per descriptor)" : `stated ${typeof v === "object" ? `${v.value} ${v.unit}` : v} → SI` });
    } else if (!typeOk(p, v)) {
      errors.push(`${id}.${p.name}: expected ${p.type}${p.note ? ` (${p.note})` : ""}, got ${Array.isArray(v) ? "array" : typeof v}`);
    } else {
      out[p.name] = v;
      plugs.push({ port: p.name, type: p.type, from: "stated" });
    }
  }
  return { ok: errors.length === 0, errors, questions, inputs: out, plugs };
}

/**
 * Run one direct solver. Same gates as compose/solve: validation
 * first (unknown refused, missing = questions), then solver.select
 * (tier + engine availability + input-integrity envelope).
 * Returns { ok:true, result: envelope, plugs } — a NOT_COMPUTED
 * envelope is ok:true, labelled — or { ok:false, error, ... } for
 * validation failures that never ran.
 */
export async function solveDirect({ solver, target, inputs = {}, tier } = {}) {
  const id = String(solver || "");
  const schema = DIRECT_SCHEMAS[id];
  if (!schema || !getSolver(id)) {
    const known = directSolverIds();
    return { ok: false, error: "solver_unknown", message: `"${id}" is not a direct-call solver. Direct solvers (${known.length}): ${known.join(", ")}. Graph solvers run via openDesign; chainable checks via compose.` };
  }
  if (!directSolverIds().includes(id)) {
    return { ok: false, error: "solver_not_direct", message: `${id} is registered but its targets() is not empty — it is a graph solver, not direct-call; refusing to route it here.` };
  }
  const tgt = target == null || target === "" ? (schema.targets.length === 1 ? schema.targets[0] : null) : String(target);
  if (!tgt) return { ok: false, error: "target_required", message: `${id} needs a target: ${schema.targets.join(", ")}${schema.engineTargets ? ` (engine targets, refused by name: ${Object.keys(schema.engineTargets).join(", ")})` : ""}` };
  if (!schema.targets.includes(tgt) && !(schema.engineTargets && tgt in schema.engineTargets)) {
    return { ok: false, error: "target_unknown", message: `${id} has no target "${tgt}" (targets: ${schema.targets.join(", ")}${schema.engineTargets ? `; engine targets: ${Object.keys(schema.engineTargets).join(", ")}` : ""})` };
  }
  const v = validateDirectInputs(id, inputs);
  if (!v.ok) return { ok: false, error: "inputs_invalid", errors: v.errors, questions: v.questions };
  if (v.questions.length) {
    return { ok: false, error: "missing_inputs", questions: v.questions,
      message: `Missing inputs — ask, don't assume: ${v.questions.map((qq) => qq.ask).join(" ")}` };
  }
  const wantedTier = tier == null ? getSolver(id).fidelity : tier;
  if (![0, 1, 2, 3, 4].includes(wantedTier)) return { ok: false, error: "tier_invalid", message: "tier must be 0-4" };
  const supplied = {};
  for (const plug of v.plugs) if (plug.si != null) supplied[plug.port] = plug.si;
  let envelope;
  try {
    envelope = await runSelected(id, { inputs: v.inputs }, tgt, { tier: wantedTier, supplied });
  } catch (e) {
    return { ok: true, plugs: v.plugs, result: {
      runId: `${id}@${tgt}`, status: "NOT_COMPUTED", reason: `solver_error:${e.message}`,
      solver: { id, fidelity: `L${wantedTier}` }, target: tgt, inputs: v.inputs, outputs: {}, margins: [], warnings: [], assumptions: [],
    } };
  }
  return { ok: true, plugs: v.plugs, result: envelope };
}

// ── chain checks for the dimension-typed direct solvers ─────────────

const PROPS_MATERIAL_ALIAS = { "aluminum-6061-t6": "al-6061-t6", "titanium-ti6al4v": "ti-6al-4v", "steel-a36": "steel-a36" };

function runDirect(id, inputs, target) {
  const s = getSolver(id);
  if (!s) return { notComputed: `solver_unknown:${id} (not registered in this process)` };
  try {
    const raw = s.run({ inputs }, target);
    return raw?.notComputed ? { notComputed: raw.notComputed } : raw;
  } catch (e) { return { notComputed: `solver_error:${e.message}` }; }
}

/**
 * Chainable checks wrapping dimension-typed direct solvers. Ports are
 * the same typed quantities as every other check, so plugs into and
 * out of them are dimension-checked by validateChain.
 */
export function directChecks() {
  const checks = {};
  for (const [property, outPort] of Object.entries(PROPS_PROPERTIES)) {
    checks[`props.material.${property}`] = {
      title: `Material property ${property} vs temperature (sourced table)`,
      solver: "props.material",
      reference: "props.material sourced tables (MIL-HDBK-5J / ASTM A36 / EN 1993-1-2); no extrapolation",
      inputs: [{ name: "temperature", type: "quantity", dim: "temperature", unit: "K", required: false }],
      outputs: [{ ...outPort, name: "value", type: "quantity" }],
      // The step's material names the table; library ids map to props ids.
      run(v, step) {
        const material = PROPS_MATERIAL_ALIAS[step?.material] || step?.material;
        if (!material) return { notComputed: "props.material check needs step.material (steel-a36, aluminum-6061-t6 or titanium-ti6al4v)" };
        const raw = runDirect("props.material", { material, ...(v.temperature != null ? { temperature: v.temperature } : {}) }, property);
        if (raw.notComputed) return raw;
        const value = raw.outputs?.[property]?.value;
        if (!Number.isFinite(value)) return { notComputed: `props.material returned no ${property} value` };
        return { outputs: { value }, notes: [...(raw.assumptions || []), `provenance: ${raw.outputs.provenance}`] };
      },
    };
  }
  checks["structural.von-mises"] = {
    title: "Von Mises stress from a stress tensor",
    solver: "math.tensor-continuum",
    reference: "math.tensor-continuum von-mises (verified against 3*J2); tensor entries in Pa",
    inputs: [{ name: "stress", type: "array", dim: "stress-tensor", unit: "Pa", required: true, note: "3x3 symmetric stress tensor, Pa" },
      { name: "yield", type: "quantity", dim: "pressure", unit: "MPa", required: false, defaultFrom: "material" }],
    outputs: [{ name: "vonMises", type: "quantity", dim: "pressure", unit: "MPa" },
      { name: "hydrostatic", type: "quantity", dim: "pressure", unit: "MPa" },
      { name: "maxShear", type: "quantity", dim: "pressure", unit: "MPa" }],
    run(v) {
      const raw = runDirect("math.tensor-continuum", { stress: v.stress }, "von-mises");
      if (raw.notComputed) return raw;
      const { vonMises, hydrostatic, maxShear } = raw.outputs;
      return { outputs: { vonMises, hydrostatic, maxShear },
        ...(v.yield != null ? { margins: [{ check: "von Mises ≤ yield", demand: vonMises, capacity: v.yield, unit: "Pa" }] } : {}) };
    },
  };
  checks["verify.mesh-convergence"] = {
    title: "Mesh convergence (GCI)",
    solver: "verify.mesh-convergence",
    reference: "Richardson/GCI (Roache; Celik et al. 2008); extrapolated value stays out of the chain — its dimension is the caller's",
    inputs: [{ name: "solutions", type: "array", dim: "solution-triple", unit: "caller-unit", required: true, note: "[fine, medium, coarse] in the quantity's own unit" },
      { name: "refinementRatio", type: "quantity", dim: "ratio", unit: "1", required: true },
      { name: "tolerance", type: "quantity", dim: "ratio", unit: "1", required: false }],
    outputs: [{ name: "gciFine", type: "quantity", dim: "ratio", unit: "1" },
      { name: "gciCoarse", type: "quantity", dim: "ratio", unit: "1" },
      { name: "observedOrder", type: "quantity", dim: "ratio", unit: "1" }],
    run(v) {
      const raw = runDirect("verify.mesh-convergence",
        { solutions: v.solutions, refinementRatio: v.refinementRatio, ...(v.tolerance != null ? { tolerance: v.tolerance } : {}) }, "gci");
      if (raw.notComputed) return raw;
      const outputs = {};
      for (const k of ["gciFine", "gciCoarse", "observedOrder"]) if (Number.isFinite(raw.outputs[k])) outputs[k] = raw.outputs[k];
      return { outputs,
        ...(v.tolerance != null ? { margins: [{ check: "GCI fine ≤ tolerance", demand: raw.outputs.gciFine, capacity: v.tolerance, unit: "1" }] } : {}),
        notes: raw.assumptions || [] };
    },
  };
  return checks;
}

/** Registry solvers that are neither direct nor graph-reachable here. */
export function unreachableDirect() {
  const ids = new Set(directSolverIds());
  return Object.keys(DIRECT_SCHEMAS).filter((id) => !ids.has(id));
}

export { listSolvers };
