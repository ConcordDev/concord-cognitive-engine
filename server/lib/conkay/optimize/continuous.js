// server/lib/conkay/optimize/continuous.js
//
// Continuous optimizer + linked vary over a compose chain — the
// grid sweep's continuous sibling. Bounded local search (compass /
// pattern search with step halving) over typed continuous ranges,
// deterministic, evaluation-budgeted, every evaluated point a real
// runChain with a candidate receipt. It is a LOCAL search: the
// result says so, names the start point, and never claims a global
// optimum. Infeasible points are penalized, never hidden; a winner
// is returned only when a feasible point was actually found.
//
// Linked vary: a vary entry may declare links — other ports driven
// from the same variable (si_linked = scale * si + offset, typed
// offset). This is how plate.thickness and bend.thickness stay the
// same physical thickness instead of sweeping independently into
// impossible combinations. Links are validated (typed ports, no
// plugged ports, no port driven twice) and recorded on receipts.

import { validateChain, runChain } from "../compose/chain.js";
import { siSymbol } from "../units/universal.js";
import { canonicalJson, sha256Hex } from "../../receipts/attest.js";
import {
  parseTypedQuantity, resolveInputPort, applyOverrides, extractMetrics,
  normalizeObjectives, normalizeConstraints, evaluateConstraints,
  objectiveValue, candidateReceipt, OPTIMIZE_VERSION,
} from "./core.js";

export const DEFAULT_MAX_EVALUATIONS = 300;
export const HARD_MAX_EVALUATIONS = 2000;

function normalizeVary(steps, spec, i, errors) {
  const where = `vary[${i}]`;
  const target = resolveInputPort(steps, spec, where, errors);
  if (!target) return null;
  const dim = target.port.dim;
  const min = parseTypedQuantity(spec.min, dim, `${where}.min`, errors);
  const max = parseTypedQuantity(spec.max, dim, `${where}.max`, errors);
  if (!min || !max) return null;
  if (!(min.si < max.si)) { errors.push(`${where}: min must be below max`); return null; }
  let initial = (min.si + max.si) / 2;
  if (spec.initial != null) {
    const parsed = parseTypedQuantity(spec.initial, dim, `${where}.initial`, errors);
    if (!parsed) return null;
    if (parsed.si < min.si || parsed.si > max.si) {
      errors.push(`${where}.initial is outside [min, max]`); return null;
    }
    initial = parsed.si;
  }
  const links = [];
  for (const [j, link] of (spec.links || []).entries()) {
    const lwhere = `${where}.links[${j}]`;
    const lt = resolveInputPort(steps, link, lwhere, errors);
    if (!lt) continue;
    if (lt.port.dim !== dim) {
      errors.push(`${lwhere}: linked port ${lt.stepId}.${lt.portName} is ${lt.port.dim}, primary is ${dim} — links drive the same dimension only`);
      continue;
    }
    const scale = link.scale ?? 1;
    if (!Number.isFinite(scale) || scale === 0) { errors.push(`${lwhere}.scale must be a finite nonzero number`); continue; }
    let offset = 0;
    if (link.offset != null) {
      const parsed = parseTypedQuantity(link.offset, dim, `${lwhere}.offset`, errors);
      if (!parsed) continue;
      offset = parsed.si;
    }
    links.push({ ...lt, scale, offset });
  }
  return { ...target, min: min.si, max: max.si, initial, links };
}

/**
 * optimizeContinuous({ steps, vary: [{step,port,min,max,initial?,
 *   links?: [{step,port,scale?,offset?}]}],
 *   objectives?, constraints?, requirePass?, maxEvaluations?,
 *   tolerance?, now? })
 * Scalar score: first objective (sense-aware) + infeasibility penalty
 * (relative constraint violation). Multi-objective callers get the
 * Pareto sweep (optimizeChain); here objectives[0] is the score and
 * the rest are reported on the winner.
 */
