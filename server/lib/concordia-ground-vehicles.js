
// SY-W35 ground vehicles. State/driving derivation over the REAL
// world-vehicles substrate constants (VEHICLE_CONSTANTS:
// capacities, MAX_POS_DELTA_M teleport bound, canal_taxi fare).
// Fare is recorded, never charged: money off, ccMoved 0. Mesh
// presence comes only from a supplied SY-06 manifest; empty
// manifest = mesh honest-missing, vehicle still state-derivable.
// SY-W32 (editor mount/placement, Ramaj seat) labelled. Unknown
// kind and over-delta moves refused, not clamped.
// Behind cf.vehicle.groundVehicles (default OFF).
import { VEHICLE_CONSTANTS } from "./world-vehicles.js";
const { MAX_POS_DELTA_M, DEFAULT_CAPACITY, DEFAULT_FARE_CC } =
  VEHICLE_CONSTANTS;
export function groundVehicleState({ kind = null, occupants = [],
    meshManifest = null } = {}) {
  if (!Object.hasOwn(DEFAULT_CAPACITY, kind) && kind !== "car")
    {return { ok: false, reason: "unknown-vehicle-kind-refused", kind };}
  const capacity = DEFAULT_CAPACITY[kind] ?? null;
  const meshRow = meshManifest?.rows?.find((r) => r.kind === kind);
  return { ok: true, kind, capacity,
    capacityNote: capacity === null
      ? "car capacity not in world-vehicles constants; tuning-pending, none invented" : null,
    occupantCount: occupants.length,
    overCapacity: capacity !== null && occupants.length > capacity,
    fareCcRecorded: DEFAULT_FARE_CC[kind] ?? 0,
    fareChargedCc: 0, ccMoved: 0, moneyOff: true,
    mesh: meshRow?.usable ? meshRow.mesh : null,
    meshMissing: !(meshRow?.usable),
    meshNote: meshRow?.usable ? null
      : "SY-06 manifest has no usable mesh for this kind; honest-missing",
    editor: "SY-W32 editor mount/placement (Ramaj seat) labelled" };
}
export function validateVehicleMove({ from = null, to = null } = {}) {
  if (!from || !to || ![from.x, from.y, from.z, to.x, to.y, to.z]
      .every(Number.isFinite))
    {return { ok: false, reason: "move-positions-required-finite" };}
  const deltaM = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
  if (deltaM > MAX_POS_DELTA_M)
    {return { ok: false, reason: "move-over-max-delta-refused-not-clamped",
      deltaM, maxDeltaM: MAX_POS_DELTA_M };}
  return { ok: true, deltaM, maxDeltaM: MAX_POS_DELTA_M };
}
