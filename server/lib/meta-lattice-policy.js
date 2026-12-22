// server/lib/meta-lattice-policy.js
//
// Throttle for the autonomous META — LATTICE brain loop. It runs at most
// once per day, only while someone is present (idle gate), and only when
// the lattice observation changed since the last committed proposal.

export const META_MIN_INTERVAL_MS = 24 * 60 * 60 * 1000;

export function metaTickDecision({ now = Date.now(), idle = false, lastRunAt = 0, signature, lastSignature = null } = {}) {
  if (idle) return { run: false, reason: "idle" };
  if (lastRunAt && now - lastRunAt < META_MIN_INTERVAL_MS) return { run: false, reason: "daily_throttle" };
  if (signature != null && lastSignature != null && signature === lastSignature) return { run: false, reason: "unchanged" };
  return { run: true };
}

/** Stable id: one META row per organ, updated in place. */
export function metaDtuIdFor(organId) {
  return "dtu_meta_lattice_" + String(organId || "unknown").replace(/[^a-zA-Z0-9_-]/g, "_");
}

/** Observation signature that ignores nothing: the OBS line of the proposal. */
export function metaSignature(organs, proposals) {
  const obs = (proposals || []).map((p) => String(p?.content || "").split("\n\nOBS: ")[1] || "").sort()[0] || "";
  return obs + "|organs=" + String(organs ?? "");
}
