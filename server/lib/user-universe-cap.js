// server/lib/user-universe-cap.js
//
// GB-1727 item 2 — bound the per-user localDTU working set.
//
// A user universe's localDTUs Map holds a FULL COPY of every DTU the user
// created or synced (server.js addDTUToUserUniverse + the universe sync
// routes). It was uncapped: one test account reached 33,896 entries
// (48.5 MB), a second 3,847 (16 MB) — 83 MB of the 107 MB state snapshot,
// re-stringified on every save and re-parsed at every boot (writer
// heap-OOM audit, 2026-12-03). The DTUs themselves live durably in
// dtu_store; this Map is a working copy, so evicting the oldest entries
// loses no user data — a pruned DTU is still in the store and re-syncs
// on demand like any other global DTU.
//
// The cap is enforced at the three points that bound memory in practice:
// hydration (the boot load), _serializeState (every save prunes the live
// Maps in place, so the snapshot never carries the bloat and steady-state
// heap is re-bounded at each save), and addDTUToUserUniverse (the create
// path). 1,000 is far above any real user's working set — the observed
// human-scale universes are two orders of magnitude below it — and bounds
// one universe's serialized share to roughly a megabyte-scale slice.

export const LOCAL_DTU_CAP = 1000;

// Evict oldest-inserted entries (Map iteration order) until the map is at
// most `cap` entries. Returns how many entries were evicted.
export function capMapEntries(map, cap = LOCAL_DTU_CAP) {
  if (!map || typeof map.size !== "number" || typeof map.keys !== "function") return 0;
  let pruned = 0;
  while (map.size > cap) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
    pruned++;
  }
  return pruned;
}

// Cap a user universe's localDTUs and keep its stats honest.
export function pruneUserUniverseLocalDTUs(universe, cap = LOCAL_DTU_CAP) {
  if (!universe || !universe.localDTUs) return 0;
  const pruned = capMapEntries(universe.localDTUs, cap);
  if (pruned > 0 && universe.stats) {
    universe.stats.localDTUCount = universe.localDTUs.size;
  }
  return pruned;
}
