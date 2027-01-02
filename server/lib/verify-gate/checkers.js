// server/lib/verify-gate/checkers.js
//
// One checker per claim kind. Each returns { claimId, kind, checker, result, detail, ... } with result:
//   verified   the checker established it
//   refuted    the checker established it is false (counterexample / recomputation disagrees / citation does not exist)
//   failed     a proof attempt did not succeed: NOT a disproof, NOT verified
//   pending    the checker is unavailable right now (Lean pod down, no model); try again later
//   unchecked  nothing we have can check this claim kind here
//   n/a        speculative / narrative: not a checkable claim
// Every dependency is injected, so the whole thing runs offline in tests.

import { evaluate } from "../compute/symbolic-math.js";
import * as formalLogic from "../compute/formal-logic.js";
import { extractLean } from "../proof-gate.js";
import { checkLean } from "./lean-client.js";

const LEAN_PROMPT =
  "You are a Lean 4 theorem prover. Write a SELF-CONTAINED Lean 4 file that states the user's claim as a `theorem` and PROVES it " +
  "(prefer core + tactics like simp, omega, decide, induction, norm_num; Mathlib imports allowed). No sorry, admit, axioms, #eval or macros. " +
  "Output ONLY one ```lean block. If the claim is false or you cannot prove it, output exactly ```lean\n-- UNPROVABLE\n```.";

const rel = (a, b) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-12);
const done = (claim, checker, result, detail, extra = {}) => ({ claimId: claim.id, kind: claim.kind, checker, result, detail, ...extra });

async function checkMath(claim, deps) {
  // 1. a purely propositional formula: exact, instant, no model
  try {
    const ast = formalLogic.parse(claim.text);
    if (ast && formalLogic.getVariables(claim.text).length) {
      return formalLogic.isTautology(claim.text)
        ? done(claim, "formal-logic", "verified", "propositional tautology (truth table)")
        : formalLogic.isContradiction(claim.text)
          ? done(claim, "formal-logic", "refuted", "propositional contradiction (truth table)")
          : done(claim, "formal-logic", "failed", "satisfiable but not valid as a propositional formula");
    }
  } catch { /* not a propositional formula: go on */ }

  // 2. Z3 (and its own Lean escalation) when it exists
  if (typeof deps.proveClaim === "function") {
    const p = await deps.proveClaim({ claim: claim.text, brainFn: deps.brainFn, timeoutMs: deps.z3TimeoutMs });
    if (p.verdict === "proven") return done(claim, p.verifier || "z3", "verified", `proven by ${p.verifier || "z3"}`, { smt: p.smt || null, lean: p.lean || null });
    if (p.verdict === "refuted") return done(claim, "z3", "refuted", "counterexample found by Z3", { smt: p.smt || null });
    if (p.verdict === "unknown") { /* SMT could not settle it: try Lean directly below */ }
    if (p.verdict === "not_amenable") return done(claim, "proof-gate", "unchecked", "no formalisable structure");
  }

  // 3. Lean 4 on the pod: the model writes the proof, the pod checks it
  if (typeof deps.brainFn !== "function") return done(claim, "lean", "pending", "no model available to translate the claim to Lean");
  let source = null;
  try {
    const r = await deps.brainFn([{ role: "system", content: LEAN_PROMPT }, { role: "user", content: `Claim: "${claim.text}"` }]);
    source = extractLean(String(r?.text ?? r ?? ""));
  } catch { source = null; }
  if (!source) return done(claim, "lean", "failed", "the model could not produce a proof to check");
  const lean = await (deps.checkLean || checkLean)(source, { timeoutS: deps.leanTimeoutS ?? 30 });
  const ev = { leanSource: source, leanElapsedMs: lean.elapsedMs ?? null };
  if (lean.status === "verified") return done(claim, "lean4", "verified", "Lean 4 accepted the proof (no sorry, standard axioms only)", ev);
  if (lean.status === "pending") return done(claim, "lean4", "pending", lean.reason || "Lean service unavailable", ev);
  if (lean.status === "rejected") return done(claim, "lean4", "failed", `proof not acceptable: ${(lean.rejected || []).join("; ")}`, ev);
  return done(claim, "lean4", "failed", `Lean did not accept the proof: ${(lean.errors || []).slice(0, 2).join(" | ") || "no detail"}`, ev);
}

