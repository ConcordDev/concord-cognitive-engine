// server/lib/conkay/research/experiments.js
//
// Questions a science engine can really answer, for hypotheses Concord makes
// by itself (emergent/solver-research-cycle.js). Each one names the engine
// operation, the inputs that may vary and the range where the model holds, and
// what the numbers that come back mean. An operation belongs here only if it
// computes away from its own reference case: several engines report "not
// converged" for any input but the one they are checked against.

const num = (min, max, unit, label) => ({ min, max, unit, label });
const out = (path, unit, label) => ({ path, unit, label });

export const EXPERIMENTS = Object.freeze({
  "battery-runtime": {
    engine: "pybamm", op: "pack-cell", tag: "energy",
    setup: "an LG M50 lithium-ion cell discharged at constant power from full to 2.5 V in still air",
    inputs: { powerW: num(2, 25, "W", "power drawn"), ambientC: num(0, 45, "°C", "surrounding temperature") },
    outputs: { runtime: out("runtimeS", "s", "running time"), delivered: out("capacityAh", "Ah", "charge delivered"), peakTemperature: out("maxTemperatureK", "K", "highest cell temperature") },
    request: (v) => ({ parameters: "Chen2020", powerW: v.powerW, ambientK: v.ambientC + 273.15, heatTransfer: 10, cutoffV: 2.5, thermal: true }),
  },
  "water-chemistry": {
    engine: "phreeqc", op: "water", tag: "chemistry",
    setup: "water with dissolved calcium chloride and sodium bicarbonate, sealed from the air",
    inputs: { calciumChlorideMmol: num(0.1, 20, "mmol/kg", "calcium chloride"), bicarbonateMmol: num(0.1, 20, "mmol/kg", "sodium bicarbonate"), temperatureC: num(5, 80, "°C", "temperature") },
    outputs: { pH: out("ph", "pH", "pH"), conductivity: out("conductivityUScm", "µS/cm", "conductivity"), limescale: out("saturation.Calcite", "", "calcite saturation index") },
    request: (v) => ({ totals: { Ca: v.calciumChlorideMmol / 1000, Cl: (2 * v.calciumChlorideMmol) / 1000, Na: v.bicarbonateMmol / 1000, "C(4)": v.bicarbonateMmol / 1000 }, tempC: v.temperatureC, openToAir: false }),
  },
  "flame-temperature": {
    engine: "cantera", op: "equilibrium", tag: "chemistry",
    setup: "methane burned in air at constant pressure with no heat lost",
    inputs: { equivalenceRatio: num(0.5, 1.6, "", "fuel-to-air equivalence ratio"), startK: num(280, 700, "K", "starting temperature"), pressureBar: num(1, 30, "bar", "pressure") },
    outputs: { flameTemperature: out("T_ad", "K", "flame temperature") },
    request: (v) => ({ mechanism: "gri30.yaml", fuel: "CH4", phi: v.equivalenceRatio, T0: v.startK, P0: v.pressureBar * 1e5 }),
  },
  "ignition-delay": {
    engine: "cantera", op: "ignition", tag: "chemistry",
    setup: "a hot methane and air mixture held at constant pressure until it ignites",
    inputs: { equivalenceRatio: num(0.5, 1.6, "", "fuel-to-air equivalence ratio"), startK: num(1100, 1800, "K", "starting temperature"), pressureBar: num(1, 30, "bar", "pressure") },
    outputs: { ignitionDelay: out("ignitionDelay", "s", "time to ignition") },
    request: (v) => ({ mechanism: "gri30.yaml", fuel: "CH4", phi: v.equivalenceRatio, T0: v.startK, P0: v.pressureBar * 1e5, tEnd: 2 }),
  },
  "hydrogen-flame-speed": {
    engine: "cantera", op: "flame-speed", tag: "chemistry",
    setup: "a flat hydrogen and air flame",
    inputs: { equivalenceRatio: num(0.6, 2, "", "fuel-to-air equivalence ratio"), startK: num(290, 450, "K", "starting temperature"), pressureBar: num(1, 5, "bar", "pressure") },
    outputs: { flameSpeed: out("S_L", "m/s", "flame speed") },
    request: (v) => ({ mechanism: "h2o2.yaml", fuel: "H2", phi: v.equivalenceRatio, T0: v.startK, P0: v.pressureBar * 1e5 }),
  },
  "sunlight-and-climate": {
    engine: "climlab", op: "ebm", tag: "climate",
    setup: "a one-dimensional energy balance model of Earth, run until it settles",
    inputs: { sunlight: num(0.95, 1.05, "", "sunlight as a share of today's") },
    outputs: { surfaceTemperature: out("globalMeanTsK", "K", "global mean surface temperature") },
    request: (v) => ({ solarFactor: v.sunlight }),
  },
  "thin-film": {
    engine: "tmm", op: "reflectance", tag: "physics",
    setup: "a silica film on glass, lit straight on",
    inputs: { wavelengthNm: num(300, 1200, "nm", "wavelength"), filmNm: num(10, 500, "nm", "film thickness") },
    outputs: { reflectance: out("reflectance", "", "share of light reflected") },
    request: (v) => ({ wavelengthNm: v.wavelengthNm, filmNm: v.filmNm }),
  },
  "grid-losses": {
    engine: "pandapower", op: "load-flow", tag: "energy",
    setup: "the IEEE 14-bus test grid with every load scaled together",
    inputs: { load: num(0.3, 2, "", "load as a share of the standard case") },
    outputs: { losses: out("totalLossMW", "MW", "power lost in lines and transformers"), lowestVoltage: out("minVmPu", "per unit", "lowest bus voltage") },
    request: (v) => ({ scaleLoad: v.load }),
  },
});

