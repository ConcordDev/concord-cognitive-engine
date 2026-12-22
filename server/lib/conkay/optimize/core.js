// server/lib/conkay/optimize/core.js
//
// Generative/optimization loop over a compose chain (NEXT-GEN-AUDIT item 2):
// vary typed chain inputs over a sweep, run every candidate through the
// real runChain, extract objectives (mass / cost / margin / any step
// output), filter by constraints (the solver checks themselves, plus
// stated bounds), compute the Pareto front, and pick a winner. Every
// candidate carries an attest-compatible receipt whose digest covers its
// varied inputs, objectives and verdict — a candidate is a run with a
// receipt, and the winner's steps are returned verbatim so a coordinator
// can turn it into a design branch.
//
// Honesty rules, same as the chain itself:
//  - Varied values are typed quantities. A bare nonzero number for a
//    dimensioned port is refused naming the port, never read as SI.
//  - Varying a port that is plugged from another step is refused: the
//    plug is the provenance; overriding it would silently break the chain.
//  - A missing objective (no mass output, no margins) is null and excludes
//    the candidate from the front with a named reason — never a zero.
//  - Feasible means the chain verdict is PASS (every margin met, nothing
//    NOT_COMPUTED) unless requirePass:false is stated, plus every stated
//    constraint. Infeasible candidates stay in the result with their
//    violations named; they are filtered, not deleted.
//  - The candidate cap truncates in deterministic sweep order and says so
//    (partial:true, planned vs evaluated) — a partial front is labelled
//    partial, never presented as the whole space.

import { CHECKS, validateChain, runChain } from "../compose/chain.js";
import { parseAmount, siSymbol } from "../units/universal.js";
import { canonicalJson, digestOnlyReceipt, sha256Hex } from "../../receipts/attest.js";
import { paretoFront } from "./pareto.js";

export const OPTIMIZE_VERSION = "1.0.0";
export const DEFAULT_MAX_CANDIDATES = 200;
export const HARD_MAX_CANDIDATES = 1000;

const isBare = (v) => typeof v === "number" ||
  (typeof v === "string" && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/.test(v.trim()));

/**
 * Parse a stated quantity for a dimension. Returns { si, display } or
 * pushes a named error and returns null. Bare nonzero numbers are refused
 * for dimensioned quantities (ratio ports may be bare, as in the chain).
 */
export function parseTypedQuantity(spec, dim, where, errors) {
  const raw = spec && typeof spec === "object" && "value" in spec ? spec : { value: spec };
  // { value: 8, unit: "mm" } is typed — the unit is right there. Only a
  // value with NO unit anywhere is bare.
  if (!raw.unit && isBare(raw.value) && Number(raw.value) !== 0 && dim !== "ratio") {
    errors.push(`${where}: bare number ${raw.value} has no unit — write "${raw.value} ${siSymbol(dim)}" (a ${dim})`);
    return null;
  }
  const text = raw.unit ? `${raw.value} ${raw.unit}` : String(raw.value);
  const r = parseAmount(text, { expectDim: dim });
  if (!r.ok) { errors.push(`${where}: ${r.error} (expects ${dim} in ${siSymbol(dim)})`); return null; }
  if (!Number.isFinite(r.si)) { errors.push(`${where}: "${text}" is not finite`); return null; }
  return { si: r.si, display: text };
}

