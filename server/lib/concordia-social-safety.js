
// MA-08 in-world report/block/mute (server records + enforcement
// helpers, pure store; persistence adapter is the caller's DB —
// tests use this in-memory TEST store, labelled).
// Report categories REUSE content-moderation.js REPORT_CATEGORIES.
// A report is RECORDED with status "pending" for the existing
// moderation queue — this module claims no moderation outcome and
// takes no punitive action itself. Block enforcement: blocked
// users are filtered from the blocker's chat + presence views.
// Mute: local (client) + server state both recorded; muted users'
// chat is filtered for the muter. Abuse-rate limits on reports
// (injected clock; limits are tuningPending proposals).
import { REPORT_CATEGORIES } from "./content-moderation.js";
export const SAFETY_TUNING = Object.freeze({
  maxReportsPerHour: 10,      // proposal
  maxBlocksPerUser: 500,      // proposal
  tuningPending: true,
});
export function createSocialSafetyStore({ tuning = SAFETY_TUNING } = {}) {
  const reports = []; const blocks = new Map(); const mutes = new Map();
  const setFor = (map, userId) => {
    let s = map.get(userId); if (!s) { s = new Set(); map.set(userId, s); }
    return s;
  };
  return {
    report({ reporterId, targetId, category, detail = "", nowMs = 0 } = {}) {
      if (!reporterId || !targetId) return { ok: false, reason: "missing-ids" };
      if (reporterId === targetId) return { ok: false, reason: "self-report" };
      if (!REPORT_CATEGORIES.includes(category))
        {return { ok: false, reason: "unknown-category", categories: REPORT_CATEGORIES };}
      const recent = reports.filter((r) => r.reporterId === reporterId
        && nowMs - r.createdAtMs < 3600_000).length;
      if (recent >= tuning.maxReportsPerHour)
        {return { ok: false, reason: "report-rate-limited" };}
      const record = Object.freeze({ id: `report:${reports.length + 1}`,
        reporterId, targetId, category,
        detail: String(detail).slice(0, 1000),
        status: "pending", // recorded for moderation queue; no outcome claimed
        createdAtMs: nowMs });
      reports.push(record);
      return { ok: true, report: record };
    },
    block({ userId, targetId } = {}) {
      if (!userId || !targetId) return { ok: false, reason: "missing-ids" };
      if (userId === targetId) return { ok: false, reason: "self-block" };
      const s = setFor(blocks, userId);
      if (!s.has(targetId) && s.size >= tuning.maxBlocksPerUser)
        {return { ok: false, reason: "block-limit" };}
      s.add(targetId);
      return { ok: true, blocked: [...s] };
    },
    unblock({ userId, targetId } = {}) {
      const s = blocks.get(userId);
      return { ok: true, removed: s ? s.delete(targetId) : false };
    },
    mute({ userId, targetId, scope = "server" } = {}) {
      if (!userId || !targetId) return { ok: false, reason: "missing-ids" };
      if (userId === targetId) return { ok: false, reason: "self-mute" };
      if (scope !== "server" && scope !== "local")
        {return { ok: false, reason: "unknown-scope" };}
      setFor(mutes, userId).add(`${scope}:${targetId}`);
      return { ok: true, muted: this.mutedFor(userId) };
    },
    unmute({ userId, targetId, scope = "server" } = {}) {
      const s = mutes.get(userId);
      return { ok: true, removed: s ? s.delete(`${scope}:${targetId}`) : false };
    },
    blockedFor: (userId) => [...(blocks.get(userId) ?? [])],
    mutedFor(userId) {
      return [...(mutes.get(userId) ?? [])].map((k) => {
        const [scope, ...rest] = k.split(":");
        return { scope, targetId: rest.join(":") };
      });
    },
    /** Enforcement: chat from blocked OR muted senders is hidden. */
    filterChat(userId, messages = []) {
      const blocked = blocks.get(userId) ?? new Set();
      const mutedIds = new Set(this.mutedFor(userId).map((m) => m.targetId));
      return messages.filter((m) => m && !blocked.has(m.senderId)
        && !mutedIds.has(m.senderId));
    },
    /** Enforcement: blocked users absent from presence view (mute
     * does not hide presence — it only silences chat). */
    filterPresence(userId, presence = []) {
      const blocked = blocks.get(userId) ?? new Set();
      return presence.filter((p) => p && !blocked.has(p.userId));
    },
    reports: () => reports.slice(),
  };
}
