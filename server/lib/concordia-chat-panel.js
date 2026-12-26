
// MU-M05 chat panel (REQ-1). Channel state + send path over the
// REAL MA-08 safety store: blocked/muted senders are filtered
// from the viewer's panel (store.filterChat). Per-sender rate
// limit is a tuning-pending proposal. Profanity: NO profanity
// filter exists in tree (content-moderation.js has report
// categories/queue, no keyword filter) — named absent, NOT
// faked; moderation path is report -> pending queue (MA-08).
// Messages are caller-supplied records; none invented. Money/
// gore n/a. Behind cf.social.chatPanel (default OFF).
export const CHAT_CHANNELS = Object.freeze(["world","cell","party","whisper"]);
export const CHAT_TUNING = Object.freeze({ maxPerMinute: 30,
  maxLength: 500, tuningPending: true });
export const PROFANITY_FILTER = Object.freeze({ present: false,
  note: "no profanity/keyword filter in tree; moderation is MA-08 report->pending queue only" });
export function createChatPanel({ safety = null,
    tuning = CHAT_TUNING } = {}) {
  const log = []; const sentAt = new Map(); let seq = 0;
  return {
    send({ senderId, channel, text, targetId = null, nowMs = 0 } = {}) {
      if (!senderId) return { ok: false, reason: "missing-sender" };
      if (!CHAT_CHANNELS.includes(channel))
        {return { ok: false, reason: "unknown-channel", channels: CHAT_CHANNELS };}
      const body = String(text ?? "").trim();
      if (!body) return { ok: false, reason: "empty-message" };
      if (body.length > tuning.maxLength)
        {return { ok: false, reason: "message-too-long", maxLength: tuning.maxLength };}
      if (channel === "whisper" && !targetId)
        {return { ok: false, reason: "whisper-target-required" };}
      const recent = (sentAt.get(senderId) ?? [])
        .filter((t) => nowMs - t < 60_000);
      if (recent.length >= tuning.maxPerMinute)
        {return { ok: false, reason: "rate-limited",
          maxPerMinute: tuning.maxPerMinute };}
      recent.push(nowMs); sentAt.set(senderId, recent);
      const msg = Object.freeze({ id: `chat:${++seq}`, senderId, channel,
        targetId, text: body, atMs: nowMs,
        profanityFiltered: false }); // honest: no filter exists
      log.push(msg);
      return { ok: true, message: msg };
    },
    view({ viewerId, channel = null } = {}) {
      let msgs = log.filter((m) => !channel || m.channel === channel)
        .filter((m) => m.channel !== "whisper"
          || m.senderId === viewerId || m.targetId === viewerId);
      if (safety) msgs = safety.filterChat(viewerId, msgs);
      return msgs.slice();
    },
    channels: () => CHAT_CHANNELS.slice(),
  };
}
