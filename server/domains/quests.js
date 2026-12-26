// server/domains/quests.js
//
// Macro surface for the quest state machine. Thin delegations to the real
// engine in server/lib/quests/quest-engine.js — NO duplicated logic. These
// expose the read/compute/lifecycle paths the /lenses/quests lens (and the
// world lens HUD) need:
//
//   accept → active → record objective progress → completion → claim reward
//
// All macros are pure delegations; the engine owns the SQL + the
// "rewards claimed exactly once" invariant (player_quests.rewarded_at gate).

import { registerLensExportProvider } from "../lib/lens-export.js";
import { hideQaLeftovers } from "../lib/concordia-qa-leftovers.js";
import {
  getActiveQuests,
  getCompletedQuests,
  getAvailableQuests,
  createAuthoredQuest,
  getQuestProgress,
  checkQuestCompletion,
  claimQuestRewards,
  addQuestObjectives,
  addQuestRewards,
  acceptQuest,
} from "../lib/quests/quest-engine.js";

const DEFAULT_WORLD = "concordia-hub";

// The caller acts as themselves. `input.userId` names another account only
// for internal / system / owner / admin callers; it used to win over the
// logged-in actor, so any player could accept, progress or claim on another
// player's account by naming their id (owner-approved fix, 2026-10-26).
function ctxUser(ctx, input) {
  const actorId = ctx?.actor?.userId || ctx?.actor?.id || null;
  const privileged = !!(ctx?.internal || ctx?.actor?.internal
    || ctx?.actor?.role === "owner" || ctx?.actor?.role === "admin");
  if (input.userId && privileged) return input.userId;
  return actorId;
}
function ctxWorld(ctx, input) {
  return input.worldId || ctx?.worldId || ctx?.actor?.worldId || DEFAULT_WORLD;
}

// Reject a poisoned numeric input (NaN/Infinity/1e308/negative) before any DB
// write — a fail-OPEN that lets a poisoned `count` clamp through to ok:true is
// the defect. An absent field is fine (defaults to 1). Returns null when clean,
// or the offending key.
function badNumericField(input, keys) {
  for (const k of keys) {
    if (input[k] === undefined || input[k] === null) continue;
    const n = Number(input[k]);
    if (!Number.isFinite(n) || n < 0 || n > 1e6) return k;
  }
  return null;
}

// Reshapes an engine quest row (world_quests + joined player_quests, with a
// raw `objectives` array from quest_objectives and `rewards` from
// quest_rewards attached) into the { id, title, description, status,
// objectives[{title,progress,target,complete}], reward } shape /lenses/quests
// renders. Per-objective progress is a SEPARATE join (player_quest_progress,
// via getQuestProgress) — the raw `quest_objectives` rows carry no
// current_count/completed_at of their own — so this merges the two. Shared
// by `quests.mine` and `quests.completed` so the two macros can never drift
// into different shapes for the same underlying row kind.
function reshapeQuestForLens(db, userId, worldId, q) {
  const progress = getQuestProgress(db, userId, worldId, q.id);
  const byObjId = new Map(progress.map((p) => [p.id, p]));
  const objectives = (q.objectives || []).map((o) => {
    const p = byObjId.get(o.id) || {};
    const cur = Number(p.current_count || 0);
    const target = Number(o.required_count || 1);
    return {
      id: o.id,
      title: o.description || `${o.type} ${o.target}`,
      description: o.description || undefined,
      progress: cur,
      target,
      complete: !!p.obj_completed_at || cur >= target,
    };
  });
  let reward = {};
  try {
    if (q.reward_json) reward = JSON.parse(q.reward_json);
  } catch { reward = {}; }
  if ((q.rewards || []).length) {
    // Prefer the structured quest_rewards rows when present.
    const cc = q.rewards
      .filter((r) => r.reward_type === "gold" || r.reward_type === "xp")
      .reduce((s, r) => s + Number(r.amount || 0), 0);
    if (cc > 0) reward.cc = cc;
    const titleRow = q.rewards.find((r) => r.reward_type === "skill_unlock" && r.reward_key);
    if (titleRow) reward.title = reward.title || titleRow.reward_key;
  }
  return {
    id: q.id,
    title: q.title || q.id,
    description: q.description || undefined,
    status: q.status || "active",
    objectives,
    reward,
  };
}

