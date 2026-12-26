
// SY-G17 caravans & trade HUD model. Route/state derive from the
// B8 Crown Roads graph over the real city-layout.json districts;
// position is interpolation along district centroids, labelled
// derived (no caravan entity exists in tree yet — this is the HUD
// state model, not a spawned caravan claim). ETA reuses the
// Crown Roads estimate (tuning-pending speed). Trade summary is
// Sparks-only from priced cargo rows; unpriced cargo is named,
// CC-denominated cargo is refused. HUD look proof-blocked-runner/
// editor. Behind cf.hud.caravanTrade (default OFF).
import { buildRoadGraph, shortestRoute, ROAD_TUNING }
  from "./concordia-crown-roads.js";
export function caravanState(layout, { fromId, toId,
  progress = 0 } = {}) {
  const graph = buildRoadGraph(layout);
  const route = shortestRoute(graph, fromId, toId);
  if (!route.ok) {return { ok: false, reason: route.reason,
    fromId, toId };}
  const p = Math.min(1, Math.max(0, Number(progress) || 0));
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const points = route.path.map((id) => byId.get(id)?.centroid)
    .filter(Boolean);
  let position = null;
  if (points.length === 1) position = { ...points[0] };
  else if (points.length > 1) {
    const segLens = [];
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      const d = Math.hypot(points[i].x - points[i - 1].x,
        points[i].z - points[i - 1].z);
      segLens.push(d); total += d;
    }
    let remain = p * total;
    position = { ...points[points.length - 1] };
    for (let i = 0; i < segLens.length; i++) {
      if (remain <= segLens[i]) {
        const t = segLens[i] === 0 ? 0 : remain / segLens[i];
        position = { x: points[i].x + (points[i + 1].x - points[i].x) * t,
          z: points[i].z + (points[i + 1].z - points[i].z) * t };
        break;
      }
      remain -= segLens[i];
    }
  }
  return { ok: true, fromId, toId, path: route.path,
    distanceM: route.distanceM, progress: p,
    state: p <= 0 ? "departing" : p >= 1 ? "arrived" : "en-route",
    position, positionKind: "derived-interpolation-of-district-centroids",
    etaSeconds: route.travelTime.seconds * (1 - p),
    etaKind: "estimate", speedMps: ROAD_TUNING.walkSpeedMps,
    tuningPending: true,
    hudProof: "proof-blocked-runner (HUD render); no caravan entity spawned" };
}
export function caravanTradeSummary(cargo = []) {
  const rows = [], unpriced = [], refused = [];
  let totalSparks = 0;
  for (const c of Array.isArray(cargo) ? cargo : []) {
    if (c?.currency && c.currency !== "sparks") {
      refused.push({ itemId: c.itemId ?? null,
        reason: "cc-cargo-refused-sparks-only" }); continue;
    }
    if (!Number.isFinite(c?.priceSparks) || !Number.isFinite(c?.quantity)) {
      unpriced.push(c?.itemId ?? null); continue;
    }
    const line = c.priceSparks * c.quantity;
    totalSparks += line;
    rows.push({ itemId: c.itemId, quantity: c.quantity,
      unitPriceSparks: c.priceSparks, lineSparks: line });
  }
  return { rows, unpriced, refused, totalSparks, currency: "sparks",
    ccMoved: 0, empty: rows.length === 0,
    emptyReason: rows.length === 0 ? "no-priced-cargo-honest-empty" : null };
}
export function caravanHud(layout, opts = {}) {
  const state = caravanState(layout, opts);
  if (!state.ok) return state;
  return { ok: true, title: "Caravan", ...state,
    trade: caravanTradeSummary(opts.cargo ?? []) };
}
