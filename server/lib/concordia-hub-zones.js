
// CP-W06 Hub zones. Registry of record: the real
// content/world/concordia-hub/zones.json rows (sanctuary / pvp /
// hazard with authored rules), plus district membership derived
// from the layout's building positions (nearest district centroid
// — labelled derivation, not an authored boundary). Combat rule:
// the Hub refuses combat by default; only a real zone rule lifts
// it (Proving Ring pvp, Sundered Verge hazard), sanctuary never.
// Gore: MA-10 Court/Hub suppression applies in every Hub zone
// regardless of zone kind (concordia-court-hub-gore-guard.js);
// SY-C18 court refusal is the combat-side counterpart.
// Behind cf.hub.zones (default OFF).
import { goreSuppressedInZone } from "./concordia-court-hub-gore-guard.js";
import { deriveMetro } from "./concordia-hub-metro.js";
export function zoneRegistry(zonesJson = []) {
  return zonesJson.map((z) => ({ name: z.name, kind: z.kind,
    x: z.x, z: z.z, radius: z.radius,
    rules: { combat: z.rules?.combat === true,
      pvp: z.rules?.pvp === true,
      regenPerTick: z.rules?.regenPerTick ?? 0,
      noAggro: z.rules?.noAggro === true,
      hazard: z.rules?.hazard ?? null },
    lore: z.lore ?? null }))
    .sort((a, b) => a.radius - b.radius);
}
export function zoneAt(registry, x, z) {
  for (const zone of registry) // smallest radius first: most specific wins
    {if (Math.hypot(x - zone.x, z - zone.z) <= zone.radius) return zone;}
  return null; // open Hub ground: no authored zone, not an invented one
}
export function combatRuleAt(registry, x, z, worldId = "concordia-hub") {
  const zone = zoneAt(registry, x, z);
  return { zone: zone?.name ?? null, kind: zone?.kind ?? "open-hub",
    combat: zone ? zone.rules.combat : false,
    pvp: zone ? zone.rules.pvp : false,
    refusal: zone?.rules.combat ? null
      : "hub-combat-refusal (lifted only by authored zone rule; SY-C18)",
    goreSuppressed: goreSuppressedInZone(worldId) };
}
export function districtAt(layout, x, z) {
  const metro = deriveMetro(layout);
  let best = null;
  for (const d of metro.districts) {
    if (!d.centroid) continue;
    const distM = Math.hypot(x - d.centroid.x, z - d.centroid.z);
    if (!best || distM < best.distM)
      {best = { district_id: d.id, concept: d.concept, distM,
        derivation: "nearest district centroid of real buildings (not an authored boundary)" };}
  }
  return best;
}
