
// SY-W34 hitched wagon. Server hitch model only — wagon render/
// physics-body is runner work (proof-blocked-runner). Hitching
// requires a led/following pack horse (SY-W33 state read, not
// assumed). Wagon position derives behind the horse heading at a
// CALLER hitch length (no canon wagon geometry in tree; required,
// tuning-pending); heading derives from horse movement, and a
// stationary horse keeps the last heading honestly (named).
// Cargo is a SY-G08 container. Route checks reuse the B11
// regional-road graph: declared roads only, disconnected pairs
// return honest unreachable — no road is invented for a wagon.
// Behind cf.world.hitchedWagon (default OFF).
import { createContainer, transfer, containerView }
  from "./concordia-containers.js";
import { regionalRoadGraph, roadPath, unreachablePairs }
  from "./concordia-regional-roads.js";
const finitePos = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.z);
export function createWagon({ id, position, cargoCapacity,
    cargoRows = [] } = {}) {
  if (!id) return { ok: false, reason: "missing-wagon-id" };
  if (!finitePos(position)) return { ok: false, reason: "invalid-position" };
  const cargo = createContainer({ id: `${id}:cargo`,
    capacity: cargoCapacity, rows: cargoRows });
  if (!cargo.ok) return cargo;
  return { ok: true, wagon: { id, status: "unhitched",
    position: { x: position.x, z: position.z }, heading: null,
    horseId: null, cargo: cargo.container,
    render: "proof-blocked-runner" } };
}
export function hitchEvent(wagon, event, { horse = null } = {}) {
  if (!wagon) return { ok: false, reason: "no-wagon" };
  if (event === "hitch" && wagon.status === "unhitched") {
    if (!horse || !["led", "following"].includes(horse.status))
      {return { ok: false, reason: "horse-not-led",
        horseStatus: horse?.status ?? null,
        note: "hitch requires SY-W33 led/following horse" };}
    wagon.status = "hitched"; wagon.horseId = horse.id;
  } else if (event === "unhitch" && wagon.status === "hitched") {
    wagon.status = "unhitched"; wagon.horseId = null;
  } else {return { ok: false,
    reason: `illegal ${wagon.status} + ${event}`, status: wagon.status };}
  return { ok: true, status: wagon.status, horseId: wagon.horseId };
}
export function wagonStep(wagon, { horseFrom, horseTo,
    hitchLengthM } = {}) {
  if (!wagon || wagon.status !== "hitched")
    {return { ok: false, reason: "not-hitched",
      status: wagon?.status ?? null };}
  if (!finitePos(horseFrom) || !finitePos(horseTo))
    {return { ok: false, reason: "invalid-horse-transform" };}
  if (!Number.isFinite(hitchLengthM) || hitchLengthM <= 0)
    {return { ok: false, reason: "hitch-length-required",
      note: "no canon wagon geometry in tree; caller supplies, tuning-pending" };}
  const mx = horseTo.x - horseFrom.x, mz = horseTo.z - horseFrom.z;
  const moveLen = Math.hypot(mx, mz);
  let headingBasis;
  if (moveLen > 0) {
    wagon.heading = { x: mx / moveLen, z: mz / moveLen };
    headingBasis = "derived from horse movement vector";
  } else if (wagon.heading) {headingBasis =
    "horse stationary; last heading kept";}
  else {return { ok: false, reason: "no-heading-yet",
    note: "stationary horse and no prior heading; none invented" };}
  wagon.position = { x: horseTo.x - wagon.heading.x * hitchLengthM,
    z: horseTo.z - wagon.heading.z * hitchLengthM };
  return { ok: true, position: { ...wagon.position },
    heading: { ...wagon.heading }, headingBasis,
    derivation: "wagon = horse - heading x caller hitchLengthM (tuning-pending)" };
}
export function wagonCargo(wagon, other, { itemId, quantity = 1,
    direction = "load" } = {}) {
  if (!wagon) return { ok: false, reason: "no-wagon" };
  const [from, to] = direction === "load"
    ? [other, wagon.cargo] : [wagon.cargo, other];
  const r = transfer(from, to, { itemId, quantity });
  return r.ok ? { ...r, cargo: containerView(wagon.cargo) } : r;
}
export function wagonRoute(specs, fromId, toId, opts = {}) {
  const graph = regionalRoadGraph(specs);
  const path = roadPath(graph, fromId, toId, opts);
  return { ...path, graphCounts: graph.counts,
    unreachablePairCount: unreachablePairs(graph).length,
    note: path.ok ? "declared roads only (B11 WF-W24)"
      : "disconnected in declared-road graph; no road invented for wagon" };
}
