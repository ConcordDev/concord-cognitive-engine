
// AD-A05 server quest sync (quest:report). The authoritative handler
// already exists: server/lib/quests/quest-report.js reportObjective
// (owner decision 2026-10-26 — client reports reach/interact/observe,
// server validates accepted quest + real objective + world, one unit
// per report, rate-limited; kill/gather/talk_to refused as
// server-recorded; deliver consumes a held item). The WS quest:report
// case in server.js already routes to it. This layer adds what it
// lacks: reportId idempotency (a retried report returns the original
// ack, progress never double-counts) and the P0-25 autosave contract:
// ack.autosaveTrigger is "quest-step" only when progress actually
// advanced, which the C# QuestSync call site turns into
// Autosave.NotifyQuestStep (itself gated by cf.save.autosave).
// Progress remains server-authoritative; the client claim is never
// stored as progress. Behind cf.quest.sync (default OFF); flag off =
// direct reportObjective path exactly as today.
import { reportObjective } from "./quests/quest-report.js";
export function createQuestSync({ maxSeen = 4096 } = {}) {
  const seen = new Map(); // `${userId}|${reportId}` -> ack
  return {
    report(db, { userId, worldId, questId, type, target,
      liveWorldId = null, reportId = null, now } = {}) {
      if (reportId) {
        const key = userId + "|" + reportId;
        if (seen.has(key)) {return { ...seen.get(key), already: true,
          autosaveTrigger: null };}
      }
      const before = null; // progress read is reportObjective's summary
      const ack = reportObjective(db, { userId, worldId, questId, type,
        target, liveWorldId, ...(now !== undefined ? { now } : {}) });
      const advanced = ack.ok === true && ack.already !== true;
      const out = { ...ack, reportId: reportId ?? null,
        autosaveTrigger: advanced ? "quest-step" : null };
      if (reportId && ack.ok) {
        seen.set(userId + "|" + reportId, out);
        if (seen.size > maxSeen) seen.delete(seen.keys().next().value);
      }
      return out;
    },
    seenCount: () => seen.size,
  };
}
export const QUEST_REPORT_EVENT = "quest:report";
export const QUEST_REPORT_ACK_EVENT = "quest:report:ack";
