
// AD-01 quest authority unification (classification + routing table).
// Every quest path that really exists in tree, classified:
//  authority          — quest-engine state machine + quest-report
//                       (player_quests/player_quest_progress) and the
//                       WS quest:report event that feeds it;
//  authored-text      — POST /api/quests/interact (quest-authority.js,
//                       server-authored branching text; read-only);
//  authority-adjacent — GET /api/quests, /mine, POST accept/decline
//                       (server.js; same player_quests tables);
//  legacy             — POST /api/quests/:id/complete
//                       (routes/helpers-extended.js) and the in-memory
//                       sim quests (routes/world.js /sim/quests*),
//                       which keep quest state outside the authority
//                       tables.
// Flag ON: each action routes to the single authority path; legacy
// actions answer a redirect naming the authority replacement.
// Flag OFF: routing returns the legacy path unchanged, by name — no
// silent behaviour change (pinned). Behind cf.quest.authority
// (default OFF). Deleting legacy routes is a later, separately
// reviewed step; this ticket classifies and gates, it does not delete.
export const QUEST_PATHS = Object.freeze([
  { action: "report-progress", path: "WS quest:report -> quest-report.reportObjective",
    file: "server/lib/quests/quest-report.js", needle: "reportObjective",
    class: "authority" },
  { action: "record-progress", path: "quest-engine.recordObjectiveProgress",
    file: "server/lib/quests/quest-engine.js", needle: "recordObjectiveProgress",
    class: "authority" },
  { action: "interact-text", path: "POST /api/quests/interact",
    file: "server/routes/quest-authority.js", needle: '"/interact"',
    class: "authored-text" },
  { action: "accept", path: "POST /api/quests/accept",
    file: "server/server.js", needle: '"/api/quests/accept"',
    class: "authority-adjacent" },
  { action: "mine", path: "GET /api/quests/mine",
    file: "server/server.js", needle: '"/api/quests/mine"',
    class: "authority-adjacent" },
  { action: "complete-legacy", path: "POST /api/quests/:id/complete",
    file: "server/routes/helpers-extended.js", needle: '"/api/quests/:id/complete"',
    class: "legacy", authorityReplacement: "record-progress + quest-engine.checkQuestCompletion" },
  { action: "sim-quests", path: "GET/POST /api/world/sim/quests*",
    file: "server/routes/world.js", needle: '"/sim/quests"',
    class: "legacy", authorityReplacement: "accept + report-progress (player_quests tables)" },
]);
export function classifyQuestPaths() {
  const byClass = {};
  for (const p of QUEST_PATHS) (byClass[p.class] ??= []).push(p.action);
  return { paths: QUEST_PATHS, byClass,
    legacyCount: QUEST_PATHS.filter((p) => p.class === "legacy").length };
}
/** Route one action. flagOn=false returns the existing path unchanged
 *  (legacy stays legacy, named). flagOn=true sends legacy actions to
 *  their authority replacement as an explicit redirect. */
export function routeQuestAction(action, { flagOn = false } = {}) {
  const entry = QUEST_PATHS.find((p) => p.action === action);
  if (!entry) return { ok: false, reason: "unknown-quest-action", action };
  if (!flagOn)
    {return { ok: true, action, path: entry.path, class: entry.class,
      redirected: false, note: "flag off: existing path unchanged" };}
  if (entry.class === "legacy")
    {return { ok: true, action, path: entry.authorityReplacement,
      class: "authority", redirected: true, from: entry.path,
      note: "flag on: legacy path redirected to single authority" };}
  return { ok: true, action, path: entry.path, class: entry.class,
    redirected: false };
}