function checkArithmetic(claim) {
  try {
    const expr = claim.arithmetic.expression.replace(/(\d)\s*\^\s*(\d)/g, "$1^$2");
    const got = evaluate(expr, {});
    const ok = Number.isFinite(got) && rel(got, claim.arithmetic.value) <= 0.005;
    return done(claim, "symbolic.evaluate", ok ? "verified" : "refuted", ok ? `${expr} = ${got}` : `${expr} = ${got}, not ${claim.arithmetic.value}`);
  } catch (e) {
    return done(claim, "symbolic.evaluate", "unchecked", `could not evaluate: ${String(e?.message || e)}`);
  }
}

async function checkCitation(claim, deps) {
  if (typeof deps.dtuExists !== "function") return done(claim, "dtu-lookup", "pending", "no DTU lookup available");
  const missing = [];
  for (const id of claim.dtuIds || []) { if (!(await deps.dtuExists(id))) missing.push(id); }
  return missing.length
    ? done(claim, "dtu-lookup", "refuted", `cites DTU(s) that do not exist: ${missing.join(", ")}`)
    : done(claim, "dtu-lookup", "verified", `${(claim.dtuIds || []).length} cited DTU(s) exist`);
}

// A quantity with a unit is verified only when it appears in the sources the candidate was built from
// (or in the reference corpus); otherwise it is unchecked, not refuted: absence from sources is not falsity.
// A few textbook physical facts, each with its standard value, so a plain statement of one can be
// checked without sources. A matching sentence with the right figure is verified; a wrong figure is refuted.
const TEMP = (text) => (/°\s?F\b|\bF\b|fahrenheit|degrees?\s*F\b/i.test(text) ? "F" : /\bK\b|kelvin/i.test(text) ? "K" : "C");
const fromC = (c) => ({ C: c, F: c * 9 / 5 + 32, K: c + 273.15 });
export const REFERENCE_FACTS = Object.freeze([
  { name: "boiling point of water at sea level", test: /\bwater\b[^.]*\bboil/i, value: (t) => fromC(100)[TEMP(t)], needs: /sea level|1 atm|standard pressure|one atmosphere/i },
  { name: "freezing point of water", test: /\bwater\b[^.]*\b(freez|melt)|\bice\b[^.]*\bmelt/i, value: (t) => fromC(0)[TEMP(t)] },
  { name: "absolute zero", test: /absolute zero/i, value: (t) => fromC(-273.15)[TEMP(t)] },
  { name: "speed of light in a vacuum", test: /speed of light/i, value: () => 299792458, unit: /m\/s/ },
  { name: "standard gravity at Earth's surface", test: /\bgravit\w*|\bg\s*=|free[- ]fall/i, value: () => 9.80665, unit: /m\/s(²|\^2)/ },
]);

function checkReference(claim, nums) {
  const fact = REFERENCE_FACTS.find((f) => f.test.test(claim.text) && (!f.needs || f.needs.test(claim.text)) && (!f.unit || f.unit.test(claim.text)));
  if (!fact || nums.length !== 1) return null;
  const want = fact.value(claim.text);
  return rel(nums[0], want) <= 0.005
    ? done(claim, "reference", "verified", `matches the standard value for the ${fact.name}`)
    : done(claim, "reference", "refuted", `the standard value for the ${fact.name} is ${Number(want.toFixed(2))}, not ${nums[0]}`);
}

function checkNumeric(claim, deps) {
  const nums = [...claim.text.matchAll(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)].map((m) => Number(m[0]));
  const ref = checkReference(claim, nums);
  if (ref) return ref;
  const pool = deps.sourceNumbers;
  if (!pool || !pool.length) return done(claim, "numeric-trace", "unchecked", "no source numbers to trace against");
  const SCALES = [1, 1e3, 1e-3, 1e6, 1e-6, 1e9, 1e-9];
  const traced = nums.filter((n) => pool.some((p) => SCALES.some((k) => rel(n, p * k) <= 0.005)));
  return traced.length === nums.length
    ? done(claim, "numeric-trace", "verified", "every figure appears in the source material")
    : done(claim, "numeric-trace", "unchecked", `figure(s) not in the source material: ${nums.filter((n) => !traced.includes(n)).join(", ")}`);
}

export async function checkClaim(claim, deps = {}) {
  switch (claim.kind) {
    case "math": return checkMath(claim, deps);
    case "arithmetic": return checkArithmetic(claim);
    case "citation": return checkCitation(claim, deps);
    case "numeric": return checkNumeric(claim, deps);
    default: return done(claim, "none", "n/a", claim.kind === "speculative" ? "speculative: not a checkable claim" : "descriptive prose: nothing to check");
  }
}
