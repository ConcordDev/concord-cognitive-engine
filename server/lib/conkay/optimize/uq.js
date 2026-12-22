// server/lib/conkay/optimize/uq.js
//
// Uncertainty quantification over a compose chain (NEXT-GEN-AUDIT item 2:
// "margin distributions not point PASS"). Stated input distributions —
// normal / uniform / triangular, every parameter a typed quantity — are
// sampled with a seeded deterministic RNG, each sample runs the real
// runChain, and the worst margin (min(capacity/demand) − 1 over the
// chain's checks) is reported as a distribution: mean, sd, p5/p50/p95 and
// P(fail). Same seed + same spec = same samples, byte for byte.
//
// Honesty rules:
//  - Distribution parameters are typed quantities; a bare nonzero number
//    for a dimensioned port is refused, exactly as in the sweep.
//  - Samples are never clamped or resampled to keep them physical. A
//    normal draw that makes a thickness negative runs as drawn and lands
//    in FAIL / NOT_COMPUTED, counted and named — P(fail) is over every
//    sample drawn, not over the convenient ones.
//  - P(fail) (verdict FAIL) and P(not computed) are reported separately;
//    P(margin < 0) is over samples that produced a margin, with the count
//    stated. A chain with no margin-bearing check is refused up front:
//    there is no margin distribution to report.
//  - The sample cap truncates honestly (partial:true, requested vs run).
//  - Correlations (optional) are a Gaussian copula: correlated standard
//    normals via Cholesky (matrix must be positive-semidefinite or the
//    spec refuses), mapped through each distribution's inverse CDF.
//    Seeded like everything else; empirical input correlations are
//    reported so the coupling is checkable, not just claimed.

import { runChain, validateChain } from "../compose/chain.js";
import { siSymbol } from "../units/universal.js";
import { canonicalJson, digestOnlyReceipt, sha256Hex } from "../../receipts/attest.js";
import { parseTypedQuantity, resolveInputPort, applyOverrides, extractMetrics, OPTIMIZE_VERSION } from "./core.js";

export const DEFAULT_SAMPLES = 500;
export const MAX_SAMPLES = 5000;
export const MIN_SAMPLES = 20;

/**
 * Deterministic RNG (mulberry32). Seed may be a number or a string
 * (hashed). Returns uniform draws in (0, 1) — never exactly 0 or 1, so
 * Box–Muller and inverse-CDF sampling never see log(0).
 */
export function makeRng(seed = 1) {
  let a = typeof seed === "string"
    ? parseInt(sha256Hex(seed).slice(0, 8), 16) >>> 0
    : (Number(seed) >>> 0);
  if (a === 0) a = 1;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const u = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return u === 0 ? Number.EPSILON : u;
  };
}

/** One draw (SI) from a normalized distribution { kind, …params in SI }. */
export function sampleDistribution(dist, rng, spare = {}) {
  if (dist.kind === "uniform") return dist.min + (dist.max - dist.min) * rng();
  if (dist.kind === "triangular") {
    const u = rng(), { min, mode, max } = dist;
    const cut = (mode - min) / (max - min);
    return u < cut
      ? min + Math.sqrt(u * (max - min) * (mode - min))
      : max - Math.sqrt((1 - u) * (max - min) * (max - mode));
  }
  // normal, Box–Muller with a cached spare so the stream is one sequence
  if (spare.z != null) { const z = spare.z; spare.z = null; return dist.mean + dist.sd * z; }
  const r = Math.sqrt(-2 * Math.log(rng())), theta = 2 * Math.PI * rng();
  spare.z = r * Math.sin(theta);
  return dist.mean + dist.sd * r * Math.cos(theta);
}

