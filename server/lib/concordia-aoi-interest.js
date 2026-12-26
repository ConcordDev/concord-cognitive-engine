
// WF-09 server interest management (AOI). Pure derivation over
// caller-supplied positions (real move stream / session members);
// no position or peer is invented here. Cell = floor(pos/cellM);
// AOI subscription = the 3x3 cell neighbourhood of the observer.
// Enter/leave diffs are deterministic (sorted ids). Flag OFF =
// legacy broadcast: every other peer is visible (parity path).
// cellM is a tuning-pending proposal, not a measured optimum.
// Behind cf.net.aoiInterest (default OFF).
export const AOI_TUNING = Object.freeze({ cellM: 64, tuningPending: true,
  note: "proposal; tune from MU-01 load numbers, not asserted optimal" });
export function cellOf(pos, cellM = AOI_TUNING.cellM) {
  if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)
      || !(cellM > 0)) return null;
  return { cx: Math.floor(pos.x / cellM), cz: Math.floor(pos.z / cellM) };
}
export function aoiCells(pos, cellM = AOI_TUNING.cellM) {
  const c = cellOf(pos, cellM); if (!c) return [];
  const out = [];
  for (let dx = -1; dx <= 1; dx++) {for (let dz = -1; dz <= 1; dz++)
    {out.push(`${c.cx + dx},${c.cz + dz}`);}}
  return out.sort();
}
/** peers: [{userId,x,z}]. Returns sorted visible ids (excl. self). */
export function visiblePeers({ observerId, observerPos, peers = [],
    enabled = false, cellM = AOI_TUNING.cellM } = {}) {
  const others = peers.filter((p) => p && p.userId && p.userId !== observerId
    && Number.isFinite(p.x) && Number.isFinite(p.z));
  if (!enabled) {return { mode: "legacy-broadcast",
    visible: others.map((p) => p.userId).sort() };}
  const cells = new Set(aoiCells(observerPos, cellM));
  if (!cells.size) {return { mode: "aoi", visible: [],
    reason: "observer-position-missing" };}
  return { mode: "aoi", visible: others
    .filter((p) => cells.has(`${Math.floor(p.x / cellM)},${Math.floor(p.z / cellM)}`))
    .map((p) => p.userId).sort() };
}
export function aoiDiff(prevVisible = [], nextVisible = []) {
  const prev = new Set(prevVisible), next = new Set(nextVisible);
  return { entered: [...next].filter((id) => !prev.has(id)).sort(),
           left: [...prev].filter((id) => !next.has(id)).sort(),
           stayed: [...next].filter((id) => prev.has(id)).sort() };
}
