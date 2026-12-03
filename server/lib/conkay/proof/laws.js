// server/lib/conkay/proof/laws.js
//
// The law library v1 (CK-SR-03; Sentinel plan SS2.4): the physical
// laws a proof may cite, each with its statement, its citation, and
// the evaluator for its bound expression. Evaluators are written
// against proof/interval.js, so the verifier (CK-SR-02) can run
// them at a point (the monotone corner) or over a whole box
// (interval argument) unchanged.
//
// Two kinds of ceiling appear, and the library keeps them distinct:
//   - LAWS OF PHYSICS (energy balance, Carnot, square-cube,
//     specific strength): the bound holds for any design, ever.
//   - LIBRARY CEILINGS (battery specific energy, actuator torque
//     density, tyre rating): the bound holds over what the library
//     actually holds -- the ceiling enters each proof as a SOURCED
//     constant (the best cell / actuator / tyre, with its own
//     source), so a better component honestly re-opens the design
//     instead of being ruled out by a frozen number here.

import { add, sub, mul, div, cbrt } from "./interval.js";

export const LAWS_VERSION = "1.0.0";

export const LAWS = {
  "energy.topSpeed": {
    statement: "At top speed the available power equals the aerodynamic drag power: P = (1/2) rho CdA v^3 (rolling resistance neglected, which only makes the bound more optimistic), so v <= (2P / (rho CdA))^(1/3).",
    source: "First law / energy balance; the drag-power form is standard vehicle dynamics (e.g. Gillespie, Fundamentals of Vehicle Dynamics).",
    bound: { expression: "energy.topSpeed", unit: "m/s", env: ["powerW", "rhoKgM3", "cdA"] },
    evaluate: (env) => cbrt(div(mul(2, env.powerW), mul(env.rhoKgM3, env.cdA))),
  },
  "battery.range": {
    statement: "Range cannot exceed stored energy over consumption: range <= (battery mass x specific energy) / consumption per km. The specific-energy ceiling is the best SOURCED cell in the class, supplied per proof as a constant.",
    source: "Energy balance (Sentinel plan SS2.4); the ceiling is empirical -- the best sourced cell in the class, cited in the proof itself.",
    bound: { expression: "battery.range", unit: "km", env: ["massKg", "specEnergyWhKg", "consumptionWhKm"] },
    evaluate: (env) => div(mul(env.massKg, env.specEnergyWhKg), env.consumptionWhKm),
  },
  "specificStrength.breakingLength": {
    statement: "A uniform member hanging under its own weight breaks when its length reaches L = sigma_y / (rho g): no geometry escapes the material's specific strength.",
    source: "M. F. Ashby, Materials Selection in Mechanical Design (the breaking-length form of specific strength sigma/rho).",
    bound: { expression: "specificStrength.breakingLength", unit: "m", env: ["sigmaYPa", "rhoKgM3", "g"] },
    evaluate: (env) => div(env.sigmaYPa, mul(env.rhoKgM3, env.g)),
  },
  "actuator.torque": {
    statement: "An actuator's torque cannot exceed its mass times the torque-density ceiling of the actuator library: T <= m x ceiling. The ceiling is the best SOURCED actuator in the library, supplied per proof as a constant.",
    source: "Sentinel plan SS2.4 (torque-density ceiling over the actuator library); the ceiling is empirical and cited in the proof itself.",
    bound: { expression: "actuator.torque", unit: "Nm", env: ["massKg", "torqueDensityNmKg"] },
    evaluate: (env) => mul(env.massKg, env.torqueDensityNmKg),
  },
  "squareCube.maxScale": {
    statement: "Under geometrically similar scaling by s, areas grow as s^2 and volumes (hence weights) as s^3, so self-weight stress grows in direct proportion to s: the largest feasible scale is s <= sigma_allow / sigma_at_scale_1.",
    source: "Galileo Galilei, Discorsi e Dimostrazioni Matematiche (1638) -- the original square-cube statement.",
    bound: { expression: "squareCube.maxScale", unit: "1", env: ["sigmaAllowPa", "sigmaBasePa"] },
    evaluate: (env) => div(env.sigmaAllowPa, env.sigmaBasePa),
  },
  "carnot.efficiency": {
    statement: "No heat engine operating between Th and Tc can exceed the Carnot efficiency eta = 1 - Tc/Th.",
    source: "S. Carnot, Reflections on the Motive Power of Fire (1824); standard thermodynamics texts (e.g. Cengel & Boles).",
    bound: { expression: "carnot.efficiency", unit: "1", env: ["tColdK", "tHotK"] },
    evaluate: (env) => sub(1, div(env.tColdK, env.tHotK)),
  },
  "tyre.maxSpeed": {
    statement: "A vehicle cannot run faster than the speed rating of the best tyre the library holds: v <= rating. The rating enters each proof as a SOURCED constant from the tyre's own datasheet (tier-A for that exact tyre).",
    source: "Tyre sidewall speed-rating standard (ETRTO / Tire and Rim Association rating table); the exact rating is cited per tyre in the proof itself. This is the SS2.4 note's case: the existing build-infeasible tyre path becomes a proof of this law.",
    bound: { expression: "tyre.maxSpeed", unit: "km/h", env: ["tyreRatingKmh"] },
    evaluate: (env) => env.tyreRatingKmh,
  },
};

/** expression id -> evaluator, for createProofVerifier (CK-SR-02). */
export const LAW_EVALUATORS = Object.freeze(Object.fromEntries(
  Object.values(LAWS).map((law) => [law.bound.expression, law.evaluate]),
));

export const lawById = (id) => LAWS[id] || null;