export function optimizeContinuous(spec = {}) {
  const errors = [];
  const steps = spec.steps;
  if (!Array.isArray(steps) || !steps.length) return { ok: false, errors: ["steps: a compose chain is required"] };
  if (!Array.isArray(spec.vary) || !spec.vary.length) {
    return { ok: false, errors: ["vary: at least one { step, port, min, max } continuous range is required"] };
  }
  const maxEvaluations = spec.maxEvaluations ?? DEFAULT_MAX_EVALUATIONS;
  if (!Number.isInteger(maxEvaluations) || maxEvaluations < 1 || maxEvaluations > HARD_MAX_EVALUATIONS) {
    return { ok: false, errors: [`maxEvaluations: integer between 1 and ${HARD_MAX_EVALUATIONS}`] };
  }
  const tolerance = spec.tolerance ?? 1e-4;
  if (!Number.isFinite(tolerance) || tolerance <= 0 || tolerance >= 1) {
    return { ok: false, errors: ["tolerance: relative step tolerance in (0, 1)"] };
  }
  const vary = spec.vary.map((v, i) => normalizeVary(steps, v, i, errors)).filter(Boolean);
  const driven = new Set();
  for (const v of vary) {
    for (const t of [v, ...v.links]) {
      const key = `${t.stepId}.${t.portName}`;
      if (driven.has(key)) errors.push(`vary: ${key} is driven twice (primary or link)`);
      driven.add(key);
    }
  }
  const objectives = spec.objectives != null
    ? normalizeObjectives(steps, spec.objectives, errors)
    : normalizeObjectives(steps, [{ from: "mass" }], errors);
  if (spec.objectives != null && !objectives.length && !errors.length) {
    errors.push("objectives: at least one objective is required");
  }
  const constraints = normalizeConstraints(steps, spec.constraints || [], errors);
  if (errors.length) return { ok: false, errors };
  const requirePass = spec.requirePass !== false;
  const chainDigest = sha256Hex(canonicalJson(steps));
  const primary = objectives[0];

  const overridesFor = (point) => {
    const out = [];
    vary.forEach((v, i) => {
      out.push({ ...v, si: point[i], display: `${point[i]} ${siSymbol(v.port.dim)}` });
      for (const l of v.links) {
        const si = l.scale * point[i] + l.offset;
        out.push({ ...l, si, display: `${si} ${siSymbol(l.port.dim)} (linked: ${l.scale}×${v.stepId}.${v.portName}${l.offset ? ` + ${l.offset}` : ""})` });
      }
    });
    return out;
  };

  let evaluations = 0;
  const history = [];
  const evaluate = (point) => {
    const overrides = overridesFor(point);
    const candidateSteps = applyOverrides(steps, overrides);
    const result = runChain(candidateSteps);
    const metrics = extractMetrics(result);
    const violations = result.ok
      ? evaluateConstraints(result, metrics, constraints, requirePass)
      : [`chain refused: ${(result.errors || []).join("; ") || result.message || result.error}`];
    const objValues = {};
    for (const o of objectives) objValues[o.name] = objectiveValue(result, metrics, o);
    const feasible = violations.length === 0 && objValues[primary.name] != null;
    // Score: primary objective sense-aware + penalty per violation.
    // Penalty scale is relative to |objective| so units don't matter.
    const base = objValues[primary.name];
    let score;
    if (base == null) score = Infinity;
    else {
      const signed = primary.sense === "min" ? base : -base;
      score = signed + violations.length * (Math.abs(base) + 1);
    }
    evaluations += 1;
    const entry = {
      index: evaluations - 1, point: [...point], overrides, steps: candidateSteps,
      verdict: result.verdict || "NOT_COMPUTED", metrics, objectives: objValues,
      feasible, violations, score, result,
    };
    history.push(entry);
    return entry;
  };

  const start = vary.map((v) => v.initial);
  const preflight = validateChain(applyOverrides(steps, overridesFor(start)));
  if (!preflight.ok || preflight.questions.length) {
    return { ok: false, errors: [...preflight.errors,
      ...preflight.questions.map((q) => `missing input: ${q.ask}`)] };
  }

  // Compass search: probe ±step per coordinate, accept strict
  // improvement, halve all steps when no probe improves. Bounded by
  // maxEvaluations and relative tolerance; deterministic order.
  let best = evaluate(start);
  const stepSizes = vary.map((v) => (v.max - v.min) / 4);
  let stopped = "tolerance";
  while (evaluations < maxEvaluations) {
    if (stepSizes.every((s, i) => s <= tolerance * (vary[i].max - vary[i].min))) break;
    let improved = false;
    for (let i = 0; i < vary.length && evaluations < maxEvaluations; i++) {
      for (const dir of [1, -1]) {
        if (evaluations >= maxEvaluations) break;
        const point = [...best.point];
        point[i] = Math.min(vary[i].max, Math.max(vary[i].min, point[i] + dir * stepSizes[i]));
        if (point[i] === best.point[i]) continue;
        const cand = evaluate(point);
        if (cand.score < best.score - 1e-12) { best = cand; improved = true; }
      }
    }
    if (!improved) for (let i = 0; i < stepSizes.length; i++) stepSizes[i] /= 2;
  }
  if (evaluations >= maxEvaluations) stopped = "evaluation_budget";

  const feasibleHistory = history.filter((h) => h.feasible);
  const winnerEntry = feasibleHistory.length
    ? feasibleHistory.reduce((a, b) => (b.score < a.score ? b : a))
    : null;
  const receiptFor = (entry, id) => candidateReceipt({
    candidateId: id, chainDigest, inputs: entry.overrides,
    objectives: entry.objectives, metrics: entry.metrics, verdict: entry.verdict,
    feasible: entry.feasible, violations: entry.violations, result: entry.result, now: spec.now,
  });

  return {
    ok: true, optimizeVersion: OPTIMIZE_VERSION, method: "bounded-local-search (compass/pattern, step halving)",
    local: true, globalOptimumClaimed: false,
    chainDigest, objectives, constraints, requirePass,
    vary: vary.map((v) => ({
      step: v.stepId, port: v.portName, min: v.min, max: v.max, initial: v.initial,
      unit: siSymbol(v.port.dim),
      links: v.links.map((l) => ({ step: l.stepId, port: l.portName, scale: l.scale, offset: l.offset })),
    })),
    evaluations, maxEvaluations, stopped,
    feasibleEvaluations: feasibleHistory.length,
    winner: winnerEntry ? {
      inputs: winnerEntry.overrides.map((o) => ({ step: o.stepId, port: o.portName, si: o.si,
        unit: siSymbol(o.port.dim), display: o.display })),
      objectives: winnerEntry.objectives, metrics: winnerEntry.metrics,
      verdict: winnerEntry.verdict, steps: winnerEntry.steps,
      receipt: receiptFor(winnerEntry, "continuous-winner"),
      rationale: `best feasible point found by bounded local search from the stated start (${evaluations} evaluations, stopped: ${stopped}); local optimum only — no global claim`,
    } : null,
    bestInfeasible: !winnerEntry && best ? {
      inputs: best.overrides.map((o) => ({ step: o.stepId, port: o.portName, si: o.si, unit: siSymbol(o.port.dim) })),
      violations: best.violations, verdict: best.verdict,
    } : null,
    note: winnerEntry
      ? "Winner is feasible (chain PASS + constraints) at the reported point; linked ports moved together as declared."
      : "No feasible point was found within the evaluation budget — no winner is claimed; bestInfeasible names why the best point fails.",
  };
}