function normalizeDistribution(steps, spec, i, errors) {
  const where = `distributions[${i}]`;
  const target = resolveInputPort(steps, spec, where, errors);
  if (!target) return null;
  const dim = target.port.dim;
  const kind = spec?.dist || spec?.kind;
  const param = (name) => spec?.[name] == null
    ? (errors.push(`${where}: ${kind} distribution needs ${name} (a ${dim} quantity)`), null)
    : parseTypedQuantity(spec[name], dim, `${where}.${name} (${target.stepId}.${target.portName})`, errors);
  let dist = null;
  if (kind === "normal") {
    const mean = param("mean"), sd = param("sd");
    if (mean && sd) {
      if (!(sd.si > 0)) errors.push(`${where}.sd: must be positive`);
      else dist = { kind, mean: mean.si, sd: sd.si };
    }
  } else if (kind === "uniform") {
    const min = param("min"), max = param("max");
    if (min && max) {
      if (!(min.si < max.si)) errors.push(`${where}: uniform min must be below max`);
      else dist = { kind, min: min.si, max: max.si };
    }
  } else if (kind === "triangular") {
    const min = param("min"), mode = param("mode"), max = param("max");
    if (min && mode && max) {
      if (!(min.si < max.si)) errors.push(`${where}: triangular min must be below max`);
      else if (mode.si < min.si || mode.si > max.si) errors.push(`${where}: triangular mode must lie between min and max`);
      else dist = { kind, min: min.si, mode: mode.si, max: max.si };
    }
  } else {
    errors.push(`${where}: dist must be "normal", "uniform" or "triangular"`);
  }
  if (!dist) return null;
  return { ...target, dist,
    summary: { step: target.stepId, port: target.portName, dist: kind, unit: siSymbol(dim),
      ...Object.fromEntries(Object.entries(dist).filter(([k]) => k !== "kind")) } };
}

const quantile = (sorted, q) => {
  const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
};

/** Distribution summary: mean, sd, min/max, p5/p50/p95 (linear-interpolated quantiles). */
export function summarize(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  return {
    n: values.length, mean, sd: Math.sqrt(variance),
    min: sorted[0], max: sorted[sorted.length - 1],
    p5: quantile(sorted, 0.05), p50: quantile(sorted, 0.5), p95: quantile(sorted, 0.95),
  };
}

/** Standard normal CDF (erf approximation, |eps| < 1.5e-7). */
export function normalCdf(z) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t
    - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

/** Inverse CDF draw from a normalized distribution at u in (0,1), z = Φ⁻¹(u) supplied. */
export function inverseCdf(dist, u, z) {
  if (dist.kind === "normal") return dist.mean + dist.sd * z;
  if (dist.kind === "uniform") return dist.min + (dist.max - dist.min) * u;
  const { min, mode, max } = dist;
  const cut = (mode - min) / (max - min);
  return u < cut
    ? min + Math.sqrt(u * (max - min) * (mode - min))
    : max - Math.sqrt((1 - u) * (max - min) * (max - mode));
}

/**
 * Normalize correlations: matrix [[rho...]] in distribution order, or
 * pairs [{a:"step.port", b:"step.port", rho}]. Returns { matrix,
 * cholesky } or pushes named errors (non-PSD refuses — a correlation
 * matrix that cannot exist must not sample).
 */
