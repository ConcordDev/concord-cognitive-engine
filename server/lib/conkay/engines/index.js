/**
 * ConKay engine framework — SXE-00 public surface.
 *
 * GET /api/conkay/engines and the MCP conkay_engine_list tool both serve
 * engineListReport() from here, so the REST and MCP views of the engine
 * fleet can never drift apart.
 */

import "./entries/index.js";
import { getEngine, listEngines, defineEngine, validateManifestEntry } from "./manifest.js";
import { runEngine, runProcessKernel, engineHealth, resolveEngineBinary, kernelHash } from "./run-engine.js";
import { runRemoteEngine, createEngineHost, resolveRpcEndpoint, remoteEngines } from "./rpc.js";

export { getEngine, listEngines, defineEngine, validateManifestEntry, runEngine, runProcessKernel, engineHealth, resolveEngineBinary, runRemoteEngine, createEngineHost, resolveRpcEndpoint, remoteEngines };

/**
 * One row per manifest entry. `engineDependent: true` on every row — the
 * flag solver listings (conkay_solver_list) mirror for solvers whose top
 * tier rides on an engine.
 */
export function engineListReport(env = process.env) {
  const engines = listEngines().map((entry) => ({
    id: entry.id,
    version: entry.version,
    licence: entry.licence,
    linkMode: entry.linkMode,
    present: resolveEngineBinary(entry, env) != null,
    healthOp: entry.healthOp,
    ops: entry.ops,
    footprint: entry.footprint ?? null,
    engineDependent: true,
    kernelHash: kernelHash(entry),
  }));
  return { engines, total: engines.length };
}

/** The same report with what the second machine carries: a row is `remote` when it can run there and not here. */
export async function engineFleetReport(env = process.env) {
  const report = engineListReport(env);
  const host = await remoteEngines(env);
  return {
    ...report,
    engines: report.engines.map((e) => ({ ...e, remote: !e.present && host.engines.has(e.id) })),
    computeHost: { configured: host.configured, reachable: host.reachable },
  };
}