/** Resolve a { step, port } or { target: "step.port" } reference to a typed input port. */
export function resolveInputPort(steps, ref, where, errors) {
  let stepId = ref?.step, portName = ref?.port;
  if (ref?.target && (!stepId || !portName)) {
    const dot = String(ref.target).indexOf(".");
    if (dot > 0) { stepId = String(ref.target).slice(0, dot); portName = String(ref.target).slice(dot + 1); }
  }
  const step = (steps || []).find((s) => s.id === stepId);
  if (!step) { errors.push(`${where}: unknown step "${stepId}" (steps: ${(steps || []).map((s) => s.id).join(", ")})`); return null; }
  const check = CHECKS[step.check];
  if (!check) { errors.push(`${where}: step ${stepId} has unknown check "${step.check}"`); return null; }
  const port = check.inputs.find((p) => p.name === portName);
  if (!port) {
    errors.push(`${where}: step ${stepId} (${step.check}) has no input port "${portName}" (ports: ${check.inputs.map((p) => p.name).join(", ")})`);
    return null;
  }
  if (port.type && port.type !== "quantity") {
    errors.push(`${where}: port ${stepId}.${portName} is a ${port.type} literal, not a quantity — it cannot be swept or sampled`);
    return null;
  }
  const existing = (step.inputs || {})[portName];
  if (existing && typeof existing === "object" && existing.from) {
    errors.push(`${where}: ${stepId}.${portName} is plugged from ${existing.from} — varying it would break the plug's provenance; vary the upstream input instead`);
    return null;
  }
  return { step, stepId, port, portName };
}

/**
 * Literal chain input for an SI value on a port (ratio stays bare, as the
 * chain allows). A quantity string, not { value, unit }: the chain's
 * literal parser refuses a numeric `value` as a bare number before it
 * looks at the unit.
 */
export function literalForSI(si, port) {
  return port.dim === "ratio" ? si : `${si} ${siSymbol(port.dim)}`;
}

/** Deep-copy steps and apply [{ stepId, portName, port, si }] overrides. */
export function applyOverrides(steps, overrides) {
  const copy = JSON.parse(JSON.stringify(steps));
  for (const o of overrides) {
    const step = copy.find((s) => s.id === o.stepId);
    step.inputs = step.inputs || {};
    step.inputs[o.portName] = literalForSI(o.si, o.port);
  }
  return copy;
}

// ── objectives ──────────────────────────────────────────────────────────────

const SHORTCUTS = {
  mass: { dim: "mass", sense: "min", title: "mass (first mass output, kg)" },
  cost: { dim: "money", sense: "min", title: "cost (first cost output, USD)" },
  margin: { dim: "ratio", sense: "max", title: "worst margin, min(capacity/demand) − 1" },
  utilization: { dim: "ratio", sense: "min", title: "worst utilization, max(demand/capacity)" },
  safetyFactor: { dim: "ratio", sense: "max", title: "worst safety factor output" },
};

/** Normalize objective specs; explicit "step.output" or a shortcut name. */
export function normalizeObjectives(steps, specs, errors) {
  const out = [];
  const names = new Set();
  for (const [i, spec] of (specs || []).entries()) {
    const where = `objectives[${i}]`;
    const from = typeof spec === "string" ? spec : spec?.from;
    if (!from) { errors.push(`${where}: state from: "mass" | "cost" | "margin" | "utilization" | "safetyFactor" | "step.output"`); continue; }
    let dim, sense = typeof spec === "object" ? spec.sense : undefined;
    if (SHORTCUTS[from]) {
      dim = SHORTCUTS[from].dim;
      sense = sense || SHORTCUTS[from].sense;
      // A shortcut the chain cannot produce is a spec error, named now —
      // not a column of nulls discovered after the sweep.
      if (from === "mass" || from === "cost") {
        const present = steps.some((s) => CHECKS[s.check]?.outputs.some((o) => o.name === from));
        if (!present) { errors.push(`${where}: objective "${from}" but no step outputs ${from} — add the step (e.g. ${from === "mass" ? "geometry.plate-mass" : "cost.material"}) or drop the objective`); continue; }
      }
      if (from === "safetyFactor" && !steps.some((s) => CHECKS[s.check]?.outputs.some((o) => o.name === "safetyFactor"))) {
        errors.push(`${where}: objective "safetyFactor" but no step outputs safetyFactor`); continue;
      }
    } else {
      const dot = String(from).indexOf(".");
      const step = dot > 0 ? steps.find((s) => s.id === String(from).slice(0, dot)) : null;
      const outPort = step ? CHECKS[step.check]?.outputs.find((o) => o.name === String(from).slice(dot + 1)) : null;
      if (!outPort) { errors.push(`${where}: "${from}" is not a shortcut or a step output of this chain`); continue; }
      dim = outPort.dim;
      sense = sense || "min";
    }
    if (sense !== "min" && sense !== "max") { errors.push(`${where}: sense must be "min" or "max"`); continue; }
    const name = (typeof spec === "object" && spec.name) || from;
    if (names.has(name)) { errors.push(`${where}: duplicate objective name "${name}"`); continue; }
    names.add(name);
    out.push({ name, from, dim, sense, unit: siSymbol(dim) });
  }
  return out;
}

