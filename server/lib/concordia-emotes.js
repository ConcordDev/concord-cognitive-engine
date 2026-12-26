
// AN-09 social/emotes. Emote -> clip mapping names real rows of
// docs/concordia/mixamo-clips-manifest.json (110 clips, P0-05);
// the pin verifies every mapped clip exists in that manifest.
// Emotes with no real clip are named gaps — never mapped onto a
// wrong clip to look complete. Validation: known emote + per-user
// cooldown (tuning-pending proposal). Delivery respects MA-08:
// a recipient who blocked or muted the sender does not receive
// the emote (concordia-social-safety.js store interface).
// Behind cf.anim.emotes (default OFF).
export const EMOTE_CLIPS = Object.freeze({
  wave: "Waving_Gesture.fbx", bow: "Quick_Formal_Bow.fbx",
  clap: "Clapping.fbx", cheer: "Cheering.fbx", laugh: "Laughing.fbx",
  cry: "Crying.fbx", shrug: "Shrugging.fbx", point: "Pointing_Gesture.fbx",
  beckon: "Beckoning.fbx", salute: "Salute.fbx", pray: "Praying.fbx",
  dance: "Macarena_Dance.fbx", thumbsUp: "Standing_Thumbs_Up.fbx",
  handshake: "Shaking_Hands.fbx", scared: "Scared.fbx",
  angry: "Angry_Gesture.fbx", think: "Thinking.fbx", talk: "Talking.fbx",
});
export const EMOTE_GAPS = Object.freeze(["hug", "fist-bump", "high-five"]);
export const EMOTE_TUNING = Object.freeze({
  cooldownMs: 2000, tuningPending: true,
  note: "cooldown is a proposal until social playtesting measures spam" });
export function createEmoteService({ tuning = EMOTE_TUNING } = {}) {
  const lastAt = new Map();
  return {
    perform({ userId, emote, nowMs = 0 } = {}) {
      if (!userId) return { ok: false, reason: "missing-user" };
      if (EMOTE_GAPS.includes(emote))
        {return { ok: false, reason: "emote-gap-no-clip", emote,
          note: "no real clip in the Mixamo set; gap named, not faked" };}
      const clip = EMOTE_CLIPS[emote];
      if (!clip) {return { ok: false, reason: "unknown-emote", emote,
        known: Object.keys(EMOTE_CLIPS) };}
      const last = lastAt.get(userId);
      if (last !== undefined && nowMs - last < tuning.cooldownMs)
        {return { ok: false, reason: "emote-cooldown",
          retryAfterMs: tuning.cooldownMs - (nowMs - last) };}
      lastAt.set(userId, nowMs);
      return { ok: true, emote, clip, license_class: "in_game_only" };
    },
    /** Recipients who blocked/muted the sender are filtered (MA-08). */
    deliverTo({ senderId, recipientIds = [], safetyStore } = {}) {
      if (!safetyStore) {return { delivered: [...recipientIds],
        filtered: [], note: "no safety store supplied; unfiltered named" };}
      const delivered = [], filtered = [];
      for (const id of recipientIds) {
        const blocked = safetyStore.blockedFor(id).includes(senderId);
        const muted = safetyStore.mutedFor(id)
          .some((m) => m.targetId === senderId);
        (blocked || muted ? filtered : delivered).push(id);
      }
      return { delivered, filtered };
    },
  };
}
