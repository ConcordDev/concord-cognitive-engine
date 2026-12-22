// server/lib/conkay/optimize/index.js
//
// Optimization / Pareto / UQ over compose chains (NEXT-GEN-AUDIT item 2).
// Standalone module: integration (a lens action such as
// conkay_design.optimize) is the coordinator's wiring; nothing here edits
// shared files.
//
//   optimizeChain({ steps, vary, objectives?, constraints?, select? })
//     → sweep candidates, feasible filter, Pareto front, winner + receipts
//   optimizeContinuous({ steps, vary ranges + links, ... })
//     → bounded local search, linked vary, winner + receipt (local only)
//   runUQ({ steps, distributions, correlations?, samples?, seed? })
//     → margin distribution (mean/p5/p50/p95, P(fail)), seeded, receipted
//   paretoFront / nonDominatedSort / dominates — pure dominance helpers
//   verifyCandidateReceipt — digest check over a candidate receipt body

export {
  optimizeChain, candidateReceipt, verifyCandidateReceipt,
  normalizeObjectives, normalizeConstraints, extractMetrics,
  OPTIMIZE_VERSION, DEFAULT_MAX_CANDIDATES, HARD_MAX_CANDIDATES,
} from "./core.js";
export { runUQ, makeRng, sampleDistribution, summarize, DEFAULT_SAMPLES, MAX_SAMPLES, MIN_SAMPLES } from "./uq.js";
export { optimizeContinuous, DEFAULT_MAX_EVALUATIONS, HARD_MAX_EVALUATIONS } from "./continuous.js";
export { dominates, paretoFront, nonDominatedSort } from "./pareto.js";
