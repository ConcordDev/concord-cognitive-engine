
// WF-W25 regional roads (b). Extends WF-W24 (a) (ruins/fantasy)
// to every land's real CP-01 specs: edges exist ONLY where
// neighbourRoads declares them — no road is invented to connect a
// disconnected land. Connectivity is reported honestly per land:
// undirected components over declared edges, unreachable pair
// count/list, asymmetric declarations and unknown targets named.
// Placement/render is runner work (proof-blocked-runner).
// Behind cf.world.regionalRoadsB (default OFF).
import { regionalRoadGraph, unreachablePairs }
  from "./concordia-regional-roads.js";
export function roadComponents(graph) {
  const adj = new Map((graph?.nodes ?? [])
    .map((n) => [n.countryId, []]));
  for (const e of graph?.edges ?? []) {
    adj.get(e.from)?.push(e.to); adj.get(e.to)?.push(e.from);
  }
  const seen = new Set(), components = [];
  for (const id of [...adj.keys()].sort()) {
    if (seen.has(id)) continue;
    const comp = [], stack = [id]; seen.add(id);
    while (stack.length) {
      const cur = stack.pop(); comp.push(cur);
      for (const next of adj.get(cur) ?? [])
        {if (!seen.has(next)) { seen.add(next); stack.push(next); }}
    }
    components.push(comp.sort());
  }
  return components.sort((a, b) => b.length - a.length
    || a[0].localeCompare(b[0]));
}
export function regionalRoadsReport(landDocs = []) {
  const perLand = (Array.isArray(landDocs) ? landDocs : [])
    .map((doc) => {
      const graph = regionalRoadGraph(doc?.settlements ?? []);
      const components = roadComponents(graph);
      const unreachable = unreachablePairs(graph);
      return { land: doc?.land ?? null,
        settlements: graph.counts.settlements,
        declaredEdges: graph.counts.declaredEdges,
        asymmetric: graph.asymmetric,
        unknownTargets: graph.unknownTargets,
        components, componentCount: components.length,
        connected: components.length <= 1,
        unreachablePairs: unreachable,
        unreachableCount: unreachable.length };
    })
    .sort((a, b) => String(a.land).localeCompare(String(b.land)));
  return { perLand,
    counts: { lands: perLand.length,
      settlements: perLand.reduce((n, l) => n + l.settlements, 0),
      declaredEdges: perLand.reduce((n, l) => n + l.declaredEdges, 0),
      connectedLands: perLand.filter((l) => l.connected).length,
      disconnectedLands: perLand.filter((l) => !l.connected)
        .map((l) => l.land),
      unreachablePairs: perLand.reduce(
        (n, l) => n + l.unreachableCount, 0) },
    provenance: "CP-01 neighbourRoads (disputed_border) only; no roads invented to force connectivity",
    placement: "proof-blocked-runner" };
}