/** Shortcut metrics from one runChain result; null where the chain cannot answer. */
export function extractMetrics(result) {
  const steps = result?.steps || [];
  const firstOutput = (name) => {
    for (const s of steps) if (Number.isFinite(s.outputs?.[name]?.si)) return s.outputs[name].si;
    return null;
  };
  const safetyFactors = steps.map((s) => s.outputs?.safetyFactor?.si).filter(Number.isFinite);
  let utilization = null, margin = null;
  for (const s of steps) {for (const m of s.margins || []) {
    // Negative demand is not a free pass: it is not a margin at all.
    if (!(m.capacity > 0) || !Number.isFinite(m.demand) || m.demand < 0) continue;
    const u = m.demand / m.capacity;
    utilization = utilization == null ? u : Math.max(utilization, u);
    if (m.demand > 0) {
      const mg = m.capacity / m.demand - 1;
      margin = margin == null ? mg : Math.min(margin, mg);
    }
  }}
  return {
    mass: firstOutput("mass"), cost: firstOutput("cost"),
    safetyFactor: safetyFactors.length ? Math.min(...safetyFactors) : null,
    utilization, margin,
  };
}

export function objectiveValue(result, metrics, objective) {
  if (SHORTCUTS[objective.from]) return metrics[objective.from];
  const dot = objective.from.indexOf(".");
  const step = (result.steps || []).find((s) => s.id === objective.from.slice(0, dot));
  const si = step?.outputs?.[objective.from.slice(dot + 1)]?.si;
  return Number.isFinite(si) ? si : null;
}

// ── constraints ─────────────────────────────────────────────────────────────

const OPS = {
  "<": (a, b) => a < b, "<=": (a, b) => a <= b, ">": (a, b) => a > b, ">=": (a, b) => a >= b,
  "==": (a, b) => a === b,
};

/**
 * Normalize constraint specs:
 *   { from: "bend.safetyFactor" | "mass" | "margin" | …, op: ">=", value: "1.5" }
 *   { maxUtilization: 0.8 }  — shorthand for utilization <= 0.8
 * Values are typed against the referenced dimension (bare only for ratio).
 */
export function normalizeConstraints(steps, specs, errors) {
  const out = [];
  for (const [i, spec] of (specs || []).entries()) {
    const where = `constraints[${i}]`;
    const normalized = spec?.maxUtilization != null
      ? { from: "utilization", op: "<=", value: spec.maxUtilization }
      : spec;
    const from = normalized?.from, op = normalized?.op;
    if (!from || !OPS[op]) { errors.push(`${where}: state { from, op: "<"|"<="|">"|">=", value } or { maxUtilization }`); continue; }
    // Reuse objective normalization to resolve the dimension of `from`.
    const probeErrors = [];
    const [probe] = normalizeObjectives(steps, [{ from }], probeErrors);
    if (!probe) { errors.push(`${where}: ${probeErrors.join("; ")}`); continue; }
    const parsed = parseTypedQuantity(normalized.value, probe.dim, `${where}.value`, errors);
    if (!parsed) continue;
    out.push({ from, op, value: parsed.si, display: parsed.display, dim: probe.dim, unit: siSymbol(probe.dim) });
  }
  return out;
}