export function questExportRows(ctx) {
  const db = ctx?.db;
  const userId = ctx?.actor?.userId || ctx?.actor?.id || ctx?.userId || null;
  if (!db || !userId) return [];
  try {
    const rows = db.prepare(`
      SELECT q.id, q.title, q.description, pq.status, pq.world_id, pq.completed_at
      FROM player_quests pq
      JOIN world_quests q ON q.id = pq.quest_id
      WHERE pq.user_id = ?
      ORDER BY COALESCE(pq.completed_at, 0) DESC
      LIMIT 200
    `).all(userId);
    return rows.map((r) => ({
      id: `${r.world_id || "world"}:${r.id}`,
      type: "quest",
      title: r.title || String(r.id),
      createdAt: r.completed_at || null,
      updatedAt: r.completed_at || null,
      data: {
        questId: r.id,
        title: r.title || String(r.id),
        description: r.description || "",
        status: r.status || "active",
        worldId: r.world_id || null,
      },
    }));
  } catch {
    return [];
  }
}

export default function registerQuestsMacros(register) {
  registerLensExportProvider("quests", questExportRows);
  /**
   * quests.accept — write a player_quests row for an authored world_quests
   * catalog id. Does NOT flip world_quests.status (multiplayer: catalog stays
   * available). Second accept is idempotent.
   * input: { questId, userId?, worldId? } → { ok, already?, status, worldStatus }
   */
  register("quests", "accept", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const userId = ctxUser(ctx, input);
    if (!userId) return { ok: false, reason: "no_user" };
    if (!input.questId) return { ok: false, reason: "no_quest_id" };
    const worldId = ctxWorld(ctx, input);
    return acceptQuest(db, userId, worldId, input.questId);
  }, { note: "accept an authored quest into player_quests without flipping the catalog row" });

  /**
   * quests.active — list a player's active quests (objectives + rewards merged).
   * input: { userId?, worldId? }  → { ok, quests }
   */
  register("quests", "active", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const userId = ctxUser(ctx, input);
    if (!userId) return { ok: false, reason: "no_user" };
    const worldId = ctxWorld(ctx, input);
    const quests = getActiveQuests(db, userId, worldId);
    return { ok: true, quests };
  }, { note: "list a player's active quests with objectives + rewards" });

  /**
   * quests.mine — lens-shaped active-quest list. Reshapes engine rows into the
   * { id, title, description, status, objectives[{title,progress,target,complete}],
   *   reward } shape /lenses/quests renders, so the lens is one call.
   * input: { userId?, worldId? }  → { ok, quests }
   */
  register("quests", "mine", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const userId = ctxUser(ctx, input);
    if (!userId) return { ok: false, reason: "no_user" };
    const worldId = ctxWorld(ctx, input);

    const rows = getActiveQuests(db, userId, worldId);
    const quests = rows.map((q) => reshapeQuestForLens(db, userId, worldId, q));
    return { ok: true, quests };
  }, { note: "lens-shaped active quest list for /lenses/quests" });

  /**
   * quests.completed — lens-shaped quest HISTORY (status completed OR
   * rewarded). `quests.mine` deliberately excludes these rows (it only ever
   * returns the active set — see getActiveQuests), so a "Completed" tab
   * needs this separate macro rather than client-side-filtering `mine`'s
   * result (which can never contain a completed row).
   * input: { userId?, worldId? }  → { ok, quests }
   */
  register("quests", "completed", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const userId = ctxUser(ctx, input);
    if (!userId) return { ok: false, reason: "no_user" };
    const worldId = ctxWorld(ctx, input);

    const rows = getCompletedQuests(db, userId, worldId);
    const quests = rows.map((q) => reshapeQuestForLens(db, userId, worldId, q));
    return { ok: true, quests };
  }, { note: "lens-shaped completed/rewarded quest history for /lenses/quests" });

  /**
   * quests.available — the world catalog quests this player has NOT yet
   * accepted, lens-shaped like `quests.mine`. Catalog rows stay
   * 'available' for everyone (accept never flips them), so availability
   * is per-player. FIX-quests-001: the lens's Available tab had no
   * listing macro at all, so a web user could never see or accept one.
   * input: { userId?, worldId? }  → { ok, quests }
   */
  register("quests", "available", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const userId = ctxUser(ctx, input);
    if (!userId) return { ok: false, reason: "no_user" };
    const worldId = ctxWorld(ctx, input);
    let rows;
    try {
      rows = getAvailableQuests(db, userId, worldId);
    } catch {
      return { ok: false, reason: "no_world_quests" };
    }
    const { rows: kept, hidden } = hideQaLeftovers(rows, {
      nameOf: (q) => q.title,
      // Posted quests keep no author, so a test quest is hidden for everyone.
    });
    const quests = kept.map((q) => reshapeQuestForLens(db, userId, worldId, q));
    return { ok: true, quests, hiddenTestRecords: hidden };
  }, { note: "catalog quests this player has not accepted yet, lens-shaped" });

  /**
   * quests.create — post a quest into the world catalog from the web.
   * The quest joins the same world_quests records NPC offers use and
   * becomes acceptable by anyone in the world (including its author)
   * through quests.accept. Objectives use the engine's real types;
   * the reward is XP only — a posted quest mints no currency.
   * input: { title, description?, objectives: [{ type, target,
   *   requiredCount?, description? }], rewardXp?, worldId? }
   *   → { ok, quest } (lens-shaped)
   */
  register("quests", "create", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const userId = ctxUser(ctx, input);
    if (!userId) return { ok: false, reason: "no_user" };
    const badNum = badNumericField(input, ["rewardXp"]);
    if (badNum) return { ok: false, reason: `invalid_${badNum}` };
    const title = String(input.title || "").trim().slice(0, 120);
    if (!title) return { ok: false, reason: "title_required" };
    const rawObjectives = Array.isArray(input.objectives) ? input.objectives : [];
    if (rawObjectives.length < 1 || rawObjectives.length > 5) {
      return { ok: false, reason: "objectives_required" };
    }
    const OBJECTIVE_TYPES = new Set(["kill", "gather", "talk_to", "deliver", "reach_location", "interact", "observe"]);
    const objectives = [];
    for (const o of rawObjectives) {
      const type = String(o?.type || "").trim();
      if (!OBJECTIVE_TYPES.has(type)) return { ok: false, reason: "invalid_objective_type" };
      const target = String(o?.target || "").trim().slice(0, 120);
      if (!target) return { ok: false, reason: "objective_target_required" };
      const countRaw = o?.requiredCount === undefined || o?.requiredCount === null ? 1 : Number(o.requiredCount);
      if (!Number.isFinite(countRaw) || countRaw < 1 || countRaw > 100) {
        return { ok: false, reason: "invalid_required_count" };
      }
      objectives.push({
        type,
        target,
        requiredCount: Math.round(countRaw),
        description: String(o?.description || "").trim().slice(0, 200),
      });
    }
    const rewardXp = Math.min(500, Math.max(0, Math.round(Number(input.rewardXp || 0))));
    const worldId = ctxWorld(ctx, input);
    let row;
    try {
      row = createAuthoredQuest(db, {
        worldId,
        title,
        description: String(input.description || "").trim().slice(0, 600),
        objectives,
        rewardXp,
      });
    } catch {
      return { ok: false, reason: "no_world_quests" };
    }
    return { ok: true, quest: reshapeQuestForLens(db, userId, worldId, row) };
  }, { note: "post a quest into the world catalog (web authoring; XP reward only)" });

  /**
   * quests.progress — objective rows for a quest with merged player progress.
   * input: { questId, userId?, worldId? }  → { ok, objectives }
   */
  register("quests", "progress", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const userId = ctxUser(ctx, input);
    if (!userId) return { ok: false, reason: "no_user" };
    if (!input.questId) return { ok: false, reason: "no_quest_id" };
    const worldId = ctxWorld(ctx, input);
    return { ok: true, objectives: getQuestProgress(db, userId, worldId, input.questId) };
  }, { note: "objective progress for one quest" });

  /**
   * quests.recordProgress — a client's report of progress the server cannot
   * observe (reach_location / interact / observe; deliver is item-checked).
   * Goes through lib/quests/quest-report.js, the same checks as /unity-ws
   * quest:report: an accepted active quest that has this (type, target), the
   * player's live world, one unit per call, rate-limited. kill / defeat /
   * gather / talk_to are recorded by the server's own actions and refused
   * here. This macro used to record any type at any count on the client's
   * word, which let a client finish quests by claim alone.
   * input: { type, target, questId, worldId? }  → reportObjective's result
   */
  register("quests", "recordProgress", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const userId = ctxUser(ctx, input);
    if (!userId) return { ok: false, reason: "no_user" };
    const badNum = badNumericField(input, ["count"]);
    if (badNum) return { ok: false, reason: `invalid_${badNum}` };
    if (!input.type || !input.target) return { ok: false, reason: "missing_objective_key" };
    if (!input.questId) return { ok: false, reason: "no_quest_id" };
    const worldId = ctxWorld(ctx, input);
    let liveWorldId = null;
    try {
      const { getUserPosition } = await import("../lib/city-presence.js");
      const pos = getUserPosition(userId);
      liveWorldId = pos?.worldId || pos?.cityId || null;
    } catch { /* presence unavailable */ }
    if (!liveWorldId) return { ok: false, reason: "no_live_presence" };
    const { reportObjective } = await import("../lib/quests/quest-report.js");
    const r = reportObjective(db, { userId, worldId, questId: input.questId, type: input.type, target: input.target, liveWorldId });
    return r.ok ? r : { ...r, reason: r.error };
  }, { note: "client-reported objective progress, server-checked (lib/quests/quest-report.js)" });

  /**
   * quests.checkCompletion — recompute whether a quest is fully done.
   * input: { questId, userId?, worldId? }  → { ok, completed }
   */
  register("quests", "checkCompletion", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const userId = ctxUser(ctx, input);
    if (!userId) return { ok: false, reason: "no_user" };
    if (!input.questId) return { ok: false, reason: "no_quest_id" };
    const worldId = ctxWorld(ctx, input);
    return { ok: true, completed: checkQuestCompletion(db, userId, worldId, input.questId) };
  }, { note: "recompute quest completion state" });

  /**
   * quests.claimRewards — grant a completed quest's rewards exactly once.
   * Engine gates on player_quests.rewarded_at so re-claim returns ok:false.
   * input: { questId, userId?, worldId? }  → { ok, rewards } | { ok:false, error }
   */
  register("quests", "claimRewards", async (ctx, input = {}) => {
  try {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const userId = ctxUser(ctx, input);
    if (!userId) return { ok: false, reason: "no_user" };
    if (!input.questId) return { ok: false, reason: "no_quest_id" };
    const worldId = ctxWorld(ctx, input);
    return claimQuestRewards(db, userId, worldId, input.questId);
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
}, { note: "claim a completed quest's rewards (idempotent — once only)" });

  /**
   * quests.addObjectives — author structured objectives onto a quest (used by
   * the world/quest builder + lattice composer). Authoring path; not public.
   * input: { questId, objectives:[{type,target,requiredCount?,description?}] }
   */
  register("quests", "addObjectives", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    if (!input.questId || !Array.isArray(input.objectives)) {
      return { ok: false, reason: "missing_inputs" };
    }
    addQuestObjectives(db, input.questId, input.objectives);
    return { ok: true, count: input.objectives.length };
  }, { note: "attach objectives to a quest (authoring)" });

  /**
   * quests.addRewards — author reward definitions onto a quest.
   * input: { questId, rewards:[{rewardType, rewardKey?, amount?}] }
   */
  register("quests", "addRewards", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    if (!input.questId || !Array.isArray(input.rewards)) {
      return { ok: false, reason: "missing_inputs" };
    }
    addQuestRewards(db, input.questId, input.rewards);
    return { ok: true, count: input.rewards.length };
  }, { note: "attach reward definitions to a quest (authoring)" });
}
