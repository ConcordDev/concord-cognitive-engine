
// AD-05 companions (S22). Follow/commands/dialogue integration
// state over the CP-11 companion registry. The real registry is
// honest-empty today (0 authored companion markers), so recruit
// against it is refused by name — no companion is invented; a
// caller-supplied TEST registry (labelled) proves the path.
// Dialogue reuses AD-A21 buildDialoguePanel over authored quests.
// Loyalty: no player-companion loyalty system exists in tree
// (npc-relationships.js is DB-backed NPC-NPC kinds, not player
// loyalty), so loyalty is an event RECORD only with
// tuningPending score — no score formula invented. Block/mute:
// MA-08 safety store respected — a blocked/muted companion id
// cannot be recruited and its dialogue is suppressed.
// Behind cf.play.companions (default OFF).
import { compileCompanionRegistry }
  from "./concordia-companions-content.js";
import { buildDialoguePanel } from "./concordia-dialogue-panel.js";
export const COMPANION_COMMANDS = Object.freeze(
  ["follow", "stay", "dismiss"]);
export const LOYALTY_TUNING = Object.freeze({
  score: null, tuningPending: true,
  note: "no player-companion loyalty system in tree; events recorded, score formula is a tuning/Ramaj call" });
export function createCompanionStore({ registry = null,
    safety = null } = {}) {
  const reg = registry ?? compileCompanionRegistry();
  const byId = new Map((reg.companions ?? []).map((c) => [c.id, c]));
  const active = new Map(); // userId -> state
  const suppressed = (userId, companionId) => {
    if (!safety) return null;
    if (safety.blockedFor?.(userId)?.includes(companionId))
      {return "companion-blocked-by-player";}
    if (safety.mutedFor?.(userId)
        ?.some((m) => m.targetId === companionId))
      {return "companion-muted-by-player";}
    return null;
  };
  return {
    registrySize: () => byId.size,
    registryHonestEmpty: () => byId.size === 0,
    recruit({ userId, companionId, nowMs = 0 } = {}) {
      if (!userId || !companionId)
        {return { ok: false, reason: "missing-ids" };}
      const companion = byId.get(companionId);
      if (!companion) {return { ok: false,
        reason: "unknown-companion-not-in-cp11-registry",
        registrySize: byId.size,
        note: byId.size === 0
          ? "CP-11 registry honest-empty: no authored companion markers; none invented"
          : "companion id not in supplied registry" };}
      const sup = suppressed(userId, companionId);
      if (sup) return { ok: false, reason: sup };
      if (active.has(userId)) {return { ok: false,
        reason: "already-has-companion",
        current: active.get(userId).companionId };}
      const state = { userId, companionId, mode: "follow",
        recruitedAtMs: nowMs, loyaltyEvents: [],
        loyalty: { ...LOYALTY_TUNING } };
      active.set(userId, state);
      return { ok: true, state: { ...state }, companion };
    },
    command({ userId, command } = {}) {
      const state = active.get(userId);
      if (!state) return { ok: false, reason: "no-active-companion" };
      if (!COMPANION_COMMANDS.includes(command))
        {return { ok: false, reason: "unknown-command",
          commands: COMPANION_COMMANDS };}
      if (command === "dismiss") {
        active.delete(userId);
        return { ok: true, dismissed: state.companionId,
          loyaltyEvents: state.loyaltyEvents.slice() };
      }
      state.mode = command;
      return { ok: true, state: { ...state } };
    },
    dialogue({ userId, quest } = {}) {
      const state = active.get(userId);
      if (!state) return { ok: false, reason: "no-active-companion" };
      const sup = suppressed(userId, state.companionId);
      if (sup) {return { ok: false, reason: sup,
        note: "block/mute suppresses companion dialogue (MA-08)" };}
      const panel = buildDialoguePanel(quest);
      return { ok: panel.ok, companionId: state.companionId,
        mode: state.mode, panel,
        note: "AD-A21 panel over authored quest; no prose generated" };
    },
    recordLoyaltyEvent({ userId, kind, nowMs = 0 } = {}) {
      const state = active.get(userId);
      if (!state) return { ok: false, reason: "no-active-companion" };
      if (!kind) return { ok: false, reason: "missing-kind" };
      const event = { kind, atMs: nowMs };
      state.loyaltyEvents.push(event);
      return { ok: true, event,
        loyalty: { ...LOYALTY_TUNING,
          eventsRecorded: state.loyaltyEvents.length } };
    },
    stateFor: (userId) => active.has(userId)
      ? { ...active.get(userId) } : null,
    storeKind: "in-memory TEST store; persistence adapter is caller DB",
  };
}
