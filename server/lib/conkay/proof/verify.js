// server/lib/conkay/proof/verify.js
//
// The proof verifier (CK-SR-02; Sentinel plan SS2.4). A proof is the
// ONLY thing that may carry a "physically-infeasible" verdict
// (CK-SR-01's gate calls this verifier through its seam). The
// verifier trusts nothing the proof merely declares:
//
//   1. SCHEMA -- the SS2.4 shape: a cited law, a requirement, free
//      variables with domains, constants, a bound with its declared
//      optimistic-corner evaluation, a negative claimed margin, an
//      argument ("monotone" | "interval"), and requirement options
//      none of which is applied (a proof that quietly changed the
//      requirement is not a proof).
//   2. CONSTANTS -- every constant carries a consuming status
//      (SOURCED, COMPUTED or DEFAULT-cited; an UNKNOWN constant
//      rejects the proof). An ASSUMED-bounded constant enters at
//      its FAVOURABLE end: both ends are evaluated and the more
//      optimistic bound is taken, so the assumption can never be
//      what makes the design infeasible.
//   3. RE-EVALUATION -- the bound expression is re-evaluated by the
//      law's evaluator (injected; CK-SR-03's library supplies them):
//      for "monotone", at the corner the declared monotonicity
//      implies; for "interval", over the whole free-variable box
//      with interval arithmetic. The recomputed optimistic value
//      must MATCH the declared one (a wrong corner rejects), and
//      the recomputed margin (optimistic bound - requirement) must
//      be negative (a positive margin means the design CAN meet
//      the requirement, and the infeasibility claim is false).
//
// Margin convention: the bound computes the best achievable value
// of the constrained quantity in the requirement's unit, and
// feasibility needs bound >= requirement; margin = bound -
// requirement, so margin < 0 is exactly "even the best case falls
// short".

import { iv, isInterval } from "./interval.js";

export const PROOF_VERSION = "1.0.0";
const CONSUMING = new Set(["sourced", "computed", "default-cited"]);
const TOL = 1e-9;

const reject = (reason) => ({ ok: false, reason });
const relClose = (a, b) => Math.abs(a - b) <= TOL * Math.max(1, Math.abs(a), Math.abs(b));

function checkSchema(p) {
  if (!p || typeof p !== "object") return "proof is not an object";
  if (!p.law?.id || !p.law?.statement || !p.law?.source) return "the law must carry an id, a statement and a source (evidence ref)";
  if (!p.requirement?.id || !Number.isFinite(p.requirement?.value) || !p.requirement?.unit) return "the requirement must carry an id, a finite value and a unit";
  if (!Array.isArray(p.freeVariables) || !p.freeVariables.length) return "a proof needs at least one free variable";
  for (const v of p.freeVariables) {
    if (!v.id || !v.source) return `free variable ${v.id || "?"} needs an id and a source`;
    if (!Array.isArray(v.domain) && !Array.isArray(v.catalogue)) return `free variable ${v.id} needs a domain [lo, hi] or a catalogue of ids`;
    if (Array.isArray(v.domain) && (!Number.isFinite(v.domain[0]) || !Number.isFinite(v.domain[1]) || v.domain[0] > v.domain[1])) return `free variable ${v.id} has an invalid domain`;
  }
  if (!Array.isArray(p.constants)) return "constants must be a list (possibly empty)";
  if (!p.bound?.expression || !Number.isFinite(p.bound?.evaluatedAtOptimisticCorner) || !p.bound?.unit) return "the bound must carry an expression id, its declared optimistic-corner value and a unit";
  if (p.bound.unit !== p.requirement.unit) return "the bound and the requirement disagree on units";
  if (!Number.isFinite(p.margin) || p.margin >= 0) return "the claimed margin must be a negative number";
  if (p.argument !== "monotone" && p.argument !== "interval") return 'the argument must be "monotone" or "interval"';
  if (p.argument === "monotone" && (!p.bound.monotone || typeof p.bound.monotone !== "object")) return "a monotone argument must declare the bound's monotonicity per free variable";
  for (const o of p.requirementOptions || []) if (o.applied) return "a requirement option is marked applied -- a proof never applies one";
  return null;
}

function checkConstants(p) {
  for (const c of p.constants) {
    const status = String(c.status || "").toLowerCase();
    if (CONSUMING.has(status)) {
      if (!Number.isFinite(c.value)) return `constant ${c.id} is ${status} but carries no value`;
      if (!c.source) return `constant ${c.id} is ${status} but carries no source`;
      continue;
    }
    if (status === "assumed-bounded") {
      const r = c.interval;
      if (!isInterval(r) && !(Array.isArray(r) && r.length === 2)) return `constant ${c.id} is assumed-bounded but carries no interval`;
      if (!c.source) return `constant ${c.id} is assumed-bounded but its ends carry no source`;
      continue;
    }
    return `constant ${c.id} has status "${c.status || "unknown"}" -- only sourced, computed, default-cited or assumed-bounded constants may enter a proof`;
  }
  return null;
}

