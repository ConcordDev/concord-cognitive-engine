
// SY-05 mounts per land. Registry from REAL per-land creature
// rows (content/world/*/creatures.json topology_hint/size_band)
// judged by the real mount-eligibility substrate
// (RIDEABLE_TOPOLOGIES quadruped/winged_quadruped,
// isTopologyRideable also requires mass >= 120kg). Creature rows
// carry NO mass, so topology matches are candidates only —
// rideable stays unconfirmed, never asserted. Speed is
// tuning-pending: no speed number is invented (mount species DB
// rows would carry base_speed_mps; none supplied here). Lands
// without creatures.json are named missing. SY-W32 editor
// labelled. Behind cf.vehicle.mountsPerLand (default OFF).
import { RIDEABLE_TOPOLOGIES, isTopologyRideable }
  from "./ecosystem/mount-eligibility.js";
export function mountsForLand({ landId = null, creatures = null } = {}) {
  if (!landId) return { ok: false, reason: "missing-land-id" };
  if (!Array.isArray(creatures))
    {return { ok: true, landId, candidates: [], confirmed: [],
      missing: `no creatures.json rows supplied for ${landId}; honest-missing`,
      speed: null, speedNote: "tuning-pending; no speed invented" };}
  const candidates = creatures
    .filter((c) => RIDEABLE_TOPOLOGIES.has(c?.topology_hint))
    .map((c) => ({ id: c.id, topology: c.topology_hint,
      sizeBand: c.size_band ?? null,
      massKg: Number.isFinite(c.mass_kg) ? c.mass_kg : null,
      rideableConfirmed: isTopologyRideable(c.topology_hint, c.mass_kg),
      speed: null, speedNote: "tuning-pending" }));
  return { ok: true, landId, candidates,
    confirmed: candidates.filter((c) => c.rideableConfirmed),
    creatureCount: creatures.length,
    note: "topology candidates only; mass absent from creature rows, rideable unconfirmed",
    editor: "SY-W32 editor mount (Ramaj seat) labelled" };
}
export function mountsPerLand(lands = []) {
  const rows = lands.map(mountsForLand);
  return { rows, counts: { lands: rows.length,
      candidates: rows.reduce((n, r) => n + (r.candidates?.length || 0), 0),
      confirmed: rows.reduce((n, r) => n + (r.confirmed?.length || 0), 0),
      missingLands: rows.filter((r) => r.missing).length },
    missingLands: rows.filter((r) => r.missing).map((r) => r.landId) };
}
