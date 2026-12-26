
// WF-W30 discovered gates + TravelBook. Discovery is a server
// record against the WF-12 canon destination set; the book model
// exposes discovered gates only. Undiscovered gates are hidden —
// no entry, no name, no "???" placeholder row is fabricated for
// them, and the book does not leak how many remain. The store
// here is in-memory and labelled TEST; the persistence adapter
// (DB table) is caller-side and no live DB is touched.
// Behind cf.hub.travelBook (default OFF).
import { CANON_WORLD_IDS } from "./concordia-gate-transition.js";
import { canonicalWorldId } from "./world-ids.js";
export function createTravelBookStore({ knownWorlds = CANON_WORLD_IDS } = {}) {
  const known = new Set(knownWorlds);
  const byUser = new Map(); // userId -> Map(worldId -> record)
  return {
    kind: "TEST in-memory store; persistence adapter is caller-side",
    discover({ userId, worldId, nowMs = 0, via = "gate" } = {}) {
      if (!userId) return { ok: false, reason: "missing-user" };
      const id = canonicalWorldId(String(worldId || ""));
      if (!known.has(id)) return { ok: false, reason: "unknown-world", worldId: id };
      let mine = byUser.get(userId);
      if (!mine) { mine = new Map(); byUser.set(userId, mine); }
      if (mine.has(id)) {return { ok: true, alreadyDiscovered: true,
        record: mine.get(id) };}
      const record = Object.freeze({ userId, worldId: id,
        discoveredAtMs: nowMs, via });
      mine.set(id, record);
      return { ok: true, alreadyDiscovered: false, record };
    },
    isDiscovered(userId, worldId) {
      return byUser.get(userId)?.has(canonicalWorldId(String(worldId || "")))
        ?? false;
    },
    /** Book model: discovered entries only, oldest first. */
    book(userId) {
      const entries = [...(byUser.get(userId)?.values() ?? [])]
        .sort((a, b) => a.discoveredAtMs - b.discoveredAtMs
          || a.worldId.localeCompare(b.worldId))
        .map((r) => ({ worldId: r.worldId,
          discoveredAtMs: r.discoveredAtMs, via: r.via }));
      return { userId, entries, discoveredCount: entries.length,
        undiscovered: "hidden — no entries, names, or counts are exposed" };
    },
  };
}