const constantValue = (c) => {
  const status = String(c.status || "").toLowerCase();
  if (status === "assumed-bounded") {
    const r = c.interval;
    return Array.isArray(r) ? iv(r[0], r[1]) : iv(r.lo, r.hi);
  }
  return c.value;
};

/**
 * Verify a proof. evaluate(expressionId, env) is the law evaluator:
 * env maps free-variable and constant ids to numbers (monotone) or
 * intervals (interval argument), and returns a number or interval.
 * Returns { ok: true, margin, optimisticBound } or { ok: false, reason }.
 */
export function verifyProof(proof, { evaluate } = {}) {
  if (typeof evaluate !== "function") return reject("no law evaluator was supplied -- a proof cannot be verified without one");
  const schemaError = checkSchema(proof);
  if (schemaError) return reject(schemaError);
  const constError = checkConstants(proof);
  if (constError) return reject(constError);

  const evaluateBound = (env) => {
    const out = evaluate(proof.bound.expression, env);
    return isInterval(out) ? out : iv(Number(out), Number(out));
  };

  // ASSUMED-bounded constants: evaluate both ends, keep the bound
  // that is more optimistic (larger), per constant, independently.
  const assumed = proof.constants.filter((c) => String(c.status).toLowerCase() === "assumed-bounded");
  const favourableEnds = (baseEnv) => {
    const env = { ...baseEnv };
    for (const c of assumed) {
      const range = constantValue(c);
      const atLo = evaluateBound({ ...env, [c.id]: range.lo });
      const atHi = evaluateBound({ ...env, [c.id]: range.hi });
      env[c.id] = atHi.hi >= atLo.hi ? range.hi : range.lo;
    }
    return env;
  };

  const pointEnv = (assignments) => {
    const env = { ...assignments };
    for (const c of proof.constants) if (String(c.status).toLowerCase() !== "assumed-bounded") env[c.id] = c.value;
    return env;
  };

  let optimistic;
  try {
    if (proof.argument === "monotone") {
      const corner = {};
      for (const v of proof.freeVariables) {
        if (!Array.isArray(v.domain)) return reject(`free variable ${v.id} uses a catalogue -- the monotone argument needs numeric domains`);
        const dir = proof.bound.monotone[v.id];
        if (dir !== "increasing" && dir !== "decreasing") return reject(`the monotonicity of ${v.id} is not declared`);
        corner[v.id] = dir === "increasing" ? v.domain[1] : v.domain[0];
      }
      const result = evaluateBound(favourableEnds(pointEnv(corner)));
      optimistic = result.hi;
    } else {
      const box = {};
      for (const v of proof.freeVariables) {
        if (!Array.isArray(v.domain)) return reject(`free variable ${v.id} uses a catalogue -- the interval argument needs numeric domains`);
        box[v.id] = iv(v.domain[0], v.domain[1]);
      }
      const env = pointEnv({});
      for (const c of proof.constants) if (String(c.status).toLowerCase() !== "assumed-bounded") env[c.id] = c.value;
      // Assumed-bounded constants enter as their whole interval here:
      // interval arithmetic carries both ends at once, and the
      // optimistic end of the result is the favourable reading.
      for (const c of assumed) env[c.id] = constantValue(c);
      optimistic = evaluateBound({ ...box, ...env }).hi;
    }
  } catch (e) {
    return reject(`the bound could not be re-evaluated: ${e.message}`);
  }

  if (!relClose(optimistic, proof.bound.evaluatedAtOptimisticCorner)) {
    return reject(`the declared optimistic-corner value ${proof.bound.evaluatedAtOptimisticCorner} does not match the re-evaluation ${optimistic} (wrong corner or wrong bound)`);
  }
  const margin = optimistic - proof.requirement.value;
  if (margin >= 0) return reject(`the recomputed margin is ${margin} -- the optimistic bound meets the requirement, so the design is not proven infeasible`);
  if (!relClose(margin, proof.margin)) return reject(`the declared margin ${proof.margin} does not match the recomputed margin ${margin}`);
  return { ok: true, margin, optimisticBound: optimistic };
}

/** Bind a set of law evaluators into SR-01's verifyProof seam shape. */
export const createProofVerifier = (evaluators) => (proof) => verifyProof(proof, {
  evaluate: (expression, env) => {
    const fn = evaluators?.[expression];
    if (!fn) throw new Error(`no evaluator registered for bound expression "${expression}"`);
    return fn(env);
  },
});
