
// WF-W11 Crown Roads + wayposts over the WF-W02 metro derivation
// (real city-layout.json). Pathfinding is Dijkstra over district
// centroid edges; wayposts are registry rows at district centroids
// and the layout's real landing pads. Travel time = distance /
// speed with speed a named tuning-pending proposal — labelled
// estimate, never presented as measured. No road geometry is
// built here (editor, proof-blocked-editor).
// Behind cf.hub.crownRoads (default OFF).
import { deriveMetro } from "./concordia-hub-metro.js";
export const ROAD_TUNING = Object.freeze({
  walkSpeedMps: 5, tuningPending: true,
  note: "proposal speed for estimates only; PF-01/editor walk measures real traversal" });
export function buildRoadGraph(layout) {
  const metro = deriveMetro(layout);
  const nodes = metro.districts.filter((d) => d.centroid).map((d) => ({
    id: d.id, concept: d.concept, centroid: d.centroid }));
  return { nodes, edges: metro.edges,
    editorProof: "proof-blocked-editor (road geometry); graph/table only" };
}
export function waypostRegistry(layout) {
  const metro = deriveMetro(layout);
  const posts = metro.districts.filter((d) => d.centroid).map((d) => ({
    id: `waypost:${d.id}`, kind: "district", district_id: d.id,
    position: d.centroid, derivation: "district centroid of real buildings" }));
  for (const p of metro.landingPads) {posts.push({
    id: `waypost:${p.id}`, kind: "landing-pad", district_id: p.district_id,
    position: p.position, derivation: "layout landingPads row verbatim" });}
  return posts.sort((a, b) => a.id.localeCompare(b.id));
}
export function shortestRoute(graph, fromId, toId) {
  const ids = new Set(graph.nodes.map((n) => n.id));
  if (!ids.has(fromId)) return { ok: false, reason: "unknown-from-district", fromId };
  if (!ids.has(toId)) return { ok: false, reason: "unknown-to-district", toId };
  const adj = new Map([...ids].map((id) => [id, []]));
  for (const e of graph.edges) {
    adj.get(e.a).push({ to: e.b, distM: e.distM });
    adj.get(e.b).push({ to: e.a, distM: e.distM });
  }
  const dist = new Map([[fromId, 0]]), prev = new Map(), done = new Set();
  while (done.size < ids.size) {
    let cur = null, best = Infinity;
    for (const [id, d] of dist) if (!done.has(id) && d < best) { best = d; cur = id; }
    if (cur === null) break;
    done.add(cur);
    if (cur === toId) break;
    for (const e of adj.get(cur)) {
      const nd = best + e.distM;
      if (nd < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, nd); prev.set(e.to, cur); }
    }
  }
  if (!dist.has(toId)) return { ok: false, reason: "unreachable", fromId, toId };
  const path = [toId];
  while (path[0] !== fromId) path.unshift(prev.get(path[0]));
  const distanceM = dist.get(toId);
  return { ok: true, path, distanceM,
    travelTime: { seconds: distanceM / ROAD_TUNING.walkSpeedMps,
      kind: "estimate", speedMps: ROAD_TUNING.walkSpeedMps,
      tuningPending: true } };
}
