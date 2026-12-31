// server/domains/message.js
//
// 2026 parity enhancements over the existing /api/social/dm/* DM substrate.
// Adds saved (starred) messages, full-text search across DM history snapshots,
// reactions store, and voice-note metadata registry — all per-user scoped.

import { guardAnonWrites, refuseAnonWrite } from "../lib/lens-authz.js";
import { registerHeartbeat } from "../emergent/heartbeat-registry.js";
import { isBlocked } from "../emergent/social-layer.js";
import { lookupUserIdentity } from "../lib/user-identity.js";
import { submitReport } from "../lib/content-moderation.js";
import { tooLateToSend } from "../lib/overdue.js";
export default function registerMessageActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  function getMessageState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.messageLens) {
      STATE.messageLens = {
        saved:     new Map(), // userId -> Map<messageId, savedEntry>
        reactions: new Map(), // userId -> Map<messageId, Map<emoji, count>>
        searchIdx: new Map(), // userId -> Array<{ messageId, threadId, body, sender, ts }>
        voice:     new Map(), // userId -> Map<messageId, voiceMeta>
      };
    }
    const s = STATE.messageLens;
    // 2026 parity backfills — append-only.
    if (!s.channels)       s.channels       = new Map();
    if (!s.channelMembers) s.channelMembers = new Map();
    if (!s.messages)       s.messages       = new Map();
    if (!s.threads)        s.threads        = new Map();
    if (!s.labels)         s.labels         = new Map();
    if (!s.messageLabels)  s.messageLabels  = new Map();
    if (!s.snoozed)        s.snoozed        = new Map();
    if (!s.scheduled)      s.scheduled      = new Map();
    if (!s.readState)      s.readState      = new Map();
    if (!s.mentions)       s.mentions       = new Map();
    if (!s.seq)            s.seq            = new Map();
    if (!s.pins)           s.pins           = new Map();
    if (!s.bookmarks)      s.bookmarks      = new Map();
    if (!s.status)         s.status         = new Map();
    // 2026 Slack-parity backlog backfills — append-only.
    if (!s.huddles)        s.huddles        = new Map(); // userId -> Map<huddleId, huddle>
    if (!s.files)          s.files          = new Map(); // userId -> Map<channelId, fileEntry[]>
    if (!s.channelIndex)   s.channelIndex   = new Map(); // channelId -> channel (shared dm/group_dm)
    if (!s.sharedMessages) s.sharedMessages = new Map(); // channelId -> messages for every participant
    if (!s.typing)         s.typing         = new Map(); // userId -> Map<channelId, { handle, expiresAt }[]>
    if (!s.commands)       s.commands       = new Map(); // userId -> slashCommand registry[]
    if (!s.appMessages)    s.appMessages    = new Map(); // userId -> Map<channelId, appMsg[]>
    if (!s.notifPrefs)     s.notifPrefs     = new Map(); // userId -> { dndStart, dndEnd, keywords[], perChannel{} }
    if (!s.profiles)       s.profiles       = new Map(); // userId -> Map<memberId, profile>
    migrateChannelsToShared(s);
    return s;
  }
  // A block works in both directions, whoever set it (same rule the direct-message path uses).
  function blockedPair(a, b) {
    try { return isBlocked(globalThis._concordSTATE, a, b); } catch (_e) { return false; }
  }
  function saveMessageState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  // SB-12: actor from ctx.actor only — a top-level ctx.userId is never
  // honoured (see domains/social.js actor()).
  function msgActor(ctx) { return ctx?.actor?.userId || "anon"; }
  function nextMsgId(p) { return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
  function nowIsoMsg() { return new Date().toISOString(); }

  // Multi-device sync: emit to the per-user room so a star/react/voice
  // on one device flips instantly on every other device the user has
  // open. The DM substrate already broadcasts the messages themselves;
  // this is purely the lens-scoped layer (saves / reactions / voice).
  function emitToUserRoom(userId, name, payload) {
    const REALTIME = globalThis._concordREALTIME;
    try {
      REALTIME?.io?.to(`user:${userId}`).emit(name, { userId, ...payload, ts: Date.now() });
    } catch (_e) { /* best effort */ }
  }

  // ── Saved (starred) messages ──

  registerLensAction("message", "saved-list", (ctx, _artifact, _params = {}) => {
  try {
    const s = getMessageState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    // SB-13: per-user stores never key on the shared "anon" identity.
    const noAnon = refuseAnonWrite(ctx); if (noAnon) return noAnon;
    const userId = msgActor(ctx);
    const map = s.saved.get(userId);
    if (!map) return { ok: true, result: { saved: [] } };
    const saved = Array.from(map.values())
      .sort((a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime());
    return { ok: true, result: { saved } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("message", "save-message", (ctx, _artifact, params = {}) => {
    const s = getMessageState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const messageId = String(params.messageId || "");
    if (!messageId) return { ok: false, error: "messageId required" };
    const threadId = String(params.threadId || "");
    const sender = String(params.sender || "");
    const body = String(params.body || "");
    if (!body.trim()) return { ok: false, error: "body required" };
    if (body.length > 4000) return { ok: false, error: "body too long" };
    const note = String(params.note || "").slice(0, 200);
    if (!s.saved.has(userId)) s.saved.set(userId, new Map());
    const entry = {
      id: nextMsgId("sav"),
      messageId, threadId, sender, body, note,
      savedAt: nowIsoMsg(),
    };
    s.saved.get(userId).set(messageId, entry);
    saveMessageState();
    emitToUserRoom(userId, "message:saved", { messageId, threadId, entry });
    return { ok: true, result: { entry } };
  });

  registerLensAction("message", "unsave-message", (ctx, _artifact, params = {}) => {
    const s = getMessageState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const messageId = String(params.messageId || "");
    if (!messageId) return { ok: false, error: "messageId required" };
    const map = s.saved.get(userId);
    if (!map || !map.has(messageId)) return { ok: false, error: "not saved" };
    map.delete(messageId);
    saveMessageState();
    emitToUserRoom(userId, "message:unsaved", { messageId });
    return { ok: true, result: { unsaved: messageId } };
  });

  // ── Message search index + search ──

  // Shared core for index-message AND every message-creation path (send /
  // thread-reply / scheduled-send flush). Previously ONLY the macro wrote
  // to the index, and nothing ever called it when a message was actually
  // created — so `search-messages` (the index-backed search in
  // MessageWorkbench's Search tab) silently returned zero hits forever,
  // no matter how many messages existed. Indexing now happens inline at
  // creation time so the search index can never drift from reality.
  function indexMessageEntry(s, userId, { messageId, threadId, body, sender, ts }) {
    if (!s.searchIdx.has(userId)) s.searchIdx.set(userId, []);
    const arr = s.searchIdx.get(userId);
    const existing = arr.findIndex((m) => m.messageId === messageId);
    const entry = {
      messageId: String(messageId || ""),
      threadId: String(threadId || ""),
      body: String(body || "").slice(0, 4000),
      sender: String(sender || ""),
      ts: String(ts || nowIsoMsg()),
    };
    if (existing >= 0) arr[existing] = entry;
    else {
      arr.push(entry);
      // Cap index at 5000 messages
      if (arr.length > 5000) arr.splice(0, arr.length - 5000);
    }
    return arr.length;
  }

  registerLensAction("message", "index-message", (ctx, _artifact, params = {}) => {
    const s = getMessageState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    // SB-13: index-message persists into the per-user corpus but its name
    // is not write-classified for the registrar guard — refuse anon here.
    const noAnon = refuseAnonWrite(ctx); if (noAnon) return noAnon;
    const userId = msgActor(ctx);
    const messageId = String(params.messageId || "");
    if (!messageId) return { ok: false, error: "messageId required" };
    const total = indexMessageEntry(s, userId, params);
    saveMessageState();
    return { ok: true, result: { messageId, total } };
  });

  // FIX-message-008: creation paths index new messages, but history from
  // before that wiring (and anything already sitting in channels) never
  // entered the corpus, and the Search tab offered no way to index it —
  // it just reported "0 messages indexed". Backfill walks the caller's
  // own channels (plus shared channels they belong to) and indexes every
  // message not already in the corpus. Idempotent.
  // Index whatever the person can read that is not indexed yet. Search runs this first, so there is no separate "index" step.
  function backfillSearchIndex(s, userId) {
    const seen = new Set((s.searchIdx.get(userId) || []).map((m) => m.messageId));
    const before = seen.size;
    let added = 0;
    const channels = [...listB(s.channels, userId)];
    for (const ch of s.channelIndex.values()) {
      if (isChannelMember(ch, userId) && !channels.some((c) => c.id === ch.id)) channels.push(ch);
    }
    for (const ch of channels) {
      for (const m of channelMessages(s, userId, ch)) {
        const mid = String(m.id || m.messageId || "");
        if (!mid || seen.has(mid)) continue;
        seen.add(mid);
        indexMessageEntry(s, userId, {
          messageId: mid,
          threadId: ch.id,
          body: m.body || m.text || "",
          sender: m.sender || m.senderId || "",
          ts: m.ts || m.createdAt,
        });
        added++;
      }
    }
    return { added, before };
  }

  registerLensAction("message", "index-backfill", (ctx, _artifact, _params = {}) => {
    const s = getMessageState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    // SB-13: same unclassified persisting path as index-message.
    const noAnon = refuseAnonWrite(ctx); if (noAnon) return noAnon;
    const userId = msgActor(ctx);
    const { added, before } = backfillSearchIndex(s, userId);
    if (added > 0) saveMessageState();
    return { ok: true, result: { added, before, total: (s.searchIdx.get(userId) || []).length } };
  });

  registerLensAction("message", "search-messages", (ctx, _artifact, params = {}) => {
  try {
    const s = getMessageState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    // SB-13: the corpus is a per-user store — no reads under the shared key.
    const noAnon = refuseAnonWrite(ctx); if (noAnon) return noAnon;
    const userId = msgActor(ctx);
    const query = String(params.query || "").trim().toLowerCase();
    if (!query) return { ok: false, error: "query required" };
    if (query.length < 2) return { ok: false, error: "query too short (min 2 chars)" };
    const limit = Math.max(1, Math.min(50, Number(params.limit) || 20));
    if (backfillSearchIndex(s, userId).added > 0) saveMessageState();
    const arr = s.searchIdx.get(userId) || [];
    const terms = query.split(/\s+/).filter(Boolean);
    const fromSender = params.sender ? String(params.sender).toLowerCase() : null;
    const sinceMs = params.since ? new Date(String(params.since)).getTime() : null;
    const hits = [];
    for (const m of arr) {
      if (fromSender && !m.sender.toLowerCase().includes(fromSender)) continue;
      if (sinceMs && new Date(m.ts).getTime() < sinceMs) continue;
      const body = m.body.toLowerCase();
      let score = 0;
      for (const t of terms) if (body.includes(t)) score++;
      if (score === terms.length) {
        hits.push({ ...m, score });
      }
    }
    hits.sort((a, b) => b.score - a.score || new Date(b.ts).getTime() - new Date(a.ts).getTime());
    return { ok: true, result: { hits: hits.slice(0, limit), totalMatched: hits.length, totalIndexed: arr.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Reactions ──

  registerLensAction("message", "react", (ctx, _artifact, params = {}) => {
    const s = getMessageState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const messageId = String(params.messageId || "");
    if (!messageId) return { ok: false, error: "messageId required" };
    const emoji = String(params.emoji || "");
    if (!emoji) return { ok: false, error: "emoji required" };
    if (emoji.length > 16) return { ok: false, error: "emoji too long" };
    if (!s.reactions.has(userId)) s.reactions.set(userId, new Map());
    const userMap = s.reactions.get(userId);
    if (!userMap.has(messageId)) userMap.set(messageId, new Map());
    const reactMap = userMap.get(messageId);
    reactMap.set(emoji, (reactMap.get(emoji) || 0) + 1);
    saveMessageState();
    const count = reactMap.get(emoji);
    emitToUserRoom(userId, "message:reacted", { messageId, emoji, count });
    return { ok: true, result: { messageId, emoji, count } };
  });

  registerLensAction("message", "unreact", (ctx, _artifact, params = {}) => {
    const s = getMessageState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const messageId = String(params.messageId || "");
    if (!messageId) return { ok: false, error: "messageId required" };
    const emoji = String(params.emoji || "");
    if (!emoji) return { ok: false, error: "emoji required" };
    const userMap = s.reactions.get(userId);
    if (!userMap || !userMap.has(messageId)) return { ok: false, error: "no reactions on message" };
    const reactMap = userMap.get(messageId);
    if (!reactMap.has(emoji)) return { ok: false, error: "emoji not reacted" };
    const next = reactMap.get(emoji) - 1;
    if (next <= 0) reactMap.delete(emoji);
    else reactMap.set(emoji, next);
    saveMessageState();
    const count = reactMap.get(emoji) || 0;
    emitToUserRoom(userId, "message:reacted", { messageId, emoji, count });
    return { ok: true, result: { messageId, emoji, count } };
  });

  registerLensAction("message", "reactions-for", (ctx, _artifact, params = {}) => {
  try {
    const s = getMessageState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const messageId = String(params.messageId || "");
    if (!messageId) return { ok: false, error: "messageId required" };
    const userMap = s.reactions.get(userId);
    if (!userMap || !userMap.has(messageId)) return { ok: true, result: { messageId, reactions: {} } };
    const reactMap = userMap.get(messageId);
    const reactions = Object.fromEntries(reactMap);
    return { ok: true, result: { messageId, reactions } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Voice note metadata registry ──

  registerLensAction("message", "voice-register", (ctx, _artifact, params = {}) => {
    const s = getMessageState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const messageId = String(params.messageId || "");
    if (!messageId) return { ok: false, error: "messageId required" };
    const durationMs = Number(params.durationMs);
    if (!Number.isFinite(durationMs) || durationMs <= 0) return { ok: false, error: "durationMs > 0 required" };
    if (durationMs > 600_000) return { ok: false, error: "duration max 10 minutes" };
    const meta = {
      messageId,
      durationMs,
      transcript: String(params.transcript || "").slice(0, 4000),
      registeredAt: nowIsoMsg(),
    };
    if (!s.voice.has(userId)) s.voice.set(userId, new Map());
    s.voice.get(userId).set(messageId, meta);
    saveMessageState();
    emitToUserRoom(userId, "message:voice-registered", { messageId, durationMs });
    return { ok: true, result: { meta } };
  });

  registerLensAction("message", "voice-list", (ctx, _artifact, _params = {}) => {
  try {
    const s = getMessageState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const map = s.voice.get(userId);
    if (!map) return { ok: true, result: { voices: [] } };
    const voices = Array.from(map.values())
      .sort((a, b) => new Date(b.registeredAt).getTime() - new Date(a.registeredAt).getTime());
    return { ok: true, result: { voices } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ═══════════════════════════════════════════════════════════════
  //  Slack / Gmail 2026 parity — channels, DMs, threads, mentions,
  //  labels, snooze, schedule-send, AI summary / smart reply / action items.
  // ═══════════════════════════════════════════════════════════════

  function ensureSeqM(s, userId) {
    if (!s.seq.has(userId)) s.seq.set(userId, { ch: 1, msg: 1, lbl: 1, sched: 1 });
    const seq = s.seq.get(userId);
    for (const k of ['ch','msg','lbl','sched']) if (!Number.isFinite(seq[k])) seq[k] = 1;
    return seq;
  }
  function listB(map, k) { if (!map.has(k)) map.set(k, []); return map.get(k); }
  function mapB(map, k) { if (!map.has(k)) map.set(k, new Map()); return map.get(k); }
  function usesShared(ch) { return !!ch; } // every conversation (DM, group, channel) lives in one shared store
  function canRead(ch, userId) { return !!ch && (isChannelMember(ch, userId) || (ch.kind === "channel" && !ch.isPrivate && !ch.archived)); }
  // The channel a person may act in: shared ones only for members/readers, legacy per-user ones for their owner.
  function findChannel(s, userId, channelId) {
    const ch = s.channelIndex.get(channelId);
    if (ch) return canRead(ch, userId) ? ch : null;
    return listB(s.channels, userId).find((c) => c.id === channelId) || null;
  }
  // null when fine; an error result when the channel is shared and the person is not in it.
  function memberGate(s, userId, channelId) {
    const ch = s.channelIndex.get(channelId);
    if (ch && !isChannelMember(ch, userId)) return { ok: false, error: "not a participant" };
    return null;
  }
  function chanMsgs(s, userId, channelId) {
    const ch = s.channelIndex.get(channelId);
    if (ch) return canRead(ch, userId) ? listB(s.sharedMessages, channelId) : [];
    return listB(mapB(s.messages, userId), channelId);
  }
  // pins / files / bookmarks: one list per shared channel, one per person for any legacy channel.
  function chanStore(s, kind, userId, channelId) {
    const ch = s.channelIndex.get(channelId);
    if (ch) {
      if (!canRead(ch, userId)) return [];
      if (!(s.chanData instanceof Map)) s.chanData = new Map();
      if (!s.chanData.has(kind)) s.chanData.set(kind, new Map());
      return listB(s.chanData.get(kind), channelId);
    }
    return listB(mapB(s[kind], userId), channelId);
  }
  function threadBucket(s, rootId) {
    if (!(s.sharedThreads instanceof Map)) s.sharedThreads = new Map();
    return listB(s.sharedThreads, rootId);
  }
  function addMember(s, ch, userId) {
    if (!Array.isArray(ch.participants)) ch.participants = [];
    if (!ch.participants.map(String).includes(String(userId))) ch.participants.push(String(userId));
    const mine = listB(s.channels, userId);
    if (!mine.some((c) => c.id === ch.id)) mine.push(ch);
  }
  // One #general and one #random for the whole workspace, created once, not one per person.
  const WORKSPACE_CHANNELS = [
    { id: "ch_workspace_general", name: "general", topic: "Everyone is here. Announcements and anything for the whole group." },
    { id: "ch_workspace_random", name: "random", topic: "Anything goes." },
  ];
  function ensureWorkspace(s) {
    for (const w of WORKSPACE_CHANNELS) {
      if (s.channelIndex.has(w.id)) continue;
      s.channelIndex.set(w.id, { id: w.id, number: `C-${w.name}`, name: w.name, kind: "channel", isPrivate: false, topic: w.topic, participants: [], createdBy: "system", createdAt: nowIsoMsg(), workspace: true });
    }
  }
  function joinWorkspace(s, userId) {
    if (!(s.workspaceJoined instanceof Set)) s.workspaceJoined = new Set(Array.isArray(s.workspaceJoined) ? s.workspaceJoined : []);
    if (s.workspaceJoined.has(userId)) return;
    for (const w of WORKSPACE_CHANNELS) addMember(s, s.channelIndex.get(w.id), userId);
    s.workspaceJoined.add(userId);
  }
  // Older state kept every channel privately inside its creator's own maps, so nobody else could see it.
  // Move each into the shared store, once. Safe to run again: it skips anything already shared.
  function migrateChannelsToShared(s) {
    if (s.channelsSharedMigration === 1) return;
    ensureWorkspace(s);
    for (const [userId, list] of [...s.channels.entries()]) {
      for (const c of [...list]) {
        if (!c || s.channelIndex.has(c.id)) continue;
        const own = mapB(s.messages, userId);
        const msgs = own.get(c.id) || [];
        const seeded = c.kind === "channel" && !c.createdBy && (c.name === "general" || c.name === "random");
        const target = seeded ? s.channelIndex.get(c.name === "general" ? WORKSPACE_CHANNELS[0].id : WORKSPACE_CHANNELS[1].id) : c;
        if (seeded) {
          for (const m of msgs) { m.channelId = target.id; listB(s.sharedMessages, target.id).push(m); }
          listB(s.sharedMessages, target.id).sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
          addMember(s, target, userId);
          const i = list.indexOf(c); if (i >= 0) list.splice(i, 1);
        } else {
          if (!c.createdBy) c.createdBy = userId;
          if (!Array.isArray(c.participants)) c.participants = [];
          if (!c.participants.map(String).includes(String(userId))) c.participants.push(String(userId));
          if (!c.kind) c.kind = "channel";
          if (c.kind === "channel" && c.isPrivate === undefined) c.isPrivate = false;
          s.channelIndex.set(c.id, c);
          const shared = listB(s.sharedMessages, c.id);
          if (shared.length === 0) shared.push(...msgs);
          for (const kind of ["pins", "files", "bookmarks"]) {
            const mine = s[kind] instanceof Map ? mapB(s[kind], userId).get(c.id) : null;
            if (mine && mine.length) {
              if (!(s.chanData instanceof Map)) s.chanData = new Map();
              if (!s.chanData.has(kind)) s.chanData.set(kind, new Map());
              const dst = listB(s.chanData.get(kind), c.id);
              if (dst.length === 0) dst.push(...mine);
            }
          }
        }
        // threads were keyed by root id inside the creator's map; share them.
        for (const m of msgs) {
          const reps = s.threads instanceof Map ? mapB(s.threads, userId).get(m.id) : null;
          if (reps && reps.length) {
            const bucket = threadBucket(s, m.id);
            if (bucket.length === 0) bucket.push(...reps);
            if (!(s.threadChannel instanceof Map)) s.threadChannel = new Map();
            s.threadChannel.set(m.id, target.id);
          }
        }
      }
    }
    s.channelsSharedMigration = 1;
  }
  function registerShared(s, ch) {
    s.channelIndex.set(ch.id, ch);
    for (const m of (ch.participants || [])) {
      const l = listB(s.channels, m);
      if (!l.some((c) => c.id === ch.id)) l.push(ch);
    }
  }
  function isChannelMember(ch, userId) {
    if (!ch || !userId) return false;
    if (ch.createdBy === userId) return true;
    return Array.isArray(ch.participants) && ch.participants.map(String).includes(String(userId));
  }
  function channelMessages(s, userId, channel) {
    if (usesShared(channel)) return listB(s.sharedMessages, channel.id);
    return listB(mapB(s.messages, userId), channel.id);
  }

  // ── Channels ──────────────────────────────────────────────────

  registerLensAction("message", "channels-list", (ctx, _a, _p = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const noAnonList = refuseAnonWrite(ctx); if (noAnonList) return noAnonList;
    joinWorkspace(s, userId);
    const list = listB(s.channels, userId).filter((c) => !c.archived || isChannelMember(c, userId));
    // Compute unread count per channel
    const reads = mapB(s.readState, userId);
    const enriched = list.map(c => {
      const msgs = s.sharedMessages.get(c.id) || [];
      const lastRead = reads.get(c.id) || 0;
      const unread = msgs.filter(m => new Date(m.ts).getTime() > lastRead && m.senderId !== userId).length;
      const lastMsg = msgs[msgs.length - 1] || null;
      return { ...c, unread, lastTs: lastMsg?.ts || null, lastPreview: lastMsg?.body?.slice(0, 80) || '' };
    });
    return { ok: true, result: { channels: enriched.sort((a, b) => (b.lastTs || '').localeCompare(a.lastTs || '')) } };
  });

  registerLensAction("message", "channels-create", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const name = String(params.name || "").trim().toLowerCase().replace(/\s+/g, '-');
    if (!name) return { ok: false, error: "name required" };
    const kind = ['channel','dm','group_dm'].includes(params.kind) ? params.kind : 'channel';
    const noAnonC = refuseAnonWrite(ctx); if (noAnonC) return noAnonC;
    const list = listB(s.channels, userId);
    if (list.some(c => c.name === name && c.kind === kind)) return { ok: false, error: "channel name already exists" };
    if (kind === 'channel' && !params.isPrivate && [...s.channelIndex.values()].some(c => c.kind === 'channel' && !c.isPrivate && c.name === name)) {
      return { ok: false, error: "a public channel with that name already exists" };
    }
    const seq = ensureSeqM(s, userId);
    const participants = [...new Set([userId, ...(Array.isArray(params.participants) ? params.participants.map(String) : [])])];
    // Nobody is put into a conversation with someone who blocked them, or whom they blocked.
    const blockedPick = participants.find((p) => p !== userId && blockedPair(userId, p));
    if (blockedPick) return { ok: false, error: "that person can't be added" };
    const ch = {
      id: nextMsgId('ch'),
      number: `C-${String(seq.ch).padStart(4, '0')}`,
      name,
      kind,
      isPrivate: Boolean(params.isPrivate),
      topic: String(params.topic || ""),
      participants,
      createdBy: userId,
      createdAt: nowIsoMsg(),
    };
    if (usesShared(ch) && ch.participants.length > 50) return { ok: false, error: "group chats are limited to 50 people" };
    seq.ch++;
    list.push(ch);
    s.channelIndex.set(ch.id, ch);
    for (const member of ch.participants) {
      if (member === userId) continue;
      const memberList = listB(s.channels, member);
      if (!memberList.some((row) => row.id === ch.id)) memberList.push(ch);
    }
    saveMessageState();
    return { ok: true, result: { channel: ch } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // Public channels anyone can find; joining makes you a member (can post).
  registerLensAction("message", "channels-browse", (ctx, _a, _p = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const noAnon = refuseAnonWrite(ctx); if (noAnon) return noAnon;
    const userId = msgActor(ctx);
    const channels = [...s.channelIndex.values()]
      .filter((c) => c.kind === "channel" && !c.isPrivate && !c.archived)
      .map((c) => ({ id: c.id, name: c.name, topic: c.topic || "", memberCount: (c.participants || []).length, joined: isChannelMember(c, userId) }));
    return { ok: true, result: { channels } };
  });

  registerLensAction("message", "channels-join", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const noAnon = refuseAnonWrite(ctx); if (noAnon) return noAnon;
    const userId = msgActor(ctx);
    const ch = s.channelIndex.get(String(params.channelId || ""));
    if (!ch || ch.kind !== "channel" || ch.isPrivate || ch.archived) return { ok: false, error: "channel not found" };
    addMember(s, ch, userId);
    saveMessageState();
    return { ok: true, result: { channel: ch } };
  });

  // Who is in a conversation, by name. Only members can ask.
  registerLensAction("message", "channels-members", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const ch = s.channelIndex.get(String(params.channelId || ""));
    if (!ch || !isChannelMember(ch, userId)) return { ok: false, error: "not a participant" };
    const members = (ch.participants || []).map(String).map((id) => {
      const ident = lookupUserIdentity(ctx?.db || null, id);
      return { id, name: ident.displayName || null, handle: ident.username || null, isYou: id === userId, isCreator: ch.createdBy === id };
    });
    return { ok: true, result: { members } };
  });

  registerLensAction("message", "channels-leave", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const noAnon = refuseAnonWrite(ctx); if (noAnon) return noAnon;
    const userId = msgActor(ctx);
    const ch = s.channelIndex.get(String(params.channelId || ""));
    if (!ch || !isChannelMember(ch, userId)) return { ok: false, error: "not a participant" };
    if (ch.kind === "dm") return { ok: false, error: "a direct message can't be left" };
    ch.participants = (ch.participants || []).filter((m) => String(m) !== String(userId));
    const mine = listB(s.channels, userId); const i = mine.findIndex((c) => c.id === ch.id); if (i >= 0) mine.splice(i, 1);
    saveMessageState();
    return { ok: true, result: { left: ch.id } };
  });

  // The creator (or anyone already in a group) adds people; the creator removes.
  registerLensAction("message", "channels-members-add", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const noAnon = refuseAnonWrite(ctx); if (noAnon) return noAnon;
    const userId = msgActor(ctx);
    const ch = s.channelIndex.get(String(params.channelId || ""));
    if (!ch || !isChannelMember(ch, userId)) return { ok: false, error: "not a participant" };
    if (ch.kind === "dm") return { ok: false, error: "a direct message has two people" };
    const add = (Array.isArray(params.userIds) ? params.userIds : []).map(String).filter(Boolean);
    if (add.some((m) => blockedPair(userId, m) || (ch.participants || []).some((p) => blockedPair(m, String(p))))) return { ok: false, error: "that person can't be added" };
    if ((ch.participants || []).length + add.length > 50) return { ok: false, error: "channels are limited to 50 people" };
    for (const m of add) addMember(s, ch, m);
    saveMessageState();
    return { ok: true, result: { channel: ch } };
  });

  // Report a message to the moderators. Only a message you can read, with a reason from the fixed list.
  const REPORT_REASONS = ["spam", "harassment", "hate", "violence", "other"];
  registerLensAction("message", "message-report", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const noAnon = refuseAnonWrite(ctx); if (noAnon) return noAnon;
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    const messageId = String(params.messageId || "");
    const reason = String(params.reason || "other").toLowerCase();
    if (!REPORT_REASONS.includes(reason)) return { ok: false, error: "unknown reason" };
    const ch = s.channelIndex.get(channelId);
    if (!ch || !canRead(ch, userId)) return { ok: false, error: "not a participant" };
    const msg = (s.sharedMessages.get(channelId) || []).find((m) => m.id === messageId);
    if (!msg || msg.deleted) return { ok: false, error: "message not found" };
    if (String(msg.senderId || msg.userId || "") === userId) return { ok: false, error: "that is your own message" };
    const STATE = globalThis._concordSTATE;
    const out = submitReport(STATE, {
      reporterId: userId, contentId: messageId, contentType: "comment",
      category: reason === "hate" ? "hate_speech" : reason,
      reason: String(params.detail || "").slice(0, 500) || `message report: ${reason}`,
    });
    if (!out || out.ok === false) return { ok: false, error: out?.error || "could not file the report" };
    return { ok: true, result: { reported: true, reportId: out.report?.id || out.reportId || null } };
  });

  registerLensAction("message", "channels-members-remove", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const noAnon = refuseAnonWrite(ctx); if (noAnon) return noAnon;
    const userId = msgActor(ctx);
    const ch = s.channelIndex.get(String(params.channelId || ""));
    if (!ch || ch.createdBy !== userId) return { ok: false, error: "only the creator can remove people" };
    const target = String(params.userId || "");
    ch.participants = (ch.participants || []).filter((m) => String(m) !== target);
    const theirs = listB(s.channels, target); const i = theirs.findIndex((c) => c.id === ch.id); if (i >= 0) theirs.splice(i, 1);
    saveMessageState();
    return { ok: true, result: { channel: ch } };
  });

  registerLensAction("message", "channels-archive", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = listB(s.channels, msgActor(ctx));
    const c = list.find(x => x.id === String(params.id || ""));
    if (!c) return { ok: false, error: "channel not found" };
    if (c.archived) return { ok: true, unchanged: true, result: { channel: c } };
    c.archived = true;
    c.archivedAt = nowIsoMsg();
    saveMessageState();
    return { ok: true, result: { channel: c } };
  });

  // ── Messages (per-channel) ────────────────────────────────────

  registerLensAction("message", "messages-list", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    if (!channelId) return { ok: false, error: "channelId required" };
    const limit = Math.max(1, Math.min(500, Number(params.limit) || 100));
    const before = params.before ? String(params.before) : null;
    const shared = s.channelIndex.get(channelId);
    if (shared && !canRead(shared, userId)) {
      return { ok: false, error: "not a participant" };
    }
    const all = shared
      ? (s.sharedMessages.get(channelId) || [])
      : chanMsgs(s, userId, channelId);
    let scoped = all;
    if (before) scoped = scoped.filter(m => m.ts < before);
    const slice = scoped.slice(-limit);
    return { ok: true, result: { messages: slice, hasMore: scoped.length > limit, total: all.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  function resolveHandle(ctx, handle) {
    try {
      const row = ctx?.db?.prepare("SELECT id FROM users WHERE username = ? COLLATE NOCASE AND is_active = 1").get(String(handle));
      return row?.id ? String(row.id) : null;
    } catch (_e) { return null; }
  }
  function deliverMentions(ctx, s, channel, msg, senderId, handles) {
    const ids = [];
    for (const h of handles) {
      const target = resolveHandle(ctx, h) || (isChannelMember(channel, h) ? String(h) : null);
      if (!target || target === String(senderId) || ids.includes(target)) continue;
      if (!isChannelMember(channel, target) && !canRead(channel, target)) continue;
      ids.push(target);
      const list = listB(s.mentions, target);
      if (!list.some((x) => x.messageId === msg.id)) {
        list.push({ messageId: msg.id, channelId: channel.id, senderId, senderName: msg.senderName, ts: msg.ts });
      }
      emitToUserRoom(target, "message:mention", { channelId: channel.id, messageId: msg.id, fromUserId: senderId });
    }
    return ids;
  }

  // Attachments are rebuilt on the server: a file must be one this person uploaded to this conversation
  // (its real name and size come from the upload), a DTU is a pointer with a clipped title. Nothing else rides along.
  function cleanAttachments(s, userId, channelId, raw) {
    if (!Array.isArray(raw)) return [];
    const files = chanStore(s, 'files', userId, channelId);
    const out = [];
    for (const a of raw.slice(0, 10)) {
      if (!a || typeof a !== "object") continue;
      if (a.kind === "file") {
        const f = files.find((x) => x.id === String(a.id || ""));
        if (f) out.push({ kind: "file", id: f.id, name: f.name, fileKind: f.fileKind, sizeBytes: f.sizeBytes, mimeType: f.mimeType || "" });
      } else if (a.kind === "dtu") {
        const id = String(a.id || "").slice(0, 120);
        if (id) out.push({ kind: "dtu", id, title: String(a.title || "A DTU").slice(0, 200) });
      }
    }
    return out;
  }

  registerLensAction("message", "messages-send", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    const body = String(params.body || "").trim();
    if (!channelId) return { ok: false, error: "channelId + body required" };
    const channel = s.channelIndex.get(channelId) || findChannel(s, userId, channelId);
    if (!channel) return { ok: false, error: "channel not found" };
    if (usesShared(channel) && !isChannelMember(channel, userId)) return { ok: false, error: "not a participant" };
    const attachments = cleanAttachments(s, userId, channelId, params.attachments);
    if (!body && attachments.length === 0) return { ok: false, error: "channelId + body required" };
    const seq = ensureSeqM(s, userId);
    const msg = {
      id: nextMsgId('msg'),
      number: `M-${String(seq.msg).padStart(6, '0')}`,
      channelId,
      senderId: userId,
      senderName: String(ctx?.actor?.displayName || ctx?.actor?.username || userId),
      body,
      ts: nowIsoMsg(),
      edited: false,
      threadCount: 0,
      attachments,
    };
    seq.msg++;
    // @mentions are resolved to people here, at post time, and kept by user id. Only people who are in
    // the conversation are notified, and you are never notified of your own mention.
    const mentions = Array.from(new Set((body.match(/@([\w-]+)/g) || []).map(m => m.slice(1))));
    msg.mentions = mentions;
    msg.mentionIds = deliverMentions(ctx, s, channel, msg, userId, mentions);
    const msgs = channelMessages(s, userId, channel);
    msgs.push(msg);
    // Author auto-reads their own message
    mapB(s.readState, userId).set(channelId, new Date(msg.ts).getTime());
    indexMessageEntry(s, userId, { messageId: msg.id, threadId: channelId, body, sender: msg.senderName, ts: msg.ts });
    emitToUserRoom(userId, 'message:new', { channelId, messageId: msg.id });
    for (const member of otherMembers(s, channelId, userId)) emitToUserRoom(member, 'message:new', { channelId, messageId: msg.id, fromUserId: userId });
    saveMessageState();
    return { ok: true, result: { message: msg, mentionsFanout: msg.mentionIds.length } };
  });

  registerLensAction("message", "messages-edit", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    const id = String(params.id || "");
    const newBody = String(params.body || "").trim();
    if (!channelId || !id || !newBody) return { ok: false, error: "channelId + id + body required" };
    const gateE = memberGate(s, userId, channelId); if (gateE) return gateE;
    const msgs = chanMsgs(s, userId, channelId);
    const m = msgs.find(x => x.id === id);
    if (!m) return { ok: false, error: "message not found" };
    if (m.senderId !== userId) return { ok: false, error: "only sender can edit" };
    m.body = newBody;
    m.edited = true;
    m.editedAt = nowIsoMsg();
    { const ch = s.channelIndex.get(channelId); if (ch) m.mentionIds = deliverMentions(ctx, s, ch, m, userId, Array.from(new Set((newBody.match(/@([\w-]+)/g) || []).map(x => x.slice(1))))); }
    indexMessageEntry(s, userId, { messageId: m.id, threadId: channelId, body: newBody, sender: m.senderName, ts: m.ts });
    for (const member of otherMembers(s, channelId, userId)) emitToUserRoom(member, 'message:edited', { channelId, messageId: m.id, fromUserId: userId });
    saveMessageState();
    return { ok: true, result: { message: m } };
  });

  registerLensAction("message", "messages-delete", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    const id = String(params.id || "");
    const gateD = memberGate(s, userId, channelId); if (gateD) return gateD;
    const msgs = chanMsgs(s, userId, channelId);
    const i = msgs.findIndex(x => x.id === id);
    if (i < 0) return { ok: false, error: "message not found" };
    if (msgs[i].senderId !== userId) return { ok: false, error: "only sender can delete" };
    msgs.splice(i, 1);
    for (const member of otherMembers(s, channelId, userId)) emitToUserRoom(member, 'message:deleted', { channelId, messageId: id, fromUserId: userId });
    saveMessageState();
    return { ok: true, result: { deleted: true } };
  });

  registerLensAction("message", "messages-mark-read", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    if (!channelId) return { ok: false, error: "channelId required" };
    const upTo = params.upToTs ? new Date(params.upToTs).getTime() : Date.now();
    mapB(s.readState, userId).set(channelId, upTo);
    saveMessageState();
    return { ok: true, result: { channelId, lastReadTs: upTo } };
  });

  // ── Threads ───────────────────────────────────────────────────

  registerLensAction("message", "thread-reply", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    const rootId = String(params.rootId || "");
    const body = String(params.body || "").trim();
    if (!channelId || !rootId || !body) return { ok: false, error: "channelId + rootId + body required" };
    const gateT = memberGate(s, userId, channelId); if (gateT) return gateT;
    const root = chanMsgs(s, userId, channelId).find(x => x.id === rootId);
    if (!root) return { ok: false, error: "root message not found" };
    const seq = ensureSeqM(s, userId);
    const reply = {
      id: nextMsgId('msg'),
      number: `M-${String(seq.msg).padStart(6, '0')}`,
      rootId, channelId,
      senderId: userId,
      senderName: String(ctx?.actor?.displayName || ctx?.actor?.username || userId),
      body,
      ts: nowIsoMsg(),
    };
    seq.msg++;
    const list = threadBucket(s, rootId);
    if (!(s.threadChannel instanceof Map)) s.threadChannel = new Map();
    s.threadChannel.set(rootId, channelId);
    list.push(reply);
    root.threadCount = list.length;
    indexMessageEntry(s, userId, { messageId: reply.id, threadId: rootId, body, sender: reply.senderName, ts: reply.ts });
    for (const member of otherMembers(s, channelId, userId)) emitToUserRoom(member, 'message:thread-reply', { channelId, rootId, replyId: reply.id, fromUserId: userId });
    saveMessageState();
    return { ok: true, result: { reply, threadCount: root.threadCount } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("message", "thread-list", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const rootId = String(params.rootId || "");
    const chId = s.threadChannel instanceof Map ? s.threadChannel.get(rootId) : null;
    if (chId) { const ch = s.channelIndex.get(chId); if (ch && !canRead(ch, userId)) return { ok: false, error: "not a participant" }; }
    const replies = threadBucket(s, rootId);
    return { ok: true, result: { replies } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Mentions / Activity feed ─────────────────────────────────

  registerLensAction("message", "activity-feed", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    // The 'mentions' bucket key is the @handle text a sender typed, so it holds
    // message bodies (including private-channel and DM bodies) addressed to that
    // handle. A caller may read only the buckets for their own identities;
    // naming anyone else's handle is refused, never served.
    const own = [ctx?.actor?.handle, ctx?.actor?.username, userId].filter(Boolean).map(String);
    const asked = params.handle != null && params.handle !== "" ? String(params.handle) : null;
    if (asked && !own.includes(asked)) return { ok: false, error: "forbidden", reason: "activity-feed reads only your own mentions" };
    const limit = Math.max(1, Math.min(200, Number(params.limit) || 50));
    // Naming one of your own handles only validates it; mentions are kept by user id, so read every identity you own.
    const handles = [...new Set(own)];
    const merged = handles.flatMap((h) => (s.mentions.get(h) || []));
    // Each row shows the message as it reads now (edits included), who said it and where. Deleted messages drop out,
    // and so do messages from conversations you are no longer allowed to read.
    const seen = new Set();
    const rows = [];
    for (const m of merged) {
      if (seen.has(m.messageId)) continue; seen.add(m.messageId);
      const ch = s.channelIndex.get(m.channelId);
      if (ch && !canRead(ch, userId)) continue;
      const live = (ch ? (s.sharedMessages.get(m.channelId) || []) : listB(mapB(s.messages, userId), m.channelId)).find((x) => x.id === m.messageId);
      if (!live) continue;
      if (String(live.senderId) === String(userId)) continue; // your own mention of yourself is not news
      rows.push({ messageId: m.messageId, channelId: m.channelId, channelName: ch?.name || "", senderId: live.senderId, senderName: live.senderName || m.senderName || "", body: live.body, edited: Boolean(live.edited), ts: m.ts });
    }
    rows.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
    const list = rows.slice(0, limit);
    return { ok: true, result: { mentions: list, handle: asked || own[0] } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Labels (Gmail-style) ──────────────────────────────────────

  registerLensAction("message", "labels-list", (ctx, _a, _p = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: { labels: listB(s.labels, msgActor(ctx)) } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("message", "labels-create", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "name required" };
    const list = listB(s.labels, userId);
    if (list.some(l => l.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: "label exists" };
    const seq = ensureSeqM(s, userId);
    const lbl = { id: nextMsgId('lbl'), number: `L-${String(seq.lbl).padStart(4, '0')}`, name, color: String(params.color || '#06b6d4'), createdAt: nowIsoMsg() };
    seq.lbl++;
    list.push(lbl);
    saveMessageState();
    return { ok: true, result: { label: lbl } };
  });

  registerLensAction("message", "labels-delete", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const labelId = String(params.labelId || "");
    if (!labelId) return { ok: false, error: "labelId required" };
    const list = listB(s.labels, userId);
    const idx = list.findIndex(l => l.id === labelId);
    if (idx < 0) return { ok: false, error: "label not found" };
    const [label] = list.splice(idx, 1);
    // Strip the deleted label from every message it was applied to —
    // a label id must never dangle in a message's label set.
    const labelMap = mapB(s.messageLabels, userId);
    for (const set of labelMap.values()) set.delete(labelId);
    saveMessageState();
    return { ok: true, result: { deleted: true, label } };
  });

  registerLensAction("message", "labels-apply", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const messageId = String(params.messageId || "");
    const labelId = String(params.labelId || "");
    if (!messageId || !labelId) return { ok: false, error: "messageId + labelId required" };
    const labelMap = mapB(s.messageLabels, userId);
    if (!labelMap.has(messageId)) labelMap.set(messageId, new Set());
    labelMap.get(messageId).add(labelId);
    saveMessageState();
    return { ok: true, result: { messageId, labels: Array.from(labelMap.get(messageId)) } };
  });

  registerLensAction("message", "labels-remove", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const labelMap = mapB(s.messageLabels, userId);
    const set = labelMap.get(String(params.messageId || ""));
    if (!set) return { ok: false, error: "no labels for message" };
    set.delete(String(params.labelId || ""));
    saveMessageState();
    return { ok: true, result: { labels: Array.from(set) } };
  });

  registerLensAction("message", "labels-for-message", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const set = mapB(s.messageLabels, userId).get(String(params.messageId || "")) || new Set();
    const labels = listB(s.labels, userId).filter(l => set.has(l.id));
    return { ok: true, result: { labels } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Snooze / unsnooze ────────────────────────────────────────

  registerLensAction("message", "snooze", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const messageId = String(params.messageId || "");
    const until = String(params.until || "");
    if (!messageId || !until) return { ok: false, error: "messageId + until (ISO date) required" };
    if (isNaN(new Date(until).getTime())) return { ok: false, error: "until must be a valid ISO timestamp" };
    const list = listB(s.snoozed, userId);
    list.push({ messageId, until, snoozedAt: nowIsoMsg() });
    saveMessageState();
    return { ok: true, result: { messageId, until } };
  });

  registerLensAction("message", "snooze-list", (ctx, _a, _p = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const now = Date.now();
    const list = listB(s.snoozed, userId);
    const active = list.filter(x => new Date(x.until).getTime() > now);
    return { ok: true, result: { snoozed: active.sort((a, b) => a.until.localeCompare(b.until)) } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("message", "unsnooze", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const list = listB(s.snoozed, userId);
    const i = list.findIndex(x => x.messageId === String(params.messageId || ""));
    if (i < 0) return { ok: false, error: "not snoozed" };
    list.splice(i, 1);
    saveMessageState();
    return { ok: true, result: { unsnoozed: true } };
  });

  // ── Schedule send (compose now → deliver later) ──────────────

  registerLensAction("message", "schedule-send", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    const body = String(params.body || "").trim();
    const sendAt = String(params.sendAt || "");
    if (!channelId || !body || !sendAt) return { ok: false, error: "channelId + body + sendAt required" };
    if (isNaN(new Date(sendAt).getTime())) return { ok: false, error: "sendAt must be a valid ISO timestamp" };
    if (new Date(sendAt).getTime() <= Date.now()) return { ok: false, error: "sendAt must be in the future" };
    const seq = ensureSeqM(s, userId);
    const item = {
      id: nextMsgId('sched'),
      number: `S-${String(seq.sched).padStart(4, '0')}`,
      channelId,
      body,
      sendAt,
      createdAt: nowIsoMsg(),
      sent: false,
    };
    seq.sched++;
    listB(s.scheduled, userId).push(item);
    saveMessageState();
    return { ok: true, result: { scheduled: item } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("message", "schedule-list", (ctx, _a, _p = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const list = listB(s.scheduled, userId).filter(x => !x.sent);
    return { ok: true, result: { scheduled: list.slice().sort((a, b) => a.sendAt.localeCompare(b.sendAt)) } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("message", "schedule-cancel", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = listB(s.scheduled, msgActor(ctx));
    const i = list.findIndex(x => x.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "scheduled item not found" };
    list.splice(i, 1);
    saveMessageState();
    return { ok: true, result: { cancelled: true } };
  });

  // One flush implementation, two callers: the on-demand action below and
  // the scheduler sweep registered after it. Due items become real
  // messages in their channels, exactly as a manual flush has always made
  // them — the sweep changes WHO calls the flush (the platform's clock,
  // not a button), never what a flush does.
  // The one difference is lateness: the sweep never sends a message more than a
  // day late. It marks it missed and leaves it in the author's list, where they
  // can still send it themselves.
  function flushDueScheduledSends(s, userId, senderName, { bySweep = false, onlyId = null } = {}) {
    const list = listB(s.scheduled, userId);
    const now = Date.now();
    let due = list.filter(x => !x.sent && new Date(x.sendAt).getTime() <= now && (!onlyId || x.id === onlyId));
    if (bySweep) {
      const late = due.filter(x => !x.missed && tooLateToSend(x.sendAt, now));
      for (const x of late) x.missed = true;
      if (late.length) saveMessageState();
      due = due.filter(x => !x.missed);
    }
    const sent = [];
    for (const item of due) {
      const seq = ensureSeqM(s, userId);
      const msg = {
        id: nextMsgId('msg'),
        number: `M-${String(seq.msg).padStart(6, '0')}`,
        channelId: item.channelId,
        senderId: userId,
        senderName: senderName || userId,
        body: item.body,
        ts: nowIsoMsg(),
        edited: false,
        threadCount: 0,
        scheduledFrom: item.id,
      };
      seq.msg++;
      chanMsgs(s, userId, item.channelId).push(msg);
      indexMessageEntry(s, userId, { messageId: msg.id, threadId: item.channelId, body: msg.body, sender: msg.senderName, ts: msg.ts });
      item.sent = true;
      item.sentAt = nowIsoMsg();
      sent.push(msg);
    }
    if (sent.length > 0) saveMessageState();
    return sent;
  }

  // Flush due scheduled sends — fired on demand by this action, and on
  // the platform's clock by the message-scheduled-sweep heartbeat below.
  registerLensAction("message", "schedule-flush-due", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const sent = flushDueScheduledSends(s, userId, ctx?.actor?.displayName || ctx?.actor?.username || userId, { onlyId: params.id ? String(params.id) : null });
    return { ok: true, result: { sentCount: sent.length, sent } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // Scheduler sweep — the wire this flush waited for. Registered on the
  // platform's shared firing layer (emergent/heartbeat-registry, the same
  // registry the productivity reminder sweep uses): frequency 2 on the
  // ~15s governor tick ≈ every 30s, global scope, iterating EVERY user's
  // queue through the one flush above. Before this registration a
  // scheduled send fired only if its author opened the Scheduled panel
  // and pressed "Flush due now". Kill-switch:
  // CONCORD_MESSAGE_SCHEDULE_SWEEP=0.
  try {
    registerHeartbeat("message-scheduled-sweep", {
      frequency: 2,
      scope: "global",
      handler: () => {
        try {
          if (process.env.CONCORD_MESSAGE_SCHEDULE_SWEEP === "0") return { ok: true, skipped: "disabled" };
          const s = getMessageState();
          if (!s || !(s.scheduled instanceof Map)) return { ok: true, skipped: "no_state" };
          let sentCount = 0;
          for (const userId of s.scheduled.keys()) {
            try { sentCount += flushDueScheduledSends(s, userId, userId, { bySweep: true }).length; }
            catch (_e) { /* one user's queue never blocks the sweep */ }
          }
          return { ok: true, sentCount };
        } catch (e) { return { ok: false, reason: String(e?.message || e) }; }
      },
    });
  } catch (_e) { /* registry unavailable — the on-demand flush still works */ }

  // ── AI 2026 features ──────────────────────────────────────────

  registerLensAction("message", "ai-summarize-channel", async (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    if (!channelId) return { ok: false, error: "channelId required" };
    const msgs = chanMsgs(s, userId, channelId);
    if (msgs.length === 0) return { ok: true, result: { summary: "(channel has no messages)", source: 'deterministic', messageCount: 0 } };
    const limit = Math.max(1, Math.min(200, Number(params.limit) || 50));
    const recent = msgs.slice(-limit);
    const participants = Array.from(new Set(recent.map(m => m.senderName)));
    const deterministic = `Last ${recent.length} messages from ${participants.length} participant(s): ${participants.slice(0, 5).join(', ')}${participants.length > 5 ? '…' : ''}. Most recent: "${recent[recent.length - 1].body.slice(0, 200)}".`;
    const brain = ctx?.llm?.chat;
    if (typeof brain !== 'function') return { ok: true, result: { summary: deterministic, source: 'deterministic', messageCount: recent.length } };
    try {
      const transcript = recent.map(m => `${m.senderName}: ${m.body}`).join('\n');
      const r = await brain({
        messages: [
          { role: 'system', content: "Summarize this team chat in 2-4 short sentences. Focus on decisions made, action items, and blockers. Use only facts from the transcript." },
          { role: 'user', content: transcript.slice(0, 8000) },
        ],
        temperature: 0.2, maxTokens: 500,
      });
      const summary = String(r?.content || r?.text || '').trim() || deterministic;
      return { ok: true, result: { summary, source: 'brain', messageCount: recent.length } };
    } catch (e) {
      return { ok: true, result: { summary: deterministic, source: 'deterministic_after_brain_error', error: String(e), messageCount: recent.length } };
    }
  });

  registerLensAction("message", "ai-smart-reply", async (ctx, _a, params = {}) => {
    const lastMessage = String(params.lastMessage || "").trim();
    if (!lastMessage) return { ok: false, error: "lastMessage required" };
    function deterministic() {
      const lower = lastMessage.toLowerCase();
      if (/\?$/.test(lastMessage)) return ["Let me check and get back to you.", "Yes — here's what I found:", "Good question, I'll look into it."];
      if (/thanks|appreciate/.test(lower)) return ["You're welcome!", "Anytime.", "Happy to help."];
      if (/sorry|apolog/.test(lower)) return ["No worries.", "All good — thanks for letting me know.", "Appreciate the heads up."];
      if (/can you|could you|please/.test(lower)) return ["Sure, on it.", "Yes, will do.", "Can do — by when?"];
      return ["Got it.", "Thanks for the update.", "Acknowledged."];
    }
    const brain = ctx?.llm?.chat;
    if (typeof brain !== 'function') return { ok: true, result: { suggestions: deterministic(), source: 'deterministic' } };
    try {
      const r = await brain({
        messages: [
          { role: 'system', content: "Suggest 3 concise reply options (each ≤ 12 words) for the message. Output ONLY JSON: {\"suggestions\":[\"...\",\"...\",\"...\"]}. Vary tone." },
          { role: 'user', content: lastMessage },
        ],
        temperature: 0.4, maxTokens: 400,
      });
      const text = String(r?.content || r?.text || '').trim();
      const parsed = JSON.parse((text.match(/\{[\s\S]*\}/) || ['{}'])[0]);
      const sug = Array.isArray(parsed.suggestions) ? parsed.suggestions.map(String).slice(0, 3) : deterministic();
      return { ok: true, result: { suggestions: sug, source: sug.length === 3 ? 'brain' : 'deterministic_brain_unparseable' } };
    } catch (_e) {
      return { ok: true, result: { suggestions: deterministic(), source: 'deterministic_after_brain_error' } };
    }
  });

  registerLensAction("message", "ai-action-items", async (ctx, _a, params = {}) => {
    const text = String(params.text || "").trim();
    if (text.length < 30) return { ok: false, error: "text too short" };
    // Deterministic extract: sentences containing imperative verbs / "needs to" / "should" / "by [date]" / etc.
    const sentences = text.split(/(?<=[.!?])\s+/);
    const actionish = sentences.filter(s => /\b(need|should|must|todo|to do|will|going to|please|by (Mon|Tues|Wed|Thurs|Fri|Sat|Sun)|by next|deadline|owns?\s+|assign|action item)\b/i.test(s));
    const items = actionish.slice(0, 10).map((s, i) => ({
      id: `ai_${Date.now()}_${i}`,
      text: s.trim(),
      owner: (s.match(/@(\w+)/) || [undefined, ''])[1] || null,
      due: (s.match(/by ([A-Z][a-z]+(?:day)?|\d{4}-\d{2}-\d{2})/) || [undefined, ''])[1] || null,
    }));
    const brain = ctx?.llm?.chat;
    if (typeof brain !== 'function' || items.length >= 3) {
      return { ok: true, result: { actionItems: items, source: 'deterministic', count: items.length } };
    }
    try {
      const r = await brain({
        messages: [
          { role: 'system', content: "Extract action items from this conversation. Output ONLY JSON: {\"items\":[{\"text\":\"...\",\"owner\":\"@name or null\",\"due\":\"YYYY-MM-DD or null\"}]}. Use only facts from the text — never invent owners or deadlines." },
          { role: 'user', content: text.slice(0, 8000) },
        ],
        temperature: 0.2, maxTokens: 800,
      });
      const out = String(r?.content || r?.text || '').trim();
      const parsed = JSON.parse((out.match(/\{[\s\S]*\}/) || ['{}'])[0]);
      const bi = Array.isArray(parsed.items) ? parsed.items.slice(0, 10).map((x, i) => ({ id: `ai_b_${Date.now()}_${i}`, text: String(x.text || ''), owner: x.owner || null, due: x.due || null })) : items;
      return { ok: true, result: { actionItems: bi, source: 'brain', count: bi.length } };
    } catch (_e) {
      return { ok: true, result: { actionItems: items, source: 'deterministic_after_brain_error', count: items.length } };
    }
  });

  // Natural-language inbox search.
  registerLensAction("message", "ai-search-messages", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    // SB-13: searches the caller's own corpus/channels — refuse anon.
    const noAnon = refuseAnonWrite(ctx); if (noAnon) return noAnon;
    const userId = msgActor(ctx);
    const q = String(params.query || "").trim().toLowerCase();
    if (!q) return { ok: false, error: "query required" };
    const allChannels = listB(s.channels, userId);
    const hits = [];
    for (const ch of allChannels) {
      const msgs = chanMsgs(s, userId, ch.id);
      for (const m of msgs) {
        if (m.body.toLowerCase().includes(q) || (m.senderName || '').toLowerCase().includes(q)) {
          hits.push({ channelId: ch.id, channelName: ch.name, ...m });
          if (hits.length >= 50) break;
        }
      }
      if (hits.length >= 50) break;
    }
    hits.sort((a, b) => b.ts.localeCompare(a.ts));
    return { ok: true, result: { query: q, hits, count: hits.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Inbox / dashboard summary ────────────────────────────────

  registerLensAction("message", "inbox-summary", (ctx, _a, _p = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    // SB-13: aggregates the caller's own stores — refuse anon.
    const noAnon = refuseAnonWrite(ctx); if (noAnon) return noAnon;
    const userId = msgActor(ctx);
    const channels = listB(s.channels, userId);
    const reads = mapB(s.readState, userId);
    let totalUnread = 0;
    let channelsWithUnread = 0;
    for (const c of channels) {
      const msgs = chanMsgs(s, userId, c.id);
      const lastRead = reads.get(c.id) || 0;
      const u = msgs.filter(m => new Date(m.ts).getTime() > lastRead && m.senderId !== userId).length;
      if (u > 0) channelsWithUnread++;
      totalUnread += u;
    }
    const mentionCount = listB(s.mentions, ctx?.actor?.handle || userId).length;
    const scheduledCount = listB(s.scheduled, userId).filter(x => !x.sent).length;
    const snoozedCount = listB(s.snoozed, userId).filter(x => new Date(x.until).getTime() > Date.now()).length;
    return {
      ok: true,
      result: {
        channelCount: channels.length,
        totalUnread,
        channelsWithUnread,
        mentionCount,
        scheduledCount,
        snoozedCount,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Pinned messages (Slack-shape, channel-scoped) ──────────────
  registerLensAction("message", "pin-message", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    { const gate_pin_message = memberGate(s, userId, channelId); if (gate_pin_message) return gate_pin_message; }
    const messageId = String(params.messageId || "");
    if (!channelId || !messageId) return { ok: false, error: "channelId + messageId required" };
    const channel = findChannel(s, userId, channelId);
    if (!channel) return { ok: false, error: "channel not found" };
    const msg = chanMsgs(s, userId, channelId).find(m => m.id === messageId);
    if (!msg) return { ok: false, error: "message not found" };
    const pins = chanStore(s, 'pins', userId, channelId);
    if (pins.some(p => p.messageId === messageId)) return { ok: false, error: "already pinned" };
    const pin = { messageId, body: msg.body, senderName: msg.senderName, pinnedBy: userId, pinnedAt: nowIsoMsg() };
    pins.push(pin);
    msg.pinned = true;
    saveMessageState();
    return { ok: true, result: { pin, pinCount: pins.length } };
  });

  registerLensAction("message", "unpin-message", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    { const gate_unpin_message = memberGate(s, userId, channelId); if (gate_unpin_message) return gate_unpin_message; }
    const messageId = String(params.messageId || "");
    const pins = chanStore(s, 'pins', userId, channelId);
    const i = pins.findIndex(p => p.messageId === messageId);
    if (i < 0) return { ok: false, error: "not pinned" };
    pins.splice(i, 1);
    const msg = chanMsgs(s, userId, channelId).find(m => m.id === messageId);
    if (msg) msg.pinned = false;
    saveMessageState();
    return { ok: true, result: { unpinned: messageId, pinCount: pins.length } };
  });

  registerLensAction("message", "pins-list", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    if (!channelId) return { ok: false, error: "channelId required" };
    const pins = chanStore(s, 'pins', userId, channelId);
    return { ok: true, result: { pins, count: pins.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Channel bookmarks ──────────────────────────────────────────
  registerLensAction("message", "bookmark-add", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    { const gate_bookmark_add = memberGate(s, userId, channelId); if (gate_bookmark_add) return gate_bookmark_add; }
    const title = String(params.title || "").trim().slice(0, 120);
    if (!channelId || !title) return { ok: false, error: "channelId + title required" };
    const channel = findChannel(s, userId, channelId);
    if (!channel) return { ok: false, error: "channel not found" };
    const bookmarks = chanStore(s, 'bookmarks', userId, channelId);
    const bm = {
      id: nextMsgId('bm'),
      title,
      url: String(params.url || "").trim().slice(0, 500),
      emoji: String(params.emoji || "🔖").slice(0, 8),
      addedBy: userId,
      addedAt: nowIsoMsg(),
    };
    bookmarks.push(bm);
    saveMessageState();
    return { ok: true, result: { bookmark: bm, count: bookmarks.length } };
  });

  registerLensAction("message", "bookmark-list", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    if (!channelId) return { ok: false, error: "channelId required" };
    const bookmarks = chanStore(s, 'bookmarks', userId, channelId);
    return { ok: true, result: { bookmarks, count: bookmarks.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("message", "bookmark-remove", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    { const gate_bookmark_remove = memberGate(s, userId, channelId); if (gate_bookmark_remove) return gate_bookmark_remove; }
    const id = String(params.id || "");
    const bookmarks = chanStore(s, 'bookmarks', userId, channelId);
    const i = bookmarks.findIndex(b => b.id === id);
    if (i < 0) return { ok: false, error: "bookmark not found" };
    bookmarks.splice(i, 1);
    saveMessageState();
    return { ok: true, result: { removed: id, count: bookmarks.length } };
  });

  // ── Status & presence (Slack-shape) ────────────────────────────
  registerLensAction("message", "status-set", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const presence = ['active', 'away', 'dnd'].includes(params.presence) ? params.presence : 'active';
    const durationMin = Number(params.durationMin) || 0;
    const status = {
      emoji: String(params.emoji || "").slice(0, 8),
      text: String(params.text || "").trim().slice(0, 100),
      presence,
      expiresAt: durationMin > 0 ? new Date(Date.now() + durationMin * 60000).toISOString() : null,
      setAt: nowIsoMsg(),
    };
    s.status.set(userId, status);
    saveMessageState();
    return { ok: true, result: { status } };
  });

  registerLensAction("message", "status-get", (ctx, _a, _params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const blank = { emoji: "", text: "", presence: "active", expiresAt: null };
    const status = s.status.get(userId);
    if (!status) return { ok: true, result: { status: blank } };
    if (status.expiresAt && new Date(status.expiresAt).getTime() <= Date.now()) {
      s.status.delete(userId);
      return { ok: true, result: { status: blank, expired: true } };
    }
    return { ok: true, result: { status } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("message", "status-clear", (ctx, _a, _params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    s.status.delete(msgActor(ctx));
    saveMessageState();
    return { ok: true, result: { cleared: true } };
  });

  // ═══════════════════════════════════════════════════════════════
  //  2026 Slack-parity backlog — huddles, file sharing, typing /
  //  live delivery, slash-command + bot integrations, notification
  //  preferences, and a workspace member directory.
  // ═══════════════════════════════════════════════════════════════

  // ── Huddles — live audio/video sessions in a channel ───────────

  // One huddle list for everyone in the conversation (it used to be one per person, so nobody else ever saw it).
  function huddleStore(s) {
    if (!(s.sharedHuddles instanceof Map)) s.sharedHuddles = new Map();
    return s.sharedHuddles;
  }
  // The call signalling asks this before it lets a socket into a huddle room: members of a live huddle's channel only.
  globalThis.__concordHuddleAuthorize = (roomId, userId) => {
    try {
      const s = getMessageState(); if (!s || !userId) return false;
      const id = String(roomId || "").replace(/^huddle:/, "");
      const h = huddleStore(s).get(id);
      if (!h || h.status !== "live") return false;
      const ch = s.channelIndex.get(h.channelId);
      return !!ch && isChannelMember(ch, userId);
    } catch (_e) { return false; }
  };

  registerLensAction("message", "huddle-start", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    { const gate_huddle_start = memberGate(s, userId, channelId); if (gate_huddle_start) return gate_huddle_start; }
    if (!channelId) return { ok: false, error: "channelId required" };
    const channel = findChannel(s, userId, channelId);
    if (!channel) return { ok: false, error: "channel not found" };
    const map = huddleStore(s);
    const liveOnChannel = Array.from(map.values()).find(h => h.channelId === channelId && h.status === "live");
    if (liveOnChannel) return { ok: false, error: "huddle already live on this channel" };
    const mode = ["audio", "video"].includes(params.mode) ? params.mode : "audio";
    const handle = String(ctx?.actor?.handle || ctx?.actor?.displayName || userId);
    const huddle = {
      id: nextMsgId("hud"),
      channelId,
      channelName: channel.name,
      mode,
      status: "live",
      topic: String(params.topic || "").slice(0, 120),
      host: handle,
      hostId: userId,
      participants: [{ userId, handle, joinedAt: nowIsoMsg(), muted: false, video: mode === "video" }],
      startedAt: nowIsoMsg(),
      endedAt: null,
    };
    map.set(huddle.id, huddle);
    saveMessageState();
    for (const m of otherMembers(s, channelId, userId)) emitToUserRoom(m, "message:huddle-started", { huddleId: huddle.id, channelId, mode, host: handle });
    return { ok: true, result: { huddle } };
  });

  registerLensAction("message", "huddle-join", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const huddleId = String(params.huddleId || "");
    if (!huddleId) return { ok: false, error: "huddleId required" };
    const huddle = huddleStore(s).get(huddleId);
    if (!huddle) return { ok: false, error: "huddle not found" };
    { const gate = memberGate(s, userId, huddle.channelId); if (gate) return gate; }
    if (huddle.status !== "live") return { ok: false, error: "huddle has ended" };
    const handle = String(ctx?.actor?.handle || ctx?.actor?.displayName || userId);
    if (huddle.participants.some(p => p.userId === userId)) return { ok: false, error: "already in huddle" };
    huddle.participants.push({ userId, handle, joinedAt: nowIsoMsg(), muted: false, video: false });
    saveMessageState();
    { for (const m of otherMembers(s, huddle.channelId, userId)) emitToUserRoom(m, "message:huddle-joined", { huddleId, handle }); }
    return { ok: true, result: { huddle } };
  });

  registerLensAction("message", "huddle-leave", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const huddleId = String(params.huddleId || "");
    const huddle = huddleStore(s).get(huddleId);
    if (!huddle) return { ok: false, error: "huddle not found" };
    { const gate = memberGate(s, userId, huddle.channelId); if (gate) return gate; }
    const handle = String(ctx?.actor?.handle || ctx?.actor?.displayName || userId);
    const i = huddle.participants.findIndex(p => p.userId === userId);
    if (i < 0) return { ok: false, error: "not in huddle" };
    huddle.participants.splice(i, 1);
    if (huddle.participants.length === 0 && huddle.status === "live") {
      huddle.status = "ended";
      huddle.endedAt = nowIsoMsg();
    }
    saveMessageState();
    { for (const m of otherMembers(s, huddle.channelId, userId)) emitToUserRoom(m, "message:huddle-left", { huddleId, handle }); }
    return { ok: true, result: { huddle } };
  });

  registerLensAction("message", "huddle-end", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const huddle = huddleStore(s).get(String(params.huddleId || ""));
    if (!huddle) return { ok: false, error: "huddle not found" };
    { const gate = memberGate(s, userId, huddle.channelId); if (gate) return gate; }
    if (huddle.hostId && huddle.hostId !== userId) return { ok: false, error: "only the host can end it" };
    if (huddle.status === "ended") return { ok: false, error: "already ended" };
    huddle.status = "ended";
    huddle.endedAt = nowIsoMsg();
    huddle.durationMs = new Date(huddle.endedAt).getTime() - new Date(huddle.startedAt).getTime();
    saveMessageState();
    { for (const m of otherMembers(s, huddle.channelId, userId)) emitToUserRoom(m, "message:huddle-ended", { huddleId: huddle.id, channelId: huddle.channelId }); }
    return { ok: true, result: { huddle } };
  });

  registerLensAction("message", "huddle-list", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = params.channelId ? String(params.channelId) : null;
    let huddles = Array.from(huddleStore(s).values()).filter((h) => { const ch = s.channelIndex.get(h.channelId); return !!ch && isChannelMember(ch, userId); });
    if (channelId) huddles = huddles.filter(h => h.channelId === channelId);
    if (params.liveOnly) huddles = huddles.filter(h => h.status === "live");
    huddles.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    return { ok: true, result: { huddles, liveCount: huddles.filter(h => h.status === "live").length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── File sharing & attachments ────────────────────────────────

  registerLensAction("message", "file-upload", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    { const gate_file_upload = memberGate(s, userId, channelId); if (gate_file_upload) return gate_file_upload; }
    if (!channelId) return { ok: false, error: "channelId required" };
    const channel = findChannel(s, userId, channelId);
    if (!channel) return { ok: false, error: "channel not found" };
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "file name required" };
    const sizeBytes = Number(params.sizeBytes);
    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return { ok: false, error: "sizeBytes > 0 required" };
    if (sizeBytes > 1024 * 1024 * 1024) return { ok: false, error: "file exceeds 1 GB limit" };
    const ext = (name.split(".").pop() || "").toLowerCase();
    const IMG = ["png", "jpg", "jpeg", "gif", "webp", "svg"];
    const VID = ["mp4", "webm", "mov"];
    const AUD = ["mp3", "wav", "ogg", "m4a"];
    const mime = String(params.mimeType || "").toLowerCase();
    const fileKind = mime.startsWith("audio/") ? "audio" : IMG.includes(ext) ? "image" : VID.includes(ext) ? "video" : AUD.includes(ext) ? "audio"
      : ["pdf", "doc", "docx", "txt", "md", "csv", "xlsx"].includes(ext) ? "document" : "file";
    const entry = {
      id: nextMsgId("file"),
      channelId,
      name,
      ext,
      fileKind,
      sizeBytes,
      mimeType: String(params.mimeType || "").slice(0, 120),
      dataUrl: String(params.dataUrl || "").slice(0, 6_000_000) || null,
      url: String(params.url || "").trim().slice(0, 2000) || null,
      messageId: String(params.messageId || "") || null,
      uploadedBy: String(ctx?.actor?.handle || ctx?.actor?.displayName || userId),
      uploadedAt: nowIsoMsg(),
    };
    if (!entry.dataUrl && !entry.url) return { ok: false, error: "dataUrl or url required" };
    chanStore(s, 'files', userId, channelId).push(entry);
    saveMessageState();
    emitToUserRoom(userId, "message:file-uploaded", { channelId, fileId: entry.id, name });
    return { ok: true, result: { file: entry } };
  });

  registerLensAction("message", "file-list", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = params.channelId ? String(params.channelId) : null;
    const kindFilter = params.fileKind ? String(params.fileKind) : null;
    let files = [];
    if (channelId) files = chanStore(s, 'files', userId, channelId).slice();
    else for (const ch of listB(s.channels, userId)) files.push(...chanStore(s, 'files', userId, ch.id));
    if (kindFilter) files = files.filter(f => f.fileKind === kindFilter);
    files.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
    const totalBytes = files.reduce((sum, f) => sum + (f.sizeBytes || 0), 0);
    return { ok: true, result: { files, count: files.length, totalBytes } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // One file with its content, for a preview or a download. Members only.
  registerLensAction("message", "file-get", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    const gate = memberGate(s, userId, channelId); if (gate) return gate;
    const f = chanStore(s, 'files', userId, channelId).find((x) => x.id === String(params.id || ""));
    if (!f) return { ok: false, error: "file not found" };
    return { ok: true, result: { file: f } };
  });

  registerLensAction("message", "file-delete", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    { const gate_file_delete = memberGate(s, userId, channelId); if (gate_file_delete) return gate_file_delete; }
    const id = String(params.id || "");
    if (!channelId || !id) return { ok: false, error: "channelId + id required" };
    const arr = chanStore(s, 'files', userId, channelId);
    const i = arr.findIndex(f => f.id === id);
    if (i < 0) return { ok: false, error: "file not found" };
    arr.splice(i, 1);
    saveMessageState();
    return { ok: true, result: { deleted: id } };
  });

  // ── Realtime typing indicators + live delivery cursor ─────────

  // Typing is per conversation, not per typer. Everyone in the conversation
  // except the typer is told; the typer is never told about their own typing
  // (FIX-messages blocker 1). `typingByChannel`: channelId -> Map<userId, {handle, expiresAt}>.
  // Who is typing lasts seconds, so it lives in memory here rather than in
  // the saved message state: a restart losing it is correct, and starting or
  // stopping typing never needs a save.
  const typingByChannel = new Map();
  function typingBucket(_s, channelId) {
    if (!typingByChannel.has(channelId)) typingByChannel.set(channelId, new Map());
    const bucket = typingByChannel.get(channelId);
    const now = Date.now();
    for (const [uid, t] of bucket) if (!t || t.expiresAt <= now) bucket.delete(uid);
    return bucket;
  }
  // Everyone who should hear about activity in this conversation, minus the actor.
  function otherMembers(s, channelId, userId) {
    const ch = s.channelIndex.get(channelId);
    if (!ch) return [];
    return (Array.isArray(ch.participants) ? ch.participants : []).map(String).filter((m) => m !== String(userId));
  }
  function typingAllowed(s, channelId, userId) {
    const ch = s.channelIndex.get(channelId);
    if (!ch) return true; // a private legacy channel: nobody else to tell
    return isChannelMember(ch, userId);
  }

  registerLensAction("message", "typing-start", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const refused = refuseAnonWrite(ctx); if (refused) return refused;
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    if (!channelId) return { ok: false, error: "channelId required" };
    if (!typingAllowed(s, channelId, userId)) return { ok: false, error: "not a member of this conversation" };
    const handle = String(params.handle || ctx?.actor?.handle || ctx?.actor?.displayName || userId);
    const ttlMs = 6000;
    typingBucket(s, channelId).set(userId, { handle, expiresAt: Date.now() + ttlMs });
    for (const member of otherMembers(s, channelId, userId)) {
      emitToUserRoom(member, "message:typing", { channelId, handle, fromUserId: userId, typing: true });
    }
    return { ok: true, result: { channelId, handle, expiresInMs: ttlMs } };
  });

  registerLensAction("message", "typing-stop", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const refused = refuseAnonWrite(ctx); if (refused) return refused;
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    if (!channelId) return { ok: false, error: "channelId required" };
    const handle = String(params.handle || ctx?.actor?.handle || ctx?.actor?.displayName || userId);
    typingBucket(s, channelId).delete(userId);
    for (const member of otherMembers(s, channelId, userId)) {
      emitToUserRoom(member, "message:typing", { channelId, handle, fromUserId: userId, typing: false });
    }
    return { ok: true, result: { channelId, handle } };
  });

  // Poll-based live state: who is typing + how many new messages
  // have arrived in a channel since the caller's last-seen timestamp.
  registerLensAction("message", "channel-live-state", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    if (!channelId) return { ok: false, error: "channelId required" };
    const now = Date.now();
    const bucket = typingBucket(s, channelId);
    // GC stale typing entries; the caller never sees their own typing.
    for (const [uid, t] of bucket) if (t.expiresAt <= now) bucket.delete(uid);
    const typing = [...bucket].filter(([uid]) => uid !== userId).map(([, t]) => t.handle);
    const sinceMs = params.sinceTs ? new Date(String(params.sinceTs)).getTime() : 0;
    const msgs = chanMsgs(s, userId, channelId);
    const newMessages = sinceMs
      ? msgs.filter(m => new Date(m.ts).getTime() > sinceMs)
      : [];
    const latest = msgs[msgs.length - 1] || null;
    return {
      ok: true,
      result: {
        channelId,
        typing,
        newMessageCount: newMessages.length,
        newMessages: newMessages.slice(-50),
        latestTs: latest?.ts || null,
        serverTs: nowIsoMsg(),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Slash commands + bot / app integrations ───────────────────

  const BUILTIN_COMMANDS = [
    { name: "/remind", description: "Set a reminder for yourself", builtin: true },
    { name: "/shrug", description: "Append ¯\\_(ツ)_/¯", builtin: true },
    { name: "/here", description: "Notify active channel members", builtin: true },
    { name: "/topic", description: "Set the channel topic", builtin: true },
    { name: "/poll", description: "Start a quick poll", builtin: true },
  ];

  registerLensAction("message", "command-list", (ctx, _a, _p = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const custom = listB(s.commands, msgActor(ctx));
    return { ok: true, result: { commands: [...BUILTIN_COMMANDS, ...custom], builtinCount: BUILTIN_COMMANDS.length, customCount: custom.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("message", "command-register", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    let name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "command name required" };
    if (!name.startsWith("/")) name = "/" + name;
    name = name.toLowerCase().replace(/\s+/g, "-");
    const description = String(params.description || "").trim().slice(0, 200);
    if (!description) return { ok: false, error: "description required" };
    if (BUILTIN_COMMANDS.some(c => c.name === name)) return { ok: false, error: "name collides with a builtin command" };
    const list = listB(s.commands, userId);
    if (list.some(c => c.name === name)) return { ok: false, error: "command already registered" };
    const cmd = {
      id: nextMsgId("cmd"),
      name,
      description,
      appName: String(params.appName || "Custom").slice(0, 60),
      responseTemplate: String(params.responseTemplate || "").slice(0, 1000),
      builtin: false,
      createdAt: nowIsoMsg(),
    };
    list.push(cmd);
    saveMessageState();
    return { ok: true, result: { command: cmd } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("message", "command-remove", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = listB(s.commands, msgActor(ctx));
    const i = list.findIndex(c => c.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "command not found" };
    list.splice(i, 1);
    saveMessageState();
    return { ok: true, result: { removed: true } };
  });

  // Run a slash command against a channel — posts an app/bot message.
  registerLensAction("message", "command-run", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    const raw = String(params.text || "").trim();
    if (!channelId || !raw) return { ok: false, error: "channelId + text required" };
    const channel = findChannel(s, userId, channelId);
    if (!channel) return { ok: false, error: "channel not found" };
    const cmdName = (raw.split(/\s+/)[0] || "").toLowerCase();
    const argStr = raw.slice(cmdName.length).trim();
    const builtin = BUILTIN_COMMANDS.find(c => c.name === cmdName);
    const custom = listB(s.commands, userId).find(c => c.name === cmdName);
    if (!builtin && !custom) return { ok: false, error: `unknown command ${cmdName}` };
    let appName = "Concord Bot";
    let body = "";
    let ephemeral = true;
    if (builtin) {
      switch (cmdName) {
        case "/shrug": body = `${argStr} ¯\\_(ツ)_/¯`.trim(); ephemeral = false; break;
        case "/topic":
          if (!argStr) return { ok: false, error: "/topic requires text" };
          channel.topic = argStr.slice(0, 200);
          body = `Channel topic set to: ${channel.topic}`;
          break;
        case "/here": body = `<!here> ${argStr}`.trim(); ephemeral = false; break;
        case "/remind": body = argStr ? `Reminder set: ${argStr}` : "Usage: /remind <text> in <time>"; break;
        case "/poll": body = argStr ? `Poll started: ${argStr}` : "Usage: /poll <question>"; ephemeral = false; break;
        default: body = `Ran ${cmdName}`;
      }
    } else {
      appName = custom.appName;
      body = custom.responseTemplate
        ? custom.responseTemplate.replace(/\{args\}/g, argStr)
        : `${custom.name} executed${argStr ? `: ${argStr}` : ""}`;
    }
    const appMsg = {
      id: nextMsgId("appmsg"),
      channelId,
      command: cmdName,
      appName,
      body,
      ephemeral,
      ranBy: String(ctx?.actor?.handle || ctx?.actor?.displayName || userId),
      ts: nowIsoMsg(),
    };
    listB(mapB(s.appMessages, userId), channelId).push(appMsg);
    saveMessageState();
    emitToUserRoom(userId, "message:app-message", { channelId, command: cmdName });
    return { ok: true, result: { appMessage: appMsg } };
  });

  registerLensAction("message", "app-messages-list", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    if (!channelId) return { ok: false, error: "channelId required" };
    const list = listB(mapB(s.appMessages, userId), channelId);
    return { ok: true, result: { appMessages: list.slice(-100), count: list.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Notification preferences ──────────────────────────────────

  function defaultNotifPrefs() {
    return {
      dndEnabled: false,
      dndStart: "22:00",
      dndEnd: "08:00",
      keywords: [],
      globalLevel: "all", // all | mentions | nothing
      perChannel: {},     // channelId -> 'all' | 'mentions' | 'muted'
    };
  }

  registerLensAction("message", "notif-prefs-get", (ctx, _a, _p = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const prefs = s.notifPrefs.get(userId) || defaultNotifPrefs();
    // Is DND currently active? (handles overnight windows that wrap midnight)
    let dndActive = false;
    if (prefs.dndEnabled) {
      const now = new Date();
      const cur = now.getHours() * 60 + now.getMinutes();
      const [sh, sm] = prefs.dndStart.split(":").map(Number);
      const [eh, em] = prefs.dndEnd.split(":").map(Number);
      const start = sh * 60 + sm, end = eh * 60 + em;
      dndActive = start <= end ? (cur >= start && cur < end) : (cur >= start || cur < end);
    }
    return { ok: true, result: { prefs, dndActive } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("message", "notif-prefs-set", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const prefs = s.notifPrefs.get(userId) || defaultNotifPrefs();
    if (params.dndEnabled !== undefined) prefs.dndEnabled = Boolean(params.dndEnabled);
    const timeRe = /^([01]\d|2[0-3]):([0-5]\d)$/;
    if (params.dndStart !== undefined) {
      if (!timeRe.test(String(params.dndStart))) return { ok: false, error: "dndStart must be HH:MM" };
      prefs.dndStart = String(params.dndStart);
    }
    if (params.dndEnd !== undefined) {
      if (!timeRe.test(String(params.dndEnd))) return { ok: false, error: "dndEnd must be HH:MM" };
      prefs.dndEnd = String(params.dndEnd);
    }
    if (params.globalLevel !== undefined) {
      if (!["all", "mentions", "nothing"].includes(params.globalLevel)) return { ok: false, error: "invalid globalLevel" };
      prefs.globalLevel = params.globalLevel;
    }
    if (Array.isArray(params.keywords)) {
      prefs.keywords = Array.from(new Set(params.keywords.map(k => String(k).trim().toLowerCase()).filter(Boolean))).slice(0, 30);
    }
    s.notifPrefs.set(userId, prefs);
    saveMessageState();
    return { ok: true, result: { prefs } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("message", "notif-channel-set", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    const level = params.level;
    if (!channelId) return { ok: false, error: "channelId required" };
    if (!["all", "mentions", "muted"].includes(level)) return { ok: false, error: "level must be all|mentions|muted" };
    const channel = findChannel(s, userId, channelId);
    if (!channel) return { ok: false, error: "channel not found" };
    const prefs = s.notifPrefs.get(userId) || defaultNotifPrefs();
    prefs.perChannel[channelId] = level;
    s.notifPrefs.set(userId, prefs);
    saveMessageState();
    return { ok: true, result: { channelId, level, perChannel: prefs.perChannel } };
  });

  // Evaluate whether a given message text would notify the user.
  registerLensAction("message", "notif-check", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const channelId = String(params.channelId || "");
    const text = String(params.text || "");
    const isMention = Boolean(params.isMention);
    if (!channelId) return { ok: false, error: "channelId required" };
    const prefs = s.notifPrefs.get(userId) || defaultNotifPrefs();
    const lower = text.toLowerCase();
    const matchedKeywords = prefs.keywords.filter(k => lower.includes(k));
    const channelLevel = prefs.perChannel[channelId] || prefs.globalLevel;
    let willNotify = false;
    let reason = "muted";
    if (channelLevel === "muted" || channelLevel === "nothing") {
      willNotify = matchedKeywords.length > 0 || isMention;
      reason = willNotify ? (isMention ? "mention" : "keyword") : "muted";
    } else if (channelLevel === "mentions") {
      willNotify = isMention || matchedKeywords.length > 0;
      reason = willNotify ? (isMention ? "mention" : "keyword") : "mentions_only";
    } else {
      willNotify = true;
      reason = "all";
    }
    return { ok: true, result: { willNotify, reason, matchedKeywords, channelLevel } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Workspace member directory + profiles ─────────────────────

  registerLensAction("message", "profile-set", (ctx, _a, params = {}) => {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const memberId = String(params.memberId || ctx?.actor?.handle || ctx?.actor?.displayName || userId).trim();
    if (!memberId) return { ok: false, error: "memberId required" };
    const map = mapB(s.profiles, userId);
    const existing = map.get(memberId) || { memberId, createdAt: nowIsoMsg() };
    const profile = {
      ...existing,
      displayName: params.displayName !== undefined ? String(params.displayName).trim().slice(0, 80) : (existing.displayName || memberId),
      title: params.title !== undefined ? String(params.title).trim().slice(0, 120) : (existing.title || ""),
      timezone: params.timezone !== undefined ? String(params.timezone).trim().slice(0, 60) : (existing.timezone || ""),
      pronouns: params.pronouns !== undefined ? String(params.pronouns).trim().slice(0, 40) : (existing.pronouns || ""),
      bio: params.bio !== undefined ? String(params.bio).trim().slice(0, 500) : (existing.bio || ""),
      email: params.email !== undefined ? String(params.email).trim().slice(0, 160) : (existing.email || ""),
      avatarEmoji: params.avatarEmoji !== undefined ? String(params.avatarEmoji).slice(0, 8) : (existing.avatarEmoji || "👤"),
      updatedAt: nowIsoMsg(),
    };
    map.set(memberId, profile);
    saveMessageState();
    return { ok: true, result: { profile } };
  });

  registerLensAction("message", "profile-get", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const memberId = String(params.memberId || "").trim();
    if (!memberId) return { ok: false, error: "memberId required" };
    const profile = mapB(s.profiles, userId).get(memberId);
    if (!profile) return { ok: true, result: { profile: null, found: false } };
    return { ok: true, result: { profile, found: true } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("message", "directory-list", (ctx, _a, params = {}) => {
  try {
    const s = getMessageState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = msgActor(ctx);
    const q = String(params.query || "").trim().toLowerCase();
    let members = Array.from(mapB(s.profiles, userId).values());
    if (q) {
      members = members.filter(m =>
        (m.displayName || "").toLowerCase().includes(q) ||
        (m.title || "").toLowerCase().includes(q) ||
        (m.memberId || "").toLowerCase().includes(q));
    }
    members.sort((a, b) => (a.displayName || a.memberId).localeCompare(b.displayName || b.memberId));
    return { ok: true, result: { members, count: members.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
}
