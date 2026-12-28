/**
 * Chat + Ask routes — extracted from server.js
 * Registered directly on app (mixed prefixes)
 */
import { asyncHandler } from "../lib/async-handler.js";
import logger from '../logger.js';
import { startSSE } from "../lib/sse.js";
import { createPreviewFilter } from "../lib/chat/preview-filter.js";
import { buildWorkingContext } from '../lib/chat/working-context.js';
import { needsWindowCompression, compressRollingWindow, getSessionMemoryStats, ACTIVE_WINDOW, WINDOW_THRESHOLD, COMPRESSION_BATCH } from '../lib/conversation-memory.js';
import { attachConfidence } from '../lib/confidence-attacher.js';
import { assertSessionAccessible } from '../lib/session-access.js';
import { scrubChatFields } from '../lib/chat-governance-leak.js';
import { visionImageGate, callVision } from '../lib/vision-inference.js';

function chatUserText(body) {
  const b = body || {};
  return String(b.prompt || b.message || b.query || b.content || "");
}
export default function registerChatRoutes(app, {
  STATE,
  makeCtx,
  runMacro,
  enforceRequestInvariants,
  enforceEthosInvariant,
  uid,
  kernelTick,
  uiJson,
  _withAck,
  _extractReply,
  clamp,
  nowISO,
  saveStateDebounced,
  ETHOS_INVARIANTS,
  validate,
  perEndpointRateLimit,
  requireAuth,
  // Optional — if the server passes it we'll broadcast chat:update
  // events so subscribed clients (multi-tab sessions, collab chat)
  // see responses without polling.
  realtimeEmit,
}) {

  // Auth middleware — tolerate missing requireAuth for backward compat
  const auth = typeof requireAuth === "function" ? requireAuth() : (_req, _res, next) => next();

  // Per-endpoint rate limit: 30 req/min per user for chat (conscious.chat category)
  const chatRateLimit = perEndpointRateLimit ? perEndpointRateLimit("conscious.chat") : ((_req, _res, next) => next());

  // Chat + Ask
  app.post("/api/chat", chatRateLimit, validate("chat"), asyncHandler(async (req, res) => {
    const errorId = uid("err");
    try {
      // Run on the raw body, before mode normalization rewrites "vision" to
      // "chat" and before any LLM reply can be written.
      const visionGate = visionImageGate(req.body);
      if (!visionGate.ok) {
        return res.status(visionGate.status).json({ ok: false, error: visionGate.error });
      }
      if (String(req.body?.mode || "").trim().toLowerCase() === "vision") {
        const img = (Array.isArray(req.body.images) && req.body.images[0]) || req.body.imageB64 || req.body.imageBase64;
        const vision = await callVision(String(img || ""), String(req.body.message || req.body.prompt || ""));
        if (!vision.ok) return res.status(200).json({ ok: false, error: vision.error || "vision failed" });
        return res.json({ ok: true, reply: vision.content, content: vision.content });
      }
      req.body = enforceRequestInvariants(req, req.body || {});
      req._concordMode = req.body.mode || "chat";
      const ctx = makeCtx(req);
      // The JSON reply's ~85s budget (lib/chat/gen-budget.js) starts when the
      // request arrives, not when chat.respond gets to it.
      const _turnStartedAt = Date.now();
      // Chicken3: stream by default when enabled, while preserving an explicit full-response path.
      // - ?full=1 forces classic JSON response
      // - Accept: text/event-stream or ?stream=1 also forces streaming
      const accept = String(req.headers.accept || "");
      const wantsFull = (String(req.query.full || "") === "1") || accept.includes("application/json");
      let wantsStream = (!wantsFull) ||
        String(req.query.stream || "") === "1" ||
        String(req.body.stream || "") === "1" ||
        accept.includes("text/event-stream");

      // Streaming upgrade (Chicken3): keep full-response compatibility unless stream is requested.
      // This preserves existing clients while enabling event-stream when desired.
      if (wantsStream) {
        enforceEthosInvariant("chat_stream");
        if (!STATE.__chicken3?.streamingEnabled) wantsStream = false; // Fall through to non-streaming response

        startSSE(res);

        const sse = (event, data) => {
          try {
            res.write(`event: ${event}\n`);
            res.write(`data: ${JSON.stringify(data)}\n\n`);
          } catch (_e) { logger.debug('chat', 'silent catch', { error: _e?.message }); }
        };

        // Lightweight chunker over a final answer (keeps architecture unchanged).
        async function* chunkText(txt, size=240) {
          const t = String(txt || "");
          for (let i=0; i<t.length; i+=size) {
            yield t.slice(i, i+size);
            await new Promise(r => { setImmediate(r); }); // yield to event loop
          }
        }

        sse("meta", { ok:true, mode: req._concordMode, sessionId: req.body.sessionId || null });
        ctx.chatTransport = "sse";
        // Stop/disconnect + live preview, same contract as
        // /api/chat/stream: abort threads into brain/tool loop via ctx,
        // preview tokens are marker/secret filtered, final replaces it.
        const _ac = new AbortController();
        ctx.chatSignal = _ac.signal;
        let _finished = false;
        // res close = client gone. (req close fires when the request
        // body finishes arriving — aborting on it kills every turn.)
        res.on?.("close", () => { if (!_finished) _ac.abort(); });
        const _preview = createPreviewFilter((token) => {
          if (res.writableEnded || res.destroyed) return;
          res.write(`data: ${JSON.stringify({ ok: true, token, preview: true, done: false })}\n\n`);
        });
        ctx.chatToken = (token) => _preview.push(token);
        ctx.chatPreviewEnd = () => _preview.end();
        const out = scrubChatFields(await runMacro("chat","respond", req.body, ctx), chatUserText(req.body));
        _finished = true;
        ctx.chatPreviewEnd?.();
        if (_ac.signal.aborted) { try { res.end(); } catch { /* gone */ } return; }

        // An unavailable brain is a notice, not a streamed answer.
        if (out?.code !== "ai_unavailable") {
          // Pick a best-effort text field for progressive display.
          const answer = out?.answer ?? out?.content ?? out?.text ?? out?.message ?? out?.response ?? "";
          for await (const delta of chunkText(answer)) {
            sse("chunk", { delta });
          }
        }
        sse("final", _withAck(out, req, ["state","logs","shadow"], ["/api/state/latest","/api/logs"], null, { panel: "chat" }));
        kernelTick({ type: "USER_MSG", meta: { path: req.path, stream: true }, signals: { benefit: out?.ok?0.2:0, error: out?.ok?0:0.2 } });
        try { res.end(); } catch (_e) { logger.debug('chat', 'silent catch', { error: _e?.message }); }
        return;
      }

      // Build working context (has side effects on STATE; pass enriched ctx if inference accepts it)
      const sessionId = req.body.sessionId || null;
      let workingContext = null;
      try {
        workingContext = await buildWorkingContext({
          sessionId,
          userId: ctx?.actor?.userId || null,
          currentQuery: req.body.message || req.body.content || req.body.intent || "",
          sessionKey: ctx?.sessionKey || null,
          db: ctx?.db || null,
          STATE,
        });
      } catch (_wcErr) {
        logger.debug('[chat] buildWorkingContext failed', { err: _wcErr?.message });
      }

      const out = scrubChatFields(await runMacro("chat","respond", req.body, { ...ctx, workingContext, chatTransport: "json", chatTurnStartedAt: _turnStartedAt }), chatUserText(req.body));
      kernelTick({ type: "USER_MSG", meta: { path: req.path }, signals: { benefit: out?.ok?0.2:0, error: out?.ok?0:0.2 } });

      // Attach confidence score to the final response
      try {
        attachConfidence(out, {});
      } catch (_acErr) {
        logger.debug('[chat] attachConfidence failed', { err: _acErr?.message });
      }

      // Non-blocking rolling window compression (after response is ready)
      const _sess = sessionId ? STATE.sessions?.get(sessionId) : null;
      if (_sess && needsWindowCompression(_sess)) {
        compressRollingWindow(STATE, sessionId, { userId: ctx?.actor?.userId || null }).catch(err =>
          logger?.debug?.('[chat] window compression failed', { err: err?.message })
        );
      }

      // Realtime broadcast — so when a user has multiple tabs open
      // (or collab chat is active), the response lands in every
      // subscribed viewer without polling. useRealtimeLens('chat')
      // listens for 'chat:update' events via DOMAIN_EVENTS fallback.
      try {
        if (typeof realtimeEmit === "function" && out?.ok) {
          realtimeEmit("chat:update", {
            sessionId: req.body.sessionId || null,
            userId: ctx?.actor?.userId || null,
            mode: req._concordMode,
            preview: String(out.answer || out.content || out.text || "").slice(0, 240),
            fetchedAt: new Date().toISOString(),
          });
        }
      } catch (_e) { /* non-fatal */ }

      // Honesty 2026-09-05: surface toolCalls on meta for ?full=1 clients
      // that only read meta.llmUsed / meta.toolCalls (chat panel path).
      if (out && typeof out === "object" && Array.isArray(out.toolCalls) && out.toolCalls.length) {
        out.meta = { ...(out.meta || {}), toolCalls: out.toolCalls, toolCallCount: out.toolCalls.length, llmUsed: out.llmUsed };
      }
      // toUI() rebuilds meta from scratch, so the backup-model label
      // (lib/answer-confidence.js) rides in extraMeta to reach JSON clients.
      const _confMeta = out?.answerConfidence === "low"
        ? { answerConfidence: out.answerConfidence, answerConfidenceReason: out.answerConfidenceReason }
        : {};
      return uiJson(
        res,
        _withAck(out, req, ["state","logs","shadow"], ["/api/state/latest","/api/logs"], null, { panel: "chat" }),
        req,
        { panel: "chat", ..._confMeta }
      );
    } catch (e) {
      const msg = String(e?.message || e || "Unknown error");
      const out = { ok: false, error: msg, mode: req?.body?.mode || "chat", sessionId: req?._concordSessionId || req?.body?.sessionId, llmUsed: false };
      kernelTick({ type: "USER_MSG", meta: { path: req.path }, signals: { benefit: 0, error: 0.5 } });
      return uiJson(
        res,
        _withAck(out, req, ["logs"], ["/api/logs"], { id: errorId, status: "error" }, { panel: "chat", errorId }),
        req,
        { panel: "chat", errorId }
      );
    }
  }));

  // Chicken3: SSE streaming chat (additive; does not replace /api/chat)
  // POST /api/chat/feedback — record user thumbs up/down
  app.post("/api/chat/feedback", auth, asyncHandler(async (req, res) => {
    try {
      const out = await runMacro("chat", "feedback", req.body, makeCtx(req));
      return res.json(out);
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  }));

  // GET /api/chat/conversations — list chat sessions for thread view
  // Scoped to the caller's own sessions only (security audit 2026-07-30):
  // this used to dump every session on the server with no ownership
  // filter — an anonymous caller could read any user's chat titles/
  // summaries/last-message text. assertSessionAccessible's legacy-session
  // fallback (no ownerId = permissive) still applies for pre-ownership
  // sessions, matching every other gated session read in this file.
  app.get("/api/chat/conversations", auth, (req, res) => {
    try {
      const limit = Math.min(Number(req.query.limit) || 50, 200);
      const conversations = Array.from(STATE.sessions?.entries?.() || [])
        .filter(([, sess]) => assertSessionAccessible(sess, req.user?.id))
        .map(([id, sess]) => {
          const msgs = sess.messages || [];
          const lastMsg = msgs[msgs.length - 1];
          const firstUserMsg = msgs.find(m => m.role === "user");
          return {
            id,
            title: firstUserMsg?.content?.slice(0, 80) || `Session ${id.slice(0, 8)}`,
            summary: lastMsg?.content?.slice(0, 120) || "",
            lastMessage: lastMsg?.content?.slice(0, 200) || "",
            messageCount: msgs.length,
            createdAt: sess.createdAt || nowISO(),
            updatedAt: lastMsg?.ts || sess.createdAt || nowISO(),
          };
        })
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
        .slice(0, limit);
      res.json({ ok: true, conversations });
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  });

  app.post("/api/chat/stream", asyncHandler(async (req, res) => {
    const errorId = uid("err");
    const streamStartedAt = Date.now();
    // SSE answers never reach the http_request log (it hooks res.send, SSE uses
    // res.write), so a failed turn left no trace in backend.log. One line per
    // stream completion: outcome, error code and duration.
    const logStreamDone = (ok, error) => {
      try {
        logger.info("chat", "chat_stream_done", {
          ok: !!ok,
          error: error ? String(error).slice(0, 120) : undefined,
          ms: Date.now() - streamStartedAt,
          userId: req.user?.id || req.user?.userId || null,
        });
      } catch (_e) { /* logging never breaks a reply */ }
    };
    try {
      const visionGate = visionImageGate(req.body);
      if (!visionGate.ok) {
        return res.status(visionGate.status).json({ ok: false, error: visionGate.error });
      }
      enforceEthosInvariant("chat_stream");
      if (!STATE.__chicken3?.streamingEnabled) {
        // Streaming not enabled — return standard JSON response instead of throwing
        req.body = enforceRequestInvariants(req, req.body || {});
        req._concordMode = req.body.mode || "chat";
        const fallbackCtx = makeCtx(req);
        fallbackCtx.chatTransport = "json";
        fallbackCtx.chatTurnStartedAt = Date.now();
        const fallbackOut = scrubChatFields(await runMacro("chat","respond", req.body, fallbackCtx), chatUserText(req.body));
        return res.json(fallbackOut);
      }
      req.body = enforceRequestInvariants(req, req.body || {});
      req._concordMode = req.body.mode || "chat";
      const ctx = makeCtx(req);
      ctx.chatTransport = "sse";
      // Stop button / disconnect really stops server work: the abort
      // signal threads into the brain call and tool loop via ctx.
      const _ac = new AbortController();
      ctx.chatSignal = _ac.signal;
      let _finished = false;
      // res close = client gone; req close fires on body completion.
      res.on?.("close", () => { if (!_finished) _ac.abort(); });

      startSSE(res);
      // Real progress: chat.respond reports each actual step (brain call, each
      // tool, writing the answer) and it goes out as soon as it happens, so the
      // client has something to show for the 60+ seconds a tool turn can take.
      const sendProgress = (progress) => {
        if (res.writableEnded || res.destroyed) return;
        res.write(`data: ${JSON.stringify({ ok: true, progress, done: false })}\n\n`);
      };
      ctx.chatProgress = sendProgress;
      // Previews of the answer as the brain writes it. The final, checked text still
      // arrives as `chunk` events and replaces any preview.
      const _preview = createPreviewFilter((token) => {
        if (res.writableEnded || res.destroyed) return;
        res.write(`data: ${JSON.stringify({ ok: true, token, preview: true, done: false })}\n\n`);
      });
      ctx.chatToken = (token) => _preview.push(token);
      ctx.chatPreviewEnd = () => _preview.end();
      sendProgress({ stage: "accepted", label: "Working on it" });

      const out = scrubChatFields(await runMacro("chat","respond", req.body, ctx), chatUserText(req.body));
      _finished = true;
      ctx.chatPreviewEnd?.();
      if (_ac.signal.aborted) { logStreamDone(false, "stopped"); return res.end(); }
      kernelTick({ type: "USER_MSG", meta: { path: req.path, stream: true }, signals: { benefit: out?.ok?0.2:0, error: out?.ok?0:0.2 } });

      const content = String(out?.reply || out?.content || out?.answer || out?.text || "");
      // An unavailable brain is a notice on `out`, not token chunks of a fake answer.
      if (out?.code !== "ai_unavailable") {
        // Deterministic chunking (local-first). If you later add true token-streaming LLM, swap this chunker.
        const step = clamp(Number(req.body?.chunkSize || 220), 40, 1200);
        for (let i = 0; i < content.length; i += step) {
          const chunk = content.slice(i, i + step);
          res.write(`data: ${JSON.stringify({ ok: true, chunk, done: false })}\n\n`);
        }
      }
      // Final envelope (also contains full out for UI parity). `ok` mirrors
      // out.ok: a refused turn (session_forbidden, any {ok:false} macro result)
      // must not be announced as a success.
      const finalOk = out?.code === "ai_unavailable" ? false : out?.ok !== false;
      res.write(`data: ${JSON.stringify({ ok: finalOk, done: true, out })}\n\n`);
      logStreamDone(finalOk, finalOk ? null : (out?.error || out?.code));
      return res.end();
    } catch (e) {
      const msg = String(e?.message || e || "Unknown error");
      logStreamDone(false, msg);
      try {
        res.write(`data: ${JSON.stringify({ ok:false, error: msg, errorId, done:true })}\n\n`);
        return res.end();
      } catch {
        return uiJson(res, { ok:false, error: msg, errorId }, req, { panel:"chat_stream", errorId });
      }
    }
  }));

  // Chicken3: status + session opt-in
  app.get("/api/chicken3/status", (req, res) => {
    try {
      return uiJson(res, { ok:true, chicken3: STATE.__chicken3, ethos: ETHOS_INVARIANTS }, req, { panel:"chicken3_status" });
    } catch (e) {
      return uiJson(res, { ok:false, error: String(e?.message||e) }, req, { panel:"chicken3_status" });
    }
  });

  // ── Session size management ───────────────────────────────────────────
  const MAX_SESSIONS = 10_000;

  /** Evict oldest sessions when the map exceeds MAX_SESSIONS. */
  function evictOldestSessions() {
    if (STATE.sessions.size <= MAX_SESSIONS) return;
    // Map iteration order is insertion order; delete from the front
    const toRemove = STATE.sessions.size - MAX_SESSIONS;
    let removed = 0;
    for (const key of STATE.sessions.keys()) {
      if (removed >= toRemove) break;
      STATE.sessions.delete(key);
      removed++;
    }
    logger.info("sessions", `evicted ${removed} oldest sessions (cap: ${MAX_SESSIONS})`);
  }

  // Periodic cleanup: remove sessions older than 24 hours with no messages
  // @resource-leak-ok: process-lifetime — chat session GC
  setInterval(() => {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const [sid, sess] of STATE.sessions) {
      const created = sess.createdAt ? new Date(sess.createdAt).getTime() : 0;
      if (created < cutoff && (!sess.messages || sess.messages.length === 0)) {
        STATE.sessions.delete(sid);
      }
    }
  }, 10 * 60 * 1000).unref();

  app.post("/api/session/optin", auth, (req, res) => {
    try {
      enforceEthosInvariant("optin");
      const b = req.body || {};
      const sid = String(b.sessionId || b.session || "");
      if (!sid) return uiJson(res, { ok:false, error:"sessionId required" }, req, { panel:"optin" });
      const existing = STATE.sessions.get(sid);
      // Owner gate — refuse opt-in toggles on someone else's session.
      // If the session doesn't exist yet we'll create it below stamped
      // with the caller as owner; if it does exist with a different
      // owner, reject.
      if (existing && !assertSessionAccessible(existing, req.user?.id)) {
        return res.status(403).json({ ok: false, error: "session_forbidden" });
      }
      const s = existing || {
        createdAt: nowISO(),
        messages: [],
        ownerId: req.user?.id || null,
        participantIds: req.user?.id ? new Set([req.user.id]) : new Set(),
      };
      if (typeof b.cloudOptIn === "boolean") s.cloudOptIn = b.cloudOptIn;
      if (typeof b.toolsOptIn === "boolean") s.toolsOptIn = b.toolsOptIn;
      if (typeof b.multimodalOptIn === "boolean") s.multimodalOptIn = b.multimodalOptIn;
      if (typeof b.voiceOptIn === "boolean") s.voiceOptIn = b.voiceOptIn;
      STATE.sessions.set(sid, s);
      evictOldestSessions();
      saveStateDebounced();
      return uiJson(res, { ok:true, sessionId: sid, flags: { cloudOptIn: !!s.cloudOptIn, toolsOptIn: !!s.toolsOptIn, multimodalOptIn: !!s.multimodalOptIn, voiceOptIn: !!s.voiceOptIn } }, req, { panel:"optin" });
    } catch (e) {
      return uiJson(res, { ok:false, error: String(e?.message||e) }, req, { panel:"optin" });
    }
  });

  // ── DTU Context Pipeline Endpoints ─────────────────────────────────────

  // GET /api/chat/context-budget/:sessionId — returns the session's
  // working-context budget (current message count vs the rolling-window
  // threshold). Powers the ConKay HUD's "X turns · Y% full · say
  // 'compress'" affordance + the proactive compression suggestion when
  // the budget crosses the threshold. Returns only the deterministic,
  // already-public-by-design state (message count, threshold, batch
  // size, format flags); never the message bodies.
  //
  // Why this exists: chat.js:124-128 fires `compressRollingWindow`
  // automatically when the budget crosses the threshold, but the user
  // has no visibility into that. ConKay surfaces the same number as an
  // honest HUD chip so a user can compress on demand before the
  // auto-trigger kicks in (and can verify the auto-trigger actually
  // happened by comparing badge readings).
  app.get("/api/chat/context-budget/:sessionId", asyncHandler(async (req, res) => {
    try {
      const sessionId = String(req.params.sessionId || "default");
      const sess = STATE.sessions?.get?.(sessionId);
      // Same owner/participant gate as /api/chat/context above.
      if (sess && !assertSessionAccessible(sess, req.user?.id)) {
        return res.status(403).json({ ok: false, error: "session_forbidden" });
      }
      const messageCount = sess?.messages ? sess.messages.length : 0;
      const threshold = WINDOW_THRESHOLD;
      const batchSize = COMPRESSION_BATCH;
      const atOrOverThreshold = messageCount >= threshold;
      // usagePct is the honest 0-100 fill, capped at 100 so a wildly
      // over-budget session doesn't read 240%. The threshold matters
      // because that's when the auto-trigger fires (and the user is
      // told to ask for compression proactively).
      const usagePct = Math.min(100, Math.round((messageCount / threshold) * 100));
      // turnsUntilAuto is the number of NEW user messages until the
      // auto-compression fires (zero or negative when already at
      // threshold). Negative is honest — "we're already over."
      const turnsUntilAuto = threshold - messageCount;
      return res.json({
        ok: true,
        sessionId,
        messageCount,
        threshold,
        batchSize,
        usagePct,
        atOrOverThreshold,
        turnsUntilAuto,
      });
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  }));

  // ── Conversation Memory (rolling window) ─────────────────────────────
  // Owner of a chat-memory id. In-memory ownerId wins. The state snapshot
  // persists sessions without ownerId (server.js _serializeState), and
  // assertSessionAccessible treats that as public — so a restored session
  // was readable by every signed-in member. chat_sessions.owner_id is the
  // durable owner for that case. No admin bypass: participants already
  // recorded on the session are the only other allow, via the shared gate.
  function persistedChatOwnerId(sessionId) {
    const db = STATE?.db;
    if (!db || typeof db.prepare !== "function") return null;
    try {
      const row = db.prepare("SELECT owner_id FROM chat_sessions WHERE session_id = ?").get(sessionId);
      const id = row?.owner_id;
      return id ? String(id) : null;
    } catch {
      return null;
    }
  }

  function chatMemoryVisibleTo(sess, sessionId, userId) {
    if (!sess || !userId) return false;
    const ownerId = sess.ownerId ? String(sess.ownerId) : persistedChatOwnerId(sessionId);
    if (!ownerId) return false;
    return assertSessionAccessible(
      { ownerId, participantIds: sess.participantIds },
      String(userId),
    );
  }

  // Same 404 for missing and not-owned on the write path, so an id
  // cannot be probed and nothing is compressed.
  function chatMemoryNotFound(res) {
    return res.status(404).json({ ok: false, error: "not_found" });
  }

  // One object for every GET that must not reveal a session. Missing and
  // not-owned share it, key for key, so the two responses are the same bytes.
  function zeroedChatMemoryStats() {
    return {
      ok: true,
      activeMessages: 0,
      totalMessagesProcessed: 0,
      compressionCycles: 0,
      memoryDtuCount: 0,
      megaCount: 0,
      topics: [],
      windowUtilization: `0/${ACTIVE_WINDOW}`,
    };
  }

  // GET /api/chat/memory/:sessionId — memory stats for the caller's own
  // session: counts and topics only, never message bodies (the
  // context-budget route's discipline). The client hook
  // (hooks/useConversationMemory.ts, mounted by PersistentChatRail on
  // every lens page) fetches this on session change; until this route
  // existed the fetch 404'd on ordinary lens loads (FIX-feed-002 /
  // FIX-transfer-005). A session the server has never seen is not an
  // error — it holds no server-side memory yet, so it reads as zeroed
  // stats in the same shape getSessionMemoryStats returns; this surface
  // never 404s during a normal load. A session the caller does not own
  // (including one with no owner at all, or whose owner lookup failed)
  // returns that same zeroed body, so a normal load stays quiet and an
  // id cannot be probed for someone else's counts or topics. Owner is
  // the in-memory ownerId, or chat_sessions.owner_id when the state
  // snapshot dropped ownerId. Participants already recorded on the
  // session still read real stats. No admin bypass.
  app.get("/api/chat/memory/:sessionId", auth, asyncHandler(async (req, res) => {
    try {
      const sessionId = String(req.params.sessionId || "");
      if (!sessionId) return res.status(400).json({ ok: false, error: "sessionId required" });
      const sess = STATE.sessions?.get?.(sessionId);
      if (!chatMemoryVisibleTo(sess, sessionId, req.user?.id)) {
        return res.json(zeroedChatMemoryStats());
      }
      return res.json(getSessionMemoryStats(STATE, sessionId));
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  }));

  // POST /api/chat/memory/:sessionId/compress — rolling-window compression
  // for the caller's own session. below_threshold stays a 200 no-op.
  // Missing and not-owned are 404 before any write. GET stays 200 so a
  // lens load of a never-seen session does not 404; this write does not.
  app.post("/api/chat/memory/:sessionId/compress", auth, chatRateLimit, asyncHandler(async (req, res) => {
    try {
      const sessionId = String(req.params.sessionId || "");
      if (!sessionId) return res.status(400).json({ ok: false, error: "sessionId required" });
      const sess = STATE.sessions?.get?.(sessionId);
      if (!chatMemoryVisibleTo(sess, sessionId, req.user?.id)) return chatMemoryNotFound(res);
      const out = await compressRollingWindow(STATE, sessionId, { userId: req.user?.id || null });
      const stats = getSessionMemoryStats(STATE, sessionId);
      return res.json({ ...out, sessionId, stats: stats.ok ? stats : null });
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  }));

  // GET /api/chat/context — returns assembled working set for debugging
  app.get("/api/chat/context", asyncHandler(async (req, res) => {
    try {
      const sessionId = String(req.query.sessionId || "default");
      const lens = String(req.query.lens || "chat");
      // Security audit 2026-07-30: this returned another user's assembled
      // working-set context for any supplied sessionId with no ownership
      // check at all — same owner/participant gate as /api/session/optin.
      const sess = STATE.sessions?.get?.(sessionId);
      if (sess && !assertSessionAccessible(sess, req.user?.id)) {
        return res.status(403).json({ ok: false, error: "session_forbidden" });
      }
      const out = await runMacro("chat", "context", { sessionId, lens }, makeCtx(req));
      return res.json(out);
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  }));

  // POST /api/chat/harvest — runs Phase 1 only, returns ranked DTU candidates
  app.post("/api/chat/harvest", auth, asyncHandler(async (req, res) => {
    try {
      const out = await runMacro("chat", "harvest", req.body, makeCtx(req));
      return res.json(out);
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  }));

  // GET /api/chat/summary/:sessionId — returns conversation summary DTU
  app.get("/api/chat/summary/:sessionId", asyncHandler(async (req, res) => {
    try {
      const sessionId = String(req.params.sessionId || "default");
      // Security audit 2026-07-30: same missing-ownership-check bug as
      // /api/chat/context above.
      const sess = STATE.sessions?.get?.(sessionId);
      if (sess && !assertSessionAccessible(sess, req.user?.id)) {
        return res.status(403).json({ ok: false, error: "session_forbidden" });
      }
      const out = await runMacro("chat", "summary", { sessionId }, makeCtx(req));
      return res.json(out);
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  }));

  // GET /api/chat/tools — list all tools available to the chat system
  app.get("/api/chat/tools", asyncHandler(async (req, res) => {
    try {
      const out = await runMacro("chat", "tools", {}, makeCtx(req));
      return res.json(out);
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  }));

  // POST /api/chat/forge/message — Forge DTU from chat message
  app.post("/api/chat/forge/message", auth, asyncHandler(async (req, res) => {
    try {
      const out = await runMacro("chat", "forge.message", req.body, makeCtx(req));
      return res.json(out);
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  }));

  // ── Forge Artifact Actions ────────────────────────────────────────────
  // POST /api/chat/forge/save — Save forged DTU to substrate
  app.post("/api/chat/forge/save", auth, asyncHandler(async (req, res) => {
    try {
      const out = await runMacro("chat", "forge.save", req.body, makeCtx(req));
      return res.json(out);
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  }));

  // POST /api/chat/forge/delete — Delete forged DTU completely
  app.post("/api/chat/forge/delete", auth, asyncHandler(async (req, res) => {
    try {
      const out = await runMacro("chat", "forge.delete", req.body, makeCtx(req));
      return res.json(out);
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  }));

  // POST /api/chat/forge/list — Save and list on marketplace
  app.post("/api/chat/forge/list", auth, asyncHandler(async (req, res) => {
    try {
      const out = await runMacro("chat", "forge.list", req.body, makeCtx(req));
      return res.json(out);
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  }));

  // POST /api/chat/forge/iterate — Iterate on existing forged artifact
  app.post("/api/chat/forge/iterate", auth, asyncHandler(async (req, res) => {
    try {
      const out = await runMacro("chat", "forge.iterate", req.body, makeCtx(req));
      return res.json(out);
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  }));

  // GET /api/chat/route/metrics — Chat router, forge, and accumulator metrics
  app.get("/api/chat/route/metrics", asyncHandler(async (req, res) => {
    try {
      const out = await runMacro("chat", "route.metrics", {}, makeCtx(req));
      return res.json(out);
    } catch (e) {
      return res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  }));

  app.post("/api/ask", asyncHandler(async (req, res) => {
    const errorId = uid("err");
    try {
      req.body = enforceRequestInvariants(req, req.body || {});
      req._concordMode = req.body.mode || "ask";
      const ctx = makeCtx(req);
      const out = await runMacro("ask","answer", req.body, ctx);
      kernelTick({ type: "USER_MSG", meta: { path: req.path }, signals: { benefit: out?.ok?0.25:0, error: out?.ok?0:0.25 } });
      return uiJson(
        res,
        _withAck(out, req, ["state","logs"], ["/api/state/latest","/api/logs"], null, { panel: "ask" }),
        req,
        { panel: "ask" }
      );
    } catch (e) {
      const msg = String(e?.message || e || "Unknown error");
      const out = { ok: false, error: msg, mode: req?.body?.mode || "ask", sessionId: req?._concordSessionId || req?.body?.sessionId, llmUsed: false };
      kernelTick({ type: "USER_MSG", meta: { path: req.path }, signals: { benefit: 0, error: 0.5 } });
      return uiJson(
        res,
        _withAck(out, req, ["logs"], ["/api/logs"], { id: errorId, status: "error" }, { panel: "ask", errorId }),
        req,
        { panel: "ask", errorId }
      );
    }
  }));
}
