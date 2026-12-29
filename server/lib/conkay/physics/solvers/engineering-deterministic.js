// server/lib/conkay/physics/solvers/engineering-deterministic.js
//
// Registered solvers behind the engineering lens's deterministic additions,
// so the receipt declarations name real registry solvers (and MCP
// conkay_solver_list discovers them). The math lives in
// lib/engineering/deterministic.js; these wrappers adapt node props
// (props.toleranceStack / props.calcSheet, same input shape as the lens
// macros) to the registry envelope.

import { registerSolver } from "../registry.js";
import { toleranceStack, calcSheet } from "../../../engineering/deterministic.js";

export const engineeringToleranceStack = registerSolver({
  id: "engineering.tolerance-stack",
  version: "1.0.0",
  domain: "structural.tolerancing",
  fidelity: 1,
  method: "directional 1-D tolerance stack-up: worst-case interval arithmetic + RSS statistical (each band a normal ±3σ band); GD&T zones contribute half their width",
  reference: "ASME Y14.5.1-2019 tolerance arithmetic; server/lib/engineering/deterministic.js",
  regime: "1-D chain, 1-50 links, mm or inches",
  units: { inputs: "mm or in", outputs: "mm or in (as stated)" },
  targets: (g) => [...g.nodes.values()].filter((n) => n.props?.toleranceStack && typeof n.props.toleranceStack === "object").map((n) => n.id),
  run(ctx, id) {
    const input = ctx.get(id, "props.toleranceStack");
    const out = toleranceStack(input || {});
    if (!out.ok) return { notComputed: out.message || out.error, covers: [id] };
    const r = out.result;
    const margins = [];
    if (r.requirement?.minGap != null) {
      margins.push({ check: "worst-case minimum gap ≥ required", demand: r.requirement.minGap, capacity: r.worstCase.min, unit: r.unit });
    }
    if (r.requirement?.maxGap != null) {
      margins.push({ check: "worst-case maximum gap ≤ required", demand: r.worstCase.max, capacity: r.requirement.maxGap, unit: r.unit });
    }
    return {
      inputs: { contributorCount: { value: r.contributorCount }, unit: { value: r.unit } },
      outputs: {
        nominalGap: { value: r.nominalGap, unit: r.unit },
        worstCaseMin: { value: r.worstCase.min, unit: r.unit },
        worstCaseMax: { value: r.worstCase.max, unit: r.unit },
        rssTolerance: { value: r.rss.tolerance, unit: r.unit },
      },
      margins,
      assumptions: [r.rss.assumption],
      covers: [id],
    };
  },
});

export const engineeringCalcSheet = registerSolver({
  id: "engineering.calc-sheet",
  version: "1.0.0",
  domain: "structural.stress",
  fidelity: 1,
  method: "axial stress sigma = F/A with yield safety factor SF = yield/sigma; handbook typical yield for named materials",
  reference: "Shigley's Mechanical Engineering Design, ch. 3 (axial stress); server/lib/engineering/deterministic.js",
  regime: "uniform axial stress; buckling, fatigue and stress concentrations out of scope",
  units: { inputs: "N, mm2, MPa (or stated units)", outputs: "MPa, ksi, dimensionless SF" },
  targets: (g) => [...g.nodes.values()].filter((n) => n.props?.calcSheet && typeof n.props.calcSheet === "object").map((n) => n.id),
  run(ctx, id) {
    const input = ctx.get(id, "props.calcSheet");
    const out = calcSheet(input || {});
    if (!out.ok) return { notComputed: out.message || out.error, covers: [id] };
    const r = out.result;
    const margins = [{
      check: "axial stress ≤ yield",
      demand: r.results.stressMPa, capacity: r.inputs.yieldStrengthMPa, unit: "MPa",
    }];
    if (r.inputs.requiredSafetyFactor != null && r.results.safetyFactor != null) {
      margins.push({
        check: "safety factor ≥ required",
        demand: r.inputs.requiredSafetyFactor, capacity: r.results.safetyFactor, unit: "dimensionless",
      });
    }
    return {
      inputs: {
        forceN: { value: r.inputs.forceN, unit: "N" },
        areaMm2: { value: r.inputs.areaMm2, unit: "mm2" },
        yieldStrengthMPa: { value: r.inputs.yieldStrengthMPa, unit: "MPa" },
      },
      outputs: {
        stressMPa: { value: r.results.stressMPa, unit: "MPa" },
        safetyFactor: { value: r.results.safetyFactor, unit: "dimensionless" },
      },
      margins,
      assumptions: r.assumptions,
      covers: [id],
    };
  },
});
