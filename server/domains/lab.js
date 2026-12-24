// server/domains/lab.js
// Domain actions for laboratory work: experiment design, calibration curves,
// sample tracking, and assay analysis with quality control.

// Multi-user lab roles/permissions (PI / tech / guest) reuse the existing
// org/membership substrate (server/lib/world-organizations.js) instead of a
// new parallel permissions layer — that substrate already has a "lab" org
// type and 4 member roles. See the LAB_TIER_* mapping below.
import { sourceOf } from "../lib/handoff/source.js";
import { guardAnonWrites, refuseAnonWrite } from "../lib/lens-authz.js";
import { cachedFetchJson } from "../lib/external-fetch.js";
import { createNotification } from "../emergent/social-layer.js";
import { endpointOf, labPerson, parseGhs, runAsPage, sealHolds, sealOf, testStepsFor } from "../lib/lab-bench.js";
import {
  createOrganization,
  getOrganization,
  joinOrganization,
  leaveOrganization,
  getOrgMembers,
  getOrgsForUser,
  setMemberRole,
} from "../lib/world-organizations.js";

export default function registerLabActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  /**
   * calibrationCurve
   * Fit a calibration curve from standard measurements and use it to
   * compute unknown concentrations.
   * artifact.data.standards = [{ concentration, response }]
   * artifact.data.unknowns = [{ id, response }] (optional)
   * params.model: "linear" | "quadratic" | "4PL" (default "linear")
   */
  registerLensAction("lab", "calibrationCurve", (ctx, artifact, params) => {
  try {
    // Bench Analysis room sends user-entered standards via params (lensRun
    // input); artifact.data remains the agent/DTU path. Same computation.
    const standards = artifact.data?.standards?.length ? artifact.data.standards : (params.standards || []);
    if (standards.length < 2) return { ok: false, error: "Need at least 2 standard points." };

    const model = params.model || "linear";
    const unknowns = artifact.data?.unknowns?.length ? artifact.data.unknowns : (params.unknowns || []);
    const r = v => Math.round(v * 100000) / 100000;

    const xs = standards.map(s => s.concentration);
    const ys = standards.map(s => s.response);
    const n = xs.length;

    let predict, equation, coefficients, rSquared;

    if (model === "linear") {
      // y = mx + b
      const sumX = xs.reduce((s, x) => s + x, 0);
      const sumY = ys.reduce((s, y) => s + y, 0);
      const sumXY = xs.reduce((s, x, i) => s + x * ys[i], 0);
      const sumX2 = xs.reduce((s, x) => s + x * x, 0);
      const m = (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX);
      const b = (sumY - m * sumX) / n;
      coefficients = { slope: r(m), intercept: r(b) };
      equation = `response = ${r(m)} × concentration + ${r(b)}`;
      predict = (resp) => m !== 0 ? (resp - b) / m : null;

      const yMean = sumY / n;
      const ssRes = ys.reduce((s, y, i) => s + Math.pow(y - (m * xs[i] + b), 2), 0);
      const ssTot = ys.reduce((s, y) => s + Math.pow(y - yMean, 2), 0);
      rSquared = ssTot > 0 ? 1 - ssRes / ssTot : 0;
    } else if (model === "quadratic") {
      // y = ax² + bx + c via normal equations
      const S = (fn) => xs.reduce((s, x, i) => s + fn(x, ys[i], i), 0);
      const sx = S(x => x, 0), sx2 = S(x => x * x, 0), sx3 = S(x => x * x * x, 0), sx4 = S(x => x * x * x * x, 0);
      const sy = S((_, y) => y, 0), sxy = S((x, y) => x * y, 0), sx2y = S((x, y) => x * x * y, 0);

      // Solve 3x3 system [n,sx,sx2; sx,sx2,sx3; sx2,sx3,sx4] * [c,b,a] = [sy,sxy,sx2y]
      const M = [[n, sx, sx2, sy], [sx, sx2, sx3, sxy], [sx2, sx3, sx4, sx2y]];
      // Gaussian elimination
      for (let col = 0; col < 3; col++) {
        let maxR = col;
        for (let row = col + 1; row < 3; row++) if (Math.abs(M[row][col]) > Math.abs(M[maxR][col])) maxR = row;
        [M[col], M[maxR]] = [M[maxR], M[col]];
        for (let row = col + 1; row < 3; row++) {
          const factor = M[row][col] / M[col][col];
          for (let j = col; j < 4; j++) M[row][j] -= factor * M[col][j];
        }
      }
      const c = M[2][3] / M[2][2];
      const b2 = (M[1][3] - M[1][2] * c) / M[1][1];
      const a2 = (M[0][3] - M[0][2] * c - M[0][1] * b2) / M[0][0];
      // a2=c, b2=b, c=a in ax²+bx+c
      coefficients = { a: r(c), b: r(b2), c: r(a2) };
      equation = `response = ${r(c)}x² + ${r(b2)}x + ${r(a2)}`;
      predict = (resp) => {
        // Solve ax² + bx + (c - resp) = 0
        const disc = b2 * b2 - 4 * c * (a2 - resp);
        if (disc < 0) return null;
        const x1 = (-b2 + Math.sqrt(disc)) / (2 * c);
        const x2 = (-b2 - Math.sqrt(disc)) / (2 * c);
        return x1 >= 0 ? x1 : x2 >= 0 ? x2 : x1; // prefer positive
      };

      const yMean = sy / n;
      const ssRes = ys.reduce((s, y, i) => s + Math.pow(y - (c * xs[i] * xs[i] + b2 * xs[i] + a2), 2), 0);
      const ssTot = ys.reduce((s, y) => s + Math.pow(y - yMean, 2), 0);
      rSquared = ssTot > 0 ? 1 - ssRes / ssTot : 0;
    } else if (model === "4PL") {
      // 4-Parameter Logistic: y = D + (A - D) / (1 + (x/C)^B)
      // Fit via iterative least squares (simplified)
      const minY = Math.min(...ys), maxY = Math.max(...ys);
      const minX = Math.min(...xs), maxX = Math.max(...xs);

      // Initial guesses
      let A = minY, D = maxY, C = (minX + maxX) / 2, B = 1;

      // Simple gradient descent (50 iterations)
      for (let iter = 0; iter < 50; iter++) {
        const lr = 0.001 / (1 + iter * 0.1);
        let dA = 0, dB = 0, dC = 0, dD = 0;

        for (let i = 0; i < n; i++) {
          const x = Math.max(xs[i], 1e-10);
          const xc = x / C;
          const xcB = Math.pow(xc, B);
          const denom = 1 + xcB;
          const predicted = D + (A - D) / denom;
          const error = ys[i] - predicted;

          dA += error * (1 / denom);
          dD += error * (1 - 1 / denom);
          dB += error * (A - D) * xcB * Math.log(xc) / (denom * denom);
          dC += error * (A - D) * B * xcB / (C * denom * denom);
        }

        A += lr * dA;
        B += lr * dB * 10;
        C += lr * dC;
        D += lr * dD;
      }

      coefficients = { A: r(A), B: r(B), C: r(C), D: r(D) };
      equation = `response = ${r(D)} + (${r(A)} - ${r(D)}) / (1 + (x/${r(C)})^${r(B)})`;

      predict = (resp) => {
        // Solve for x: x = C * ((A-D)/(y-D) - 1)^(1/B)
        const ratio = (A - D) / (resp - D) - 1;
        if (ratio <= 0) return null;
        return C * Math.pow(ratio, 1 / B);
      };

      const yMean = ys.reduce((s, y) => s + y, 0) / n;
      const ssRes = ys.reduce((s, y, i) => {
        const x = Math.max(xs[i], 1e-10);
        const pred = D + (A - D) / (1 + Math.pow(x / C, B));
        return s + Math.pow(y - pred, 2);
      }, 0);
      const ssTot = ys.reduce((s, y) => s + Math.pow(y - yMean, 2), 0);
      rSquared = ssTot > 0 ? 1 - ssRes / ssTot : 0;
    } else {
      return { ok: false, error: `Unknown model "${model}". Use: linear, quadratic, 4PL.` };
    }

    // Compute unknown concentrations
    const computed = unknowns.map(u => {
      const conc = predict(u.response);
      return {
        id: u.id, response: u.response,
        computedConcentration: conc != null ? r(conc) : null,
        withinRange: conc != null && conc >= Math.min(...xs) && conc <= Math.max(...xs),
      };
    });

    // Residuals for standards
    const residuals = standards.map(s => {
      const predictedConc = predict(s.response);
      const accuracy = predictedConc != null && s.concentration > 0
        ? Math.round(Math.abs(predictedConc / s.concentration - 1) * 10000) / 100
        : null;
      return { concentration: s.concentration, response: s.response, backCalculated: predictedConc != null ? r(predictedConc) : null, errorPercent: accuracy };
    });

    // LOD/LOQ estimates (3σ and 10σ of blank)
    const blankStd = standards.filter(s => s.concentration === 0);
    let lod = null, loq = null;
    if (blankStd.length > 0 && model === "linear") {
      const blankResponse = blankStd[0].response;
      const residualStd = Math.sqrt(residuals.reduce((s, r) => s + Math.pow(r.errorPercent || 0, 2), 0) / residuals.length) / 100;
      const slope = coefficients.slope;
      if (slope > 0) {
        lod = r(3 * residualStd * blankResponse / slope);
        loq = r(10 * residualStd * blankResponse / slope);
      }
    }

    artifact.data.calibration = { model, rSquared: r(rSquared), coefficients };

    return {
      ok: true, result: {
        model, equation, coefficients,
        rSquared: r(rSquared),
        fitQuality: rSquared > 0.99 ? "excellent" : rSquared > 0.95 ? "good" : rSquared > 0.9 ? "acceptable" : "poor",
        standardResiduals: residuals,
        unknownResults: computed,
        limits: { lod, loq },
        range: { min: r(Math.min(...xs)), max: r(Math.max(...xs)) },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * qcAnalysis
   * Quality control analysis using Westgard rules on control measurements.
   * artifact.data.controls = [{ value, timestamp?, level? }]
   * artifact.data.targetMean, artifact.data.targetSD
   */
  registerLensAction("lab", "qcAnalysis", (ctx, artifact, params) => {
  try {
    const controls = artifact.data?.controls?.length ? artifact.data.controls : (params.controls || []);
    if (controls.length < 2) return { ok: false, error: "Need at least 2 control measurements." };

    const targetMean = artifact.data?.targetMean ?? params.targetMean;
    const targetSD = artifact.data?.targetSD ?? params.targetSD;

    const values = controls.map(c => c.value);
    const n = values.length;

    // Compute statistics
    const mean = values.reduce((s, v) => s + v, 0) / n;
    const sd = Math.sqrt(values.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / (n - 1));

    const refMean = targetMean ?? mean;
    const refSD = targetSD ?? sd;

    const r = v => Math.round(v * 10000) / 10000;

    // Z-scores
    const zScores = values.map(v => refSD > 0 ? (v - refMean) / refSD : 0);

    // Westgard rules evaluation
    const violations = [];

    for (let i = 0; i < n; i++) {
      const z = zScores[i];

      // 1-2s warning: single observation > 2 SD
      if (Math.abs(z) > 2 && Math.abs(z) <= 3) {
        violations.push({ rule: "1-2s", index: i, value: values[i], zScore: r(z), severity: "warning" });
      }

      // 1-3s: single observation > 3 SD
      if (Math.abs(z) > 3) {
        violations.push({ rule: "1-3s", index: i, value: values[i], zScore: r(z), severity: "reject" });
      }

      // 2-2s: two consecutive > 2 SD in same direction
      if (i > 0 && Math.abs(zScores[i]) > 2 && Math.abs(zScores[i - 1]) > 2) {
        if (Math.sign(zScores[i]) === Math.sign(zScores[i - 1])) {
          violations.push({ rule: "2-2s", indices: [i - 1, i], severity: "reject" });
        }
      }

      // R-4s: range of two consecutive > 4 SD
      if (i > 0) {
        const range = Math.abs(zScores[i] - zScores[i - 1]);
        if (range > 4) {
          violations.push({ rule: "R-4s", indices: [i - 1, i], range: r(range), severity: "reject" });
        }
      }

      // 4-1s: four consecutive > 1 SD in same direction
      if (i >= 3) {
        const last4 = zScores.slice(i - 3, i + 1);
        if (last4.every(z => z > 1) || last4.every(z => z < -1)) {
          violations.push({ rule: "4-1s", indices: [i - 3, i - 2, i - 1, i], severity: "warning" });
        }
      }

      // 10-x: ten consecutive on same side of mean
      if (i >= 9) {
        const last10 = zScores.slice(i - 9, i + 1);
        if (last10.every(z => z > 0) || last10.every(z => z < 0)) {
          violations.push({ rule: "10-x", indices: Array.from({ length: 10 }, (_, j) => i - 9 + j), severity: "reject" });
        }
      }
    }

    // Remove duplicate rule violations
    const uniqueViolations = [];
    const seen = new Set();
    for (const v of violations) {
      const key = `${v.rule}-${v.index ?? v.indices?.join(",")}`;
      if (!seen.has(key)) { seen.add(key); uniqueViolations.push(v); }
    }

    // CV% (coefficient of variation)
    const cv = refMean !== 0 ? Math.abs(sd / refMean) * 100 : 0;

    // Bias
    const bias = refMean !== 0 ? ((mean - refMean) / refMean) * 100 : 0;

    // Total Allowable Error estimate
    const tae = Math.abs(bias) + 2 * cv;

    const inControl = uniqueViolations.filter(v => v.severity === "reject").length === 0;

    return {
      ok: true, result: {
        inControl,
        statistics: {
          n, mean: r(mean), sd: r(sd), cv: r(cv) + "%",
          targetMean: r(refMean), targetSD: r(refSD),
          bias: r(bias) + "%",
          totalAllowableError: r(tae) + "%",
        },
        westgardViolations: uniqueViolations,
        violationCount: uniqueViolations.length,
        rejectCount: uniqueViolations.filter(v => v.severity === "reject").length,
        warningCount: uniqueViolations.filter(v => v.severity === "warning").length,
        zScores: zScores.map(z => r(z)),
        leveyJennings: values.map((v, i) => ({
          index: i, value: v, zScore: r(zScores[i]),
          timestamp: controls[i].timestamp,
          zone: Math.abs(zScores[i]) > 3 ? "out-of-control"
            : Math.abs(zScores[i]) > 2 ? "warning"
              : Math.abs(zScores[i]) > 1 ? "zone-2" : "zone-1",
        })),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * sampleTracker
   * Track sample chain of custody and compute turnaround times.
   * artifact.data.samples = [{ id, type, receivedAt, steps: [{ action, timestamp, operator?, result? }] }]
   */
  registerLensAction("lab", "sampleTracker", (ctx, artifact, params) => {
  try {
    const samples = artifact.data?.samples?.length ? artifact.data.samples : (params.samples || []);
    // INC-SWEEP lab F3 — empty sample set is a refusal, not ok:true "No samples."
    if (samples.length === 0) return { ok: false, error: "samples required" };

    const analyzed = samples.map(s => {
      const steps = s.steps || [];
      const received = s.receivedAt ? new Date(s.receivedAt) : null;
      const lastStep = steps.length > 0 ? steps[steps.length - 1] : null;
      const completed = lastStep?.action === "reported" || lastStep?.action === "completed";

      // Turnaround time
      let tatMinutes = null;
      if (received && lastStep?.timestamp) {
        tatMinutes = Math.round((new Date(lastStep.timestamp) - received) / 60000);
      }

      // Step-to-step durations
      const stepDurations = [];
      for (let i = 1; i < steps.length; i++) {
        const duration = (new Date(steps[i].timestamp) - new Date(steps[i - 1].timestamp)) / 60000;
        stepDurations.push({
          from: steps[i - 1].action,
          to: steps[i].action,
          minutes: Math.round(duration * 100) / 100,
        });
      }

      // Chain of custody (unique operators)
      const operators = [...new Set(steps.map(st => st.operator).filter(Boolean))];

      return {
        id: s.id, type: s.type,
        receivedAt: s.receivedAt,
        status: completed ? "completed" : steps.length > 0 ? steps[steps.length - 1].action : "received",
        stepCount: steps.length,
        turnaroundMinutes: tatMinutes,
        turnaroundHours: tatMinutes != null ? Math.round(tatMinutes / 60 * 100) / 100 : null,
        stepDurations,
        operators,
        chainOfCustodyComplete: operators.length > 0 && steps.every(st => st.operator),
        bottleneck: stepDurations.length > 0 ? stepDurations.sort((a, b) => b.minutes - a.minutes)[0] : null,
      };
    });

    // Aggregate stats
    const completedSamples = analyzed.filter(s => s.status === "completed");
    const tats = completedSamples.map(s => s.turnaroundMinutes).filter(t => t != null);
    const avgTAT = tats.length > 0 ? tats.reduce((s, t) => s + t, 0) / tats.length : null;
    const medianTAT = tats.length > 0 ? tats.sort((a, b) => a - b)[Math.floor(tats.length / 2)] : null;

    // Type distribution
    const typeDistribution = {};
    for (const s of analyzed) {
      typeDistribution[s.type || "unknown"] = (typeDistribution[s.type || "unknown"] || 0) + 1;
    }

    // Status distribution
    const statusDistribution = {};
    for (const s of analyzed) {
      statusDistribution[s.status] = (statusDistribution[s.status] || 0) + 1;
    }

    // Common bottleneck steps
    const bottleneckSteps = {};
    for (const s of analyzed) {
      if (s.bottleneck) {
        const key = `${s.bottleneck.from} → ${s.bottleneck.to}`;
        bottleneckSteps[key] = (bottleneckSteps[key] || 0) + 1;
      }
    }

    return {
      ok: true, result: {
        samples: analyzed,
        totalSamples: samples.length,
        completedCount: completedSamples.length,
        inProgressCount: analyzed.filter(s => s.status !== "completed").length,
        turnaroundStats: {
          avgMinutes: avgTAT != null ? Math.round(avgTAT) : null,
          medianMinutes: medianTAT,
          avgHours: avgTAT != null ? Math.round(avgTAT / 60 * 100) / 100 : null,
        },
        typeDistribution,
        statusDistribution,
        commonBottlenecks: Object.entries(bottleneckSteps).sort((a, b) => b[1] - a[1]).slice(0, 5)
          .map(([step, count]) => ({ step, frequency: count })),
        custodyCompliance: Math.round((analyzed.filter(s => s.chainOfCustodyComplete).length / analyzed.length) * 100),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * experimentDesign
   * Generate a factorial or randomized experimental design.
   * artifact.data.factors = [{ name, levels: string[] }]
   * params.type: "full-factorial" | "fractional" | "randomized-block"
   * params.replicates (default 1)
   */
  registerLensAction("lab", "experimentDesign", (ctx, artifact, params) => {
  try {
    const factors = artifact.data?.factors?.length ? artifact.data.factors : (params.factors || []);
    if (factors.length === 0) return { ok: false, error: "No factors defined." };

    const type = params.type || "full-factorial";
    const replicates = params.replicates || 1;

    // Full factorial: all combinations
    function cartesianProduct(arrays) {
      return arrays.reduce((acc, arr) =>
        acc.flatMap(combo => arr.map(item => [...combo, item])),
        [[]]
      );
    }

    const levelArrays = factors.map(f => f.levels || []);
    let runs;

    if (type === "full-factorial") {
      const combinations = cartesianProduct(levelArrays);
      runs = [];
      for (let rep = 0; rep < replicates; rep++) {
        for (const combo of combinations) {
          const run = { replicate: rep + 1 };
          factors.forEach((f, i) => { run[f.name] = combo[i]; });
          runs.push(run);
        }
      }
    } else if (type === "fractional") {
      // Half-fraction by the defining relation: keep the combinations whose level
      // numbers add up to an even total (for 2 levels, I = ABC...). Every level of every
      // factor still appears equally often. Taking every other row did not do that: with
      // an even number of levels it left the last factor stuck on one level.
      const every = cartesianProduct(levelArrays.map(levels => levels.map((value, n) => ({ value, n }))));
      const selected = every
        .filter(combo => every.length <= 4 || combo.reduce((sum, c) => sum + c.n, 0) % 2 === 0)
        .map(combo => combo.map(c => c.value));

      runs = [];
      for (let rep = 0; rep < replicates; rep++) {
        for (const combo of selected) {
          const run = { replicate: rep + 1 };
          factors.forEach((f, i) => { run[f.name] = combo[i]; });
          runs.push(run);
        }
      }
    } else if (type === "randomized-block") {
      const combinations = cartesianProduct(levelArrays);
      runs = [];
      for (let block = 0; block < replicates; block++) {
        // Shuffle within each block
        const shuffled = [...combinations].sort(() => Math.random() - 0.5);
        for (const combo of shuffled) {
          const run = { block: block + 1 };
          factors.forEach((f, i) => { run[f.name] = combo[i]; });
          runs.push(run);
        }
      }
    } else {
      return { ok: false, error: `Unknown design type "${type}". Use: full-factorial, fractional, randomized-block.` };
    }

    // Randomize run order
    const randomized = runs.map((run, i) => ({ runOrder: i + 1, ...run }));

    // Degrees of freedom analysis
    const totalRuns = runs.length;
    const mainEffectsDf = factors.reduce((s, f) => s + (f.levels.length - 1), 0);
    const interactionsDf = factors.length >= 2
      ? factors.reduce((s, f, i) => {
        for (let j = i + 1; j < factors.length; j++) {
          s += (f.levels.length - 1) * (factors[j].levels.length - 1);
        }
        return s;
      }, 0)
      : 0;
    const errorDf = Math.max(0, totalRuns - 1 - mainEffectsDf - interactionsDf);

    // Power estimate (rough)
    const effectsDetectable = errorDf > 0;

    return {
      ok: true, result: {
        designType: type,
        factors: factors.map(f => ({ name: f.name, levels: f.levels, levelCount: f.levels.length })),
        runs: randomized,
        totalRuns,
        replicates,
        degreesOfFreedom: {
          total: totalRuns - 1,
          mainEffects: mainEffectsDf,
          interactions: interactionsDf,
          error: errorDf,
        },
        canEstimateError: errorDf > 0,
        recommendation: errorDf === 0 && replicates === 1
          ? "Add replicates to estimate experimental error"
          : effectsDetectable ? "Design is adequate for effect estimation" : "Consider adding replicates",
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ─── ELN / LIMS substrate (per-user, STATE-backed) ──────────────────────
  //
  // Persistent lab-bench data: notebook entries, reagent inventory,
  // protocols/SOPs, plate layouts, instrument runs and DNA constructs.
  // Each store is a Map keyed by userId so multi-tenant deploys stay
  // isolated. Every handler is try/catch wrapped and returns a plain
  // { ok, result?, error? } object — never throws.

  function getLabState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.labLens) STATE.labLens = {};
    const L = STATE.labLens;
    for (const k of [
      "notebook", "reagents", "protocols", "plates", "runs", "constructs", "labels",
      // org-shared parallel stores — keyed by orgId instead of userId. Only
      // ever read/written through requireLabOrgAccess()-gated macros below;
      // the per-user stores above are untouched when no orgId is supplied.
      "orgNotebook", "orgReagents", "orgProtocols",
      // pages someone asked this person to witness: userId -> [{ id, store, key }]
      "witnessInbox",
    ]) {
      if (!(L[k] instanceof Map)) L[k] = new Map(); // userId -> Array (org* keyed by orgId -> Array)
    }
    return L;
  }
  function saveLab() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const labId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  // Storage / authz key — always the raw user id.
  const labActor = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  // INC-SWEEP lab F9 — wire label (displayName/username/"member"), never raw uuid.
  // Another person is named from their own account: naming the viewer
  // instead put the reader's name on a page someone else had signed.
  const labPublicActor = (ctx, userId = null) => {
    const actor = ctx?.actor || {};
    const me = actor.userId || ctx?.userId || null;
    const uid = userId || me;
    if (!uid) return "anon";
    if (uid === me) {
      const self = actor.displayName || actor.username;
      if (typeof self === "string" && self.trim()) return self.trim().slice(0, 80);
    }
    const known = labPerson(ctx?.db, uid);
    if (known) return known.name.slice(0, 80);
    return /^(?:user[_-]|[0-9a-f]{8}-[0-9a-f]{4}-)/i.test(uid) ? "member" : uid;
  };
  const labPresentEntry = (ctx, entry) => {
    if (!entry || typeof entry !== "object") return entry;
    if (ctx?.internal === true || ctx?.actor?.internal === true) return entry;
    const out = { ...entry };
    for (const key of ["author", "addedBy", "generatedBy", "ownerId", "userId", "signedBy", "witnessedBy", "witnessRequestedBy"]) {
      if (typeof out[key] === "string" && out[key] && out[key] !== "anon") {
        out[key] = labPublicActor(ctx, out[key]);
      }
    }
    if ("contentHash" in entry || "witnessedBy" in entry) {
      const me = labActor(ctx);
      out.mine = entry.author === me;
      out.canWitness = entry.status === "signed" && !entry.witnessedBy && entry.author !== me && entry.signedBy !== me;
      out.sealHolds = sealHolds(entry);
      out.witness = entry.witnessUserId ? labPublicActor(ctx, entry.witnessUserId) : null;
      delete out.witnessUserId;
      if (entry.addenda) out.addenda = entry.addenda.map((a) => ({ ...a, by: labPublicActor(ctx, a.by) }));
    }
    return out;
  };
  // Runs carry safetyChecks.confirmedBy as a raw account id in storage;
  // present a display label on the wire, never the raw id.
  const labPresentRun = (ctx, run) => {
    if (!run || typeof run !== "object" || !run.safetyChecks) return run;
    if (ctx?.internal === true || ctx?.actor?.internal === true) return run;
    return { ...run, safetyChecks: { ...run.safetyChecks, confirmedBy: labPublicActor(ctx, run.safetyChecks.confirmedBy) } };
  };
  const labClean = (v, max = 400) => String(v == null ? "" : v).trim().slice(0, max);
  const labNum = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const labArr = (L, store, userId) => {
    if (!L[store].has(userId)) L[store].set(userId, []);
    return L[store].get(userId);
  };
  const labFind = (arr, id) => arr.find(x => x.id === id);
  const labTell = (userId, fromUserId, content) => {
    try { if (globalThis._concordSTATE && userId) createNotification(globalThis._concordSTATE, { userId: String(userId), type: "lab-witness", fromUserId, content }); } catch { /* the page still shows it */ }
  };
  // The one place a page is found: your own, your bench's (checked against
  // `cap`), or one you were asked to witness. Returns { entry, arr } or a refusal.
  const labPage = (ctx, L, params, cap) => {
    const userId = labActor(ctx), id = labClean(params.id, 64);
    const orgId = params.orgId ? labClean(params.orgId, 64) : null;
    let store = "notebook", key = userId;
    if (orgId) {
      const gate = requireLabOrgAccess(ctx?.db, orgId, userId, cap);
      if (!gate.ok) return gate;
      store = "orgNotebook"; key = orgId;
    }
    const arr = labArr(L, store, key), entry = labFind(arr, id);
    return entry ? { ok: true, entry, arr, store, key } : { ok: false, error: "entry not found" };
  };
  const labAsked = (L, userId) => labArr(L, "witnessInbox", userId)
    .map((r) => ({ ...r, entry: labFind(labArr(L, r.store, r.key), r.id) }))
    .filter((r) => r.entry && (r.entry.witnessUserId === userId || r.entry.witnessedBy === userId));
  const labUnask = (L, entry) => {
    if (!entry.witnessUserId || !L.witnessInbox.has(entry.witnessUserId)) return;
    L.witnessInbox.set(entry.witnessUserId, L.witnessInbox.get(entry.witnessUserId).filter((r) => r.id !== entry.id));
  };

  /* ── Multi-user lab roles (PI / tech / guest) ──────────────────────────
   *
   * Concord already has a generic organization/membership substrate
   * (server/lib/world-organizations.js) — ORG_TYPES includes "lab" and
   * MEMBER_ROLES is [leader, officer, member, apprentice]. Rather than
   * build a new permissions layer, a "lab" org IS the multi-user lab; this
   * is the single, one-way tier mapping every gated macro below reads:
   *
   *   org role     lab tier   capabilities
   *   ──────────   ────────   ──────────────────────────────────────────
   *   leader       pi         read + edit notebook/inventory/protocols
   *   officer      pi         + manage members (promote/demote)
   *   member       tech       read + edit notebook/inventory, NOT protocols
   *   apprentice   guest      read-only everywhere
   *
   * Org membership/roster data itself lives entirely in
   * world-organizations.js — this file never duplicates it, only maps an
   * org role onto a lab-flavoured tier + capability set.
   */
  const LAB_TIER_BY_ORG_ROLE = Object.freeze({ leader: "pi", officer: "pi", member: "tech", apprentice: "guest" });
  const LAB_ORG_ROLE_BY_TIER = Object.freeze({ pi: "officer", tech: "member", guest: "apprentice" });
  const LAB_TIER_CAPS = Object.freeze({
    pi: Object.freeze({ read: true, editNotebook: true, editInventory: true, editProtocols: true, manageMembers: true }),
    tech: Object.freeze({ read: true, editNotebook: true, editInventory: true, editProtocols: false, manageMembers: false }),
    guest: Object.freeze({ read: true, editNotebook: false, editInventory: false, editProtocols: false, manageMembers: false }),
  });
  function labTierForOrgRole(orgRole) {
    return LAB_TIER_BY_ORG_ROLE[orgRole] || null;
  }

  // requireLabOrgAccess — the single gate every org-scoped lab macro calls
  // before touching org-shared state. Honest failures only, never throws:
  //   org_not_found / not_a_lab_org / not_a_member / insufficient_role
  function requireLabOrgAccess(db, orgId, userId, capKey) {
    const org = getOrganization(db, orgId);
    if (!org) return { ok: false, error: "org_not_found" };
    if (org.type !== "lab") return { ok: false, error: "not_a_lab_org" };
    const members = getOrgMembers(db, orgId);
    const membership = members.find(m => m.userId === userId);
    if (!membership) return { ok: false, error: "not_a_member" };
    const tier = labTierForOrgRole(membership.role) || "guest";
    const caps = LAB_TIER_CAPS[tier];
    if (capKey && !caps[capKey]) return { ok: false, error: "insufficient_role" };
    return { ok: true, tier, orgRole: membership.role, caps, org };
  }

  // lab.org-create — start a new lab org; caller becomes leader (PI tier).
  // Thin wrapper over the existing org substrate — no parallel roster.
  registerLensAction("lab", "org-create", (ctx, _a, params = {}) => {
    try {
      const userId = labActor(ctx);
      const name = labClean(params.name, 160);
      if (!name) return { ok: false, error: "lab name required" };
      const result = createOrganization(ctx?.db, {
        name,
        type: "lab",
        description: labClean(params.description, 2000) || "",
        leaderId: userId,
        districtId: params.districtId || null,
        purpose: labClean(params.purpose, 400) || "",
      });
      if (!result.ok) return result;
      return { ok: true, result: { organization: result.organization, tier: "pi" } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // lab.org-list-mine — every lab org the caller belongs to, with tier.
  registerLensAction("lab", "org-list-mine", (ctx, _a, _params = {}) => {
    try {
      const userId = labActor(ctx);
      const labs = getOrgsForUser(ctx?.db, userId)
        .map(m => ({ membership: m, org: getOrganization(ctx?.db, m.orgId) }))
        .filter(x => x.org && x.org.type === "lab")
        .map(x => ({
          orgId: x.org.id,
          name: x.org.name,
          description: x.org.description,
          memberCount: x.org.memberCount,
          orgRole: x.membership.role,
          tier: labTierForOrgRole(x.membership.role) || "guest",
          createdAt: x.org.createdAt,
        }));
      return { ok: true, result: { labs, total: labs.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // lab.org-join — self-service join. Always enters at guest tier
  // (apprentice) — a joiner can never self-elevate to tech/PI; a PI must
  // promote them afterward via org-set-role.
  registerLensAction("lab", "org-join", (ctx, _a, params = {}) => {
    try {
      const userId = labActor(ctx);
      const orgId = labClean(params.orgId, 64);
      if (!orgId) return { ok: false, error: "orgId required" };
      const org = getOrganization(ctx?.db, orgId);
      if (!org) return { ok: false, error: "org_not_found" };
      if (org.type !== "lab") return { ok: false, error: "not_a_lab_org" };
      const result = joinOrganization(ctx?.db, orgId, userId, "apprentice");
      if (!result.ok) return result;
      return { ok: true, result: { orgId, orgRole: result.role, tier: "guest" } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // lab.org-leave — leave a lab org. The org leader cannot leave (matches
  // the underlying org substrate's rule — reused, not reimplemented).
  registerLensAction("lab", "org-leave", (ctx, _a, params = {}) => {
    try {
      const userId = labActor(ctx);
      const orgId = labClean(params.orgId, 64);
      if (!orgId) return { ok: false, error: "orgId required" };
      const result = leaveOrganization(ctx?.db, orgId, userId);
      return result.ok ? { ok: true, result: { orgId } } : result;
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // lab.org-members — roster with roles + lab tiers. Any member (incl.
  // guest) can view; membership itself is required to view at all.
  registerLensAction("lab", "org-members", (ctx, _a, params = {}) => {
    try {
      const userId = labActor(ctx);
      const orgId = labClean(params.orgId, 64);
      if (!orgId) return { ok: false, error: "orgId required" };
      const gate = requireLabOrgAccess(ctx?.db, orgId, userId, null);
      if (!gate.ok) return gate;
      const members = getOrgMembers(ctx?.db, orgId).map(m => ({
        userId: labPublicActor(ctx, m.userId),
        you: m.userId === userId,
        orgRole: m.role,
        tier: labTierForOrgRole(m.role) || "guest",
      }));
      return {
        ok: true, result: {
          orgId, members, total: members.length,
          callerTier: gate.tier, canManageMembers: gate.caps.manageMembers,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // lab.org-set-role — PI-only (leader/officer). Promotes/demotes a member
  // between pi/tech/guest, mapped onto officer/member/apprentice. The
  // founding "leader" role is never assigned through this macro — it can
  // only be set at org-create time, matching the org substrate.
  registerLensAction("lab", "org-set-role", (ctx, _a, params = {}) => {
    try {
      const userId = labActor(ctx);
      const orgId = labClean(params.orgId, 64);
      const targetUserId = labPerson(ctx?.db, params.username || params.userId)?.id || labClean(params.userId, 120);
      const tier = params.tier;
      if (!orgId || !targetUserId) return { ok: false, error: "orgId and username required" };
      if (!LAB_ORG_ROLE_BY_TIER[tier]) return { ok: false, error: "tier must be pi, tech, or guest" };
      const gate = requireLabOrgAccess(ctx?.db, orgId, userId, "manageMembers");
      if (!gate.ok) return gate;
      const orgRole = LAB_ORG_ROLE_BY_TIER[tier];
      const result = setMemberRole(ctx?.db, orgId, targetUserId, orgRole, userId);
      if (!result.ok) return result;
      return { ok: true, result: { orgId, userId: labPublicActor(ctx, targetUserId), tier, orgRole: result.role } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /* ── Electronic Lab Notebook ─────────────────────────────────────────── */

  // notebook-create — start a new notebook entry (rich experiment page).
  // Optional params.orgId scopes the entry into a lab org's SHARED
  // notebook instead of the caller's personal one; requires editNotebook
  // (tech/PI). Omitting orgId is byte-identical to the pre-org behavior.
  registerLensAction("lab", "notebook-create", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const userId = labActor(ctx);
      const orgId = params.orgId ? labClean(params.orgId, 64) : null;
      let store = "notebook", key = userId;
      if (orgId) {
        const gate = requireLabOrgAccess(ctx?.db, orgId, userId, "editNotebook");
        if (!gate.ok) return gate;
        store = "orgNotebook"; key = orgId;
      }
      // FIX-lab-003: a title past the 200 cap was silently sliced by
      // labClean and the entry created under a different title than
      // typed. Refuse by name instead; the form caps at 200 too.
      if (String(params.title == null ? "" : params.title).trim().length > 200) {
        return { ok: false, error: "entry title must be 200 characters or fewer" };
      }
      const title = labClean(params.title, 200);
      if (!title) return { ok: false, error: "entry title required" };
      const entry = {
        id: labId("nb"),
        title,
        project: labClean(params.project, 160) || "Unfiled",
        body: labClean(params.body, 20000) || "",
        tags: Array.isArray(params.tags) ? params.tags.map(t => labClean(t, 40)).filter(Boolean).slice(0, 16) : [],
        protocolId: labClean(params.protocolId, 64) || null,
        status: "draft", // draft | witnessed | signed
        orgId: orgId || null,
        author: userId,
        signedBy: null, signedAt: null,
        witnessedBy: null, witnessedAt: null,
        witnessRequestedAt: null, witnessRequestedBy: null, witnessRequestedNote: null,
        revisions: [], ...sourceOf(params.source),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      labArr(L, store, key).push(entry);
      saveLab();
      return { ok: true, result: { entry: labPresentEntry(ctx, entry) } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("lab", "notebook-delete", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const at = labPage(ctx, L, params, "editNotebook");
      if (!at.ok) return at;
      if (at.entry.status !== "draft") {
        return { ok: false, error: "signed entry stays on the record", message: "A signed or witnessed entry stays on the record." };
      }
      if (at.entry.author !== labActor(ctx)) return { ok: false, error: "only the author can delete this draft" };
      at.arr.splice(at.arr.indexOf(at.entry), 1);
      saveLab();
      return { ok: true, result: { deleted: params.id } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // notebook-list — all notebook entries for the user, or (with orgId) the
  // lab org's shared notebook — any member tier, including guest, may read.
  registerLensAction("lab", "notebook-list", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const userId = labActor(ctx);
      const orgId = params.orgId ? labClean(params.orgId, 64) : null;
      let store = "notebook", key = userId;
      if (orgId) {
        const gate = requireLabOrgAccess(ctx?.db, orgId, userId, null);
        if (!gate.ok) return gate;
        store = "orgNotebook"; key = orgId;
      }
      const entries = labArr(L, store, key)
        .slice().sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""))
        .map((e) => labPresentEntry(ctx, e));
      return {
        ok: true, result: {
          entries,
          total: entries.length,
          signed: entries.filter(e => e.status === "signed").length,
          draft: entries.filter(e => e.status === "draft").length,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // notebook-update — edit body/title; keeps a revision snapshot. A
  // signed page is immutable (GLP requirement) — reject the edit. With
  // orgId, requires editNotebook (guest write attempts are rejected).
  registerLensAction("lab", "notebook-update", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const userId = labActor(ctx);
      const orgId = params.orgId ? labClean(params.orgId, 64) : null;
      let store = "notebook", key = userId;
      if (orgId) {
        const gate = requireLabOrgAccess(ctx?.db, orgId, userId, "editNotebook");
        if (!gate.ok) return gate;
        store = "orgNotebook"; key = orgId;
      }
      const arr = labArr(L, store, key);
      const entry = labFind(arr, labClean(params.id, 64));
      if (!entry) return { ok: false, error: "entry not found" };
      if (entry.status === "signed" || entry.status === "witnessed") return { ok: false, error: "signed entries are immutable" };
      entry.revisions.push({ body: entry.body, title: entry.title, at: entry.updatedAt });
      if (entry.revisions.length > 50) entry.revisions.shift();
      if (params.title != null) entry.title = labClean(params.title, 200) || entry.title;
      if (params.body != null) entry.body = labClean(params.body, 20000);
      if (Array.isArray(params.tags)) entry.tags = params.tags.map(t => labClean(t, 40)).filter(Boolean).slice(0, 16);
      entry.updatedAt = new Date().toISOString();
      saveLab();
      return { ok: true, result: { entry: labPresentEntry(ctx, entry) } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // notebook-sign — author signs (or a witness counter-signs) a page.
  // role: "author" → status signed; "witness" → records witness. With
  // orgId, requires editNotebook — a guest cannot sign.
  registerLensAction("lab", "notebook-sign", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const userId = labActor(ctx);
      let at = labPage(ctx, L, params, "editNotebook");
      if (!at.ok && params.role === "witness") {
        const asked = labAsked(L, userId).find((r) => r.id === labClean(params.id, 64));
        if (asked) at = { ok: true, entry: asked.entry };
      }
      if (!at.ok) return at;
      const { entry } = at;
      const role = params.role === "witness" ? "witness" : "author";
      // Signing integrity (Bench v2): identity comes from the signed-in
      // account, never a typed name. Author signs first and locks the
      // page; a DIFFERENT account witnesses. Same-account witness and
      // witness-before-sign are refused server-side.
      const who = userId;
      const now = new Date().toISOString();
      if (role === "witness") {
        if (sealHolds(entry) === false) return { ok: false, error: "the words on this page are not the ones that were signed" };
        if (entry.status !== "signed") return { ok: false, error: "author must sign before a witness can countersign" };
        if (who === entry.author || who === entry.signedBy) return { ok: false, error: "signer and witness must differ" };
        if (entry.witnessedBy) return { ok: false, error: "already witnessed" };
        entry.witnessedBy = who; entry.witnessedAt = now;
        entry.status = "witnessed";
        labTell(entry.author, who, `witnessed your lab page "${entry.title}"`);
      } else {
        if (entry.status !== "draft") return { ok: false, error: "already signed" };
        if (who !== entry.author) return { ok: false, error: "only the author can sign this page" };
        entry.signedBy = who; entry.signedAt = now;
        entry.contentHash = sealOf(entry);
        entry.status = "signed";
      }
      entry.updatedAt = now;
      saveLab();
      return { ok: true, result: { entry: labPresentEntry(ctx, entry) } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // notebook-witness-request — the signer asks someone to countersign.
  // `witness` is a username. A page of your own needs one, because nobody
  // else can open it; on a shared bench leaving it out asks every member
  // who may sign. They are told, and the page appears under notebook-witness-inbox.
  registerLensAction("lab", "notebook-witness-request", (ctx, _a, params = {}) => {
    try {
      const no = refuseAnonWrite(ctx); if (no) return no;
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const userId = labActor(ctx);
      const at = labPage(ctx, L, params, "editNotebook");
      if (!at.ok) return at;
      const { entry } = at;
      if (userId !== entry.author && userId !== entry.signedBy) return { ok: false, error: "only the signer can request a witness" };
      if (entry.status === "draft") return { ok: false, error: "sign the page before requesting a witness" };
      if (entry.status === "witnessed") return { ok: false, error: "already witnessed — no witness request needed" };
      const named = labClean(params.witness, 120);
      const person = named ? labPerson(ctx?.db, named) : null;
      if (named && !person) return { ok: false, error: `${named.replace(/^@/, "")} doesn't have a Concord account` };
      if (!person && at.store === "notebook") return { ok: false, error: "witness_required", message: "Say who should witness this page. Only they will be able to open it." };
      if (person?.id === userId) return { ok: false, error: "signer and witness must differ" };
      const alreadyRequested = !!entry.witnessRequestedAt;
      labUnask(L, entry);
      entry.witnessUserId = person?.id || null;
      entry.witnessRequestedAt = new Date().toISOString();
      entry.witnessRequestedBy = userId;
      entry.witnessRequestedNote = labClean(params.note, 500) || null;
      entry.updatedAt = entry.witnessRequestedAt;
      const ask = person ? [person.id] : getOrgMembers(ctx?.db, at.key).filter((m) => m.userId !== userId && LAB_TIER_CAPS[labTierForOrgRole(m.role) || "guest"].editNotebook).map((m) => m.userId);
      if (person) labArr(L, "witnessInbox", person.id).push({ id: entry.id, store: at.store, key: at.key });
      for (const who of ask) labTell(who, userId, `asked you to witness the lab page "${entry.title}". Open Lab to read and sign it.`);
      saveLab();
      return { ok: true, result: { entry: labPresentEntry(ctx, entry), alreadyRequested, told: ask.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // notebook-witness-inbox — pages this person was asked to witness, and the ones they did.
  registerLensAction("lab", "notebook-witness-inbox", (ctx) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const entries = labAsked(L, labActor(ctx)).map((r) => labPresentEntry(ctx, r.entry)).sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
      return { ok: true, result: { entries, waiting: entries.filter((e) => e.canWitness).length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // notebook-addendum — add to a signed page without touching what was signed.
  registerLensAction("lab", "notebook-addendum", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const at = labPage(ctx, L, params, "editNotebook");
      if (!at.ok) return at;
      if (at.entry.status === "draft") return { ok: false, error: "edit the draft instead — an addendum is for a signed page" };
      const text = labClean(params.text, 4000);
      if (!text) return { ok: false, error: "addendum text required" };
      if ((at.entry.addenda || []).length >= 50) return { ok: false, error: "this page has 50 addenda — start a new page" };
      at.entry.updatedAt = new Date().toISOString();
      at.entry.addenda = [...(at.entry.addenda || []), { text, by: labActor(ctx), at: at.entry.updatedAt }];
      saveLab();
      return { ok: true, result: { entry: labPresentEntry(ctx, at.entry) } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /* ── Reagent Inventory ───────────────────────────────────────────────── */

  // inventory-add — register a reagent / consumable lot. Optional
  // params.orgId scopes it into the lab org's SHARED inventory (requires
  // editInventory — tech/PI); omitting orgId is the original per-user path.
  registerLensAction("lab", "inventory-add", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const userId = labActor(ctx);
      const orgId = params.orgId ? labClean(params.orgId, 64) : null;
      let store = "reagents", key = userId;
      if (orgId) {
        const gate = requireLabOrgAccess(ctx?.db, orgId, userId, "editInventory");
        if (!gate.ok) return gate;
        store = "orgReagents"; key = orgId;
      }
      const name = labClean(params.name, 160);
      if (!name) return { ok: false, error: "reagent name required" };
      const item = {
        id: labId("rgt"),
        name,
        catalogNumber: labClean(params.catalogNumber, 80) || "",
        lot: labClean(params.lot, 80) || "",
        vendor: labClean(params.vendor, 120) || "",
        location: labClean(params.location, 120) || "Unassigned",
        freezerBox: labClean(params.freezerBox, 80) || "",
        quantity: Math.max(0, labNum(params.quantity)),
        unit: labClean(params.unit, 24) || "units",
        lowThreshold: Math.max(0, labNum(params.lowThreshold)),
        expiry: labClean(params.expiry, 32) || null, // ISO date
        hazard: labClean(params.hazard, 40) || "none",
        orgId: orgId || null,
        addedBy: userId,
        createdAt: new Date().toISOString(),
      };
      labArr(L, store, key).push(item);
      saveLab();
      return { ok: true, result: { item: labPresentEntry(ctx, item) } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // inventory-list — reagents with computed expiry + low-stock alerts, or
  // (with orgId) the lab org's shared inventory — any member tier may read.
  registerLensAction("lab", "inventory-list", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const userId = labActor(ctx);
      const orgId = params.orgId ? labClean(params.orgId, 64) : null;
      let store = "reagents", key = userId;
      if (orgId) {
        const gate = requireLabOrgAccess(ctx?.db, orgId, userId, null);
        if (!gate.ok) return gate;
        store = "orgReagents"; key = orgId;
      }
      const now = Date.now();
      const DAY = 86400000;
      const items = labArr(L, store, key).map(it => {
        let expiryStatus = "ok", daysToExpiry = null;
        if (it.expiry) {
          const t = Date.parse(it.expiry);
          if (Number.isFinite(t)) {
            daysToExpiry = Math.round((t - now) / DAY);
            expiryStatus = daysToExpiry < 0 ? "expired" : daysToExpiry <= 30 ? "expiring-soon" : "ok";
          }
        }
        const lowStock = it.lowThreshold > 0 && it.quantity <= it.lowThreshold;
        return labPresentEntry(ctx, { ...it, daysToExpiry, expiryStatus, lowStock });
      });
      const alerts = items.filter(i => i.expiryStatus !== "ok" || i.lowStock);
      return {
        ok: true, result: {
          items, total: items.length,
          alerts,
          expiredCount: items.filter(i => i.expiryStatus === "expired").length,
          expiringSoonCount: items.filter(i => i.expiryStatus === "expiring-soon").length,
          lowStockCount: items.filter(i => i.lowStock).length,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // inventory-consume — debit/restock a reagent quantity (delta can be ±).
  // With orgId, requires editInventory — a guest cannot consume/restock.
  registerLensAction("lab", "inventory-consume", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const userId = labActor(ctx);
      const orgId = params.orgId ? labClean(params.orgId, 64) : null;
      let store = "reagents", key = userId;
      if (orgId) {
        const gate = requireLabOrgAccess(ctx?.db, orgId, userId, "editInventory");
        if (!gate.ok) return gate;
        store = "orgReagents"; key = orgId;
      }
      const arr = labArr(L, store, key);
      const item = labFind(arr, labClean(params.id, 64));
      if (!item) return { ok: false, error: "reagent not found" };
      const delta = labNum(params.delta);
      item.quantity = Math.max(0, Math.round((item.quantity + delta) * 1000) / 1000);
      saveLab();
      return {
        ok: true, result: {
          item: labPresentEntry(ctx, item),
          lowStock: item.lowThreshold > 0 && item.quantity <= item.lowThreshold,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // inventory-remove — delete a reagent record. With orgId, requires
  // editInventory — a guest cannot remove.
  registerLensAction("lab", "inventory-remove", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const userId = labActor(ctx);
      const orgId = params.orgId ? labClean(params.orgId, 64) : null;
      let store = "reagents", key = userId;
      if (orgId) {
        const gate = requireLabOrgAccess(ctx?.db, orgId, userId, "editInventory");
        if (!gate.ok) return gate;
        store = "orgReagents"; key = orgId;
      }
      const arr = labArr(L, store, key);
      const id = labClean(params.id, 64);
      const idx = arr.findIndex(x => x.id === id);
      if (idx === -1) return { ok: false, error: "reagent not found" };
      arr.splice(idx, 1);
      saveLab();
      return { ok: true, result: { removed: id, remaining: arr.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /* ── Protocol / SOP Library ──────────────────────────────────────────── */

  const labSteps = (list) => (Array.isArray(list) ? list : []).slice(0, 200).map((s) => ({
    text: labClean(typeof s === "string" ? s : s?.text, 2000),
    durationMinutes: Math.max(0, labNum(s?.durationMinutes)),
    critical: !!s?.critical,
    ...(labClean(s?.why, 2000) ? { why: labClean(s.why, 2000) } : {}),
  })).filter((s) => s.text).map((s, i) => ({ order: i + 1, ...s }));

  // protocol-create — author a protocol with ordered, timed steps.
  // Optional params.orgId scopes it into the lab org's SHARED SOP library;
  // requires editProtocols, which ONLY the PI tier has (tech cannot author
  // protocols — matches the mapping doc above). Omitting orgId is the
  // original per-user path, unchanged.
  registerLensAction("lab", "protocol-create", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const userId = labActor(ctx);
      const orgId = params.orgId ? labClean(params.orgId, 64) : null;
      let store = "protocols", key = userId;
      if (orgId) {
        const gate = requireLabOrgAccess(ctx?.db, orgId, userId, "editProtocols");
        if (!gate.ok) return gate;
        store = "orgProtocols"; key = orgId;
      }
      const name = labClean(params.name, 200);
      if (!name) return { ok: false, error: "protocol name required" };
      const steps = labSteps(params.steps);
      const protocol = {
        id: labId("proto"),
        name,
        category: labClean(params.category, 80) || "General",
        description: labClean(params.description, 4000) || "",
        version: 1,
        steps,
        history: [],
        orgId: orgId || null,
        author: userId,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        ...sourceOf(params.source),
      };
      labArr(L, store, key).push(protocol);
      saveLab();
      return { ok: true, result: { protocol: labPresentEntry(ctx, protocol) } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // protocol-list — SOP library with step + duration summary, or (with
  // orgId) the lab org's shared SOP library — any member tier may read.
  registerLensAction("lab", "protocol-list", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const userId = labActor(ctx);
      const orgId = params.orgId ? labClean(params.orgId, 64) : null;
      let store = "protocols", key = userId;
      if (orgId) {
        const gate = requireLabOrgAccess(ctx?.db, orgId, userId, null);
        if (!gate.ok) return gate;
        store = "orgProtocols"; key = orgId;
      }
      const protocols = labArr(L, store, key).map(p => labPresentEntry(ctx, {
        ...p,
        stepCount: p.steps.length,
        totalMinutes: p.steps.reduce((s, st) => s + (st.durationMinutes || 0), 0),
      }));
      return { ok: true, result: { protocols, total: protocols.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // protocol-revise — publish a new version; prior version archived to
  // history. With orgId, requires editProtocols (PI-only).
  registerLensAction("lab", "protocol-revise", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const userId = labActor(ctx);
      const orgId = params.orgId ? labClean(params.orgId, 64) : null;
      let store = "protocols", key = userId;
      if (orgId) {
        const gate = requireLabOrgAccess(ctx?.db, orgId, userId, "editProtocols");
        if (!gate.ok) return gate;
        store = "orgProtocols"; key = orgId;
      }
      const arr = labArr(L, store, key);
      const p = labFind(arr, labClean(params.id, 64));
      if (!p) return { ok: false, error: "protocol not found" };
      const steps = Array.isArray(params.steps) ? labSteps(params.steps) : null;
      if (steps && !steps.length) return { ok: false, error: "a protocol needs at least one step" };
      p.history.push({ version: p.version, steps: p.steps, at: p.updatedAt });
      if (p.history.length > 30) p.history.shift();
      p.version += 1;
      if (steps) p.steps = steps;
      if (params.description != null) p.description = labClean(params.description, 4000);
      p.updatedAt = new Date().toISOString();
      saveLab();
      return { ok: true, result: { protocol: labPresentEntry(ctx, p) } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // protocol-run — start a step-by-step run; returns a guided run object.
  // This EXECUTES a protocol without editing its definition, so with orgId
  // it only requires membership (any tier, including guest, may run it) —
  // distinct from protocol-create/-revise which are PI-only.
  // INC-SWEEP lab F10 — persist into the runs store so run-list can read it.
  registerLensAction("lab", "protocol-run", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const userId = labActor(ctx);
      const orgId = params.orgId ? labClean(params.orgId, 64) : null;
      let store = "protocols", key = userId;
      if (orgId) {
        const gate = requireLabOrgAccess(ctx?.db, orgId, userId, null);
        if (!gate.ok) return gate;
        store = "orgProtocols"; key = orgId;
      }
      const arr = labArr(L, store, key);
      const p = labFind(arr, labClean(params.id, 64));
      if (!p) return { ok: false, error: "protocol not found" };
      if (p.steps.length === 0) return { ok: false, error: "protocol has no steps" };
      const runId = labId("run");
      const startedAt = new Date().toISOString();
      const run = {
        id: runId,
        runId,
        kind: "protocol",
        name: p.name,
        protocolId: p.id, protocolName: p.name, protocolVersion: p.version,
        steps: p.steps.map(s => ({ ...s, done: false })),
        currentStep: 1,
        startedAt,
        stepStartedAt: startedAt,
        importedAt: startedAt,
        estimatedMinutes: p.steps.reduce((s, st) => s + (st.durationMinutes || 0), 0),
        recordCount: p.steps.length,
        status: "running",
        sourceLink: p.sourceLink || null,
        warnings: p.warnings || [],
      };
      labArr(L, "runs", userId).push(run);
      saveLab();
      return { ok: true, result: { run } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /* ── Plate / Well Layout Designer ────────────────────────────────────── */

  // plate-design — build a 96- or 384-well plate map from well assignments.
  // params.format: 96 | 384. params.wells = [{ well:"A1", sample, role }]
  // INC-SWEEP lab F1 — refuse blank submit (no name and no wells). Do not
  // invent "Plate 96" with assignedWells:0.
  registerLensAction("lab", "plate-design", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const name = labClean(params.name, 160);
      const inputWells = Array.isArray(params.wells) ? params.wells : [];
      if (!name && inputWells.length === 0) {
        return { ok: false, error: "plate name or wells required" };
      }
      const format = params.format === 384 || params.format === "384" ? 384 : 96;
      const rows = format === 384 ? 16 : 8;
      const cols = format === 384 ? 24 : 12;
      const rowLabels = Array.from({ length: rows }, (_, i) => String.fromCharCode(65 + i));
      const grid = {};
      let assigned = 0;
      for (const w of inputWells) {
        const well = labClean(w.well, 6).toUpperCase();
        if (!well) continue;
        const rowChar = well[0];
        const colNum = parseInt(well.slice(1), 10);
        if (!rowLabels.includes(rowChar) || !(colNum >= 1 && colNum <= cols)) continue;
        grid[well] = {
          sample: labClean(w.sample, 120) || "",
          role: labClean(w.role, 40) || "sample", // sample | standard | blank | control
          concentration: w.concentration != null ? labNum(w.concentration) : null,
        };
        assigned++;
      }
      if (!name && assigned === 0) {
        return { ok: false, error: "plate name or wells required" };
      }
      const roleCounts = {};
      for (const v of Object.values(grid)) roleCounts[v.role] = (roleCounts[v.role] || 0) + 1;
      const plate = {
        id: labId("plate"),
        name: name || `Plate ${format}`,
        format, rows, cols, rowLabels,
        grid,
        assignedWells: assigned,
        totalWells: format,
        emptyWells: format - assigned,
        roleCounts,
        createdAt: new Date().toISOString(),
      };
      labArr(L, "plates", labActor(ctx)).push(plate);
      saveLab();
      return { ok: true, result: { plate } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // plate-list — saved plate layouts.
  registerLensAction("lab", "plate-list", (ctx, _a, _params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const plates = labArr(L, "plates", labActor(ctx))
        .slice().sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
      return { ok: true, result: { plates, total: plates.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /* ── Instrument Run Import ───────────────────────────────────────────── */

  // run-import — parse a CSV blob into result records and store the run.
  // params.csv: raw text. First row is the header; numeric columns parsed.
  registerLensAction("lab", "run-import", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const csv = typeof params.csv === "string" ? params.csv : "";
      if (!csv.trim()) return { ok: false, error: "csv content required" };
      const lines = csv.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      if (lines.length < 2) return { ok: false, error: "csv needs a header row and at least one data row" };
      const headers = lines[0].split(",").map(h => h.trim());
      const records = lines.slice(1).map((line, idx) => {
        const cells = line.split(",").map(c => c.trim());
        const rec = { _row: idx + 1 };
        headers.forEach((h, i) => {
          const raw = cells[i] ?? "";
          const num = Number(raw);
          rec[h || `col${i}`] = raw !== "" && Number.isFinite(num) ? num : raw;
        });
        return rec;
      });
      // numeric column summary
      const numericCols = headers.filter(h =>
        records.length > 0 && records.every(r => typeof r[h] === "number"));
      const summary = {};
      for (const c of numericCols) {
        const vals = records.map(r => r[c]);
        const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
        summary[c] = {
          n: vals.length,
          min: Math.min(...vals),
          max: Math.max(...vals),
          mean: Math.round(mean * 10000) / 10000,
        };
      }
      const run = {
        id: labId("irun"),
        name: labClean(params.name, 160) || `Run ${new Date().toISOString().slice(0, 10)}`,
        instrument: labClean(params.instrument, 120) || "Unknown",
        headers,
        records,
        recordCount: records.length,
        numericColumns: numericCols,
        summary,
        importedAt: new Date().toISOString(),
      };
      labArr(L, "runs", labActor(ctx)).push(run);
      saveLab();
      return { ok: true, result: { run } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // run-list — imported instrument runs (records trimmed for listing).
  registerLensAction("lab", "run-list", (ctx, _a, _params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const runs = labArr(L, "runs", labActor(ctx))
        .slice().sort((a, b) => (b.importedAt || "").localeCompare(a.importedAt || ""))
        .map((r) => labPresentRun(ctx, r));
      return { ok: true, result: { runs, total: runs.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /* ── Sequence / Construct Registry ───────────────────────────────────── */

  // construct-register — register a DNA / plasmid construct.
  registerLensAction("lab", "construct-register", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const name = labClean(params.name, 160);
      if (!name) return { ok: false, error: "construct name required" };
      const seq = labClean(params.sequence, 200000).toUpperCase().replace(/[^ACGTUN]/g, "");
      const gc = seq.length
        ? Math.round(([...seq].filter(c => c === "G" || c === "C").length / seq.length) * 1000) / 10
        : 0;
      const construct = {
        id: labId("dna"),
        name,
        type: labClean(params.type, 40) || "plasmid", // plasmid | gene | primer | linear
        sequence: seq,
        length: seq.length,
        gcContent: gc,
        backbone: labClean(params.backbone, 120) || "",
        resistance: labClean(params.resistance, 80) || "",
        features: Array.isArray(params.features)
          ? params.features.map(f => ({
              name: labClean(typeof f === "string" ? f : f.name, 80),
              start: Math.max(0, Math.round(labNum(typeof f === "object" ? f.start : 0))),
              end: Math.max(0, Math.round(labNum(typeof f === "object" ? f.end : 0))),
            })).filter(f => f.name).slice(0, 64)
          : [],
        notes: labClean(params.notes, 4000) || "",
        createdAt: new Date().toISOString(),
      };
      labArr(L, "constructs", labActor(ctx)).push(construct);
      saveLab();
      return { ok: true, result: { construct } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // construct-list — registered constructs.
  registerLensAction("lab", "construct-list", (ctx, _a, _params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const constructs = labArr(L, "constructs", labActor(ctx))
        .slice().sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
      return {
        ok: true, result: {
          constructs, total: constructs.length,
          totalBases: constructs.reduce((s, c) => s + c.length, 0),
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // construct-analyze — restriction-style sequence analysis on a stored
  // or supplied sequence: GC content, ORF scan, codon count, motif search.
  registerLensAction("lab", "construct-analyze", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      let seq = labClean(params.sequence, 200000).toUpperCase().replace(/[^ACGTUN]/g, "");
      if (!seq && params.id) {
        const c = labFind(labArr(L, "constructs", labActor(ctx)), labClean(params.id, 64));
        if (c) seq = c.sequence;
      }
      if (!seq) return { ok: false, error: "sequence (or valid construct id) required" };
      const gc = Math.round(([...seq].filter(c => c === "G" || c === "C").length / seq.length) * 1000) / 10;
      // simple ORF scan on the forward strand (ATG ... stop)
      const orfs = [];
      const stops = new Set(["TAA", "TAG", "TGA"]);
      for (let frame = 0; frame < 3; frame++) {
        for (let i = frame; i + 3 <= seq.length; i += 3) {
          if (seq.slice(i, i + 3) === "ATG") {
            for (let j = i + 3; j + 3 <= seq.length; j += 3) {
              if (stops.has(seq.slice(j, j + 3))) {
                if (j - i >= 90) orfs.push({ frame: frame + 1, start: i, end: j + 3, lengthBp: j + 3 - i });
                break;
              }
            }
          }
        }
      }
      // melting temp (Wallace rule for short, GC% formula for long)
      let tm = null;
      if (seq.length < 14) {
        const at = [...seq].filter(c => c === "A" || c === "T" || c === "U").length;
        const gcN = seq.length - at;
        tm = 2 * at + 4 * gcN;
      } else {
        tm = Math.round((64.9 + 41 * (([...seq].filter(c => c === "G" || c === "C").length - 16.4) / seq.length)) * 10) / 10;
      }
      // motif search
      const motif = labClean(params.motif, 64).toUpperCase().replace(/[^ACGTUN]/g, "");
      const motifHits = [];
      if (motif) {
        let idx = seq.indexOf(motif);
        while (idx !== -1 && motifHits.length < 500) {
          motifHits.push(idx);
          idx = seq.indexOf(motif, idx + 1);
        }
      }
      return {
        ok: true, result: {
          length: seq.length,
          gcContent: gc,
          meltingTempC: tm,
          orfCount: orfs.length,
          orfs: orfs.slice(0, 50),
          motif: motif || null,
          motifHitCount: motifHits.length,
          motifPositions: motifHits.slice(0, 100),
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /* ── Barcode / 2D-Barcode Label Printing ─────────────────────────────── */
  //
  // No physical-printer or PDF-rendering integration exists (out of scope —
  // see docs/lens-specs/lab-capability-map.md). What IS real: a deterministic
  // barcode PAYLOAD STRING (the text a Code128/QR scanner would decode back
  // to this exact record) plus the structured label metadata a client renders
  // into an actual visual barcode. "sample" maps to the `constructs` store —
  // this file has no separate persistent "sample" collection (only reagents,
  // protocols, plates, runs, constructs); DNA/plasmid constructs are the
  // closest analog to a physical lab sample that gets tube-barcoded in a
  // real LIMS, so label-generate treats them as the sample record type.

  const LAB_LABEL_STORE_BY_TYPE = { reagent: "reagents", sample: "constructs" };

  // buildLabelPayload — deterministic, scanner-parseable text payload.
  // Format: LAB:<TYPE>:<recordId>:<secondary> where secondary is the lot
  // number (reagent) or construct type (sample) — never blank-padded, so a
  // scan round-trips unambiguously back to the exact record.
  function buildLabelPayload(recordType, record) {
    const tag = recordType === "sample" ? "SAMPLE" : "REAGENT";
    const secondary = recordType === "sample" ? (record.type || "") : (record.lot || "");
    return `LAB:${tag}:${record.id}:${labClean(secondary, 40)}`;
  }

  // label-generate — produce a barcode payload + label metadata for a real
  // stored reagent or construct ("sample"). Never fabricates a label for a
  // record that doesn't exist or isn't owned by the caller.
  registerLensAction("lab", "label-generate", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const recordType = params.recordType === "sample" ? "sample"
        : params.recordType === "reagent" ? "reagent" : null;
      if (!recordType) return { ok: false, error: "recordType must be 'reagent' or 'sample'" };
      const id = labClean(params.id, 64);
      if (!id) return { ok: false, error: "record id required" };
      const store = LAB_LABEL_STORE_BY_TYPE[recordType];
      const record = labFind(labArr(L, store, labActor(ctx)), id);
      if (!record) return { ok: false, error: `${recordType} not found` };

      const payload = buildLabelPayload(recordType, record);
      const label = {
        id: labId("lbl"),
        recordType,
        recordId: record.id,
        payload,
        symbology: "code128",
        name: record.name,
        generatedAt: new Date().toISOString(),
        generatedBy: labActor(ctx),
      };
      if (recordType === "reagent") {
        Object.assign(label, {
          lot: record.lot || null,
          catalogNumber: record.catalogNumber || null,
          vendor: record.vendor || null,
          location: record.freezerBox || record.location || null,
          expiry: record.expiry || null,
          hazard: record.hazard || null,
        });
      } else {
        Object.assign(label, {
          constructType: record.type || null,
          resistance: record.resistance || null,
          lengthBp: record.length ?? null,
          gcContent: record.gcContent ?? null,
        });
      }

      labArr(L, "labels", labActor(ctx)).push(label);
      saveLab();
      return { ok: true, result: { label: labPresentEntry(ctx, label) } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // label-list — previously generated labels for the caller, most recent first.
  registerLensAction("lab", "label-list", (ctx, _a, _params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const labels = labArr(L, "labels", labActor(ctx))
        .slice().sort((a, b) => (b.generatedAt || "").localeCompare(a.generatedAt || ""))
        .map((l) => labPresentEntry(ctx, l));
      return { ok: true, result: { labels, total: labels.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /* ── Result Audit Trail + Levey-Jennings over time ───────────────────── */

  // qc-trend — Levey-Jennings QC chart across stored instrument runs or a
  // supplied series of dated control values. Computes per-point Westgard
  // zone classification and an audit trail of out-of-control events.
  registerLensAction("lab", "qc-trend", (ctx, _a, params = {}) => {
    try {
      const points = (Array.isArray(params.points) ? params.points : [])
        .map(p => ({
          value: labNum(p.value),
          date: labClean(p.date, 32) || new Date().toISOString(),
          label: labClean(p.label, 80) || "",
        }))
        .filter(p => Number.isFinite(p.value))
        .sort((a, b) => (a.date || "").localeCompare(b.date || ""));
      if (points.length < 2) return { ok: false, error: "need at least 2 dated control points" };
      const vals = points.map(p => p.value);
      const n = vals.length;
      const mean = params.targetMean != null ? labNum(params.targetMean) : vals.reduce((s, v) => s + v, 0) / n;
      const sd = params.targetSD != null && labNum(params.targetSD) > 0
        ? labNum(params.targetSD)
        : Math.sqrt(vals.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / Math.max(1, n - 1));
      const r4 = v => Math.round(v * 10000) / 10000;
      const series = points.map((p, i) => {
        const z = sd > 0 ? (p.value - mean) / sd : 0;
        return {
          ...p, index: i, zScore: r4(z),
          zone: Math.abs(z) > 3 ? "out-of-control"
            : Math.abs(z) > 2 ? "warning"
              : Math.abs(z) > 1 ? "zone-2" : "zone-1",
          inControl: Math.abs(z) <= 3,
        };
      });
      const auditTrail = series
        .filter(s => s.zone === "out-of-control" || s.zone === "warning")
        .map(s => ({
          date: s.date, value: s.value, zScore: s.zScore,
          event: s.zone === "out-of-control" ? "1-3s rejection" : "1-2s warning",
        }));
      return {
        ok: true, result: {
          series,
          controlLimits: {
            mean: r4(mean), sd: r4(sd),
            plus1sd: r4(mean + sd), minus1sd: r4(mean - sd),
            plus2sd: r4(mean + 2 * sd), minus2sd: r4(mean - 2 * sd),
            plus3sd: r4(mean + 3 * sd), minus3sd: r4(mean - 3 * sd),
          },
          n,
          outOfControlCount: series.filter(s => s.zone === "out-of-control").length,
          warningCount: series.filter(s => s.zone === "warning").length,
          auditTrail,
          inControl: series.every(s => s.inControl),
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── INC-SWEEP lab F8 — replace DOMAIN_ACTION_MANIFEST brain stubs ──
  // design-experiment / validate-protocol were utility/repair brain catch-alls
  // that returned fabricated tickets/DTUs / {"valid":true} without reading
  // the lab stores. Prefer experimentDesign + protocol store, or refuse.
  registerLensAction("lab", "design-experiment", (ctx, artifact, params = {}) => {
    try {
      const factors = Array.isArray(params.factors) && params.factors.length
        ? params.factors
        : (Array.isArray(artifact?.data?.factors) ? artifact.data.factors : []);
      if (!factors.length) return { ok: false, error: "factors required" };
      const actions = globalThis.__concordLensActions;
      const fn = actions?.get?.("lab.experimentDesign");
      if (typeof fn !== "function") return { ok: false, error: "experimentDesign unavailable" };
      const synthetic = {
        ...(artifact && typeof artifact === "object" ? artifact : {}),
        data: { ...(artifact?.data || {}), factors },
      };
      const out = fn(ctx, synthetic, params);
      if (out && out.ok && out.result && typeof out.result === "object") {
        out.result.source = "experimentDesign";
      }
      return out;
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("lab", "validate-protocol", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const userId = labActor(ctx);
      const id = labClean(params.id || params.protocolId, 64);
      if (!id) return { ok: false, error: "protocol id required" };
      let p = labFind(labArr(L, "protocols", userId), id);
      let scope = "personal";
      if (!p && params.orgId) {
        const orgId = labClean(params.orgId, 64);
        const gate = requireLabOrgAccess(ctx?.db, orgId, userId, null);
        if (!gate.ok) return gate;
        p = labFind(labArr(L, "orgProtocols", orgId), id);
        scope = "org";
      }
      if (!p) return { ok: false, error: "protocol not found" };
      const issues = [];
      if (!Array.isArray(p.steps) || p.steps.length === 0) {
        issues.push({ severity: "error", code: "no_steps", message: "protocol has no steps" });
      }
      for (const s of p.steps || []) {
        if (!s.text) issues.push({ severity: "error", code: "empty_step", message: `step ${s.order || "?"} has no text` });
        if (s.critical && !(s.durationMinutes > 0)) {
          issues.push({ severity: "warning", code: "critical_no_duration", message: `critical step ${s.order || "?"} has no duration` });
        }
      }
      const errors = issues.filter((i) => i.severity === "error");
      return {
        ok: true,
        result: {
          valid: errors.length === 0,
          protocolId: p.id,
          protocolName: p.name,
          version: p.version,
          stepCount: (p.steps || []).length,
          totalMinutes: (p.steps || []).reduce((sum, st) => sum + (st.durationMinutes || 0), 0),
          issues,
          scope,
          source: "protocol-store",
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });


  /* ── Bench v2: step runner, PubChem safety, ConKay handoffs ────────── */

  const labRun = (L, ctx, params) => {
    const run = labFind(labArr(L, "runs", labActor(ctx)), labClean(params.runId, 64));
    return run?.kind === "protocol" ? run : null;
  };

  // protocol-run-step — advance a run one step. Skip requires a reason;
  // readings are recorded verbatim (provenance: entered by the runner).
  registerLensAction("lab", "protocol-run-step", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const run = labRun(L, ctx, params);
      if (!run) return { ok: false, error: "run not found" };
      if (run.status === "completed") return { ok: false, error: "run already completed" };
      const step = run.steps[(run.currentStep || 1) - 1];
      if (!step) return { ok: false, error: "no current step" };
      const action = params.action === "skip" ? "skip" : "complete";
      if (action === "skip" && !labClean(params.reason, 500)) return { ok: false, error: "skip requires a reason" };
      step.done = action === "complete";
      step.skipped = action === "skip";
      if (action === "skip") step.skipReason = labClean(params.reason, 500);
      if (params.reading != null && String(params.reading).trim()) step.reading = labClean(params.reading, 200);
      step.at = new Date().toISOString();
      run.stepStartedAt = step.at;
      run.currentStep = (run.currentStep || 1) + 1;
      if (run.currentStep > run.steps.length) { run.status = "completed"; run.completedAt = step.at; }
      saveLab();
      return { ok: true, result: { run: labPresentRun(ctx, run) } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // run-safety — record safety-interlock confirmations against a protocol
  // run. Labels are recorded verbatim (the checklist prompts are the
  // runner's own confirmations, not sensor data — nothing here claims a
  // hood/glove/waste state was measured). Any protocol run may record,
  // including after completion; latest record wins, history is kept.
  registerLensAction("lab", "run-safety", (ctx, _a, params = {}) => {
    try {
      const no = refuseAnonWrite(ctx); if (no) return no;
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const run = labRun(L, ctx, params);
      if (!run) return { ok: false, error: "run not found" };
      if (!Array.isArray(params.checks) || params.checks.length === 0) {
        return { ok: false, error: "checks required — record at least one safety confirmation" };
      }
      if (params.checks.length > 12) return { ok: false, error: "at most 12 safety checks per record" };
      const checks = [];
      for (const c of params.checks) {
        const label = labClean(typeof c === "string" ? c : c?.label, 120);
        if (!label) return { ok: false, error: "every safety check needs a label" };
        checks.push({ label, confirmed: c?.confirmed === true });
      }
      const record = {
        checks,
        allConfirmed: checks.every(c => c.confirmed),
        confirmedBy: labActor(ctx),
        at: new Date().toISOString(),
      };
      run.safetyChecks = record;
      run.safetyHistory = [...(Array.isArray(run.safetyHistory) ? run.safetyHistory : []), record].slice(-20);
      saveLab();
      const presented = labPresentRun(ctx, run);
      return { ok: true, result: { run: presented, safety: presented.safetyChecks } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // run-amend-reading — correct a reading that was typed wrong. The old
  // value and the reason stay on the record.
  registerLensAction("lab", "run-amend-reading", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const run = labRun(L, ctx, params);
      const step = run?.steps[labNum(params.order) - 1];
      if (!step) return { ok: false, error: "step not found" };
      if (!step.done) return { ok: false, error: "this step has no reading to correct yet" };
      const reading = labClean(params.reading, 200), reason = labClean(params.reason, 300);
      if (!reading || !reason) return { ok: false, error: "give the right reading and why it changed" };
      if (run.pageId) return { ok: false, error: "this run is already written up — add to that page instead" };
      step.amended = [...(step.amended || []), { was: step.reading || "nothing", reason, at: new Date().toISOString() }];
      step.reading = reading;
      saveLab();
      return { ok: true, result: { run: labPresentRun(ctx, run) } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // run-log-point — one more point on the run's curve (volume against pH,
  // time against temperature). `strike` crosses out a point and keeps it.
  registerLensAction("lab", "run-log-point", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const run = labRun(L, ctx, params);
      if (!run) return { ok: false, error: "run not found" };
      if (run.pageId) return { ok: false, error: "this run is already written up — add to that page instead" };
      run.points = Array.isArray(run.points) ? run.points : [];
      if (params.strike != null) {
        const point = run.points[Number(params.strike)];
        if (!point) return { ok: false, error: "point not found" };
        point.struck = !point.struck;
      } else {
        const num = (v) => (v == null || String(v).trim() === "" ? NaN : Number(v));
        const x = num(params.x), y = num(params.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, error: "both values must be numbers" };
        if (run.points.length >= 500) return { ok: false, error: "500 points is the most a run keeps — import a CSV instead" };
        run.points.push({ x, y, at: new Date().toISOString() });
        run.axes = { x: labClean(params.xLabel, 60) || run.axes?.x || "Volume added (mL)", y: labClean(params.yLabel, 60) || run.axes?.y || "pH" };
      }
      saveLab();
      return { ok: true, result: { run: labPresentRun(ctx, run), endpoint: endpointOf(run.points) } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // run-use-stock — take an amount from stock for this run. The stock goes
  // down and the run keeps the lot, so a result can be traced to its bottle.
  registerLensAction("lab", "run-use-stock", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const run = labRun(L, ctx, params);
      if (!run) return { ok: false, error: "run not found" };
      if (run.pageId) return { ok: false, error: "this run is already written up — add to that page instead" };
      const orgId = params.orgId ? labClean(params.orgId, 64) : null;
      if (orgId) {
        const gate = requireLabOrgAccess(ctx?.db, orgId, labActor(ctx), "editInventory");
        if (!gate.ok) return gate;
      }
      const item = labFind(orgId ? labArr(L, "orgReagents", orgId) : labArr(L, "reagents", labActor(ctx)), labClean(params.itemId, 64));
      if (!item) return { ok: false, error: "reagent not found" };
      const amount = Number(params.amount);
      if (!(amount > 0) || !Number.isFinite(amount)) return { ok: false, error: "say how much" };
      if (amount > item.quantity + 1e-9) return { ok: false, error: `only ${item.quantity} ${item.unit} left` };
      item.quantity = Math.max(0, Math.round((item.quantity - amount) * 1000) / 1000);
      run.used = [...(run.used || []), { itemId: item.id, name: item.name, lot: item.lot || null, amount, unit: item.unit, step: run.currentStep, at: new Date().toISOString() }];
      saveLab();
      return { ok: true, result: { run: labPresentRun(ctx, run), item: labPresentEntry(ctx, item) } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  const labWriteUp = (L, ctx, run, params) => {
    const userId = labActor(ctx);
    const orgId = params.orgId ? labClean(params.orgId, 64) : null;
    if (orgId) {
      const gate = requireLabOrgAccess(ctx?.db, orgId, userId, "editNotebook");
      if (!gate.ok) return gate;
    }
    const arr = orgId ? labArr(L, "orgNotebook", orgId) : labArr(L, "notebook", userId);
    const now = new Date().toISOString();
    const entry = {
      id: labId("nb"), title: `${run.protocolName || run.name}: results`.slice(0, 200), project: run.sourceLink ? "ConKay tests" : "Protocol runs",
      body: runAsPage(run), tags: [], protocolId: run.protocolId || null, status: "draft", orgId, author: userId,
      signedBy: null, signedAt: null, witnessedBy: null, witnessedAt: null, witnessRequestedAt: null, witnessRequestedBy: null, witnessRequestedNote: null,
      revisions: [], runId: run.id, sourceLink: run.sourceLink || null, warnings: run.warnings || [], createdAt: now, updatedAt: now,
    };
    arr.push(entry);
    run.pageId = entry.id; run.pageOrgId = orgId;
    return { ok: true, entry };
  };
  const labPageOf = (L, run) => run.pageId && labFind(run.pageOrgId ? labArr(L, "orgNotebook", run.pageOrgId) : [...L.notebook.values()].flat(), run.pageId);

  // run-write-up — a finished run becomes a draft notebook page to read and
  // sign. Asking twice opens the same page.
  registerLensAction("lab", "run-write-up", (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const run = labRun(L, ctx, params);
      if (!run) return { ok: false, error: "run not found" };
      if (run.status !== "completed") return { ok: false, error: "finish the run first" };
      const before = labPageOf(L, run);
      if (before) return { ok: true, result: { entry: labPresentEntry(ctx, before), existing: true } };
      const made = labWriteUp(L, ctx, run, params);
      if (!made.ok) return made;
      saveLab();
      return { ok: true, result: { entry: labPresentEntry(ctx, made.entry), existing: false } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // safety-lookup — GHS from PubChem only, with its source and the time it
  // was really read. Nothing is ever classified from a name. With itemId,
  // the answer is kept on that stock record.
  const ghsCache = new Map(); // name -> { at, value }
  const GHS_TTL = 24 * 60 * 60 * 1000;
  registerLensAction("lab", "safety-lookup", async (ctx, _a, params = {}) => {
    // A bottle is often named with its strength ("Sodium hydroxide 0.100 M"); PubChem knows the compound.
    const asked = labClean(params.name, 200);
    const name = asked.replace(/[\s,(]+\d[\d.,]*\s*(?:[mµun]?M|N|mol\/L|g\/L|mg\/mL|%(?:\s*(?:w\/v|v\/v|w\/w))?)\)?$/, "").trim() || asked;
    if (!name) return { ok: false, error: "compound name required" };
    const keep = (value) => {
      if (params.itemId) {
        const L = getLabState(), orgId = labClean(params.orgId, 64);
        if (orgId) { const gate = requireLabOrgAccess(ctx?.db, orgId, labActor(ctx), "editInventory"); if (!gate.ok) return { ok: true, result: value }; }
        const item = L && labFind(orgId ? labArr(L, "orgReagents", orgId) : labArr(L, "reagents", labActor(ctx)), labClean(params.itemId, 64));
        if (item) { item.safety = value; saveLab(); }
      }
      return { ok: true, result: value };
    };
    const hit = ghsCache.get(name.toLowerCase());
    if (hit && Date.now() - hit.at < GHS_TTL) return keep(hit.value);
    const injected = typeof ctx?.fetchJson === "function";
    const fetchJson = injected ? ctx.fetchJson : (url) => cachedFetchJson(url, { ttlMs: 60_000 });
    const missing = (e) => e?.status === 404 || /\b404\b|not found/i.test(String(e?.message || ""));
    const base = { compound: name, pictograms: [], hazardStatements: [], precautions: [], sources: [], signalWord: null, source: "PubChem GHS", retrievedAt: new Date().toISOString(), note: "Not for safety decisions. Check the supplier's safety data sheet and your lab's rules." };
    const done = (value) => {
      if (!injected) { if (ghsCache.size >= 500) ghsCache.delete(ghsCache.keys().next().value); ghsCache.set(name.toLowerCase(), { at: Date.now(), value }); }
      return keep(value);
    };
    try {
      let cid;
      try { cid = (await fetchJson(`https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(name)}/cids/JSON`))?.IdentifierList?.CID?.[0]; } catch (e) { if (!missing(e)) throw e; }
      if (!cid) return done({ ...base, found: false, classified: false });
      const url = `https://pubchem.ncbi.nlm.nih.gov/compound/${cid}`;
      let view = null;
      try { view = await fetchJson(`https://pubchem.ncbi.nlm.nih.gov/rest/pug_view/data/compound/${cid}/JSON?heading=GHS+Classification`); } catch (e) { if (!missing(e)) throw e; }
      const ghs = view ? parseGhs(view) : null;
      // PubChem knowing a compound and having no hazard record for it is not the same as it being safe.
      return done({ ...base, ...(ghs || {}), found: true, cid, url, classified: !!(ghs && (ghs.hazardStatements.length || ghs.pictograms.length || ghs.signalWord)) });
    } catch {
      return { ok: false, error: "pubchem_unreachable", message: "PubChem could not be reached, so nothing is shown. Use the supplier's safety data sheet, or try again in a minute." };
    }
  });

  // test-plan-from-design — ConKay -> Lab (docs/PRODUCT_CONNECTIONS_PLAN.md).
  // The design's own load test and predictions become a protocol whose steps
  // know what they measure. Asking twice for the same design opens the same plan.
  registerLensAction("lab", "test-plan-from-design", async (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const userId = labActor(ctx), buildId = labClean(params.buildId || params.designId, 64);
      if (!buildId) return { ok: false, error: "design_required", message: "Pick a design to test." };
      const { designForQuote } = await import("../lib/trades-design-quote.js");
      const { measurementsForBuild } = await import("../lib/conkay/build/index.js");
      const made = await designForQuote(ctx?.db, { buildId, userId });
      if (!made.ok) return made;
      const { design } = made;
      const protocols = labArr(L, "protocols", userId);
      const existing = protocols.find((p) => p.sourceLink?.product === "conkay" && p.sourceLink.id === design.id && p.sourceLink.version === design.version);
      if (existing) return { ok: true, result: { protocol: labPresentEntry(ctx, existing), existing: true } };
      const m = await measurementsForBuild(ctx.db, { id: buildId, userId });
      const now = new Date().toISOString();
      const protocol = {
        id: labId("proto"), name: `Test ${design.name}`.slice(0, 200), category: "ConKay test",
        description: `Checks the built ${design.name} against what ConKay predicts.`, version: 1,
        steps: testStepsFor(design.sheet, m.ok ? m.quantities : []).map((s, i) => ({ order: i + 1, ...s })),
        history: [], orgId: null, author: userId, sourceLink: { product: "conkay", id: design.id, version: design.version, name: design.name },
        warnings: design.ready ? [] : [`This design has not passed its checks: ${design.headline}`], createdAt: now, updatedAt: now,
      };
      protocols.push(protocol);
      saveLab();
      return { ok: true, result: { protocol: labPresentEntry(ctx, protocol), existing: false } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // test-results-to-design — Lab -> ConKay. Each reading taken against a
  // prediction is recorded on the design, which says whether they agree and
  // what would explain a difference; then the run is written up. Nothing in
  // the design changes until the person picks a cause in ConKay.
  const labSending = new Set();
  registerLensAction("lab", "test-results-to-design", async (ctx, _a, params = {}) => {
    try {
      const L = getLabState(); if (!L) return { ok: false, error: "STATE unavailable" };
      const run = labRun(L, ctx, params);
      if (!run) return { ok: false, error: "run not found" };
      if (run.sourceLink?.product !== "conkay") return { ok: false, error: "run is not linked to a design" };
      if (run.status !== "completed") return { ok: false, error: "finish the run first" };
      const { measureBuild } = await import("../lib/conkay/build/index.js");
      const problems = [];
      if (labSending.has(run.id)) return { ok: false, error: "these results are already being sent" };
      labSending.add(run.id);
      try {
        for (const step of run.steps) {
          if (!step.measure || !step.reading || step.measurementId) continue;
          const r = await measureBuild(ctx?.db, { id: run.sourceLink.id, userId: labActor(ctx), quantity: step.measure.quantity, value: step.reading, share: step.measure.share, note: `Lab run ${run.id}, step ${step.order}` });
          if (r.ok) Object.assign(step, { measurementId: r.measurementId, finding: r.headline, agrees: r.agrees, danger: r.danger || null });
          else problems.push({ step: step.order, reading: step.reading, why: r.message || (r.error === "not_found" ? "That design was deleted." : "ConKay could not compare this reading.") });
        }
      } finally { labSending.delete(run.id); }
      const sent = run.steps.filter((s) => s.measurementId);
      if (!sent.length) { saveLab(); return { ok: false, error: "nothing_to_send", message: problems[0]?.why || "No step in this run has a reading the design predicts.", problems }; }
      let entry = labPageOf(L, run), existing = !!entry;
      if (!entry) entry = labWriteUp(L, ctx, run, {}).entry;
      saveLab();
      return { ok: true, result: {
        entry: labPresentEntry(ctx, entry), existing, run: labPresentRun(ctx, run), sourceLink: run.sourceLink, problems,
        findings: sent.map((s) => ({ step: s.order, reading: s.reading, headline: s.finding, agrees: s.agrees, danger: s.danger })),
      } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // record-line — what an approval card says it is about, from the stored page.
  registerLensAction("lab", "record-line", (ctx, _a, params = {}) => {
    // A look-up: it reads what is there and must not create an empty shelf (labArr does).
    const L = globalThis._concordSTATE?.labLens, input = params.input || {};
    if (!L) return { ok: true, result: { text: "" } };
    const id = labClean(input.id, 64), me = labActor(ctx), orgId = input.orgId ? labClean(input.orgId, 64) : null;
    const on = (store, key) => L[store]?.get?.(key) || [];
    const mine = !orgId ? on("notebook", me) : requireLabOrgAccess(ctx?.db, orgId, me, null).ok ? on("orgNotebook", orgId) : [];
    const asked = on("witnessInbox", me).find((r) => r.id === id);
    const sent = asked && labFind(on(asked.store, asked.key), id);
    const entry = labFind(mine, id) || (sent && (sent.witnessUserId === me || sent.witnessedBy === me) ? sent : null);
    if (!entry) return { ok: true, result: { text: "" } };
    const to = params.action === "notebook-witness-request" && input.witness ? `, asking ${labClean(input.witness, 80)}` : "";
    return { ok: true, result: { text: `"${entry.title}", ${entry.status}${to}` } };
  });
}
