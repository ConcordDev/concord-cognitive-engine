// server/lib/autonomy/lens-uses.js
//
// What a citizen may do in an app by itself. This list is the permission: an
// action that is not here is refused, whatever its name. Everything here
// works out an answer from the inputs it is given and saves nothing, touches
// no money, sends nothing and calls no outside service. Read the handler
// before adding one.
//
// Ranges stay where the calculation holds, and `assumes` states its model.

const num = (min, max, unit, label) => ({ min, max, unit, label });
const pick = (values, unit, label) => ({ values, unit, label });
const out = (key, unit, label) => ({ key, unit, label });

export const LENS_USES = Object.freeze({
  "astronomy.orbitalMechanics": {
    app: "Astronomy", question: "How long is the year of a planet circling a star like the Sun?",
    assumes: "One planet, a star of one solar mass, no other bodies.",
    inputs: { semiMajorAxis: num(0.05, 50, "AU", "average distance"), eccentricity: num(0, 0.95, "", "eccentricity") },
    data: (v) => ({ ...v, centralMass: 1, name: "example planet" }),
    outputs: [out("periodYears", "years", "year length"), out("perihelionAU", "AU", "closest approach"), out("aphelionAU", "AU", "farthest point")],
  },
  "physics.projectile": {
    app: "Physics", question: "How far does something thrown go?",
    assumes: "Level ground and no air resistance.",
    inputs: { v0: num(1, 500, "m/s", "launch speed"), angleDeg: num(1, 89, "°", "launch angle"), g: pick([9.81, 3.71, 1.62], "m/s²", "gravity") },
    data: (v) => ({ ...v, h0: 0 }),
    outputs: [out("range_m", "m", "distance"), out("maxHeight_m", "m", "highest point"), out("timeOfFlight_s", "s", "time in the air")],
  },
  "physics.pendulum-period": {
    app: "Physics", question: "How long does one swing of a pendulum take?",
    assumes: "A light rod, no friction, and the first correction for a wide swing.",
    inputs: { length: num(0.05, 100, "m", "length"), amplitudeDeg: num(1, 45, "°", "swing to each side"), gravity: pick([9.81, 3.71, 1.62], "m/s²", "gravity") },
    data: (v) => v,
    outputs: [out("correctedPeriod_s", "s", "one full swing"), out("smallAnglePeriod_s", "s", "the same for a tiny swing")],
  },
  "chem.solutionChemistry": {
    app: "Chemistry", question: "How acidic is a weak acid in water?",
    assumes: "One acid that gives up one proton, dilute, at 25 °C.",
    inputs: { concentration: num(0.001, 1, "mol/L", "concentration"), pKa: num(2, 7, "", "pKa") },
    data: (v) => ({ operation: "pH", solution: { type: "weak-acid", ...v } }),
    outputs: [out("pH", "", "pH")],
  },
  "electrical.voltageDropCalc": {
    app: "Electrical", question: "How much voltage is lost along a copper wire?",
    assumes: "Single-phase, copper, resistance only. A worked example, not a wiring design.",
    inputs: { amps: num(1, 50, "A", "current"), distanceFeet: num(5, 500, "ft", "one-way length"), wireGauge: pick([14, 12, 10, 8, 6, 4, 2], "AWG", "wire size"), voltage: pick([120, 240], "V", "supply") },
    data: (v) => v,
    outputs: [out("dropPercentValue", "%", "voltage lost")],
  },
  "engineering.stressAnalysis": {
    app: "Engineering", question: "How close is a steel bar to yielding when it is pulled?",
    assumes: "A straight A36 steel bar, 250 MPa yield, pulled along its length. A worked example, not a design check.",
    inputs: { forceNewtons: num(100, 500000, "N", "pull"), crossSectionMm2: num(10, 5000, "mm²", "cross-section") },
    data: (v) => ({ ...v, yieldStrengthMPa: 250 }),
    outputs: [out("safetyFactor", "times", "strength over stress")],
  },
  "cooking.nutritionEstimate": {
    app: "Cooking", question: "How much energy is in a batch of dough?",
    assumes: "Average values for raw ingredients.",
    inputs: { flour: num(50, 1000, "g", "flour"), sugar: num(0, 500, "g", "sugar"), butter: num(0, 500, "g", "butter"), egg: num(0, 300, "g", "egg"), servings: num(1, 40, "", "servings") },
    data: ({ servings, ...grams }) => ({ servings, ingredients: Object.entries(grams).map(([name, g]) => ({ name, grams: g })) }),
    outputs: [out("totalCalories", "kcal", "whole batch"), out("perServing", "kcal", "each serving")],
  },
});

export const isAllowedLensUse = (domain, action) => Object.hasOwn(LENS_USES, `${domain}.${action}`);

/** A proposal turned into a use that can run, or the reasons it can't. */
export function readLensUse(p) {
  if (typeof p?.use !== "string" || !Object.hasOwn(LENS_USES, p.use)) return { ok: false, errors: ["use: one from the list"] };
  const use = LENS_USES[p.use], inputs = {}, errors = [];
  for (const [k, s] of Object.entries(use.inputs)) {
    const v = p.inputs?.[k];
    if (s.values ? s.values.includes(v) : typeof v === "number" && v >= s.min && v <= s.max) inputs[k] = v;
    else errors.push(`inputs.${k}: ${s.values ? `one of ${s.values.join(", ")}` : `a number from ${s.min} to ${s.max}`}`);
  }
  if (errors.length) return { ok: false, errors };
  const [domain, action] = p.use.split(".");
  return { ok: true, key: p.use, domain, action, inputs, data: use.data(inputs) };
}

/** The numbers the app answered with, or null if any is missing. */
export function readLensAnswer(key, result) {
  const values = LENS_USES[key].outputs.map((o) => ({ ...o, value: result?.[o.key] }));
  return values.every((v) => typeof v.value === "number" && Number.isFinite(v.value)) ? values : null;
}

export const listed = (items) => items.map(({ label, value, unit }) => `${label} ${value}${unit ? ` ${unit}` : ""}`).join(", ");
export const describeInputs = (key, inputs) => listed(Object.entries(LENS_USES[key].inputs).map(([k, s]) => ({ label: s.label, unit: s.unit, value: inputs[k] })));