export function evaluateConstraints(result, metrics, constraints, requirePass) {
  const violations = [];
  if (requirePass && result.verdict !== "PASS") {
    const bad = (result.steps || []).filter((s) => s.status !== "PASS")
      .map((s) => `${s.id} ${s.status}${s.reason ? ` (${s.reason})` : ""}`);
    violations.push(`verdict ${result.verdict}${bad.length ? `: ${bad.join("; ")}` : ""}`);
  }
  for (const c of constraints) {
    const actual = objectiveValue(result, metrics, c);
    if (actual == null) { violations.push(`${c.from} ${c.op} ${c.display}: not computed for this candidate`); continue; }
    if (!OPS[c.op](actual, c.value)) {
      violations.push(`${c.from} = ${actual} ${c.unit} violates ${c.op} ${c.display}`);
    }
  }
  return violations;
}

// ── receipts ────────────────────────────────────────────────────────────────

/**
 * Attest-compatible candidate receipt, digest only: a sweep result is not
 * checked against a cited reference, so Concord does not sign it. The digest covers the base-chain digest, the varied
 * inputs, the objectives, the verdict and feasibility. `now` is injectable
 * so a sweep can be reproduced byte-for-byte.
 */
export function candidateReceipt({ candidateId, chainDigest, inputs, objectives, metrics, verdict, feasible, violations, result, now }) {
  const body = {
    receiptSchema: "conkay-optimize-candidate/1",
    kind: "conkay.optimize.candidate",
    optimizeVersion: OPTIMIZE_VERSION,
    candidateId, chainDigest,
    inputs: inputs.map((i) => ({ step: i.stepId, port: i.portName, si: i.si, unit: siSymbol(i.port.dim), display: i.display })),
    objectives, metrics, verdict, feasible, violations,
    steps: (result.steps || []).map((s) => ({
      id: s.id, check: s.check, status: s.status,
      outputs: Object.fromEntries(Object.entries(s.outputs || {}).map(([k, v]) => [k, v.si])),
      margins: (s.margins || []).map((m) => ({ check: m.check, demand: m.demand, capacity: m.capacity, unit: m.unit })),
    })),
  };
  return digestOnlyReceipt(body, now ? { now } : {});
}

/**
 * Check a candidate receipt's digest against its body. This proves the
 * body was not altered after issuance; `signed` additionally reports
 * whether an Ed25519 signature is present (full signature verification is
 * verifyAttestation in receipts/attest.js).
 */
export function verifyCandidateReceipt(receipt) {
  if (!receipt || typeof receipt !== "object" || !receipt.signature?.digest) {
    return { digestValid: false, signed: false, reason: "missing_signature_block" };
  }
  const { signature, ...body } = receipt;
  const digest = sha256Hex(canonicalJson(body));
  return {
    digestValid: digest === signature.digest,
    signed: signature.signature != null,
    reason: digest === signature.digest ? null : "digest_mismatch",
    digest: signature.digest,
  };
}

// ── sweep ───────────────────────────────────────────────────────────────────