const own = (o, k) => typeof k === "string" && Object.hasOwn(o, k);
const finite = (n) => typeof n === "number" && Number.isFinite(n);

function checkInputs(exp, values, what, errors) {
  if (!values || typeof values !== "object" || Array.isArray(values)) { errors.push(`${what}: give every input a number`); return null; }
  const clean = {};
  for (const [k, spec] of Object.entries(exp.inputs)) {
    if (!finite(values[k]) || values[k] < spec.min || values[k] > spec.max) errors.push(`${what}.${k}: a number from ${spec.min} to ${spec.max}${spec.unit ? ` ${spec.unit}` : ""}`);
    else clean[k] = values[k];
  }
  return clean;
}

/**
 * A proposal turned into something a solver can prove wrong, or the reasons it
 * is not. With `comparedTo` the prediction is about the result divided by the
 * result there.
 */
export function readHypothesis(p) {
  const errors = [];
  if (!p || !own(EXPERIMENTS, p.experiment)) return { ok: false, errors: ["experiment: one from the list"] };
  const exp = EXPERIMENTS[p.experiment];
  const inputs = checkInputs(exp, p.inputs, "inputs", errors);
  const comparedTo = p.comparedTo == null ? null : checkInputs(exp, p.comparedTo, "comparedTo", errors);
  const c = p.prediction || {};
  if (!own(exp.outputs, c.output)) errors.push(`prediction.output: one of ${Object.keys(exp.outputs).join(", ")}`);
  if (!["above", "below", "between"].includes(c.is)) errors.push("prediction.is: above, below or between");
  if (!finite(c.value) || c.value === 0) errors.push("prediction.value: a number that is not zero");
  if (c.is === "between" && !(finite(c.high) && c.high > c.value)) errors.push("prediction.high: a number larger than value");
  if (comparedTo && !errors.length && Object.keys(inputs).every((k) => inputs[k] === comparedTo[k])) errors.push("comparedTo: must differ from inputs");
  if (comparedTo && !(c.value > 0)) errors.push("prediction.value: a ratio above zero");
  if (errors.length) return { ok: false, errors };
  return { ok: true, hypothesis: { experiment: p.experiment, inputs, comparedTo, prediction: { output: c.output, is: c.is, value: c.value, ...(c.is === "between" ? { high: c.high } : {}) } } };
}

const withUnit = (n, unit) => `${n}${unit ? ` ${unit}` : ""}`;
const conditions = (exp, values) => Object.entries(exp.inputs).map(([k, s]) => `${s.label} ${withUnit(values[k], s.unit)}`).join(", ");

/** The hypothesis in words, written from its own fields so it cannot say more than was tested. */
export function sentence(h) {
  const exp = EXPERIMENTS[h.experiment], o = exp.outputs[h.prediction.output], p = h.prediction;
  const unit = h.comparedTo ? "" : o.unit;
  const amount = p.is === "between" ? `between ${p.value} and ${withUnit(p.high, unit)}` : `${p.is} ${withUnit(p.value, unit)}`;
  return h.comparedTo
    ? `For ${exp.setup}, the ${o.label} at ${conditions(exp, h.inputs)} is ${amount} times that at ${conditions(exp, h.comparedTo)}.`
    : `For ${exp.setup}, the ${o.label} at ${conditions(exp, h.inputs)} is ${amount}.`;
}

export function readOutput(h, outputs) {
  const v = EXPERIMENTS[h.experiment].outputs[h.prediction.output].path.split(".").reduce((o, k) => o?.[k], outputs);
  return finite(v) ? v : null;
}

/** Does the solver's number agree? Plain comparison, no model. Null when the numbers can't be compared. */
export function judge(h, value, baseline = null) {
  if (!finite(value) || (h.comparedTo && !(finite(baseline) && baseline > 0))) return null;
  const measured = h.comparedTo ? value / baseline : value, p = h.prediction;
  const holds = p.is === "above" ? measured > p.value : p.is === "below" ? measured < p.value : measured >= p.value && measured <= p.high;
  return { measured, verdict: holds ? "supported" : "refuted" };
}
