
// MU-M03 nameplates (+ report/block menu). Plate derivation from
// caller-supplied identity rows only: a missing display name is
// null (UI shows honest fallback), never invented. Menu actions
// call the REAL MA-08 store (concordia-social-safety.js):
// report records pending for the moderation queue (no outcome
// claimed), block/mute enforce via that store. Blocked players
// get no plate in the blocker's view. Behind cf.ui.nameplates.
export function deriveNameplates({ viewerId, players = [],
    safety = null } = {}) {
  const blocked = new Set(safety ? safety.blockedFor(viewerId) : []);
  return players.filter((p) => p && p.userId && p.userId !== viewerId)
    .filter((p) => !blocked.has(p.userId))
    .map((p) => ({ userId: p.userId,
      displayName: typeof p.displayName === "string" && p.displayName
        ? p.displayName : null,
      title: typeof p.title === "string" && p.title ? p.title : null,
      menu: ["report", "block", "mute"] }))
    .sort((a, b) => a.userId.localeCompare(b.userId));
}
export function nameplateAction({ safety, viewerId, targetId, action,
    category, detail = "", nowMs = 0 } = {}) {
  if (!safety) return { ok: false, reason: "safety-store-required" };
  if (action === "report") {return safety.report(
    { reporterId: viewerId, targetId, category, detail, nowMs });}
  if (action === "block") return safety.block({ userId: viewerId, targetId });
  if (action === "mute") return safety.mute({ userId: viewerId, targetId });
  if (action === "unblock") return safety.unblock({ userId: viewerId, targetId });
  return { ok: false, reason: "unknown-action", action };
}