function varyValues(steps, spec, i, errors) {
  const where = `vary[${i}]`;
  const target = resolveInputPort(steps, spec, where, errors);
  if (!target) return null;
  const dim = target.port.dim;
  let values = [];
  if (Array.isArray(spec.values)) {
    if (!spec.values.length) { errors.push(`${where}: values is empty`); return null; }
    for (const [j, v] of spec.values.entries()) {
      const parsed = parseTypedQuantity(v, dim, `${where}.values[${j}] (${target.stepId}.${target.portName})`, errors);
      if (parsed) values.push(parsed);
    }
  } else if (spec.range && typeof spec.range === "object") {
    const from = parseTypedQuantity(spec.range.from, dim, `${where}.range.from`, errors);
    const to = parseTypedQuantity(spec.range.to, dim, `${where}.range.to`, errors);
    if (!from || !to) return null;
    if (spec.range.count != null) {
      const count = spec.range.count;
      if (!Number.isInteger(count) || count < 2 || count > HARD_MAX_CANDIDATES) {
        errors.push(`${where}.range.count: integer between 2 and ${HARD_MAX_CANDIDATES}`); return null;
      }
      for (let k = 0; k < count; k++) {
        const si = from.si + ((to.si - from.si) * k) / (count - 1);
        values.push({ si, display: `${si} ${siSymbol(dim)}` });
      }
    } else if (spec.range.step != null) {
      const step = parseTypedQuantity(spec.range.step, dim, `${where}.range.step`, errors);
      if (!step) return null;
      if (!(step.si > 0)) { errors.push(`${where}.range.step: must be positive`); return null; }
      const direction = Math.sign(to.si - from.si) || 1;
      for (let si = from.si, guard = 0; direction > 0 ? si <= to.si + 1e-12 : si >= to.si - 1e-12; si += direction * step.si) {
        values.push({ si, display: `${si} ${siSymbol(dim)}` });
        if (++guard > HARD_MAX_CANDIDATES) { errors.push(`${where}.range: more than ${HARD_MAX_CANDIDATES} values`); return null; }
      }
    } else {
      errors.push(`${where}.range: state count or step`); return null;
    }
  } else {
    errors.push(`${where}: state values: […] or range: { from, to, count | step }`); return null;
  }
  if (!values.length) return null;
  // Exact duplicates are the same candidate twice; keep first occurrence.
  const seen = new Set();
  values = values.filter((v) => (seen.has(v.si) ? false : (seen.add(v.si), true)));
  // Linked vary: other ports driven from this variable
  // (si_linked = scale * si + offset), same dimension only.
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
  return { ...target, values, links };
}

/** Cartesian product in deterministic order (last vary cycles fastest). */
function* combinations(varySpecs) {
  if (!varySpecs.length) { yield []; return; }
  const idx = varySpecs.map(() => 0);
  for (;;) {
    const overrides = [];
    varySpecs.forEach((v, i) => {
      const si = v.values[idx[i]].si;
      overrides.push({ ...v, si, display: v.values[idx[i]].display });
      for (const l of v.links || []) {
        const lsi = l.scale * si + l.offset;
        overrides.push({ ...l, si: lsi,
          display: `${lsi} ${siSymbol(l.port.dim)} (linked: ${l.scale}×${v.stepId}.${v.portName}${l.offset ? ` + ${l.offset}` : ""})` });
      }
    });
    yield overrides;
    let pos = varySpecs.length - 1;
    while (pos >= 0 && ++idx[pos] === varySpecs[pos].values.length) { idx[pos] = 0; pos--; }
    if (pos < 0) return;
  }
}

function selectWinner(front, objectives, select) {
  // Validate the selection spec even when nothing is feasible — a bad
  // spec silently ignored because the front is empty is a hidden error.
  if (select?.weights && typeof select.weights === "object") {
    const unknown = Object.keys(select.weights).filter((k) => !objectives.some((o) => o.name === k));
    if (unknown.length) return { error: `select.weights names unknown objective(s): ${unknown.join(", ")}` };
    for (const [k, w] of Object.entries(select.weights)) {
      if (!Number.isFinite(Number(w)) || Number(w) < 0) {
        return { error: `select.weights.${k} must be a finite number >= 0 (a negative weight would invert the objective's sense)` };
      }
    }
  }
  if (select?.objective && !objectives.some((o) => o.name === select.objective)) {
    return { error: `select.objective "${select.objective}" is not an objective` };
  }
  if (!front.length) return { winner: null, rationale: "no feasible candidate — nothing to select" };
  if (select?.weights && typeof select.weights === "object") {
    const weights = select.weights;
    // Min-max normalize each objective across the front, sense-aware, so
    // weights compare like with like; a zero-range objective scores 0.
    const ranges = objectives.map((o) => {
      const vs = front.map((c) => c.objectives[o.name]);
      return { ...o, lo: Math.min(...vs), hi: Math.max(...vs), weight: Number(weights[o.name] ?? 0) };
    });
    let best = null;
    for (const c of front) {
      let score = 0;
      for (const r of ranges) {
        if (!r.weight || r.hi === r.lo) continue;
        const t = (c.objectives[r.name] - r.lo) / (r.hi - r.lo); // 0 = lowest value
        score += r.weight * (r.sense === "min" ? t : 1 - t);        // lower score wins
      }
      if (!best || score < best.score) best = { candidate: c, score };
    }
    return { winner: best.candidate, score: best.score,
      rationale: `lowest weighted score (${best.score.toPrecision(4)}) over the Pareto front, weights ${JSON.stringify(weights)}, objectives min-max normalized across the front` };
  }
  const order = select?.objective
    ? [...objectives].sort((a, b) => (a.name === select.objective ? -1 : b.name === select.objective ? 1 : 0))
    : objectives;
  const sorted = [...front].sort((a, b) => {
    for (const o of order) {
      const d = o.sense === "min" ? a.objectives[o.name] - b.objectives[o.name]
        : b.objectives[o.name] - a.objectives[o.name];
      if (d !== 0) return d;
    }
    return a.index - b.index;
  });
  return { winner: sorted[0],
    rationale: `lexicographic over the Pareto front in objective order (${order.map((o) => `${o.name} ${o.sense}`).join(", ")})` };
}

