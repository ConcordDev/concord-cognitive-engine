// server/lib/conkay/build/catalogue-count.js
//
// Count planner-taught solvers at source: registry (graph-capable vs
// direct-call) against the catalogue families' declared `solvers` and the
// named direct-call exceptions. Run: node lib/conkay/build/catalogue-count.js
//
// Before (2026-12-20 inventory, BUILD-STATE solver-composition pass):
// 12 families teaching 21 of 134 graph-capable solvers counted via
// index.js; 113 untaught; 33 direct-call solvers with no route. The lens
// surface counted 168 because bracket.plate registered only via the
// domain file; it now registers in index.js and is taught, so the one
// count is 168 total = 135 graph-capable (all taught) + 33 direct.

import { FAMILIES, taughtSolverIds, DIRECT_CALL_EXCEPTIONS } from "./catalogue.js";
import { listSolvers, getSolver } from "../physics/registry.js";
import "../index.js"; // registers every solver

export const BEFORE = Object.freeze({ families: 12, taught: 21, graphCapable: 134, untaughtGraph: 113, directCall: 33 });

export function catalogueCount() {
  const all = listSolvers().map((s) => s.id);
  const direct = all.filter((id) => /^\(\)\s*=>\s*\[\]/.test(String(getSolver(id).targets).trim()));
  const graph = all.filter((id) => !direct.includes(id));
  const taught = taughtSolverIds();
  const exceptions = DIRECT_CALL_EXCEPTIONS.map((e) => e.id);
  return {
    families: FAMILIES.length,
    registrySolvers: all.length,
    graphCapable: graph.length,
    directCall: direct.length,
    taught: taught.length,
    taughtUnique: new Set(taught).size,
    untaughtGraph: graph.filter((id) => !taught.includes(id)),
    exceptions: exceptions.length,
    unaccounted: all.filter((id) => !taught.includes(id) && !exceptions.includes(id)),
    perFamily: FAMILIES.map((f) => ({ id: f.id, solvers: (f.solvers || []).length, exceptions: Object.keys(f.exceptions || {}).length })),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const c = catalogueCount();
  console.log(`before: ${BEFORE.families} families, taught ${BEFORE.taught}/${BEFORE.graphCapable} graph solvers (${BEFORE.untaughtGraph} untaught), ${BEFORE.directCall} direct-call`);
  console.log(`after:  ${c.families} families, taught ${c.taughtUnique}/${c.graphCapable} graph solvers (${c.untaughtGraph.length} untaught), ${c.exceptions} named direct-call exceptions, registry ${c.registrySolvers}`);
  for (const f of c.perFamily) console.log(`  ${f.id}: ${f.solvers} taught${f.exceptions ? `, ${f.exceptions} example exceptions` : ""}`);
  if (c.unaccounted.length) console.log(`UNACCOUNTED: ${c.unaccounted.join(", ")}`);
}
