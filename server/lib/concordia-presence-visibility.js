
// MU-M09 visibility + presence. Presence rows derive from
// caller-supplied session/stream records: duplicate userIds
// dedupe latest-atMs-wins (resume/reconnect replaces, never
// duplicates — concordia-session joinSession likewise keys by
// userId). Blocked users are absent (MA-08 filterPresence
// semantics). With AOI enabled (WF-09) out-of-AOI peers are
// hidden; flag-off legacy = all unblocked visible. States:
// online (fresh), away (idle beyond tuning-pending bound),
// offline only when caller supplies it — never invented.
// Behind cf.net.presenceVisibility (default OFF).
import { visiblePeers } from "./concordia-aoi-interest.js";
export const PRESENCE_TUNING = Object.freeze({ awayAfterMs: 120_000,
  tuningPending: true });
export function dedupePresence(rows = []) {
  const byId = new Map();
  for (const r of rows) {
    if (!r || !r.userId) continue;
    const prev = byId.get(r.userId);
    if (!prev || (r.atMs ?? 0) >= (prev.atMs ?? 0)) byId.set(r.userId, r);
  }
  return [...byId.values()].sort((a, b) =>
    a.userId.localeCompare(b.userId));
}
export function derivePresence({ viewerId, viewerPos, rows = [],
    safety = null, aoiEnabled = false, nowMs = 0,
    tuning = PRESENCE_TUNING } = {}) {
  let deduped = dedupePresence(rows)
    .filter((r) => r.userId !== viewerId);
  if (safety) deduped = safety.filterPresence(viewerId, deduped);
  const vis = new Set(visiblePeers({ observerId: viewerId,
    observerPos: viewerPos, peers: deduped, enabled: aoiEnabled }).visible);
  return deduped.filter((r) => vis.has(r.userId)).map((r) => ({
    userId: r.userId,
    state: r.state === "offline" ? "offline"
      : (nowMs - (r.atMs ?? nowMs) > tuning.awayAfterMs ? "away" : "online"),
    x: Number.isFinite(r.x) ? r.x : null,
    z: Number.isFinite(r.z) ? r.z : null,
    resumed: r.resumed === true }));
}
