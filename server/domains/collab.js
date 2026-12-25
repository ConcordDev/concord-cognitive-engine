// server/domains/collab.js
// Domain actions for collaboration: participant scoring, session analytics,
// contribution tracking, consensus detection, workload balancing.
//
// Plus a real-time multiplayer collaboration substrate: shared documents with
// a conflict-free operation log (CRDT-style), live multiplayer cursors +
// presence, version-history snapshot/restore, @-mention comments with
// notifications, per-element threaded discussion pins, follow-mode, and
// per-invitee permission tiers (view / comment / edit). All state persists in
// globalThis._concordSTATE so it survives across macro calls and (via the
// debounced save hook) across restarts.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { publicActor, presentOwnedId } from "../lib/public-actor.js";

import { saveAfterWrites } from "../lib/lens-save-on-write.js";
import {
  collabRoomLevel,
  collabAclAvailable,
  collabRoomGrantEverExisted,
  grantCollabRoom,
  revokeCollabRoom,
  installCollabAclWiring,
} from "../lib/collab-acl.js";
import { DOC_TIER_RANK, collabDocTier, docOpenTier, dropSocketsWithoutAccess, setCollabRoomTierResolver } from "../lib/doc-access.js";

export default function registerCollabActions(registerLensAction) {
  registerLensAction = saveAfterWrites(guardAnonWrites(registerLensAction)); // anonymous callers can read, not write (lib/lens-authz.js)
  // ─────────────────────────────────────────────────────────────────
  //  Shared collaboration state
  // ─────────────────────────────────────────────────────────────────
  function getCollabState() {
    const STATE = globalThis._concordSTATE || (globalThis._concordSTATE = {});
    if (!STATE.collabLens) STATE.collabLens = {};
    const s = STATE.collabLens;
    // documents:     docId -> { id, title, ownerId, ops[], snapshots[], permissions{}, createdAt }
    // presence:      docId -> Map(userId -> { userId, name, cursor, selection, color, following, viewport, updatedAt })
    // comments:      docId -> [ { id, threadId, parentId, authorId, authorName, text, mentions[], elementId, resolved, createdAt } ]
    // notifications: userId -> [ { id, kind, docId, commentId, fromId, fromName, text, read, createdAt } ]
    // sessionRosters: sessionId -> Map(userId -> { userId, name, joinedAt })
    // Live join/leave tracking for the Discord/Teams-style multi-participant
    // session rooms (a DIFFERENT substrate from `documents`/`presence` above,
    // which back the CRDT doc-editing surface). Sessions themselves are
    // generic cross-user lens artifacts (domain='collab', type='session',
    // STATE.lensArtifacts) created by the frontend's Create Session flow;
    // this map is the genuinely-live "who is actually connected right now"
    // roster the static creation-time `participants` array can't provide.
    // Kept in-memory only (not folded into a DB migration): unlike a
    // persistent catalog, "who is currently connected" is inherently
    // session-scoped and ephemeral — if the process restarts, every real
    // socket connection drops too, so a surviving roster row would already
    // be a lie the instant the process comes back. Same pattern as the
    // `presence` map above (doc cursor presence is also intentionally
    // memory-only for the same reason).
    // invites:       inviteId -> { id, sessionId, sessionName, projectType, genre,
    //                               fromId, fromName, toId, toName, message,
    //                               status:'pending'|'accepted'|'declined', sentAt, respondedAt }
    // Targeted (1:1) session invitations — see the "Targeted session
    // invitations" section below for why this is a SEPARATE store from both
    // `sessionRosters` (live join tracking) and the generic cross-user
    // STATE.lensArtifacts catalog (documents/session/chat/etc.).
    for (const k of ["documents", "presence", "comments", "notifications", "sessionRosters", "invites", "roomMembers"]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    // roomMembers: roomId -> Map(userId -> { id, roomId, userId, tier,
    //   status:'pending'|'accepted'|'declined', invitedBy, createdAt,
    //   respondedAt }) — FIX-collab-001 C2. The membership row IS the room
    //   invite (the sessionInvite state machine, keyed to a room): pending
    //   until the invitee responds; a declined invite grants nothing. The
    //   collab_room_members SQL table is the restart read-back, exactly as
    //   collab_rooms is for the rooms themselves.
    // rooms: userId -> Array<{ id, title, note, createdAt }>
    // The opened room is not on the shared snapshot key list. The sqlite
    // row is the restart read-back. Live rosters stay memory-only.
    if (!(s.rooms instanceof Map)) s.rooms = new Map();
    return s;
  }
  function saveCollabState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const cbUid = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const presentDocOwner = (ctx, uid, ownerId) => {
    const card = publicActor(ctx, uid, ownerId, "Owner");
    return {
      ...(card.isMine ? { ownerId } : {}),
      isOwner: card.isMine,
      ownerDisplayName: card.displayName,
    };
  };
  const cbName = (ctx) => ctx?.actor?.name || ctx?.actor?.displayName || ctx?.userName || cbUid(ctx);
  const cbNow = () => Date.now();
  const cbId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const cbClean = (v, max = 8000) => String(v == null ? "" : v).trim().slice(0, max);
  // CO-F1: op text is document content, not a label — whitespace is
  // data in a text op. cbClean trims, which silently deleted every
  // space typed as its own keystroke (a " " insert stored as "") and
  // the edge spaces of any multi-char insert. Op text is capped in
  // length only, never trimmed.
  const cbOpText = (v, max = 20_000) => String(v == null ? "" : v).slice(0, max);
  // Deterministic presence color from a user id.
  const PRESENCE_COLORS = ["#3b82f6", "#22c55e", "#f59e0b", "#a855f7", "#06b6d4", "#ec4899", "#ef4444", "#14b8a6"];
  function colorFor(userId) {
    let h = 0;
    for (let i = 0; i < userId.length; i++) h = (h * 31 + userId.charCodeAt(i)) >>> 0;
    return PRESENCE_COLORS[h % PRESENCE_COLORS.length];
  }
  // Emit a realtime event to a document room (degrades to poll when unavailable).
  function emitToDoc(docId, name, payload) {
    const REALTIME = globalThis._concordREALTIME;
    try {
      REALTIME?.io?.to(`collab:doc:${docId}`).emit(name, { docId, ...payload, ts: cbNow() });
    } catch (_e) { /* best effort — clients fall back to poll */ }
  }
  function emitToUser(userId, name, payload) {
    const REALTIME = globalThis._concordREALTIME;
    try {
      REALTIME?.io?.to(`user:${userId}`).emit(name, { userId, ...payload, ts: cbNow() });
    } catch (_e) { /* best effort */ }
  }
  // Emit to a session room (`collab:${sessionId}`) — the exact room name the
  // frontend's screen-share WebRTC signaling already joins via `room:join`
  // (concord-frontend/app/lenses/collab/page.tsx `shareRoom`), so a session
  // roster event reaches every already-connected participant with no new
  // room-join plumbing required.
  function emitToSession(sessionId, name, payload) {
    const REALTIME = globalThis._concordREALTIME;
    try {
      REALTIME?.io?.to(`collab:${sessionId}`).emit(name, { sessionId, ...payload, ts: cbNow() });
    } catch (_e) { /* best effort — clients fall back to a poll/refresh */ }
  }
  // Look up the real session artifact from the generic cross-user
  // lens-artifact store (STATE.lensArtifacts) so join/leave/roster can't be
  // pointed at an id that was never actually created as a collab session.
  function getSessionArtifact(sessionId) {
    try {
      const GSTATE = globalThis._concordSTATE;
      const art = GSTATE?.lensArtifacts?.get(sessionId);
      if (art && art.domain === "collab" && art.type === "session") return art;
    } catch (_e) { /* ignore */ }
    return null;
  }
  // Permission tiers: view < comment < edit. The owner always has edit; an
  // account that isn't listed gets what the owner opened the document to,
  // which is nobody until the owner says otherwise (lib/doc-access.js).
  const TIER_RANK = DOC_TIER_RANK;
  function tierFor(doc, userId) { return collabDocTier(doc, userId); }
  function canView(doc, userId) { return tierFor(doc, userId) !== null; }
  function canEdit(doc, userId) { return TIER_RANK[tierFor(doc, userId)] >= TIER_RANK.edit; }
  function canComment(doc, userId) { return TIER_RANK[tierFor(doc, userId)] >= TIER_RANK.comment; }
  // The document this caller asked for, or null. A document the caller may
  // not open is answered exactly like one that doesn't exist.
  function visibleDoc(s, ctx, rawId) {
    const doc = s.documents.get(cbClean(rawId, 80));
    return doc && canView(doc, cbUid(ctx)) ? doc : null;
  }
  // An account by id or username. With no account table to ask (a partial
  // boot), the given id is used as it is.
  function findAccountId(ctx, wanted) {
    const db = ctx?.db || globalThis._concordSTATE?.db || globalThis._concordDB || null;
    if (typeof db?.prepare !== "function") return wanted;
    try {
      return db.prepare("SELECT id FROM users WHERE id = ? OR username = ? COLLATE NOCASE ORDER BY id = ? DESC LIMIT 1").get(wanted, wanted, wanted)?.id || null;
    } catch { return wanted; }
  }
  // Materialize the document text from its conflict-free op log. Each op is
  // { id, type:'insert'|'delete', pos, text|len, authorId, lamport, ts }. The log
  // is kept sorted by (lamport, authorId) so concurrent edits converge to the
  // same final text regardless of arrival order — a CRDT-style total order.
  function materialize(doc) {
    const sorted = [...doc.ops].sort((a, b) =>
      a.lamport !== b.lamport ? a.lamport - b.lamport : String(a.authorId).localeCompare(String(b.authorId)));
    let text = doc.baseText || "";
    for (const op of sorted) {
      if (op.type === "insert") {
        const pos = Math.max(0, Math.min(op.pos | 0, text.length));
        text = text.slice(0, pos) + (op.text || "") + text.slice(pos);
      } else if (op.type === "delete") {
        const pos = Math.max(0, Math.min(op.pos | 0, text.length));
        const len = Math.max(0, Math.min(op.len | 0, text.length - pos));
        text = text.slice(0, pos) + text.slice(pos + len);
      }
    }
    return text;
  }
  // Fail-CLOSED numeric coercion. parseFloat/parseInt silently leak Infinity
  // (parseFloat("Infinity") === Infinity) and accept "12abc" as 12, which then
  // poisons every downstream division/ratio with Infinity/NaN. This helper
  // returns `fallback` for anything that isn't a finite number, so a poisoned
  // input degrades to the default instead of corrupting the computed result.
  function finiteNum(v, fallback = 0) {
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  // Prune stale presence rows (no heartbeat in 45s).
  function prunePresence(map) {
    const cutoff = cbNow() - 45_000;
    for (const [uid, p] of map.entries()) {
      if ((p.updatedAt || 0) < cutoff) map.delete(uid);
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  //  Original facilitation macros (pure compute)
  // ═══════════════════════════════════════════════════════════════════
  registerLensAction("collab", "sessionAnalytics", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    const participants = data.participants || [];
    const messages = data.messages || [];
    const duration = Math.max(0, finiteNum(data.durationMinutes, 0));
    const participantStats = participants.map(p => {
      const pName = p.name || p;
      const pMessages = messages.filter(m => m.author === pName || m.sender === pName);
      const wordCount = pMessages.reduce((s, m) => s + ((m.content || m.text || "").split(/\s+/).length), 0);
      return { name: pName, messages: pMessages.length, wordCount, avgWordsPerMessage: pMessages.length > 0 ? Math.round(wordCount / pMessages.length) : 0, sharePercent: messages.length > 0 ? Math.round((pMessages.length / messages.length) * 100) : 0 };
    });
    const giniCoeff = (() => {
      const shares = participantStats.map(p => p.messages).sort((a, b) => a - b);
      const n = shares.length; if (n < 2) return 0;
      const mean = shares.reduce((s, v) => s + v, 0) / n;
      if (mean === 0) return 0;
      let sum = 0; for (let i = 0; i < n; i++) sum += (2 * (i + 1) - n - 1) * shares[i];
      return Math.round((sum / (n * n * mean)) * 100) / 100;
    })();
    return { ok: true, result: { totalMessages: messages.length, totalParticipants: participants.length, durationMinutes: duration, messagesPerMinute: duration > 0 ? Math.round((messages.length / duration) * 10) / 10 : 0, participantStats, participationBalance: giniCoeff, balanceRating: giniCoeff < 0.2 ? "well-balanced" : giniCoeff < 0.4 ? "slightly-uneven" : "dominated-by-few" } };
  });

  registerLensAction("collab", "contributionScore", (ctx, artifact, _params) => {
    const contributions = artifact.data?.contributions || [];
    if (contributions.length === 0) return { ok: true, result: { message: "Track contributions to calculate scores." } };
    const weights = { code: 3, design: 2.5, document: 2, review: 1.5, discussion: 1, admin: 0.5 };
    const scored = contributions.map(c => {
      const type = (c.type || "discussion").toLowerCase();
      // Fail-CLOSED: a non-finite / poisoned quality falls to the 0.7 default
      // (preserving the original `|| 0.7` semantics), then clamps to [0,1].
      const quality = Math.max(0, Math.min(1, finiteNum(c.quality, 0.7) || 0.7));
      const weight = weights[type] || 1;
      const count = Math.max(1, Math.round(finiteNum(c.count, 1)) || 1);
      return { contributor: c.name || c.author, type, quality: Math.round(quality * 100), score: Math.round(weight * quality * 100), count };
    });
    const byPerson = {};
    for (const s of scored) {
      if (!byPerson[s.contributor]) byPerson[s.contributor] = { total: 0, contributions: 0 };
      byPerson[s.contributor].total += s.score * s.count;
      byPerson[s.contributor].contributions += s.count;
    }
    const rankings = Object.entries(byPerson).map(([name, data]) => ({ name, totalScore: data.total, contributions: data.contributions })).sort((a, b) => b.totalScore - a.totalScore);
    return { ok: true, result: { rankings, totalContributions: scored.reduce((s, c) => s + c.count, 0), topContributor: rankings[0]?.name } };
  });

  registerLensAction("collab", "detectConsensus", (ctx, artifact, _params) => {
    const votes = artifact.data?.votes || [];
    if (votes.length === 0) return { ok: true, result: { message: "Add votes or positions to detect consensus." } };
    const tally = {};
    for (const v of votes) { const pos = v.position || v.vote || "abstain"; tally[pos] = (tally[pos] || 0) + 1; }
    const total = votes.length;
    const sorted = Object.entries(tally).sort((a, b) => b[1] - a[1]);
    const topPosition = sorted[0]?.[0];
    const topCount = sorted[0]?.[1] || 0;
    const consensusPercent = total > 0 ? Math.round((topCount / total) * 100) : 0;
    const hasConsensus = consensusPercent >= 67;
    const hasSupermajority = consensusPercent >= 75;
    return { ok: true, result: { totalVotes: total, tally: Object.fromEntries(sorted), leadingPosition: topPosition, consensusPercent, hasConsensus, hasSupermajority, status: hasSupermajority ? "strong-consensus" : hasConsensus ? "consensus-reached" : consensusPercent >= 50 ? "simple-majority" : "no-consensus", dissenting: sorted.slice(1).map(([pos, count]) => ({ position: pos, count, percent: Math.round((count / total) * 100) })) } };
  });

  registerLensAction("collab", "balanceWorkload", (ctx, artifact, _params) => {
    const members = artifact.data?.members || [];
    const tasks = artifact.data?.tasks || [];
    if (members.length === 0) return { ok: true, result: { message: "Add team members and tasks to balance workload." } };
    const memberLoads = members.map(m => {
      const assigned = tasks.filter(t => t.assignee === m.name || t.assignee === m);
      // Fail-CLOSED: poisoned hours/capacity fall to sane defaults (2h/task, 40h cap)
      // so Infinity/NaN never leaks into totalHours, capacity, or utilization.
      const totalHours = assigned.reduce((s, t) => s + Math.max(0, finiteNum(t.hours ?? t.estimatedHours, 2) || 2), 0);
      const capacity = Math.max(1, finiteNum(m.capacityHours, 40) || 40);
      return { name: typeof m === "string" ? m : m.name, assignedTasks: assigned.length, totalHours, capacity, utilization: Math.round((totalHours / capacity) * 100), status: totalHours > capacity ? "overloaded" : totalHours > capacity * 0.8 ? "near-capacity" : "available" };
    });
    const unassigned = tasks.filter(t => !t.assignee);
    const overloaded = memberLoads.filter(m => m.status === "overloaded");
    const available = memberLoads.filter(m => m.status === "available").sort((a, b) => a.utilization - b.utilization);
    return { ok: true, result: { members: memberLoads, unassignedTasks: unassigned.length, overloadedMembers: overloaded.length, suggestions: overloaded.length > 0 && available.length > 0 ? [`Move tasks from ${overloaded[0].name} to ${available[0].name}`] : [], avgUtilization: Math.round(memberLoads.reduce((s, m) => s + m.utilization, 0) / memberLoads.length) } };
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Shared documents — conflict-free co-editing (CRDT op-log)
  // ═══════════════════════════════════════════════════════════════════

  // Create a shared document.
  registerLensAction("collab", "docCreate", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const uid = cbUid(ctx);
      const title = cbClean(params?.title, 240) || "Untitled document";
      const baseText = cbClean(params?.text, 200_000);
      const id = cbId("doc");
      const doc = {
        id, title, ownerId: uid, baseText,
        ops: [], snapshots: [], permissions: {}, defaultTier: "none",
        createdAt: cbNow(), updatedAt: cbNow(), lamport: 0,
      };
      s.documents.set(id, doc);
      saveCollabState();
      return { ok: true, result: { id, title, ownerId: uid, text: baseText, createdAt: doc.createdAt } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // CO-F3: documents had no delete path anywhere — no macro, no
  // control — so a document (including test and mistaken ones) could
  // never be removed. The owner deletes; the document's presence and
  // comment threads go with it. Anyone else is refused by name.
  registerLensAction("collab", "docDelete", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const doc = visibleDoc(s, ctx, params?.docId);
      if (!doc) return { ok: false, error: "document not found" };
      const uid = cbUid(ctx);
      if (doc.ownerId !== uid) return { ok: false, error: "permission denied: only the owner can delete this document" };
      s.documents.delete(doc.id);
      s.presence.delete(doc.id);
      s.comments.delete(doc.id);
      saveCollabState();
      emitToDoc(doc.id, "collab:doc-deleted", { docId: doc.id });
      return { ok: true, result: { deleted: doc.id } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // List documents the caller can see (owner or has a permission entry).
  registerLensAction("collab", "docList", (ctx, _artifact, _params) => {
    try {
      const s = getCollabState();
      const uid = cbUid(ctx);
      const docs = [];
      for (const doc of s.documents.values()) {
        const tier = tierFor(doc, uid);
        if (tier === null) continue;
        docs.push({
          id: doc.id, title: doc.title,
          ...presentDocOwner(ctx, uid, doc.ownerId),
          tier,
          opCount: doc.ops.length, snapshotCount: doc.snapshots.length,
          updatedAt: doc.updatedAt, createdAt: doc.createdAt,
        });
      }
      docs.sort((a, b) => b.updatedAt - a.updatedAt);
      return { ok: true, result: { documents: docs, total: docs.length } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Read full document state: materialized text + op log + lamport clock.
  registerLensAction("collab", "docState", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const doc = visibleDoc(s, ctx, params?.docId);
      if (!doc) return { ok: false, error: "document not found" };
      const uid = cbUid(ctx);
      return { ok: true, result: {
        id: doc.id, title: doc.title, ...presentDocOwner(ctx, uid, doc.ownerId),
        text: materialize(doc), lamport: doc.lamport, opCount: doc.ops.length,
        tier: tierFor(doc, uid), canEdit: canEdit(doc, uid), canComment: canComment(doc, uid),
        updatedAt: doc.updatedAt,
      } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Apply a conflict-free edit operation. Concurrent ops converge because the
  // log is replayed in a deterministic (lamport, authorId) total order.
  registerLensAction("collab", "docOp", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const doc = visibleDoc(s, ctx, params?.docId);
      if (!doc) return { ok: false, error: "document not found" };
      const uid = cbUid(ctx);
      if (!canEdit(doc, uid)) return { ok: false, error: "permission denied: edit tier required" };
      const type = params?.type === "delete" ? "delete" : "insert";
      const clientLamport = parseInt(params?.lamport) || 0;
      // Lamport clock: new op's clock is max(local, remote) + 1.
      doc.lamport = Math.max(doc.lamport, clientLamport) + 1;
      const op = {
        id: cbId("op"), type, authorId: uid,
        pos: Math.max(0, parseInt(params?.pos) || 0),
        lamport: doc.lamport, ts: cbNow(),
      };
      if (type === "insert") op.text = cbOpText(params?.text, 20_000);
      else op.len = Math.max(0, parseInt(params?.len) || 0);
      doc.ops.push(op);
      doc.updatedAt = cbNow();
      // Keep the op log bounded — fold the oldest 200 ops into baseText when it grows past 1000.
      if (doc.ops.length > 1000) {
        const sortedOld = [...doc.ops].sort((a, b) =>
          a.lamport !== b.lamport ? a.lamport - b.lamport : String(a.authorId).localeCompare(String(b.authorId)));
        const keep = sortedOld.slice(-800);
        const fold = sortedOld.slice(0, sortedOld.length - 800);
        const foldedDoc = { baseText: doc.baseText, ops: fold };
        doc.baseText = materialize(foldedDoc);
        doc.ops = keep;
      }
      saveCollabState();
      const text = materialize(doc);
      emitToDoc(doc.id, "collab:doc-op", { op, lamport: doc.lamport, text });
      return { ok: true, result: { op, lamport: doc.lamport, text } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Poll-based sync: return ops newer than the caller's last-seen lamport.
  registerLensAction("collab", "docSync", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const doc = visibleDoc(s, ctx, params?.docId);
      if (!doc) return { ok: false, error: "document not found" };
      const sinceLamport = parseInt(params?.sinceLamport) || 0;
      const newOps = doc.ops
        .filter(op => op.lamport > sinceLamport)
        .sort((a, b) => a.lamport - b.lamport);
      const presenceMap = s.presence.get(doc.id) || new Map();
      prunePresence(presenceMap);
      return { ok: true, result: {
        ops: newOps, lamport: doc.lamport, text: materialize(doc),
        presence: [...presenceMap.values()],
      } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Version history — snapshot / list / restore
  // ═══════════════════════════════════════════════════════════════════

  registerLensAction("collab", "docSnapshot", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const doc = visibleDoc(s, ctx, params?.docId);
      if (!doc) return { ok: false, error: "document not found" };
      const uid = cbUid(ctx);
      if (!canEdit(doc, uid)) return { ok: false, error: "permission denied: edit tier required" };
      const snap = {
        id: cbId("snap"), label: cbClean(params?.label, 160) || `Version ${doc.snapshots.length + 1}`,
        text: materialize(doc), lamport: doc.lamport, opCount: doc.ops.length,
        authorId: uid, authorName: cbName(ctx), createdAt: cbNow(),
      };
      doc.snapshots.push(snap);
      if (doc.snapshots.length > 100) doc.snapshots = doc.snapshots.slice(-100);
      saveCollabState();
      emitToDoc(doc.id, "collab:doc-snapshot", { snapshotId: snap.id, label: snap.label });
      return { ok: true, result: { id: snap.id, label: snap.label, createdAt: snap.createdAt, totalSnapshots: doc.snapshots.length } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  registerLensAction("collab", "docHistory", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const doc = visibleDoc(s, ctx, params?.docId);
      if (!doc) return { ok: false, error: "document not found" };
      const snapshots = doc.snapshots.map(sn => ({
        id: sn.id, label: sn.label, lamport: sn.lamport, opCount: sn.opCount,
        authorId: sn.authorId, authorName: sn.authorName, createdAt: sn.createdAt,
        preview: (sn.text || "").slice(0, 200),
        chars: (sn.text || "").length,
      })).sort((a, b) => b.createdAt - a.createdAt);
      return { ok: true, result: { snapshots, total: snapshots.length } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Restore: snapshots prior state to baseText, clears the op log so the
  // document materializes exactly to the chosen version.
  registerLensAction("collab", "docRestore", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const doc = visibleDoc(s, ctx, params?.docId);
      if (!doc) return { ok: false, error: "document not found" };
      const uid = cbUid(ctx);
      if (!canEdit(doc, uid)) return { ok: false, error: "permission denied: edit tier required" };
      const snap = doc.snapshots.find(sn => sn.id === cbClean(params?.snapshotId, 80));
      if (!snap) return { ok: false, error: "snapshot not found" };
      // Preserve current state as an auto-snapshot before destructive restore.
      doc.snapshots.push({
        id: cbId("snap"), label: `Auto-save before restore`,
        text: materialize(doc), lamport: doc.lamport, opCount: doc.ops.length,
        authorId: uid, authorName: cbName(ctx), createdAt: cbNow(),
      });
      doc.baseText = snap.text;
      doc.ops = [];
      doc.lamport += 1;
      doc.updatedAt = cbNow();
      saveCollabState();
      emitToDoc(doc.id, "collab:doc-restored", { snapshotId: snap.id, label: snap.label, text: snap.text, lamport: doc.lamport });
      return { ok: true, result: { restoredTo: snap.label, text: snap.text, lamport: doc.lamport } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ═══════════════════════════════════════════════════════════════════
  //  CRDT-aware snapshots (capture Y.Doc binary state)
  //
  // The text-only snapshots above lose Y.Doc structure: cursor
  // positions, formatting, nested types. These macros capture the
  // FULL CRDT state via `Y.encodeStateAsUpdate(doc)` so restore is
  // exact and lets users undo/redo across history boundaries.
  // Restore replaces the in-memory Y.Doc and emits `yjs:doc-reset`
  // to every connected client; the useYjsDoc hook re-binds.
  // ═══════════════════════════════════════════════════════════════════

  registerLensAction("collab", "docCrdtSnapshot", async (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const docId = cbClean(params?.docId, 80);
      const doc = visibleDoc(s, ctx, docId);
      if (!doc) return { ok: false, error: "document not found" };
      const uid = cbUid(ctx);
      if (!canEdit(doc, uid)) return { ok: false, error: "permission denied: edit tier required" };
      const { encodeStateAsUpdate } = await import("../lib/yjs-realtime.js");
      const bytes = encodeStateAsUpdate("collab:doc", docId);
      const b64 = Buffer.from(bytes).toString("base64");
      if (!Array.isArray(doc.crdtSnapshots)) doc.crdtSnapshots = [];
      // `seq` is a monotonic counter per doc so newest-first sort is
      // deterministic even when two snapshots share a `createdAt` ms
      // (Date.now resolution is 1ms; rapid back-to-back snapshots can
      // tie). `crdtSnapshotSeq` lives on the doc and survives restart
      // because the whole doc is saved to STATE.
      doc.crdtSnapshotSeq = (doc.crdtSnapshotSeq | 0) + 1;
      const snap = {
        id: cbId("csnap"),
        seq: doc.crdtSnapshotSeq,
        label: cbClean(params?.label, 160) || `CRDT v${doc.crdtSnapshots.length + 1}`,
        update: b64,
        bytes: bytes.length,
        textPreview: materialize(doc).slice(0, 200),
        authorId: uid, authorName: cbName(ctx),
        createdAt: cbNow(),
      };
      doc.crdtSnapshots.push(snap);
      // Keep the last 50 — Y.Doc updates compound, so each snapshot is
      // larger than the previous; 50 is a sane upper bound.
      if (doc.crdtSnapshots.length > 50) doc.crdtSnapshots = doc.crdtSnapshots.slice(-50);
      saveCollabState();
      emitToDoc(doc.id, "collab:doc-crdt-snapshot", { snapshotId: snap.id, label: snap.label });
      return {
        ok: true,
        result: { id: snap.id, label: snap.label, bytes: snap.bytes, createdAt: snap.createdAt, totalSnapshots: doc.crdtSnapshots.length },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  registerLensAction("collab", "docCrdtSnapshotList", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const doc = visibleDoc(s, ctx, params?.docId);
      if (!doc) return { ok: false, error: "document not found" };
      const snaps = (doc.crdtSnapshots || []).map(sn => ({
        id: sn.id, seq: sn.seq | 0, label: sn.label, bytes: sn.bytes,
        authorId: sn.authorId, authorName: sn.authorName,
        createdAt: sn.createdAt,
        preview: sn.textPreview || "",
      })).sort((a, b) =>
        b.createdAt !== a.createdAt ? b.createdAt - a.createdAt : b.seq - a.seq
      );
      return { ok: true, result: { snapshots: snaps, total: snaps.length } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  registerLensAction("collab", "docCrdtRestore", async (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const docId = cbClean(params?.docId, 80);
      const doc = visibleDoc(s, ctx, docId);
      if (!doc) return { ok: false, error: "document not found" };
      const uid = cbUid(ctx);
      if (!canEdit(doc, uid)) return { ok: false, error: "permission denied: edit tier required" };
      const snap = (doc.crdtSnapshots || []).find(sn => sn.id === cbClean(params?.snapshotId, 80));
      if (!snap) return { ok: false, error: "snapshot not found" };
      // Auto-snapshot current state before destructive restore (so the
      // user can re-restore if they change their mind).
      const yjs = await import("../lib/yjs-realtime.js");
      const currentBytes = yjs.encodeStateAsUpdate("collab:doc", docId);
      if (!Array.isArray(doc.crdtSnapshots)) doc.crdtSnapshots = [];
      doc.crdtSnapshotSeq = (doc.crdtSnapshotSeq | 0) + 1;
      doc.crdtSnapshots.push({
        id: cbId("csnap"),
        seq: doc.crdtSnapshotSeq,
        label: `Auto-save before CRDT restore`,
        update: Buffer.from(currentBytes).toString("base64"),
        bytes: currentBytes.length,
        textPreview: materialize(doc).slice(0, 200),
        authorId: uid, authorName: cbName(ctx),
        createdAt: cbNow(),
      });
      // Replace the in-memory Y.Doc with the snapshot state.
      const snapshotBytes = Buffer.from(snap.update, "base64");
      const res = yjs.replaceDoc("collab:doc", docId, snapshotBytes);
      if (!res.ok) return { ok: false, error: res.error || "replaceDoc failed" };
      // Broadcast a reset so every connected client drops its local doc
      // and re-binds to the new state.
      const REALTIME = globalThis._concordREALTIME;
      yjs.broadcastDocReset(REALTIME?.io, "collab:doc", docId, res.state);
      // Also align the legacy text path so non-CRDT snapshots stay coherent.
      try {
        const text = yjs.getDocText("collab:doc", docId, "content");
        doc.baseText = text;
        doc.ops = [];
        doc.lamport += 1;
        doc.updatedAt = cbNow();
      } catch { /* ignore — Y.Text may not be 'content' for some docs */ }
      saveCollabState();
      emitToDoc(doc.id, "collab:doc-crdt-restored", { snapshotId: snap.id, label: snap.label });
      return { ok: true, result: { restoredTo: snap.label, bytes: snap.bytes } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Live presence + multiplayer cursors + follow-mode
  // ═══════════════════════════════════════════════════════════════════

  // Heartbeat the caller's cursor / selection / viewport into the doc's
  // presence map. Broadcast so other clients render the live cursor.
  registerLensAction("collab", "cursorUpdate", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const docId = cbClean(params?.docId, 80);
      const doc = visibleDoc(s, ctx, docId);
      if (!doc) return { ok: false, error: "document not found" };
      const uid = cbUid(ctx);
      if (!s.presence.has(docId)) s.presence.set(docId, new Map());
      const map = s.presence.get(docId);
      const row = {
        userId: uid, name: cbName(ctx), color: colorFor(uid),
        cursor: Number.isFinite(+params?.cursor) ? +params.cursor : 0,
        selection: params?.selection && typeof params.selection === "object"
          ? { start: +params.selection.start || 0, end: +params.selection.end || 0 } : null,
        viewport: params?.viewport && typeof params.viewport === "object"
          ? { x: +params.viewport.x || 0, y: +params.viewport.y || 0, zoom: +params.viewport.zoom || 1 } : null,
        following: cbClean(params?.following, 80) || (map.get(uid)?.following ?? null),
        updatedAt: cbNow(),
      };
      map.set(uid, row);
      prunePresence(map);
      emitToDoc(docId, "collab:cursor", { presence: row });
      return { ok: true, result: { presence: [...map.values()] } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Read the live presence roster (who is here, cursors, follow state).
  registerLensAction("collab", "presenceState", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const docId = cbClean(params?.docId, 80);
      if (!visibleDoc(s, ctx, docId)) return { ok: false, error: "document not found" };
      const map = s.presence.get(docId) || new Map();
      prunePresence(map);
      const uid = cbUid(ctx);
      const rows = [...map.values()];
      const me = rows.find(r => r.userId === uid) || null;
      // If following someone, resolve their current viewport/cursor for the client.
      let followTarget = null;
      if (me?.following) {
        const t = map.get(me.following);
        if (t) followTarget = { userId: t.userId, name: t.name, cursor: t.cursor, viewport: t.viewport, color: t.color };
      }
      return { ok: true, result: { presence: rows, online: rows.length, following: me?.following || null, followTarget } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Follow-mode: lock the caller's viewport onto another user (or clear it).
  registerLensAction("collab", "setFollow", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const docId = cbClean(params?.docId, 80);
      if (!visibleDoc(s, ctx, docId)) return { ok: false, error: "document not found" };
      const uid = cbUid(ctx);
      const target = params?.targetId ? cbClean(params.targetId, 80) : null;
      if (!s.presence.has(docId)) s.presence.set(docId, new Map());
      const map = s.presence.get(docId);
      if (target && target !== uid && !map.has(target)) {
        return { ok: false, error: "follow target is not present" };
      }
      const row = map.get(uid) || {
        userId: uid, name: cbName(ctx), color: colorFor(uid),
        cursor: 0, selection: null, viewport: null, updatedAt: cbNow(),
      };
      row.following = target && target !== uid ? target : null;
      row.updatedAt = cbNow();
      map.set(uid, row);
      const t = row.following ? map.get(row.following) : null;
      return { ok: true, result: {
        following: row.following,
        followTarget: t ? { userId: t.userId, name: t.name, cursor: t.cursor, viewport: t.viewport, color: t.color } : null,
      } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Permission tiers (view / comment / edit)
  // ═══════════════════════════════════════════════════════════════════

  registerLensAction("collab", "setPermission", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const doc = visibleDoc(s, ctx, params?.docId);
      if (!doc) return { ok: false, error: "document not found" };
      const uid = cbUid(ctx);
      if (doc.ownerId !== uid) return { ok: false, error: "only the owner can change permissions" };
      const tier = String(params?.tier || "").toLowerCase();
      if (tier !== "none" && !Object.hasOwn(TIER_RANK, tier)) return { ok: false, error: "tier must be none, view, comment, or edit" };
      // What everyone who isn't listed gets. "none" keeps it to the people added.
      if (params?.target === "*" || params?.isDefault) {
        doc.defaultTier = tier;
        doc.openChosen = true;
      } else {
        const wanted = cbClean(params?.userId || params?.target, 80);
        if (!wanted) return { ok: false, error: "userId (or target) is required" };
        // Someone already listed can always be changed or removed as listed.
        const target = Object.hasOwn(doc.permissions, wanted) ? wanted : findAccountId(ctx, wanted);
        if (!target) return { ok: false, error: `No account is called "${wanted}".` };
        if (target === doc.ownerId) return { ok: false, error: "owner already has edit tier" };
        if (tier === "none") delete doc.permissions[target];
        else doc.permissions[target] = tier;
        emitToUser(target, "collab:permission-changed", { docId: doc.id, tier });
      }
      // Anyone who just lost access stops receiving the document now, not on
      // their next refresh.
      dropSocketsWithoutAccess(globalThis._concordREALTIME?.io, `collab:doc:${doc.id}`, (userId) => canView(doc, userId));
      s.presence.get(doc.id)?.forEach((_row, userId, map) => { if (!canView(doc, userId)) map.delete(userId); });
      doc.updatedAt = cbNow();
      saveCollabState();
      return { ok: true, result: { permissions: doc.permissions, defaultTier: docOpenTier(doc) || "none" } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  registerLensAction("collab", "getPermissions", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const doc = visibleDoc(s, ctx, params?.docId);
      if (!doc) return { ok: false, error: "document not found" };
      const uid = cbUid(ctx);
      const entries = Object.entries(doc.permissions).map(([userId, tier]) => {
        if (doc.ownerId === uid) return { userId, tier, isMine: userId === uid, displayName: publicActor(ctx, uid, userId, "Collaborator").displayName };
        return presentOwnedId(ctx, uid, { userId, tier }, "userId", { label: "Collaborator" });
      });
      return { ok: true, result: {
        ...presentDocOwner(ctx, uid, doc.ownerId),
        defaultTier: docOpenTier(doc) || "none",
        entries, myTier: tierFor(doc, uid),
      } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Comments — @-mentions, notifications, per-element threaded pins
  // ═══════════════════════════════════════════════════════════════════

  // Parse @handles out of comment text.
  function extractMentions(text) {
    const out = new Set();
    const re = /(^|[^A-Za-z0-9_])@([A-Za-z0-9_][A-Za-z0-9_.-]{1,63})/g;
    let m;
    while ((m = re.exec(text)) !== null) out.add(m[2]);
    return [...out];
  }
  function pushNotification(s, userId, n) {
    if (!s.notifications.has(userId)) s.notifications.set(userId, []);
    const list = s.notifications.get(userId);
    list.unshift({ id: cbId("ntf"), read: false, createdAt: cbNow(), ...n });
    if (list.length > 200) list.length = 200;
    emitToUser(userId, "collab:notification", { notification: list[0] });
  }

  // Add a comment. Supports threaded replies (parentId), per-element pins
  // (elementId), and @-mention notifications.
  registerLensAction("collab", "addComment", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const docId = cbClean(params?.docId, 80);
      const doc = visibleDoc(s, ctx, docId);
      if (!doc) return { ok: false, error: "document not found" };
      const uid = cbUid(ctx);
      if (!canComment(doc, uid)) return { ok: false, error: "permission denied: comment tier required" };
      const text = cbClean(params?.text, 4000);
      if (!text) return { ok: false, error: "comment text is required" };
      if (!s.comments.has(docId)) s.comments.set(docId, []);
      const list = s.comments.get(docId);
      const parentId = params?.parentId ? cbClean(params.parentId, 80) : null;
      let threadId = parentId;
      if (parentId) {
        const parent = list.find(c => c.id === parentId);
        if (!parent) return { ok: false, error: "parent comment not found" };
        threadId = parent.threadId || parent.id;
      }
      const mentions = extractMentions(text);
      const comment = {
        id: cbId("cmt"), docId,
        threadId: threadId || null,
        parentId: parentId || null,
        elementId: params?.elementId ? cbClean(params.elementId, 120) : null,
        anchor: params?.anchor && typeof params.anchor === "object"
          ? { start: +params.anchor.start || 0, end: +params.anchor.end || 0 } : null,
        authorId: uid, authorName: cbName(ctx),
        text, mentions, resolved: false, createdAt: cbNow(),
      };
      if (!comment.threadId) comment.threadId = comment.id; // top-level comment seeds its own thread
      list.push(comment);
      // Notify @-mentioned users.
      for (const handle of mentions) {
        pushNotification(s, handle, {
          kind: "mention", docId, commentId: comment.id,
          fromId: uid, fromName: cbName(ctx),
          text: `${cbName(ctx)} mentioned you: "${text.slice(0, 120)}"`,
        });
      }
      // Notify the parent author of a reply (if not self, not already mentioned).
      if (parentId) {
        const parent = list.find(c => c.id === parentId);
        if (parent && parent.authorId !== uid && !mentions.includes(parent.authorId)) {
          pushNotification(s, parent.authorId, {
            kind: "reply", docId, commentId: comment.id,
            fromId: uid, fromName: cbName(ctx),
            text: `${cbName(ctx)} replied to your comment`,
          });
        }
      }
      doc.updatedAt = cbNow();
      saveCollabState();
      emitToDoc(docId, "collab:comment", { comment });
      return { ok: true, result: { comment } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // List comments — optionally a single thread, or only pins (elementId set).
  registerLensAction("collab", "listComments", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const docId = cbClean(params?.docId, 80);
      if (!visibleDoc(s, ctx, docId)) return { ok: false, error: "document not found" };
      let list = (s.comments.get(docId) || []).slice();
      if (params?.threadId) list = list.filter(c => c.threadId === cbClean(params.threadId, 80));
      if (params?.elementId) list = list.filter(c => c.elementId === cbClean(params.elementId, 120));
      if (params?.pinsOnly) list = list.filter(c => !!c.elementId);
      if (!params?.includeResolved) {
        // include unresolved + threads with at least one unresolved comment
        const openThreads = new Set(list.filter(c => !c.resolved).map(c => c.threadId));
        list = list.filter(c => openThreads.has(c.threadId) || !c.resolved);
      }
      list.sort((a, b) => a.createdAt - b.createdAt);
      // Group into threads for convenience.
      const threadMap = new Map();
      for (const c of list) {
        if (!threadMap.has(c.threadId)) threadMap.set(c.threadId, []);
        threadMap.get(c.threadId).push(c);
      }
      const threads = [...threadMap.entries()].map(([threadId, comments]) => ({
        threadId, elementId: comments[0]?.elementId || null,
        anchor: comments[0]?.anchor || null,
        resolved: comments.every(c => c.resolved),
        commentCount: comments.length, comments,
        updatedAt: Math.max(...comments.map(c => c.createdAt)),
      })).sort((a, b) => b.updatedAt - a.updatedAt);
      return { ok: true, result: { comments: list, threads, total: list.length } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Resolve (or re-open) an entire comment thread.
  registerLensAction("collab", "resolveThread", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const docId = cbClean(params?.docId, 80);
      const doc = visibleDoc(s, ctx, docId);
      if (!doc) return { ok: false, error: "document not found" };
      const uid = cbUid(ctx);
      if (!canComment(doc, uid)) return { ok: false, error: "permission denied: comment tier required" };
      const threadId = cbClean(params?.threadId, 80);
      const list = s.comments.get(docId) || [];
      const thread = list.filter(c => c.threadId === threadId);
      if (thread.length === 0) return { ok: false, error: "thread not found" };
      const resolved = params?.reopen ? false : true;
      for (const c of thread) {
        c.resolved = resolved;
        if (resolved) { c.resolvedBy = uid; c.resolvedAt = cbNow(); }
      }
      saveCollabState();
      emitToDoc(docId, "collab:thread-resolved", { threadId, resolved });
      return { ok: true, result: { threadId, resolved, commentCount: thread.length } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ── Notifications ──────────────────────────────────────────────────

  registerLensAction("collab", "notifications", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const uid = cbUid(ctx);
      let list = (s.notifications.get(uid) || []).slice();
      if (params?.unreadOnly) list = list.filter(n => !n.read);
      const limit = Math.min(parseInt(params?.limit) || 50, 200);
      list = list.slice(0, limit);
      const unread = (s.notifications.get(uid) || []).filter(n => !n.read).length;
      return { ok: true, result: { notifications: list, unread, total: (s.notifications.get(uid) || []).length } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  registerLensAction("collab", "markNotificationRead", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const uid = cbUid(ctx);
      const list = s.notifications.get(uid) || [];
      if (params?.all) {
        for (const n of list) n.read = true;
        saveCollabState();
        return { ok: true, result: { marked: list.length, unread: 0 } };
      }
      const id = cbClean(params?.notificationId, 80);
      const n = list.find(x => x.id === id);
      if (!n) return { ok: false, error: "notification not found" };
      n.read = true;
      saveCollabState();
      return { ok: true, result: { marked: 1, unread: list.filter(x => !x.read).length } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Session rooms — live participant join/leave + real roster sync
  //
  // Sessions (browse/create/join Discord/Teams-style working rooms) are
  // generic cross-user lens artifacts (domain='collab', type='session')
  // persisted via STATE.lensArtifacts, NOT this file's own document store.
  // Their `data.participants` array is set once at creation time and never
  // changes — it cannot tell you who is actually in the session right now.
  // These three macros are the genuinely-live roster: a joining user calls
  // `sessionJoin`, becomes a real tracked entry in `sessionRosters`, and
  // every other session member is notified in real time over the same
  // `collab:${sessionId}` room the session's screen-share signaling already
  // uses. `sessionLeave` removes them; `sessionRoster` reads the live set.
  // ═══════════════════════════════════════════════════════════════════

  // Named (not inline) so `sessionInviteRespond` below can call the EXACT
  // same join logic on accept, rather than duplicating it — an accepted
  // invite must genuinely add the user as a tracked roster participant,
  // not just flip a status flag with no real effect.
  function sessionJoinHandler(ctx, _artifact, params) {
    try {
      const sessionId = cbClean(params?.sessionId, 80);
      if (!sessionId) return { ok: false, error: "sessionId is required" };
      if (!getSessionArtifact(sessionId)) return { ok: false, error: "session not found" };
      const s = getCollabState();
      if (!s.sessionRosters.has(sessionId)) s.sessionRosters.set(sessionId, new Map());
      const roster = s.sessionRosters.get(sessionId);
      const uid = cbUid(ctx);
      const existing = roster.get(uid);
      const row = { userId: uid, name: cbName(ctx), joinedAt: existing?.joinedAt || cbNow() };
      roster.set(uid, row);
      const participants = [...roster.values()].sort((a, b) => a.joinedAt - b.joinedAt);
      saveCollabState();
      // Only broadcast a fresh join (a re-join / heartbeat by an already-
      // present user shouldn't spam other participants with a join event).
      if (!existing) {
        emitToSession(sessionId, "collab:participant-joined", {
          userId: uid, name: row.name, joinedAt: row.joinedAt, participantCount: participants.length,
        });
      }
      return { ok: true, result: { sessionId, participants, count: participants.length } };
    } catch (e) { return { ok: false, error: e.message }; }
  }
  registerLensAction("collab", "sessionJoin", sessionJoinHandler);

  registerLensAction("collab", "sessionLeave", (ctx, _artifact, params) => {
    try {
      const sessionId = cbClean(params?.sessionId, 80);
      if (!sessionId) return { ok: false, error: "sessionId is required" };
      const s = getCollabState();
      const roster = s.sessionRosters.get(sessionId);
      const uid = cbUid(ctx);
      const wasPresent = !!roster?.has(uid);
      if (roster) roster.delete(uid);
      const participants = roster ? [...roster.values()].sort((a, b) => a.joinedAt - b.joinedAt) : [];
      saveCollabState();
      if (wasPresent) {
        emitToSession(sessionId, "collab:participant-left", {
          userId: uid, participantCount: participants.length,
        });
      }
      return { ok: true, result: { sessionId, participants, count: participants.length } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Read-only live roster — the real current joined set, never the static
  // creation-time `participants` array.
  registerLensAction("collab", "sessionRoster", (ctx, _artifact, params) => {
    try {
      const sessionId = cbClean(params?.sessionId, 80);
      if (!sessionId) return { ok: false, error: "sessionId is required" };
      if (!getSessionArtifact(sessionId)) return { ok: false, error: "session not found" };
      const s = getCollabState();
      const roster = s.sessionRosters.get(sessionId) || new Map();
      const participants = [...roster.values()].sort((a, b) => a.joinedAt - b.joinedAt);
      const uid = cbUid(ctx);
      return { ok: true, result: { sessionId, participants, count: participants.length, amJoined: roster.has(uid) } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // CO-F2: the host ends the session. The close rides the same
  // lens-action path as sessionJoin/sessionLeave (POST /api/lens/run)
  // instead of a raw PUT /api/lens/collab/:id — live, that PUT was
  // refused 403 CSRF_FAILED and the record never closed, so the
  // session stood "Open" forever and never reached History. Host-only:
  // the artifact owner or the recorded host. Idempotent — closing an
  // already-closed session answers ok with the standing record.
  registerLensAction("collab", "sessionClose", (ctx, _artifact, params) => {
    try {
      const sessionId = cbClean(params?.sessionId, 80);
      if (!sessionId) return { ok: false, error: "sessionId is required" };
      const art = getSessionArtifact(sessionId);
      if (!art) return { ok: false, error: "session not found" };
      const uid = cbUid(ctx);
      const hostId = art.data?.host?.id;
      if (art.ownerId !== uid && hostId !== uid) {
        return { ok: false, error: "permission denied: only the host can end this session" };
      }
      if (art.data?.status !== "closed") {
        const endedAt = Number.isFinite(Number(params?.endedAt)) && Number(params.endedAt) > 0 ? Number(params.endedAt) : cbNow();
        const filesShared = Number.isFinite(Number(params?.filesShared)) && Number(params.filesShared) >= 0
          ? Math.floor(Number(params.filesShared))
          : (Number.isFinite(Number(art.data?.filesShared)) ? Number(art.data.filesShared) : 0);
        art.data = { ...art.data, status: "closed", endedAt, filesShared };
        art.updatedAt = new Date().toISOString();
        art.version = (art.version || 1) + 1;
        saveCollabState();
        emitToSession(sessionId, "collab:session-closed", { sessionId, endedAt });
      }
      return { ok: true, result: { sessionId, status: "closed", endedAt: art.data.endedAt ?? null, filesShared: art.data.filesShared ?? 0 } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Targeted (1:1) session invitations — the Discord/Teams-style
  //  "invite a specific person to this session" producer for the frontend's
  //  Invitations tab.
  //
  //  This is deliberately a THIRD substrate, distinct from both:
  //    - `sessionRosters` above (a self-service "I am joining" roster — no
  //      concept of "who was invited"), and
  //    - the generic cross-user STATE.lensArtifacts catalog that backs
  //      documents/session/chat/shared-notes/shared-file/history (created
  //      via `lens.create` / `useLensData`). That catalog is the wrong home
  //      for a private targeted invite: `collab` is listed in
  //      `LENS_SOCIAL_DOMAINS` (server.js), which makes EVERY artifact of
  //      that domain — including any type='invitation' row — visible to
  //      any authenticated caller via `GET /api/lens/collab?type=invitation`,
  //      not just its inviter/invitee. A 1:1 invite has to stay scoped to
  //      the two people it actually concerns.
  //  It's also a genuinely different shape from the `COLLAB_SESSIONS`
  //  pairwise substrate in server.js (`/api/collab/create|accept|close`,
  //  the DTU-search-scoping "collaboration" feature): that substrate has
  //  nothing to do with these Discord/Teams-style multi-participant session
  //  rooms — it pairs exactly two users for a scoped embedding search, has
  //  no `sessionId` concept at all, and is reachable only as an HTTP route,
  //  never a macro. It is untouched by this change.
  //
  //  So invites live here, in this file's own `STATE.collabLens` map (same
  //  home as `sessionRosters`/`notifications`), scoped per-caller on read
  //  by comparing `fromId`/`toId` to the caller's own uid.
  // ═══════════════════════════════════════════════════════════════════

  // Invite a specific user to a real, already-created session.
  registerLensAction("collab", "sessionInvite", (ctx, _artifact, params) => {
    try {
      const sessionId = cbClean(params?.sessionId, 80);
      if (!sessionId) return { ok: false, error: "sessionId is required" };
      const inviteeId = cbClean(params?.inviteeId, 120);
      if (!inviteeId) return { ok: false, error: "inviteeId is required" };
      const session = getSessionArtifact(sessionId);
      if (!session) return { ok: false, error: "session not found" };
      const uid = cbUid(ctx);
      if (inviteeId === uid) return { ok: false, error: "cannot invite yourself" };
      const s = getCollabState();
      const sData = session.data || {};
      const invite = {
        id: cbId("inv"),
        sessionId,
        sessionName: cbClean(session.title || sData.name, 240) || "Untitled session",
        projectType: sData.projectType || null,
        genre: Array.isArray(sData.genre) ? sData.genre.slice(0, 20) : [],
        fromId: uid,
        fromName: cbName(ctx),
        toId: inviteeId,
        toName: cbClean(params?.inviteeName, 120) || inviteeId,
        message: cbClean(params?.message, 500),
        status: "pending",
        sentAt: cbNow(),
        respondedAt: null,
      };
      s.invites.set(invite.id, invite);
      saveCollabState();
      emitToUser(inviteeId, "collab:session-invite", { invite });
      return { ok: true, result: { invite } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Accept or decline a pending invite. Accepting genuinely reuses
  // `sessionJoinHandler` (the exact function `sessionJoin` registers) so the
  // invitee becomes a real tracked roster participant, not just a flipped
  // status flag. Declining has no participant side effect. Idempotent: a
  // second response to an already-resolved invite is rejected outright
  // (never a silent double-join / duplicated roster entry / clobbered
  // status).
  registerLensAction("collab", "sessionInviteRespond", (ctx, _artifact, params) => {
    try {
      const inviteId = cbClean(params?.inviteId, 80);
      if (!inviteId) return { ok: false, error: "inviteId is required" };
      const s = getCollabState();
      const invite = s.invites.get(inviteId);
      if (!invite) return { ok: false, error: "invitation not found" };
      const uid = cbUid(ctx);
      if (invite.toId !== uid) return { ok: false, error: "forbidden: not your invitation" };
      if (invite.status !== "pending") {
        return { ok: false, error: `invitation already ${invite.status}` };
      }
      const rawAccept = params?.accept;
      if (rawAccept !== true && rawAccept !== false && rawAccept !== "true" && rawAccept !== "false") {
        return { ok: false, error: "accept must be a boolean" };
      }
      const accept = rawAccept === true || rawAccept === "true";
      if (accept) {
        const joinResult = sessionJoinHandler(ctx, null, { sessionId: invite.sessionId });
        if (!joinResult.ok) return joinResult;
        invite.status = "accepted";
        invite.respondedAt = cbNow();
        saveCollabState();
        emitToUser(invite.fromId, "collab:invite-accepted", {
          inviteId, sessionId: invite.sessionId, byId: uid, byName: cbName(ctx),
        });
        return { ok: true, result: { invite, joined: joinResult.result } };
      }
      invite.status = "declined";
      invite.respondedAt = cbNow();
      saveCollabState();
      emitToUser(invite.fromId, "collab:invite-declined", {
        inviteId, sessionId: invite.sessionId, byId: uid, byName: cbName(ctx),
      });
      return { ok: true, result: { invite } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // List the caller's real invitations — `scope: 'received'` (default, the
  // direct producer for the frontend's Invitations tab) or `scope: 'sent'`
  // for invites the caller sent out.
  registerLensAction("collab", "sessionInviteList", (ctx, _artifact, params) => {
    try {
      const s = getCollabState();
      const uid = cbUid(ctx);
      const scope = params?.scope === "sent" ? "sent" : "received";
      const all = [...s.invites.values()];
      const list = (scope === "sent"
        ? all.filter((i) => i.fromId === uid)
        : all.filter((i) => i.toId === uid)
      ).sort((a, b) => b.sentAt - a.sentAt);
      return { ok: true, result: { invitations: list, scope, total: list.length } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  function roomDb(ctx) {
    return ctx?.db || globalThis._concordSTATE?.db || null;
  }
  function roomsReady(db) {
    if (!db || typeof db.prepare !== "function") return false;
    try {
      return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='collab_rooms'").get();
    } catch (_e) {
      return false;
    }
  }
  function roomActor(ctx) {
    return ctx?.actor?.userId || ctx?.userId || "";
  }
  function roomList(userId) {
    const s = getCollabState();
    if (!s.rooms.has(userId)) s.rooms.set(userId, []);
    return s.rooms.get(userId);
  }
  // The archive column (migration 522) exists only once that migration
  // has run; every read/write below includes archived_at only when the
  // column is there, so a pre-522 store behaves exactly as before.
  function roomArchiveReady(db) {
    if (!db || typeof db.prepare !== "function") return false;
    try {
      return db.prepare("PRAGMA table_info(collab_rooms)").all().some((c) => c.name === "archived_at");
    } catch (_e) {
      return false;
    }
  }
  function writeRoomRow(ctx, room, ownerId = roomActor(ctx)) {
    const db = roomDb(ctx);
    if (!roomsReady(db)) return;
    if (roomArchiveReady(db)) {
      db.prepare(`
        INSERT INTO collab_rooms (id, user_id, title, note, created_at, archived_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET title = excluded.title, note = excluded.note, archived_at = excluded.archived_at
      `).run(room.id, ownerId, room.title, room.note, room.createdAt, room.archivedAt || null);
      return;
    }
    db.prepare(`
      INSERT INTO collab_rooms (id, user_id, title, note, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET title = excluded.title, note = excluded.note
    `).run(room.id, ownerId, room.title, room.note, room.createdAt);
  }
  function readRoomRows(ctx) {
    const db = roomDb(ctx);
    if (!roomsReady(db)) return [];
    const cols = roomArchiveReady(db)
      ? "id, title, note, created_at, archived_at"
      : "id, title, note, created_at";
    return db.prepare(
      `SELECT ${cols} FROM collab_rooms WHERE user_id = ? ORDER BY created_at DESC`,
    ).all(roomActor(ctx));
  }

  // ═══════════════════════════════════════════════════════════════════
  //  Room membership (FIX-collab-001 C2) — a room gains a second person.
  //
  //  Rooms were single-user by schema: collab_rooms carries only its
  //  owner's user_id, and every room verb scoped its reads to that owner.
  //  Membership lives in collab_room_members (migration 508) with the
  //  STATE map as its live home — the same dual-store discipline as the
  //  rooms themselves (STATE first, SQL as the restart read-back; a read
  //  that finds a SQL row adopts it into STATE).
  //
  //  The membership row IS the invite: status 'pending' until the
  //  invitee responds, 'accepted' makes the membership effective, and a
  //  'declined' invite grants nothing — the sessionInvite state machine
  //  keyed to a room instead of a session artifact. Tiers are the
  //  domain's own vocabulary (view < comment < edit, TIER_RANK above):
  //  view reads, comment discusses, edit may also edit the room's note.
  //  The owner always has edit and can never be a member row.
  // ═══════════════════════════════════════════════════════════════════
  function membersReady(db) {
    if (!db || typeof db.prepare !== "function") return false;
    try {
      return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='collab_room_members'").get();
    } catch (_e) {
      return false;
    }
  }
  function memberMap(roomId) {
    const s = getCollabState();
    if (!s.roomMembers.has(roomId)) s.roomMembers.set(roomId, new Map());
    return s.roomMembers.get(roomId);
  }
  function memberFromSql(row) {
    if (!row) return null;
    return {
      id: row.invite_id || "",
      roomId: row.room_id,
      userId: row.user_id,
      tier: row.tier || "view",
      status: row.status || "pending",
      invitedBy: row.invited_by || "",
      createdAt: row.created_at || "",
      respondedAt: row.responded_at || null,
    };
  }
  function putMember(ctx, row) {
    memberMap(row.roomId).set(row.userId, row);
    const db = roomDb(ctx);
    if (membersReady(db)) {
      db.prepare(`
        INSERT INTO collab_room_members (room_id, user_id, tier, status, invited_by, invite_id, created_at, responded_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(room_id, user_id) DO UPDATE SET
          tier = excluded.tier, status = excluded.status,
          invited_by = excluded.invited_by, invite_id = excluded.invite_id,
          responded_at = excluded.responded_at
      `).run(row.roomId, row.userId, row.tier, row.status, row.invitedBy, row.id, row.createdAt, row.respondedAt);
    }
  }
  function deleteMember(ctx, roomId, userId) {
    memberMap(roomId).delete(userId);
    const db = roomDb(ctx);
    if (membersReady(db)) {
      db.prepare("DELETE FROM collab_room_members WHERE room_id = ? AND user_id = ?").run(roomId, userId);
    }
  }
  function getMember(ctx, roomId, userId) {
    const live = memberMap(roomId).get(userId);
    if (live) return live;
    const db = roomDb(ctx);
    if (!membersReady(db)) return null;
    const row = memberFromSql(db.prepare(
      "SELECT * FROM collab_room_members WHERE room_id = ? AND user_id = ?",
    ).get(roomId, userId));
    if (row) memberMap(roomId).set(userId, row);
    return row;
  }
  function listMembers(ctx, roomId) {
    const map = memberMap(roomId);
    const db = roomDb(ctx);
    if (membersReady(db)) {
      for (const raw of db.prepare("SELECT * FROM collab_room_members WHERE room_id = ?").all(roomId)) {
        const row = memberFromSql(raw);
        if (row && !map.has(row.userId)) map.set(row.userId, row);
      }
    }
    return [...map.values()];
  }
  function memberRowsForUser(ctx, userId) {
    const s = getCollabState();
    const out = new Map();
    for (const [roomId, map] of s.roomMembers.entries()) {
      const row = map.get(userId);
      if (row) out.set(`${roomId}:${userId}`, row);
    }
    const db = roomDb(ctx);
    if (membersReady(db)) {
      for (const raw of db.prepare("SELECT * FROM collab_room_members WHERE user_id = ?").all(userId)) {
        const row = memberFromSql(raw);
        if (row) out.set(`${row.roomId}:${userId}`, row);
      }
    }
    return [...out.values()];
  }
  function invitesSentBy(ctx, userId) {
    const s = getCollabState();
    const out = new Map();
    for (const map of s.roomMembers.values()) {
      for (const row of map.values()) {
        if (row.invitedBy === userId) out.set(row.id || `${row.roomId}:${row.userId}`, row);
      }
    }
    const db = roomDb(ctx);
    if (membersReady(db)) {
      for (const raw of db.prepare("SELECT * FROM collab_room_members WHERE invited_by = ?").all(userId)) {
        const row = memberFromSql(raw);
        if (row) out.set(row.id || `${row.roomId}:${row.userId}`, row);
      }
    }
    return [...out.values()];
  }
  // Resolve a room by id across owners (STATE first, then its SQL row) —
  // the read a member's access check needs, since the room lives under
  // its owner's list, not the caller's.
  function findRoomAny(ctx, roomId) {
    const s = getCollabState();
    for (const [ownerId, arr] of s.rooms.entries()) {
      const room = (arr || []).find((item) => item.id === roomId);
      if (room) return { ownerId, room };
    }
    const db = roomDb(ctx);
    if (roomsReady(db)) {
      const row = db.prepare(
        `SELECT id, user_id, title, note, created_at${roomArchiveReady(db) ? ", archived_at" : ""} FROM collab_rooms WHERE id = ?`,
      ).get(roomId);
      if (row && typeof row.title === "string" && row.title.trim()) {
        return {
          ownerId: row.user_id,
          room: { id: row.id, title: row.title.trim(), note: typeof row.note === "string" ? row.note : "", createdAt: row.created_at || "", archivedAt: row.archived_at || null },
        };
      }
    }
    return null;
  }
  // The platform-ACL owner resolver's lookup (lib/collab-acl.js): the
  // room's owner by id, resolved ctx-free — STATE first, then the SQL
  // read-back on the platform db. The resolver runs inside the ACL
  // model, which carries no request ctx.
  function roomOwnerById(roomId) {
    const s = getCollabState();
    for (const [ownerId, arr] of s.rooms.entries()) {
      if ((arr || []).some((item) => item.id === roomId)) return ownerId;
    }
    const db = roomDb({});
    if (roomsReady(db)) {
      const row = db.prepare("SELECT user_id FROM collab_rooms WHERE id = ?").get(roomId);
      if (row?.user_id) return row.user_id;
    }
    return null;
  }
  installCollabAclWiring(roomOwnerById);

  // The one access resolution every member-aware verb uses. A caller who
  // is neither the owner nor an ACCEPTED member gets room_not_found —
  // the same answer a stranger gets today, so membership never leaks a
  // room's existence to a pending invitee or an outsider.
  //
  // The Collab migration (Lead determination, fleet log 38,193): the
  // platform ACL is the admission authority for members. When the
  // platform can answer, an accepted member is admitted at their
  // platform level (view / edit) — the local row contributes only the
  // comment capability, which the platform vocabulary cannot express
  // (a view grant plus tier "comment" on the row). A pre-migration
  // accepted row with no grant history is adopted into a grant at
  // first access, in the domain's adoption idiom; a grant that existed
  // and was revoked is never resurrected by adoption. When the platform
  // cannot answer (no db / no table / partial boot) the row alone
  // decides, exactly as before the migration.
  function roomAccess(ctx, roomId) {
    const userId = roomActor(ctx);
    if (!userId) return { error: "no_actor" };
    const found = findRoomAny(ctx, roomId);
    if (!found) return { error: "room_not_found" };
    if (found.ownerId === userId) {
      return { ...found, userId, isOwner: true, myTier: "edit", member: null, archived: !!found.room.archivedAt };
    }
    const member = getMember(ctx, roomId, userId);
    if (!member || member.status !== "accepted") return { error: "room_not_found" };
    const db = roomDb(ctx);
    if (collabAclAvailable(db)) {
      let level = collabRoomLevel(roomId, userId, db);
      if (level === null && !collabRoomGrantEverExisted(roomId, userId, db)) {
        if (grantCollabRoom(roomId, found.ownerId, userId, member.tier, db).ok) {
          level = collabRoomLevel(roomId, userId, db);
        }
      }
      if (level === null) return { error: "room_not_found" };
      const myTier = level === "edit" ? "edit" : member.tier === "comment" ? "comment" : "view";
      return { ...found, userId, isOwner: false, myTier, member, archived: !!found.room.archivedAt };
    }
    return { ...found, userId, isOwner: false, myTier: member.tier, member, archived: !!found.room.archivedAt };
  }
  setCollabRoomTierResolver((roomId, userId) => {
    const access = roomAccess({ actor: { userId }, userId }, roomId);
    return access.error ? null : access.myTier;
  });
  // Member presentation with the documents' privacy shape: a raw user id
  // is shown only to the owner or to that member themself; everyone else
  // sees a display name (getPermissions' presentOwnedId discipline).
  function presentMember(ctx, viewerId, row, viewerIsOwner) {
    if (viewerIsOwner || row.userId === viewerId) {
      return {
        userId: row.userId, tier: row.tier, status: row.status,
        isMine: row.userId === viewerId,
        displayName: publicActor(ctx, viewerId, row.userId, "Member").displayName,
      };
    }
    return presentOwnedId(ctx, viewerId, { tier: row.tier, status: row.status, userId: row.userId }, "userId", { label: "Member" });
  }
  function emitToRoom(roomId, name, payload) {
    const REALTIME = globalThis._concordREALTIME;
    try {
      REALTIME?.io?.to(`collab:room:${roomId}`).emit(name, { roomId, ...payload, ts: cbNow() });
    } catch (_e) { /* best effort — clients fall back to poll */ }
  }

  registerLensAction("collab", "room-open", (ctx, _artifact, params) => {
    try {
      const userId = roomActor(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const title = cbClean(params?.title, 200);
      if (!title) return { ok: false, error: "room title required" };
      const note = cbClean(params?.note, 8000);
      if (!note) return { ok: false, error: "room note required" };
      const room = { id: cbId("rm"), title, note, createdAt: new Date().toISOString() };
      roomList(userId).unshift(room);
      try {
        writeRoomRow(ctx, room);
      } catch (err) {
        const arr = roomList(userId);
        const idx = arr.findIndex((item) => item.id === room.id);
        if (idx >= 0) arr.splice(idx, 1);
        return { ok: false, error: "room_not_saved", detail: String(err?.message || err) };
      }
      saveCollabState();
      return { ok: true, result: { roomId: room.id, room: { id: room.id, title: room.title } } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  registerLensAction("collab", "room-list", (ctx, _artifact, _params) => {
    try {
      const userId = roomActor(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const rooms = [...roomList(userId)];
      const seen = new Set(rooms.map((item) => item.id));
      for (const row of readRoomRows(ctx)) {
        if (!row?.id || seen.has(row.id)) continue;
        if (typeof row.title !== "string" || !row.title.trim()) continue;
        rooms.push({
          id: row.id,
          title: row.title.trim(),
          note: typeof row.note === "string" ? row.note : "",
          createdAt: row.created_at || "",
          archivedAt: row.archived_at || null,
        });
      }
      const own = rooms.map((item) => ({ id: item.id, title: item.title, ...(item.archivedAt ? { archived: true } : {}) }));
      // Rooms the caller belongs to as an accepted member (C2) ride the
      // same list, marked shared with the caller's tier — this is how a
      // member's lens finds the room at all. Pending/declined invites
      // list nothing: a declined invite grants nothing, not even a title.
      const seenIds = new Set(own.map((item) => item.id));
      const shared = [];
      for (const row of memberRowsForUser(ctx, userId)) {
        if (row.status !== "accepted" || seenIds.has(row.roomId)) continue;
        const found = findRoomAny(ctx, row.roomId);
        if (!found) continue;
        seenIds.add(row.roomId);
        shared.push({ id: found.room.id, title: found.room.title, shared: true, myTier: row.tier, ...(found.room.archivedAt ? { archived: true } : {}) });
      }
      const all = [...own, ...shared];
      return {
        ok: true,
        result: {
          rooms: all,
          count: all.length,
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  registerLensAction("collab", "room-detail", (ctx, _artifact, params) => {
    try {
      const userId = roomActor(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const id = cbClean(params?.id || params?.roomId, 80);
      if (!id) return { ok: false, error: "missing_room_id" };
      const live = roomList(userId).find((item) => item.id === id);
      if (live) return { ok: true, result: { room: { id: live.id, title: live.title, note: live.note }, ...(live.archivedAt ? { archived: true } : {}) } };
      const row = readRoomRows(ctx).find((item) => item.id === id);
      if (row && typeof row.title === "string" && row.title.trim()) {
        return {
          ok: true,
          result: { room: { id: row.id, title: row.title.trim(), note: typeof row.note === "string" ? row.note : "" }, ...(row.archived_at ? { archived: true } : {}) },
        };
      }
      // An accepted member reads the room through their membership (C2).
      // Anyone else — stranger, pending or declined invitee — keeps the
      // owner's answer above: room_not_found, existence never leaked.
      const access = roomAccess(ctx, id);
      if (!access.error && !access.isOwner) {
        return {
          ok: true,
          result: {
            room: { id: access.room.id, title: access.room.title, note: access.room.note },
            shared: true,
            myTier: access.myTier,
            ...(access.archived ? { archived: true } : {}),
          },
        };
      }
      return { ok: false, error: "room_not_found" };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ── room-update ─────────────────────────────────────────────────────
  // Edit the caller's own room (title and/or note). Dual-store like
  // room-open: the STATE row is updated and the collab_rooms row follows
  // through writeRoomRow's upsert. A room that exists only as a SQL row
  // (restored after a restart, not yet merged into STATE) is adopted
  // into STATE first so the edit has one home.
  registerLensAction("collab", "room-update", (ctx, _artifact, params) => {
    try {
      const userId = roomActor(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const id = cbClean(params?.id || params?.roomId, 80);
      if (!id) return { ok: false, error: "missing_room_id" };
      const title = params?.title != null ? cbClean(params.title, 200) : null;
      const note = params?.note != null ? cbClean(params.note, 8000) : null;
      if (title !== null && !title) return { ok: false, error: "room title required" };
      if (note !== null && !note) return { ok: false, error: "room note required" };
      if (title === null && note === null) return { ok: false, error: "nothing_to_update" };
      const updateFound = findRoomAny(ctx, id);
      if (updateFound?.room.archivedAt) return { ok: false, error: "room_archived" };
      let room = roomList(userId).find((item) => item.id === id);
      let memberEdit = null;
      if (!room) {
        const row = readRoomRows(ctx).find((item) => item.id === id);
        if (row && typeof row.title === "string" && row.title.trim()) {
          room = { id: row.id, title: row.title.trim(), note: typeof row.note === "string" ? row.note : "", createdAt: row.created_at || "", archivedAt: row.archived_at || null };
          roomList(userId).unshift(room);
        }
      }
      if (!room) {
        // An edit-tier member may edit the room's NOTE (the tier semantics
        // C2 seats); the title stays the owner's alone. The object mutated
        // is the owner's room, and the SQL write carries the owner's id.
        const access = roomAccess(ctx, id);
        if (access.error) return { ok: false, error: access.error };
        if (access.myTier !== "edit") return { ok: false, error: "your tier cannot edit this room" };
        if (title !== null) return { ok: false, error: "only the owner can rename the room" };
        memberEdit = access;
        room = access.room;
        const ownerRooms = roomList(access.ownerId);
        if (!ownerRooms.some((item) => item.id === room.id)) ownerRooms.unshift(room);
      }
      const prevTitle = room.title;
      const prevNote = room.note;
      if (title !== null) room.title = title;
      if (note !== null) room.note = note;
      try {
        writeRoomRow(ctx, room, memberEdit ? memberEdit.ownerId : roomActor(ctx));
      } catch (err) {
        // room-open's honesty, kept: a write that fails does not stand —
        // the STATE edit reverts rather than diverging from the SQL row.
        room.title = prevTitle;
        room.note = prevNote;
        return { ok: false, error: "room_not_saved", detail: String(err?.message || err) };
      }
      saveCollabState();
      return { ok: true, result: { room: { id: room.id, title: room.title, note: room.note } } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ── room-close ──────────────────────────────────────────────────────
  // Close (delete) the caller's own room from BOTH stores: the STATE list
  // and the collab_rooms row. Deleting only the STATE entry would let
  // room-list's merge resurrect the room from its SQL row on the next
  // read — the merge is exactly what list does — so the SQL delete is
  // part of the act, and its failure is reported, never swallowed.
  registerLensAction("collab", "room-close", (ctx, _artifact, params) => {
    try {
      const userId = roomActor(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const id = cbClean(params?.id || params?.roomId, 80);
      if (!id) return { ok: false, error: "missing_room_id" };
      const arr = roomList(userId);
      const idx = arr.findIndex((item) => item.id === id);
      const inState = idx >= 0;
      const row = readRoomRows(ctx).find((item) => item.id === id);
      if (!inState && !row) {
        // An accepted member can see the room, so their refusal is named;
        // everyone else keeps room_not_found (existence never leaked).
        const access = roomAccess(ctx, id);
        if (!access.error && !access.isOwner) {
          return { ok: false, error: "only the owner can close the room" };
        }
        return { ok: false, error: "room_not_found" };
      }
      const db = roomDb(ctx);
      if (roomsReady(db)) {
        try {
          db.prepare("DELETE FROM collab_rooms WHERE id = ? AND user_id = ?").run(id, userId);
        } catch (err) {
          return { ok: false, error: "room_not_closed", detail: String(err?.message || err) };
        }
      }
      if (inState) arr.splice(idx, 1);
      // Membership dies with the room (C2): every member row goes in the
      // same act, from both stores, so a closed room leaves no live
      // membership pointing at nothing.
      for (const member of listMembers(ctx, id)) deleteMember(ctx, id, member.userId);
      getCollabState().roomMembers.delete(id);
      saveCollabState();
      return { ok: true, result: { closed: id } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Room archive (FIX-collab-001, D1 lifecycle remainder) — the state
  //  between active and closed. Archiving freezes a room without
  //  destroying it: the room and its membership stand in both stores,
  //  reads keep working for the owner and accepted members with the
  //  archived flag showing, and every write verb refuses with
  //  room_archived. room-close keeps its delete semantics entire and
  //  remains the lifecycle's end, on active and archived rooms alike.
  // ═══════════════════════════════════════════════════════════════════
  // Resolve the caller's OWN room for an owner-only lifecycle act, with
  // room-close's refusal shape: an accepted member's refusal is named;
  // everyone else keeps room_not_found (existence never leaked).
  function ownRoomForLifecycle(ctx, id, verb) {
    const userId = roomActor(ctx);
    let room = roomList(userId).find((item) => item.id === id) || null;
    if (!room) {
      const row = readRoomRows(ctx).find((item) => item.id === id);
      if (row && typeof row.title === "string" && row.title.trim()) {
        room = {
          id: row.id,
          title: row.title.trim(),
          note: typeof row.note === "string" ? row.note : "",
          createdAt: row.created_at || "",
          archivedAt: row.archived_at || null,
        };
        roomList(userId).unshift(room);
      }
    }
    if (room) return { room };
    const access = roomAccess(ctx, id);
    if (!access.error && !access.isOwner) {
      return { error: `only the owner can ${verb} the room` };
    }
    return { error: "room_not_found" };
  }

  registerLensAction("collab", "room-archive", (ctx, _artifact, params) => {
    try {
      const userId = roomActor(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const id = cbClean(params?.id || params?.roomId, 80);
      if (!id) return { ok: false, error: "missing_room_id" };
      const resolved = ownRoomForLifecycle(ctx, id, "archive");
      if (resolved.error) return { ok: false, error: resolved.error };
      const room = resolved.room;
      if (room.archivedAt) return { ok: false, error: "room_archived" };
      room.archivedAt = new Date().toISOString();
      try {
        writeRoomRow(ctx, room);
      } catch (err) {
        room.archivedAt = null;
        return { ok: false, error: "room_not_saved", detail: String(err?.message || err) };
      }
      saveCollabState();
      return { ok: true, result: { archived: id, archivedAt: room.archivedAt } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  registerLensAction("collab", "room-unarchive", (ctx, _artifact, params) => {
    try {
      const userId = roomActor(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const id = cbClean(params?.id || params?.roomId, 80);
      if (!id) return { ok: false, error: "missing_room_id" };
      const resolved = ownRoomForLifecycle(ctx, id, "unarchive");
      if (resolved.error) return { ok: false, error: resolved.error };
      const room = resolved.room;
      if (!room.archivedAt) return { ok: false, error: "room_not_archived" };
      const prev = room.archivedAt;
      room.archivedAt = null;
      try {
        writeRoomRow(ctx, room);
      } catch (err) {
        room.archivedAt = prev;
        return { ok: false, error: "room_not_saved", detail: String(err?.message || err) };
      }
      saveCollabState();
      return { ok: true, result: { unarchived: id } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Room invites + membership verbs (FIX-collab-001 C2)
  // ═══════════════════════════════════════════════════════════════════

  // Invite a specific user to the caller's own room, at a tier. Mirrors
  // sessionInvite's shape (targeted 1:1, scoped to the two people it
  // concerns) with the membership row as the invite itself.
  registerLensAction("collab", "room-invite", (ctx, _artifact, params) => {
    try {
      const userId = roomActor(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const id = cbClean(params?.id || params?.roomId, 80);
      if (!id) return { ok: false, error: "missing_room_id" };
      const inviteeId = cbClean(params?.inviteeId, 120);
      if (!inviteeId) return { ok: false, error: "inviteeId is required" };
      const tier = String(params?.tier || "view").toLowerCase();
      if (!(tier in TIER_RANK)) return { ok: false, error: "tier must be view, comment, or edit" };
      const found = findRoomAny(ctx, id);
      if (!found) return { ok: false, error: "room_not_found" };
      if (found.room.archivedAt) return { ok: false, error: "room_archived" };
      if (found.ownerId !== userId) {
        // A member can see the room, so their refusal is named; a
        // stranger's is room_not_found (existence never leaked).
        const access = roomAccess(ctx, id);
        if (!access.error) return { ok: false, error: "only the owner can invite members" };
        return { ok: false, error: "room_not_found" };
      }
      if (inviteeId === userId) return { ok: false, error: "cannot invite yourself" };
      const existing = getMember(ctx, id, inviteeId);
      if (existing && existing.status === "accepted") {
        return { ok: false, error: "already a member" };
      }
      if (existing && existing.status === "pending") {
        // Idempotent: a second invite to the same person returns the
        // standing invite rather than minting a duplicate.
        return { ok: true, result: { invite: existing, duplicate: true } };
      }
      const invite = {
        id: cbId("rinv"),
        roomId: id,
        userId: inviteeId,
        tier,
        status: "pending",
        invitedBy: userId,
        createdAt: new Date().toISOString(),
        respondedAt: null,
      };
      // A declined invite re-opens as a fresh pending invite (new id,
      // new tier) — declining once is not a lifetime ban.
      putMember(ctx, invite);
      saveCollabState();
      emitToUser(inviteeId, "collab:room-invite", {
        invite: { ...invite, roomTitle: found.room.title },
      });
      return { ok: true, result: { invite } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Accept or decline a pending room invite. Accepting makes the
  // membership effective in the same act (the row's status is the
  // membership); declining grants nothing. A second response to a
  // resolved invite is refused outright (sessionInviteRespond's rule).
  registerLensAction("collab", "room-invite-respond", (ctx, _artifact, params) => {
    try {
      const userId = roomActor(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      let invite = null;
      const inviteId = cbClean(params?.inviteId, 80);
      const roomId = cbClean(params?.id || params?.roomId, 80);
      if (inviteId) {
        for (const row of memberRowsForUser(ctx, userId)) {
          if (row.id === inviteId) { invite = row; break; }
        }
        if (!invite) {
          // The invite may sit only in SQL (post-restart): scan by id.
          const db = roomDb(ctx);
          if (membersReady(db)) {
            const raw = db.prepare("SELECT * FROM collab_room_members WHERE invite_id = ?").get(inviteId);
            const row = memberFromSql(raw);
            if (row && row.userId === userId) invite = row;
          }
        }
      } else if (roomId) {
        invite = getMember(ctx, roomId, userId);
      } else {
        return { ok: false, error: "inviteId or room id is required" };
      }
      if (!invite) return { ok: false, error: "invitation not found" };
      if (invite.userId !== userId) return { ok: false, error: "forbidden: not your invitation" };
      const respondFound = findRoomAny(ctx, invite.roomId);
      if (respondFound?.room.archivedAt) return { ok: false, error: "room_archived" };
      if (invite.status !== "pending") {
        return { ok: false, error: `invitation already ${invite.status}` };
      }
      const rawAccept = params?.accept;
      if (rawAccept !== true && rawAccept !== false && rawAccept !== "true" && rawAccept !== "false") {
        return { ok: false, error: "accept must be a boolean" };
      }
      const accept = rawAccept === true || rawAccept === "true";
      invite.status = accept ? "accepted" : "declined";
      invite.respondedAt = new Date().toISOString();
      putMember(ctx, invite);
      saveCollabState();
      const found = findRoomAny(ctx, invite.roomId);
      // The migration: acceptance issues the platform grant at the
      // invited tier (the room's owner issues it, satisfying the model's
      // owner gate); a decline revokes any grant that exists (defensive
      // — a pending invite normally holds none).
      if (accept) {
        grantCollabRoom(invite.roomId, found?.ownerId || invite.invitedBy, userId, invite.tier, roomDb(ctx));
      } else {
        revokeCollabRoom(invite.roomId, found?.ownerId || invite.invitedBy, userId, roomDb(ctx));
      }
      emitToUser(invite.invitedBy, accept ? "collab:room-invite-accepted" : "collab:room-invite-declined", {
        inviteId: invite.id, roomId: invite.roomId, byId: userId, byName: cbName(ctx),
      });
      return {
        ok: true,
        result: {
          invite,
          room: found ? { id: found.room.id, title: found.room.title } : null,
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // The caller's room invitations — received (default) or sent.
  registerLensAction("collab", "room-invite-list", (ctx, _artifact, params) => {
    try {
      const userId = roomActor(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const scope = params?.scope === "sent" ? "sent" : "received";
      const rows = scope === "sent" ? invitesSentBy(ctx, userId) : memberRowsForUser(ctx, userId);
      const invitations = rows
        .map((row) => {
          const found = findRoomAny(ctx, row.roomId);
          return { ...row, roomTitle: found ? found.room.title : null };
        })
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      return { ok: true, result: { invitations, scope, total: invitations.length } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // The room's roster: the owner plus every membership row. The owner
  // sees all rows (pending and declined included); a member sees the
  // owner and the accepted members — a member has no window into who
  // else was invited and has not answered.
  registerLensAction("collab", "room-members", (ctx, _artifact, params) => {
    try {
      const id = cbClean(params?.id || params?.roomId, 80);
      if (!id) return { ok: false, error: "missing_room_id" };
      const access = roomAccess(ctx, id);
      if (access.error) return { ok: false, error: access.error };
      const rows = listMembers(ctx, id);
      const visible = access.isOwner ? rows : rows.filter((row) => row.status === "accepted");
      const members = visible
        .map((row) => presentMember(ctx, access.userId, row, access.isOwner))
        .sort((a, b) => String(a.displayName).localeCompare(String(b.displayName)));
      return {
        ok: true,
        result: {
          roomId: id,
          owner: presentDocOwner(ctx, access.userId, access.ownerId),
          members,
          myTier: access.myTier,
          isOwner: access.isOwner,
          memberCount: rows.filter((row) => row.status === "accepted").length,
        },
      };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Remove a member (owner) or leave the room (the member themself).
  // Revoking a pending invite is the same act on a pending row.
  registerLensAction("collab", "room-member-remove", (ctx, _artifact, params) => {
    try {
      const userId = roomActor(ctx);
      if (!userId) return { ok: false, error: "no_actor" };
      const id = cbClean(params?.id || params?.roomId, 80);
      if (!id) return { ok: false, error: "missing_room_id" };
      const target = cbClean(params?.userId, 120);
      if (!target) return { ok: false, error: "userId is required" };
      const found = findRoomAny(ctx, id);
      if (!found) return { ok: false, error: "room_not_found" };
      if (found.room.archivedAt) return { ok: false, error: "room_archived" };
      if (target === found.ownerId) return { ok: false, error: "the owner cannot be removed" };
      const isOwner = found.ownerId === userId;
      if (!isOwner && target !== userId) {
        const access = roomAccess(ctx, id);
        if (!access.error) return { ok: false, error: "only the owner can remove members" };
        return { ok: false, error: "room_not_found" };
      }
      const row = getMember(ctx, id, target);
      if (!row) return { ok: false, error: "not a member" };
      deleteMember(ctx, id, target);
      // The migration: removal revokes the platform grant too, whoever
      // initiated it (the owner issues the revoke — the model's gate).
      revokeCollabRoom(id, found.ownerId, target, roomDb(ctx));
      saveCollabState();
      if (isOwner && target !== userId) {
        emitToUser(target, "collab:room-member-removed", { roomId: id, roomTitle: found.room.title });
      }
      return { ok: true, result: { removed: target, roomId: id } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ═══════════════════════════════════════════════════════════════════
  //  In-room discussion + presence (FIX-collab-001 C3)
  //
  //  Comments and presence existed only on documents. Rooms ride the
  //  same machinery under a `room:<roomId>` key in the same stores:
  //  the comments array shape, the mention extractor, the notification
  //  pusher and the 45-second presence prune are the documents' own.
  //  The difference is the gate: where a document falls back to a
  //  default tier for any caller, a room admits only its owner and its
  //  accepted members — a non-member's comment, read and heartbeat are
  //  all refused, and a heartbeat from outside never lands in the
  //  roster, so presence can only ever list members. @-mentions notify
  //  only people who belong to the room (owner or accepted member):
  //  a mention must not leak a room's existence to an outsider.
  // ═══════════════════════════════════════════════════════════════════
  const roomKey = (roomId) => `room:${roomId}`;

  registerLensAction("collab", "room-comment-add", (ctx, _artifact, params) => {
    try {
      const id = cbClean(params?.id || params?.roomId, 80);
      if (!id) return { ok: false, error: "missing_room_id" };
      const access = roomAccess(ctx, id);
      if (access.error) return { ok: false, error: access.error };
      if (access.archived) return { ok: false, error: "room_archived" };
      if (TIER_RANK[access.myTier] < TIER_RANK.comment) {
        return { ok: false, error: "your tier cannot comment in this room" };
      }
      const text = cbClean(params?.text, 4000);
      if (!text) return { ok: false, error: "comment text is required" };
      const s = getCollabState();
      const key = roomKey(id);
      if (!s.comments.has(key)) s.comments.set(key, []);
      const list = s.comments.get(key);
      const parentId = params?.parentId ? cbClean(params.parentId, 80) : null;
      let threadId = parentId;
      if (parentId) {
        const parent = list.find((c) => c.id === parentId);
        if (!parent) return { ok: false, error: "parent comment not found" };
        threadId = parent.threadId || parent.id;
      }
      const mentions = extractMentions(text);
      const uid = access.userId;
      const comment = {
        id: cbId("cmt"), roomId: id,
        threadId: threadId || null,
        parentId: parentId || null,
        elementId: null, anchor: null,
        authorId: uid, authorName: cbName(ctx),
        text, mentions, resolved: false, createdAt: cbNow(),
      };
      if (!comment.threadId) comment.threadId = comment.id;
      list.push(comment);
      // Notify @-mentioned users — room members and the owner only.
      const memberIds = new Set(listMembers(ctx, id).filter((m) => m.status === "accepted").map((m) => m.userId));
      memberIds.add(access.ownerId);
      for (const handle of mentions) {
        if (!memberIds.has(handle) || handle === uid) continue;
        pushNotification(s, handle, {
          kind: "mention", roomId: id, commentId: comment.id,
          fromId: uid, fromName: cbName(ctx),
          text: `${cbName(ctx)} mentioned you in "${access.room.title}": "${text.slice(0, 120)}"`,
        });
      }
      if (parentId) {
        const parent = list.find((c) => c.id === parentId);
        if (parent && parent.authorId !== uid && !mentions.includes(parent.authorId)) {
          pushNotification(s, parent.authorId, {
            kind: "reply", roomId: id, commentId: comment.id,
            fromId: uid, fromName: cbName(ctx),
            text: `${cbName(ctx)} replied to your comment in "${access.room.title}"`,
          });
        }
      }
      saveCollabState();
      emitToRoom(id, "collab:room-comment", { comment });
      return { ok: true, result: { comment } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Read the room's discussion — owner and accepted members, any tier
  // (view included: reading the discussion is what view means here).
  registerLensAction("collab", "room-comment-list", (ctx, _artifact, params) => {
    try {
      const id = cbClean(params?.id || params?.roomId, 80);
      if (!id) return { ok: false, error: "missing_room_id" };
      const access = roomAccess(ctx, id);
      if (access.error) return { ok: false, error: access.error };
      const s = getCollabState();
      const list = (s.comments.get(roomKey(id)) || []).slice().sort((a, b) => a.createdAt - b.createdAt);
      return { ok: true, result: { comments: list, total: list.length } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Heartbeat the caller's presence in the room. Refused for anyone who
  // is not the owner or an accepted member — and a refused heartbeat
  // writes nothing, so the roster can only ever hold members.
  registerLensAction("collab", "room-presence-update", (ctx, _artifact, params) => {
    try {
      const id = cbClean(params?.id || params?.roomId, 80);
      if (!id) return { ok: false, error: "missing_room_id" };
      const access = roomAccess(ctx, id);
      if (access.error) return { ok: false, error: access.error };
      if (access.archived) return { ok: false, error: "room_archived" };
      const s = getCollabState();
      const key = roomKey(id);
      if (!s.presence.has(key)) s.presence.set(key, new Map());
      const map = s.presence.get(key);
      const uid = access.userId;
      const row = {
        userId: uid, name: cbName(ctx), color: colorFor(uid),
        tier: access.myTier, isOwner: access.isOwner, updatedAt: cbNow(),
      };
      map.set(uid, row);
      prunePresence(map);
      emitToRoom(id, "collab:room-presence", { presence: row });
      return { ok: true, result: { presence: [...map.values()] } };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Who is in the room right now — owner and accepted members only,
  // both as callers and as rows (see the heartbeat's gate above).
  registerLensAction("collab", "room-presence-state", (ctx, _artifact, params) => {
    try {
      const id = cbClean(params?.id || params?.roomId, 80);
      if (!id) return { ok: false, error: "missing_room_id" };
      const access = roomAccess(ctx, id);
      if (access.error) return { ok: false, error: access.error };
      const s = getCollabState();
      const map = s.presence.get(roomKey(id)) || new Map();
      prunePresence(map);
      const rows = [...map.values()];
      return { ok: true, result: { presence: rows, online: rows.length } };
    } catch (e) { return { ok: false, error: e.message }; }
  });
}