export function normalizeCorrelations(dists, spec, errors) {
  const n = dists.length;
  const identity = () => Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  if (spec == null) return { matrix: identity(), cholesky: identity(), stated: false };
  let matrix = identity();
  if (Array.isArray(spec) && spec.length && Array.isArray(spec[0])) {
    if (spec.length !== n || spec.some((row) => !Array.isArray(row) || row.length !== n)) {
      errors.push(`correlations matrix must be ${n}x${n} (distribution order)`);
      return null;
    }
    matrix = spec.map((row) => [...row]);
  } else if (Array.isArray(spec)) {
    const indexOf = (ref) => dists.findIndex((d) => `${d.stepId}.${d.portName}` === ref);
    for (const [i, pair] of spec.entries()) {
      const a = indexOf(pair?.a), b = indexOf(pair?.b);
      if (a < 0 || b < 0 || a === b) {
        errors.push(`correlations[${i}]: a/b must name two different distributions (step.port)`);
        continue;
      }
      if (!Number.isFinite(pair.rho) || Math.abs(pair.rho) > 1) {
        errors.push(`correlations[${i}].rho must be in [-1, 1]`);
        continue;
      }
      matrix[a][b] = pair.rho;
      matrix[b][a] = pair.rho;
    }
    if (errors.length) return null;
  } else {
    errors.push("correlations: matrix [[rho]] or pairs [{a, b, rho}]");
    return null;
  }
  for (let i = 0; i < n; i++) {
    if (matrix[i][i] !== 1) { errors.push(`correlations[${i}][${i}] must be 1`); return null; }
    for (let j = 0; j < n; j++) {
      if (!Number.isFinite(matrix[i][j]) || Math.abs(matrix[i][j]) > 1) {
        errors.push(`correlations[${i}][${j}] must be in [-1, 1]`); return null;
      }
      if (Math.abs(matrix[i][j] - matrix[j][i]) > 1e-12) {
        errors.push("correlations matrix must be symmetric"); return null;
      }
    }
  }
  // Cholesky; a non-positive pivot is a non-PSD matrix — refuse.
  const L = Array.from({ length: n }, () => Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = matrix[i][j];
      for (let k = 0; k < j; k++) sum -= L[i][k] * L[j][k];
      if (i === j) {
        if (!(sum > 1e-12)) {
          errors.push("correlations matrix is not positive-definite — those correlations cannot coexist; refusing to sample");
          return null;
        }
        L[i][j] = Math.sqrt(sum);
      } else L[i][j] = sum / L[j][j];
    }
  }
  return { matrix, cholesky: L, stated: true };
}

/**
 * Run UQ over a chain.
 *
 * runUQ({ steps, distributions, samples?, seed?, now? })
 *   distributions: [{ step, port, dist: "normal", mean: "2000 N", sd: "200 N" } |
 *                   { target: "bend.load", dist: "uniform", min, max } |
 *                   { …, dist: "triangular", min, mode, max }]
 *
 * Returns { ok, margin: {mean,sd,p5,p50,p95,…}, pFail, pNotComputed,
 *           pMarginNegative, counts, receipt, … } or { ok:false, errors }.
 */
