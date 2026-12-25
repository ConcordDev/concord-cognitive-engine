// server/lib/conkay/nextgen/agent-tool.js
//
// The agent / headless face of the ConKay solver fleet: one tool,
// `conkay_solver`, three modes, no new solver logic.
//
//   catalogue — solverCatalogue() (compose/chain.js): every registry
//     solver with honest reachability, the chainable checks with typed
//     ports, the direct-call schemas, and engine availability on this
//     host. Trimmed by default (counts + chainable + direct ids +
//     engines) so an agent context is not flooded; { full: true }
//     returns the whole catalogue.
//   compose — runChainAsync(steps): typed-plug step graph, async
//     engine checks included. Bare numbers,
//     incompatible plugs and cycles are refused by the chain itself;
//     missing inputs come back as questions, never defaults.
//   direct — solveDirect({ solver, target, inputs, tier }): one
//     direct-call solver through the same validation + tier/engine
//     gates as conkay_design.solve.direct.
//
// Every call returns { ok, mode, result, receipt } where receipt is
// attestReceipt() over a summary body (tool, mode, ok, verdict/status,
// sha256 of the canonical params) — signed when a receipt signing key
// is configured, honestly unsigned (signature: null + reason) when
// not. A NOT_COMPUTED verdict is ok: true and labelled; ok: false is
// reserved for refusals that never ran (unknown mode/solver, invalid
// chain, missing inputs as questions).
//
// Wiring: domains/agents.js TOOL_CATALOG carries `conkay_solver`
// (live, compute) and its runTool dispatches here via dynamic import,
// so the agents lens run loop can call it without loading the solver
// registry at domain-registration time. Headless callers import
// runAgentSolverTool (or the `headless` wrappers) directly — no HTTP,
// no lens action, no chat turn required.

import { createHash } from "node:crypto";
import { runChainAsync, solverCatalogue } from "../compose/chain.js";
import { solveDirect } from "../compose/direct.js";
import { digestOnlyReceipt } from "../../receipts/attest.js";

export const CONKAY_SOLVER_TOOL = Object.freeze({
  name: "conkay_solver",
  description:
    "Run ConKay's verified solvers headlessly. mode=catalogue lists solvers, chainable checks (typed ports), direct-call solvers and engine availability on this host. "
    + "mode=compose runs a step chain [{id, check, material?, inputs}] where inputs are quantity strings with units (\"500 N\") or plugs {from: \"step.output\"} (dimension-checked, unit-converted, provenance traced). "
    + "mode=direct runs one direct-call solver {solver, target, inputs, tier?}. "
    + "Results are gated PASS/FAIL/NOT_COMPUTED with margins and provenance; absent engines and missing inputs are labelled, never invented. "
    + "Every call carries a signed receipt (unsigned with a stated reason when no signing key is configured).",
  inputSchema: {
    type: "object",
    properties: {
      mode: { type: "string", enum: ["compose", "direct", "catalogue"],
        description: "catalogue = discover; compose = run a typed-plug chain; direct = run one direct-call solver" },
      steps: { type: "array",
        description: "compose only: [{id, check, material?, inputs: {port: \"500 N\" | {from: \"step.output\"} | {default, source}}}]" },
      solver: { type: "string", description: "direct only: direct-call solver id from the catalogue" },
      target: { type: "string", description: "direct only: solver target (required when the solver has several)" },
      inputs: { type: "object", description: "direct only: inputs keyed by port name; quantity ports take \"500 N\" / {value, unit} / bare SI number per the descriptor" },
      tier: { type: "integer", minimum: 0, maximum: 4, description: "direct only: fidelity tier 0-4 (default: the solver's own)" },
      full: { type: "boolean", description: "catalogue only: return the full catalogue instead of the trimmed summary" },
    },
    required: ["mode"],
    additionalProperties: false,
  },
});

/** Tool descriptors for agent catalogs that take a list. */
export const CONKAY_AGENT_TOOLS = Object.freeze([CONKAY_SOLVER_TOOL]);

const MODES = ["compose", "direct", "catalogue"];

function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}
const sha256 = (v) => createHash("sha256").update(canonical(v)).digest("hex");

function trimmedCatalogue(cat) {
  return {
    counts: cat.counts,
    families: cat.families,
    chainable: cat.chainable,
    direct: { total: cat.direct.total, unreachable: cat.direct.unreachable,
      solvers: cat.direct.solvers.map((s) => ({ id: s.id, targets: s.targets,
        engineTargets: s.engineTargets, route: s.route })) },
    engines: cat.engines,
    note: cat.note,
    trimmed: "solver rows omitted; pass {full:true} for every registry solver with tiers",
  };
}

function withReceipt(mode, params, ok, result, verdict) {
  const receipt = digestOnlyReceipt({
    tool: "conkay_solver",
    mode,
    ok,
    verdict: verdict ?? null,
    paramsSha256: sha256(params ?? {}),
  });
  return { ok, mode, result, receipt };
}

/**
 * Run the conkay_solver tool. Never throws for caller-shaped input:
 * refusals return { ok: false, mode, result: {error, ...}, receipt }.
 */
export async function runAgentSolverTool(params = {}) {
  const mode = params?.mode;
  if (!MODES.includes(mode)) {
    return withReceipt(mode ?? null, params, false,
      { error: "mode_unknown",
        message: `mode must be one of ${MODES.join("|")}, got ${JSON.stringify(mode ?? null)}` },
      "REFUSED");
  }
  try {
    if (mode === "catalogue") {
      const cat = solverCatalogue();
      const result = params.full ? cat : trimmedCatalogue(cat);
      return withReceipt(mode, params, true, result, "CATALOGUE");
    }
    if (mode === "compose") {
      if (!Array.isArray(params.steps) || params.steps.length === 0) {
        return withReceipt(mode, params, false,
          { error: "steps_required",
            message: "compose needs steps: [{id, check, material?, inputs}] — mode=catalogue lists the chainable checks and their ports" },
          "REFUSED");
      }
      const result = await runChainAsync(params.steps);
      return withReceipt(mode, params, result.ok, result, result.verdict ?? "REFUSED");
    }
    // direct
    if (!params.solver || typeof params.solver !== "string") {
      return withReceipt(mode, params, false,
        { error: "solver_required",
          message: "direct needs solver (a direct-call solver id from mode=catalogue), plus target/inputs as its schema requires" },
        "REFUSED");
    }
    const result = await solveDirect({
      solver: params.solver, target: params.target,
      inputs: params.inputs ?? {}, tier: params.tier,
    });
    return withReceipt(mode, params, result.ok, result,
      result.result?.status ?? "REFUSED");
  } catch (e) {
    return withReceipt(mode, params, false,
      { error: "solver_tool_failed", message: String(e?.message || e) }, "REFUSED");
  }
}

/** Headless wrappers for non-agent callers (scripts, services, tests). */
export const headless = Object.freeze({
  catalogue: (opts = {}) => runAgentSolverTool({ mode: "catalogue", ...opts }),
  compose: (steps) => runAgentSolverTool({ mode: "compose", steps }),
  direct: (call) => runAgentSolverTool({ mode: "direct", ...call }),
});
