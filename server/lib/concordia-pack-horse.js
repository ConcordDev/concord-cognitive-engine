
// SY-W33 pack horse (lead). SY-W32 (mount ride) has no server
// substrate in tree — it is an editor/runner dep, labelled
// proof-blocked-editor; nothing here claims a rideable mount.
// This module is the server lead model: states idle/led/following
// (following only while led), follow target derived behind the
// leader heading at a CALLER lead distance, movement capped at a
// CALLER speed (no canon horse speed/distance in tree — required,
// tuning-pending, never defaulted). Cargo is a SY-G08 container
// (caller capacity) loaded/unloaded by atomic transfer.
// Behind cf.world.packHorse (default OFF).
import { createContainer, transfer, containerView }
  from "./concordia-containers.js";
const finitePos = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.z);
export function createPackHorse({ id, position, cargoCapacity,
    cargoRows = [] } = {}) {
  if (!id) return { ok: false, reason: "missing-horse-id" };
  if (!finitePos(position)) return { ok: false, reason: "invalid-position" };
  const cargo = createContainer({ id: `${id}:cargo`,
    capacity: cargoCapacity, rows: cargoRows });
  if (!cargo.ok) return cargo;
  return { ok: true, horse: { id, status: "idle",
    position: { x: position.x, z: position.z }, leaderId: null,
    cargo: cargo.container,
    mountDep: "SY-W32 editor/runner; no server mount substrate in tree (proof-blocked-editor)" } };
}
export function leadEvent(horse, event, { leaderId = null } = {}) {
  if (!horse) return { ok: false, reason: "no-horse" };
  const from = horse.status;
  if (event === "lead" && from === "idle" && leaderId) {
    horse.status = "led"; horse.leaderId = leaderId;
  } else if (event === "follow" && from === "led")
    {horse.status = "following";}
  else if (event === "halt" && from === "following")
    {horse.status = "led";}
  else if (event === "release" && (from === "led" || from === "following")) {
    horse.status = "idle"; horse.leaderId = null;
  } else {return { ok: false, reason: `illegal ${from} + ${event}` +
    (event === "lead" && !leaderId ? " (leaderId required)" : ""),
    status: from };}
  return { ok: true, status: horse.status, leaderId: horse.leaderId };
}
export function followStep(horse, { leaderPosition, heading,
    leadDistanceM, speedMps, dtMs } = {}) {
  if (!horse || horse.status !== "following")
    {return { ok: false, reason: "not-following",
      status: horse?.status ?? null };}
  if (!finitePos(leaderPosition) || !finitePos(heading))
    {return { ok: false, reason: "invalid-leader-transform" };}
  if (!Number.isFinite(leadDistanceM) || leadDistanceM < 0 ||
      !Number.isFinite(speedMps) || speedMps <= 0 ||
      !Number.isFinite(dtMs) || dtMs <= 0)
    {return { ok: false, reason: "lead-distance-and-speed-required",
      note: "no canon horse speed/lead distance in tree; caller supplies, tuning-pending" };}
  const hLen = Math.hypot(heading.x, heading.z);
  if (hLen === 0) return { ok: false, reason: "zero-heading" };
  const target = { x: leaderPosition.x - heading.x / hLen * leadDistanceM,
    z: leaderPosition.z - heading.z / hLen * leadDistanceM };
  const dx = target.x - horse.position.x, dz = target.z - horse.position.z;
  const dist = Math.hypot(dx, dz);
  const maxStep = speedMps * dtMs / 1000;
  const step = Math.min(dist, maxStep);
  if (dist > 0) {horse.position = {
    x: horse.position.x + dx / dist * step,
    z: horse.position.z + dz / dist * step };}
  return { ok: true, position: { ...horse.position }, target,
    distanceToTargetM: dist - step, arrived: dist <= maxStep,
    basis: "derived follow target; speed/lead caller tuning-pending" };
}
export function loadCargo(horse, fromContainer, { itemId, quantity = 1 } = {}) {
  if (!horse) return { ok: false, reason: "no-horse" };
  const r = transfer(fromContainer, horse.cargo, { itemId, quantity });
  return r.ok ? { ...r, cargo: containerView(horse.cargo) } : r;
}
export function unloadCargo(horse, toContainer, { itemId, quantity = 1 } = {}) {
  if (!horse) return { ok: false, reason: "no-horse" };
  const r = transfer(horse.cargo, toContainer, { itemId, quantity });
  return r.ok ? { ...r, cargo: containerView(horse.cargo) } : r;
}