export function runUQ(spec = {}) {
  const errors = [];
  const steps = spec.steps;
  if (!Array.isArray(steps) || !steps.length) return { ok: false, errors: ["steps: a compose chain (array of steps) is required"] };
  if (!Array.isArray(spec.distributions) || !spec.distributions.length) {
    return { ok: false, errors: ["distributions: at least one { step, port, dist, … } is required"] };
  }
  const requested = spec.samples ?? DEFAULT_SAMPLES;
  if (!Number.isInteger(requested) || requested < MIN_SAMPLES) {
    return { ok: false, errors: [`samples: integer of at least ${MIN_SAMPLES} (fewer cannot support p5/p95)`] };
  }
  const samples = Math.min(requested, MAX_SAMPLES);
  const partial = requested > samples;
  const seed = spec.seed ?? 1;
  if (!(typeof seed === "string" && seed.length) && !Number.isFinite(seed)) {
    return { ok: false, errors: ["seed: a finite number or a non-empty string"] };
  }

  const dists = spec.distributions.map((d, i) => normalizeDistribution(steps, d, i, errors)).filter(Boolean);
  const seen = new Set();
  for (const d of dists) {
    const key = `${d.stepId}.${d.portName}`;
    if (seen.has(key)) errors.push(`distributions: ${key} has two distributions`);
    seen.add(key);
  }
  const corr = errors.length ? null : normalizeCorrelations(dists, spec.correlations, errors);
  if (errors.length) return { ok: false, errors };

  // Preflight at the distribution centres: the base chain must validate,
  // and it must carry a margin — otherwise there is no distribution to
  // report and sampling would manufacture one.
  const centre = dists.map((d) => ({ ...d, si: d.dist.kind === "normal" ? d.dist.mean
    : d.dist.kind === "triangular" ? d.dist.mode : (d.dist.min + d.dist.max) / 2 }));
  const centreSteps = applyOverrides(steps, centre);
  const validation = validateChain(centreSteps);
  if (!validation.ok || validation.questions.length) {
    return { ok: false, errors: [...validation.errors,
      ...validation.questions.map((q) => `missing input: ${q.ask}`)] };
  }
  const nominal = runChain(centreSteps);
  if (extractMetrics(nominal).margin == null) {
    return { ok: false, errors: ["this chain carries no margin (no check reports demand/capacity at the distribution centres) — there is no margin distribution to report; add a margin-bearing check (e.g. structural.plate-bending)"] };
  }

  const rng = makeRng(seed);
  const spare = {};
  const margins = [];
  const inputSamples = dists.map(() => []);
  let pass = 0, fail = 0, notComputed = 0, noMargin = 0;
  const drawStandardNormal = () => {
    if (spare.z != null) { const z = spare.z; spare.z = null; return z; }
    const r = Math.sqrt(-2 * Math.log(rng())), theta = 2 * Math.PI * rng();
    spare.z = r * Math.sin(theta);
    return r * Math.cos(theta);
  };
  for (let i = 0; i < samples; i++) {
    let overrides;
    if (corr.stated) {
      // Gaussian copula: independent z -> correlated z (Cholesky) ->
      // u = Φ(z) -> inverse CDF per distribution.
      const indep = dists.map(() => drawStandardNormal());
      const zCorr = dists.map((_, row) =>
        corr.cholesky[row].reduce((sum, l, k) => sum + l * indep[k], 0));
      overrides = dists.map((d, k) => ({
        ...d, si: inverseCdf(d.dist, Math.min(1 - 1e-12, Math.max(1e-12, normalCdf(zCorr[k]))), zCorr[k]),
      }));
    } else {
      overrides = dists.map((d) => ({ ...d, si: sampleDistribution(d.dist, rng, spare) }));
    }
    overrides.forEach((o, k) => inputSamples[k].push(o.si));
    const result = runChain(applyOverrides(steps, overrides));
    if (result.verdict === "PASS") pass++;
    else if (result.verdict === "FAIL") fail++;
    else notComputed++;
    const margin = extractMetrics(result).margin;
    if (margin == null || !Number.isFinite(margin)) noMargin++;
    else margins.push(margin);
  }

  const marginSummary = summarize(margins);
  const pMarginNegative = margins.length
    ? margins.filter((m) => m < 0).length / margins.length : null;
  const empiricalCorrelation = dists.map((_, i) => dists.map((_, j) => {
    if (i === j) return 1;
    const a = inputSamples[i], b = inputSamples[j];
    const ma = a.reduce((s, v) => s + v, 0) / a.length;
    const mb = b.reduce((s, v) => s + v, 0) / b.length;
    let cov = 0, va = 0, vb = 0;
    for (let k = 0; k < a.length; k++) { cov += (a[k] - ma) * (b[k] - mb); va += (a[k] - ma) ** 2; vb += (b[k] - mb) ** 2; }
    return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : null;
  }));
  const chainDigest = sha256Hex(canonicalJson(steps));
  const body = {
    receiptSchema: "conkay-optimize-uq/1",
    kind: "conkay.optimize.uq",
    optimizeVersion: OPTIMIZE_VERSION,
    // Seed type rides along: numeric 1 and string "1" are different RNG
    // streams, so a receipt recording only "1" could not be reproduced.
    chainDigest, seed: String(seed), seedType: typeof seed,
    distributions: dists.map((d) => d.summary),
    correlations: corr.stated ? corr.matrix : null,
    empiricalInputCorrelation: empiricalCorrelation,
    samplesRequested: requested, samplesRun: samples, partial,
    counts: { pass, fail, notComputed, noMargin },
    margin: marginSummary,
    pFail: fail / samples, pNotComputed: notComputed / samples, pMarginNegative,
  };
  return {
    ok: true, ...body,
    receipt: digestOnlyReceipt(body, spec.now ? { now: spec.now } : {}),
    note: "Margin is min(capacity/demand) − 1 over the chain's checks; margin < 0 is a failed check. "
      + "P(fail) is over every sample drawn (samples are never clamped or resampled); "
      + "P(margin<0) is over samples that produced a margin. Same seed and spec reproduce the same samples."
      + (corr.stated ? " Correlations sampled via Gaussian copula; empiricalInputCorrelation is the realized coupling." : ""),
  };
}