/**
 * Sweep a chain.
 *
 * optimizeChain({ steps, vary, objectives?, constraints?, requirePass?,
 *                 maxCandidates?, select?, now? })
 *   vary: [{ step, port, values: ["6 mm", …] } |
 *          { target: "bend.thickness", range: { from, to, count | step } }]
 *   objectives: [{ from: "mass"|"cost"|"margin"|"step.output", sense?, name? }]
 *               (default: mass/cost when the chain produces them, margin
 *               when any candidate carries one)
 *   constraints: [{ from, op, value } | { maxUtilization }]
 *   select: { weights: { mass: 1, margin: 2 } } | { objective: "mass" }
 *           (default lexicographic in objective order)
 *
 * Returns { ok, candidates, pareto, winner, counts, partial, … } or
 * { ok:false, errors } for a spec the sweep refuses to run.
 */
export function optimizeChain(spec = {}) {
  const errors = [];
  const steps = spec.steps;
  if (!Array.isArray(steps) || !steps.length) return { ok: false, errors: ["steps: a compose chain (array of steps) is required"] };
  if (!Array.isArray(spec.vary) || !spec.vary.length) return { ok: false, errors: ["vary: at least one { step, port, values | range } is required"] };
  const maxCandidates = spec.maxCandidates ?? DEFAULT_MAX_CANDIDATES;
  if (!Number.isInteger(maxCandidates) || maxCandidates < 1 || maxCandidates > HARD_MAX_CANDIDATES) {
    return { ok: false, errors: [`maxCandidates: integer between 1 and ${HARD_MAX_CANDIDATES}`] };
  }
  const varySpecs = spec.vary.map((v, i) => varyValues(steps, v, i, errors)).filter(Boolean);
  const seenTargets = new Set();
  for (const v of varySpecs) {
    for (const t of [v, ...(v.links || [])]) {
      const key = `${t.stepId}.${t.portName}`;
      if (seenTargets.has(key)) errors.push(`vary: ${key} is driven twice (primary or link)`);
      seenTargets.add(key);
    }
  }
  const explicitObjectives = spec.objectives != null
    ? normalizeObjectives(steps, spec.objectives, errors) : null;
  if (explicitObjectives && !explicitObjectives.length && !errors.length) {
    errors.push("objectives: at least one objective is required");
  }
  const constraints = normalizeConstraints(steps, spec.constraints || [], errors);
  if (errors.length) return { ok: false, errors };

  const planned = varySpecs.reduce((n, v) => n * v.values.length, 1);
  const requirePass = spec.requirePass !== false;
  const chainDigest = sha256Hex(canonicalJson(steps));

  // Preflight the first candidate so a broken base chain (missing inputs,
  // bad plugs) is refused once, named, instead of swept into N failures.
  const first = combinations(varySpecs).next().value;
  const preflight = validateChain(applyOverrides(steps, first));
  if (!preflight.ok || preflight.questions.length) {
    return { ok: false, errors: [...preflight.errors,
      ...preflight.questions.map((q) => `missing input: ${q.ask}`)] };
  }

  const candidates = [];
  let index = 0;
  for (const overrides of combinations(varySpecs)) {
    if (index >= maxCandidates) break;
    const candidateSteps = applyOverrides(steps, overrides);
    const result = runChain(candidateSteps);
    const metrics = extractMetrics(result);
    const violations = result.ok
      ? evaluateConstraints(result, metrics, constraints, requirePass)
      : [`chain refused: ${(result.errors || []).join("; ") || result.message || result.error}`];
    candidates.push({
      id: `cand-${index + 1}`, index,
      inputs: overrides.map((o) => ({ step: o.stepId, port: o.portName, si: o.si,
        unit: siSymbol(o.port.dim), display: o.display })),
      steps: candidateSteps,
      verdict: result.verdict || "NOT_COMPUTED",
      metrics, feasible: violations.length === 0, violations,
      result, _overrides: overrides,
    });
    index++;
  }
  const partial = planned > candidates.length;

  // Default objectives are decided from what the chain actually produced.
  let objectives = explicitObjectives;
  if (!objectives) {
    objectives = [];
    const probe = [];
    for (const name of ["mass", "cost", "margin"]) {
      if (candidates.some((c) => c.metrics[name] != null)) {
        objectives.push(...normalizeObjectives(steps, [{ from: name }], probe));
      }
    }
    if (!objectives.length) {
      return { ok: false, errors: ["no default objectives: the chain produced no mass, cost or margin — state objectives explicitly (e.g. a step output)"] };
    }
  }

  for (const c of candidates) {
    c.objectives = {};
    const missing = [];
    for (const o of objectives) {
      const v = objectiveValue(c.result, c.metrics, o);
      c.objectives[o.name] = v;
      if (v == null) missing.push(o.name);
    }
    if (missing.length && c.feasible) {
      c.feasible = false;
      c.violations.push(`objective(s) not computed: ${missing.join(", ")} — excluded from the front, not scored as zero`);
    }
    c.receipt = candidateReceipt({
      candidateId: c.id, chainDigest, inputs: c._overrides,
      objectives: c.objectives, metrics: c.metrics, verdict: c.verdict,
      feasible: c.feasible, violations: c.violations, result: c.result, now: spec.now,
    });
    delete c._overrides;
  }

  const feasible = candidates.filter((c) => c.feasible);
  const front = paretoFront(feasible, objectives);
  const frontIds = new Set(front.map((c) => c.id));
  for (const c of candidates) c.onParetoFront = frontIds.has(c.id);

  const selection = selectWinner(front, objectives, spec.select);
  if (selection.error) return { ok: false, errors: [selection.error] };

  return {
    ok: true, optimizeVersion: OPTIMIZE_VERSION, chainDigest,
    objectives, constraints, requirePass,
    candidates,
    pareto: front.map((c) => c.id),
    winner: selection.winner ? {
      id: selection.winner.id, inputs: selection.winner.inputs,
      objectives: selection.winner.objectives, metrics: selection.winner.metrics,
      steps: selection.winner.steps, receipt: selection.winner.receipt,
      ...(selection.score != null ? { score: selection.score } : {}),
      rationale: selection.rationale,
    } : null,
    winnerRationale: selection.rationale,
    counts: { planned, evaluated: candidates.length, feasible: feasible.length, pareto: front.length },
    partial,
    ...(partial ? { partialReason: `candidate cap ${maxCandidates} reached: evaluated the first ${candidates.length} of ${planned} planned candidates in sweep order — the front covers only the evaluated subset` } : {}),
    note: (requirePass
      ? "Feasible = chain verdict PASS plus stated constraints. "
      : "Feasible = stated constraints only (requirePass:false was stated — FAIL/NOT_COMPUTED candidates can win; their verdicts ride on each candidate). ")
      + "Pareto front is over feasible candidates only. "
      + "Every candidate receipt digest covers its varied inputs, objectives and verdict; winner.steps can seed a design branch.",
  };
}
