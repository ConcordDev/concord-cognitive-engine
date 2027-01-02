// server/lib/godot-gateway.js
import { encodeFrame, decodeFrame, isBinaryFrame, encodeMove, decodeMove } from './binary-protocol.js';
//
// Godot Integration Phase 1 — raw-WebSocket gateway for a native Godot 4 world
// client. This is a SELF-CONTAINED module: it imports nothing from server.js and
// takes every collaborator (auth, user lookup, scene export, db) as an injected
// dependency, so it can be unit-tested against a bare http.createServer() with
// stub deps and mounted into the monolith later without touching this file.
//
// ── Honest-by-construction notes ────────────────────────────────────────────
//  * `ws` is imported below. It is pinned in server/package.json dependencies
//    (`"ws": "^8.21.2"`) — no longer a bare transitive. See
//    docs/GODOT_INTEGRATION.md.
//  * This module is DEAD CODE until mounted in server.js — nothing here runs at
//    boot on its own. Mounting is a later integration step (by design).
//  * Rate limiting: a per-client continuous-refill token bucket (the same
//    primitive the socket.io combat path uses — see socket-rate-limit.js)
//    gates handleMessage right after the byte-size check and before dispatch.
//    Exceeding the bucket gets an honest `rate_limited` error frame; the
//    connection is never closed for a single violation.
//  * The outbound envelope mirrors realtimeEmit's reserved fields (ts/_seq/_evt).
//    `_rid` is intentionally NOT populated on this path in Phase 1 — there is no
//    HTTP request to correlate a Godot socket frame against yet.
//
import { WebSocketServer } from "ws";
import { makeSocketRateLimiter } from "./socket-rate-limit.js";
import { allowedRole, withoutOwnerPowers } from "./key-power.js";
import { composeTwoBDialogue } from "./concordia-two-b.js";
import {
  handleGiftGive,
  handleSchemeIntervene,
  handlePartyRequest,
  handleInheritanceRequest,
  handleDodge,
  handleDungeonOpen,
  handleDungeonHit,
  handleRunStart,
} from "./concordia-play.js";
import {
  handleCharacterCreate,
  handleCharacterLoad,
  handleCharacterBind,
  handleCharacterUnbind,
  handleAgentPerceive,
  handleAgentIntent,
} from "./concordia-agent-body.js";
import { getWeather } from "./weather.js";
import { getWorldPhase, getDayPhase, WORLD_CLOCK_CONSTANTS } from "./world-clock.js";
import { packAaaSnapshot } from "./world-aaa-present.js";
import { explainNpc } from "./world-inspect.js";
import { getVillageGossipFeed } from "./npc-relationships.js";
import { getTombsForWorld } from "./npc-legacy.js";
import { listActiveBosses } from "./world-bosses.js";
import { snapshotCreatures, snapshotEcology } from "./concordia-creatures.js";
import { breakTheDay } from "./npc-interruptions.js";
import { notePlayerWorld } from "./world-loader.js";
import { listResidentsForGateway } from "./world-npc-snapshot.js";
import { dispatchConcordiaSystem, concordiaSystemCatalog, forgetConcordiaSystemUser } from "./concordia-integration-index.js";

const ROOM_RE = /^(world|user):[A-Za-z0-9_.-]{1,64}$/;

let _clientCounter = 0;
const nextClientId = () => `godot_${Date.now().toString(36)}_${(++_clientCounter).toString(36)}`;

/**
 * Mount a Godot WebSocket gateway onto an existing HTTP server.
 *
 * @param {import('http').Server} httpServer
 * @param {object} deps
 * @param {(token:string)=>({userId:string}|null|Promise)} deps.verifyToken  REQUIRED — validates a bearer token, returns `{userId}` (or throws/returns null on failure).
 * @param {(userId:string)=>({id:string,username?:string}|null|Promise)} deps.getUser REQUIRED — resolves a user record.
 * @param {(db:any, worldId:string)=>object} [deps.exportScene]  scene:request handler; omit → honest scene_export_unavailable.
 * @param {(db:any, worldId:string)=>object} [deps.exportKingdom]  kingdom:request handler; omit → honest kingdom_export_unavailable.
 * @param {(domain:string, name:string, input:object, ctx:object)=>object|Promise<object>} [deps.runMacro]
 *   lens:run handler. MUST be the real `runMacro` (or the HTTP-identical
 *   LENS_ACTIONS-then-runMacro wrapper). The gateway does NOT reimplement
 *   publicReadDomains or Chicken2 — those gates live inside runMacro. Omit →
 *   honest `lens_run_unavailable`. Never call without an actor: runMacro
 *   defaults a missing actor to `{role:"system", internal:true}`.
 * @param {(input:object)=>object|Promise<object>} [deps.composeDialogue]  dialogue:request → Concord 2B; omit → built-in composeTwoBDialogue.
 * @param {any} [deps.db]  passed verbatim to exportScene / exportKingdom.
 * @param {string} [deps.path="/godot-ws"]  upgrade path this gateway claims.
 * @param {()=>object} [deps.getHelloFlags]  optional Concordia client-flag provider (P0-20): when a mount supplies one, its returned object rides the hello as `flags`; when none is supplied the hello carries no flags key at all.
 * @param {(client:object, evt:string, data:object)=>void} [deps.onClientMessage]  fallback for unknown post-auth events.
 * @param {(client:object)=>void} [deps.onClientClose]  called when a socket closes (before it leaves its rooms).
 * @param {(verifyApiKeyPair:Function)} [deps.verifyApiKeyPair]  optional apiKey auth (see api-key note).
 * @param {number} [deps.authTimeoutMs=10000]
 * @param {number} [deps.heartbeatMs=25000]
 * @param {number} [deps.maxMessageBytes=65536]  our honest limit (ws maxPayload set to 2× this).
 * @param {number} [deps.rateLimitPerSec=20]  sustained per-client messages/sec (token-bucket refill rate).
 * @param {number} [deps.rateLimitBurst=30]  per-client token-bucket capacity (burst allowance above sustained rate).
 * @param {() => number} [deps.now]  injectable clock (ms) for the rate limiter, for deterministic tests.
 * @returns {{wss, emitToRoom, broadcast, joinRoomForClient, close, rooms, clients, getSeq}}
 */
export function mountGodotGateway(httpServer, deps = {}) {
  const {
    verifyToken,
    getUser,
    exportScene,
    exportKingdom,
    runMacro,
    composeDialogue = composeTwoBDialogue,
    db = null,
    path = "/godot-ws",
    onClientMessage = null,
    onClientClose = null,
    verifyApiKeyPair = null,
    getHelloFlags = null,
    getHelloExtras = null, // MA-01: optional sync hello extras (Unity matureEligible); absent = hello unchanged
    authTimeoutMs = 10_000,
    heartbeatMs = Number(process.env.CONCORD_GODOT_HEARTBEAT_MS) || 25_000,
    maxMissedPongs = Number(process.env.CONCORD_GODOT_MAX_MISSED_PONGS) || 2,
    maxMessageBytes = 64 * 1024,
    rateLimitPerSec = 20,
    rateLimitBurst = 30,
    now = () => Date.now(),
  } = deps;

  if (typeof verifyToken !== "function") throw new Error("godot-gateway: deps.verifyToken is required");
  if (typeof getUser !== "function") throw new Error("godot-gateway: deps.getUser is required");

  // Per-client token bucket, keyed by userId once authenticated (falls back to
  // the connection's clientId pre-auth, so an unauthenticated flood is capped
  // too). Same primitive as the socket.io combat path — continuous refill,
  // injectable clock for tests.
  const rateLimiter = makeSocketRateLimiter({ ratePerSec: rateLimitPerSec, burst: rateLimitBurst, now });

  // ws enforces maxPayload by closing 1009. We set it to 2× our limit so that a
  // frame between our 64KB limit and 128KB gets an honest `message_too_large`
  // error frame (connection survives) rather than an abrupt 1009 close.
  const wss = new WebSocketServer({ noServer: true, maxPayload: maxMessageBytes * 2 });

  // P0-20 (MST-W3-11): a mount may advertise Concordia client flags in the
  // hello via deps.getHelloFlags (the Unity bridge does — see
  // unity-bridge.js). Mounts that pass no provider — the Godot mount — get
  // the hello exactly as before: no flags key is added, so the Godot hello
  // stays byte-identical. A throwing or non-object provider advertises
  // nothing rather than breaking the hello.
  const helloWithFlags = (payload) => {
    let out = payload;
    if (typeof getHelloFlags === "function") {
      let flags = null;
      try { flags = getHelloFlags(); } catch { flags = null; }
      if (flags && typeof flags === "object") out = { ...out, flags };
    }
    // MA-01: mount-supplied hello extras (Unity: matureEligible).
    // No provider (Godot mount) = hello byte-identical as before.
    if (typeof getHelloExtras === "function") {
      let extras = null;
      try { extras = getHelloExtras(payload); } catch { extras = null; }
      if (extras && typeof extras === "object") out = { ...out, ...extras };
    }
    return out;
  };

  /** @type {Map<string, Set<object>>} room name → set of client states */
  const rooms = new Map();

  // MU-06 session resume (cf.mmo.resume, default off): when the mount's
  // hello flags advertise it, auth issues a resume token and a reconnect
  // presenting that token reattaches the same user + rooms. Presence is
  // deduped: the older socket is told session:superseded and closed, so
  // one user never has two live presences. Flag off (incl. the Godot
  // mount, which advertises no flags): no token, hello unchanged.
  const sessions = new Map(); // token -> { userId, rooms:Set, clientId }
  // MU-04 single position stream (cf.mmo.singleStream, default off):
  // userId -> owning clientId. The newest authenticated connection
  // supersedes; an older connection's player:move is refused with a
  // player:move:refused frame and never forwarded. Flag off: no owner
  // is recorded and every stream forwards exactly as before.
  const streamOwners = new Map();
  const flagOn = (name) => {
    if (typeof getHelloFlags !== "function") return false;
    try { return getHelloFlags()?.[name] === true; } catch { return false; }
  };
  const newSessionToken = () =>
    `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}${Math.random().toString(36).slice(2, 10)}`;
  function attachSession(client, resumeToken) {
    if (!flagOn("cf.mmo.resume")) return {};
    let sess = typeof resumeToken === "string" ? sessions.get(resumeToken) : null;
    const resumed = Boolean(sess && sess.userId === client.userId);
    if (!resumed) {
      sess = { userId: client.userId, rooms: new Set(), clientId: client.id };
      resumeToken = newSessionToken();
      sessions.set(resumeToken, sess);
    }
    // Dedupe presence: supersede any other live socket for this user.
    for (const other of [...clients]) {
      if (other !== client && other.authenticated && other.userId === client.userId
          && other.ws.readyState === other.ws.OPEN) {
        send(other.ws, "session:superseded", { reason: "resumed_elsewhere" });
        try { other.ws.close(4410, "session_superseded"); } catch { /* survive */ }
        leaveAllRooms(other);
      }
    }
    const resumedRooms = resumed ? [...sess.rooms] : [];
    for (const room of resumedRooms) if (ROOM_RE.test(room)) joinRoom(client, room);
    sess.clientId = client.id;
    client._sessionToken = resumeToken;
    return {
      sessionToken: resumeToken,
      resumed,
      resumedRooms,
      // P0-22/23 integration: after a resume the client re-fetches
      // server-owned state (player:state load) instead of trusting local.
      stateFetch: resumed ? ["player:state"] : [],
    };
  }
  /** @type {Set<object>} all live client states */
  const clients = new Set();

  // Monotonic outbound sequence, mirrors server.js's _eventSeqCounter.
  let gatewaySeq = 0;

  
/**
 * Detect binary-encoded move payload (has playerId, x, y, z, seq, ts at top level)
 */
function isBinaryMovePayload(p) {
  return p && typeof p === 'object' && typeof p.playerId === 'string'
    && typeof p.x === 'number' && typeof p.y === 'number' && typeof p.z === 'number'
    && typeof p.seq === 'number';
}

// ── Outbound envelope ─────────────────────────────────────────────────────
  // Every frame: { evt, data: { ...payload, ts, _seq, _evt } }. Reserved fields
  // mirror event-shapes.js RESERVED (ts/_seq/_rid/_evt); _rid omitted in Phase 1.
  function send(ws, evt, payload = {}, opts = {}) {
    if (!ws || ws.readyState !== ws.OPEN) return false;
    try {
      // Binary fast-path: when caller opts in (player:move) or client has
      // signaled binary support (ws._concordBinary = true), encode frame
      // without touching JSON.stringify on the 30Hz hot path.
      if (opts.binary || ws._concordBinary) {
        const buf = encodeFrame(opts.binary || 'evt', {
          evt,
          data: { ...payload, ts: new Date().toISOString(), _seq: ++gatewaySeq, _evt: evt },
        });
        ws.send(buf, { binary: true });
        return true;
      }
      // JSON fallback for clients not yet on binary
      const frame = JSON.stringify({
        evt,
        data: { ...payload, ts: new Date().toISOString(), _seq: ++gatewaySeq, _evt: evt },
      });
      ws.send(frame);
      return true;
    } catch {
      return false;
    }
  }

  // ── Room helpers ──────────────────────────────────────────────────────────
  function joinRoom(client, room) {
    let set = rooms.get(room);
    if (!set) { set = new Set(); rooms.set(room, set); }
    set.add(client);
    client.rooms.add(room);
  }
  function leaveRoom(client, room) {
    const set = rooms.get(room);
    if (set) { set.delete(client); if (set.size === 0) rooms.delete(room); }
    client.rooms.delete(room);
  }
  function leaveAllRooms(client) {
    for (const room of [...client.rooms]) leaveRoom(client, room);
  }

  /** @type {Map<string, Set<object>>} visitId → clients in a proximity-voice cell */
  const voiceRooms = new Map();
  const VOICE_VISIT_RE = /^concordia:[A-Za-z0-9_.-]{1,64}:-?\d+:-?\d+$/;

  function voicePeers(visitId, except) {
    const set = voiceRooms.get(visitId);
    if (!set) return [];
    const out = [];
    for (const c of set) {
      if (c !== except && c.ws && c.ws.readyState === c.ws.OPEN) out.push(c);
    }
    return out;
  }

  function joinVoice(client, visitId) {
    if (!VOICE_VISIT_RE.test(visitId)) return { ok: false, reason: "invalid_visit" };
    if (!client.voiceRooms) client.voiceRooms = new Set();
    if (client.voiceRooms.has(visitId)) {
      return { ok: true, visitId, peers: voicePeers(visitId, client).map((c) => c.id) };
    }
    let set = voiceRooms.get(visitId);
    if (!set) { set = new Set(); voiceRooms.set(visitId, set); }
    const peers = voicePeers(visitId, client);
    set.add(client);
    client.voiceRooms.add(visitId);
    send(client.ws, "webrtc:peer-list", {
      visitId,
      peers: peers.map((c) => c.id),
      signalling: true,
      media: false,
    });
    for (const peer of peers) {
      send(peer.ws, "webrtc:peer-joined", { visitId, peerId: client.id });
    }
    return { ok: true, visitId };
  }

  function leaveVoice(client, visitId) {
    const set = voiceRooms.get(visitId);
    if (set) {
      set.delete(client);
      if (set.size === 0) voiceRooms.delete(visitId);
      else {
        for (const peer of set) {
          send(peer.ws, "webrtc:peer-left", { visitId, peerId: client.id });
        }
      }
    }
    client.voiceRooms?.delete(visitId);
  }

  function leaveAllVoice(client) {
    for (const visitId of [...(client.voiceRooms || [])]) leaveVoice(client, visitId);
  }

  function relayVoice(client, evt, data) {
    const visitId = typeof data.visitId === "string" ? data.visitId : "";
    if (!VOICE_VISIT_RE.test(visitId)) {
      send(client.ws, "webrtc:error", { reason: "invalid_visit", visitId });
      return;
    }
    if (!client.voiceRooms?.has(visitId)) {
      send(client.ws, "webrtc:error", { reason: "not_in_visit", visitId });
      return;
    }
    const payload = { visitId, fromPeerId: client.id };
    if (data.sdp !== undefined) payload.sdp = data.sdp;
    if (data.candidate !== undefined) payload.candidate = data.candidate;
    const target = typeof data.target === "string" ? data.target : "";
    const peers = voicePeers(visitId, client);
    for (const peer of peers) {
      if (target && peer.id !== target) continue;
      send(peer.ws, evt, payload);
    }
  }

  // Godot Integration Phase 4 (D19 — live system preview). Lets an injected
  // `onClientMessage` handler (server.js's `_onGodotClientMessage`) join a
  // CLIENT'S connection into a real world room from server-side code, the
  // same room `room:join` already lets the client ask for itself. This is
  // what makes a design-mode client that references a live world (e.g. a
  // `design_command` action carrying a worldId) start receiving the SAME
  // realtime traffic (combat:impact, world:sonic-pulse, quest events, ...)
  // any play-mode client in that world already gets via emitToRoom above —
  // no parallel "design preview" event stream, just the real world room.
  // Returns false (no-op) for an invalid room shape or a missing client —
  // never throws, since a hiccup here must never break the caller's macro
  // dispatch.
  function joinRoomForClient(client, room) {
    if (!client || typeof room !== "string" || !ROOM_RE.test(room)) return false;
    joinRoom(client, room);
    return true;
  }

  /** Fan out an enveloped frame to every OPEN socket joined to `room`. */
  function emitToRoom(room, evt, payload = {}) {
    const set = rooms.get(room);
    if (!set) return 0;
    let n = 0;
    for (const client of set) {
      if (send(client.ws, evt, payload)) n++;
    }
    return n;
  }

  /** Global fan-out to every authenticated OPEN socket. */
  function broadcast(evt, payload = {}) {
    let n = 0;
    for (const client of clients) {
      if (client.authenticated && send(client.ws, evt, payload)) n++;
    }
    return n;
  }

  function readCookie(header, name) {
    if (typeof header !== "string" || !header) return null;
    for (const part of header.split(";")) {
      const eq = part.indexOf("=");
      if (eq < 0) continue;
      if (part.slice(0, eq).trim() !== name) continue;
      const raw = part.slice(eq + 1).trim();
      try { return decodeURIComponent(raw) || null; } catch { return raw || null; }
    }
    return null;
  }

  // ── Auth ──────────────────────────────────────────────────────────────────
  async function tryAuth(client, data) {
    const token = data && typeof data.token === "string" ? data.token : null;
    const apiKey = data && typeof data.apiKey === "string" ? data.apiKey : null;

    if (token) {
      let res;
      try {
        res = await verifyToken(token, {
          remoteAddress: client.ws?._socket?.remoteAddress || "",
          forwarded: client.forwarded === true,
          cookieToken: client.cookieToken || null,
        });
      } catch {
        res = null;
      }
      const userId = res && res.userId ? res.userId : null;
      if (!userId) return { ok: false, reason: "invalid_token" };
      let user;
      try {
        user = await getUser(userId);
      } catch {
        user = null;
      }
      if (!user) return { ok: false, reason: "user_not_found" };
      return { ok: true, userId, username: user.username || null };
    }

    if (apiKey) {
      // apiKey auth only if the integration wired the injected verifier
      // (server.js mounts verifyApiKeyPair = AuthDB.getAllApiKeys + verifyApiKey).
      // Without it (standalone unit tests), return an honest unavailable reason.
      if (typeof verifyApiKeyPair !== "function") {
        return { ok: false, reason: "api_key_auth_unavailable" };
      }
      let res;
      try {
        res = await verifyApiKeyPair(apiKey);
      } catch {
        res = null;
      }
      const userId = res && res.userId ? res.userId : null;
      if (!userId) return { ok: false, reason: "invalid_api_key" };
      let user;
      try {
        user = await getUser(userId);
      } catch {
        user = null;
      }
      if (!user) return { ok: false, reason: "user_not_found" };
      return { ok: true, userId, username: user.username || null, limitedKey: res.limitedKey === true };
    }

    return { ok: false, reason: "no_credentials" };
  }

  // ── Message handling ──────────────────────────────────────────────────────
  async function handleMessage(client, raw) {
    // Pre-check our own byte limit BEFORE parse: a frame at/under ws's 2× maxPayload
    // but over our honest limit gets a clean error frame, connection survives.
    const byteLen = raw && typeof raw.length === "number"
      ? raw.length
      : Buffer.byteLength(String(raw));
    if (byteLen > maxMessageBytes) {
      send(client.ws, "error", { reason: "message_too_large", limit: maxMessageBytes, received: byteLen });
      return;
    }

    // Rate limit BEFORE dispatch: a per-client continuous-refill token bucket,
    // keyed by userId. Pre-auth (client.userId is still null) every
    // not-yet-authenticated connection shares one anonymous bucket — a cheap
    // cap on unauthenticated flood — and each user gets their own bucket the
    // instant they authenticate. Exceeding it drops the frame with an honest
    // error — never closes the socket for a single violation (a scripted or
    // misbehaving Godot client can otherwise flood parse + dispatch work
    // straight through).
    if (!rateLimiter.tryConsume(client.userId)) {
      const tokens = rateLimiter.peek(client.userId);
      const deficit = Math.max(0, 1 - tokens);
      const retryAfterMs = Math.ceil((deficit / rateLimitPerSec) * 1000);
      send(client.ws, "error", { reason: "rate_limited", retryAfterMs });
      return;
    }

    let msg;
    try {
      // Binary fast-path: if the first byte isn't '{' treat as length-prefixed binary frame
      const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
      if (isBinaryFrame(buf)) {
        const decoded = decodeFrame(buf);
        if (!decoded) {
          send(client.ws, "error", { reason: "malformed_binary" });
          return;
        }
        msg = decoded.payload;
        // Mark client as binary-capable for future sends (saves JSON.stringify on hot path)
        client.ws._concordBinary = true;
      } else {
        msg = JSON.parse(buf.toString());
      }
    } catch {
      send(client.ws, "error", { reason: "malformed_json" });
      return; // survive
    }
    if (!msg || typeof msg !== "object") {
      send(client.ws, "error", { reason: "malformed_json" });
      return;
    }

    // For binary move packets, decoded.payload IS the move struct (no evt/data wrapper)
    if (isBinaryMovePayload(msg)) {
      client.ws._lastBinaryMove = msg;
      msg = { evt: "player:move", data: msg };
    }

    const evt = typeof msg.evt === "string" ? msg.evt : null;
    const data = msg.data && typeof msg.data === "object" ? msg.data : {};

    // ── Pre-auth: only "auth" is accepted ──
    if (!client.authenticated) {
      if (evt !== "auth") {
        send(client.ws, "error", { reason: "auth_required" });
        client.ws.close(4401, "auth_required");
        return;
      }
      const result = await tryAuth(client, data);
      if (!result.ok) {
        send(client.ws, "auth:error", { reason: result.reason });
        client.ws.close(4401, "auth_failed");
        return;
      }
      client.authenticated = true;
      client.userId = result.userId;
      client.limitedKey = result.limitedKey === true;
      client.username = result.username;
      if (client._authTimer) { clearTimeout(client._authTimer); client._authTimer = null; }
      joinRoom(client, `user:${result.userId}`);
      if (flagOn("cf.mmo.singleStream")) streamOwners.set(result.userId, client.id);
      const sessionFields = attachSession(client,
        typeof data.resumeToken === "string" ? data.resumeToken : null);
      send(client.ws, "hello", helloWithFlags({
        clientId: client.id,
        authenticated: true,
        userId: result.userId,
        username: result.username,
        ...sessionFields,
      }));
      return;
    }

    // ── Post-auth events ──
    switch (evt) {
      case "ping":
        send(client.ws, "pong", {});
        return;

      case "auth":
        // Already authenticated; idempotent ack (do not re-auth).
        send(client.ws, "hello", helloWithFlags({
          clientId: client.id,
          authenticated: true,
          userId: client.userId,
          username: client.username,
        }));
        return;

      case "room:join": {
        const room = typeof data.room === "string" ? data.room : "";
        if (!ROOM_RE.test(room)) {
          send(client.ws, "room:error", { reason: "invalid_room", room });
          return;
        }
        if (room.startsWith("user:") && room !== `user:${client.userId}`) {
          send(client.ws, "room:error", { reason: "forbidden_room", room });
          return;
        }
        joinRoom(client, room);
        if (client._sessionToken) sessions.get(client._sessionToken)?.rooms.add(room);
        send(client.ws, "room:joined", { room });
        return;
      }

      case "room:leave": {
        const room = typeof data.room === "string" ? data.room : "";
        leaveRoom(client, room);
        if (client._sessionToken) sessions.get(client._sessionToken)?.rooms.delete(room);
        send(client.ws, "room:left", { room });
        return;
      }

      case "scene:request": {
        const worldId = typeof data.worldId === "string" ? data.worldId : "";
        const stampWorld = () => {
          if (worldId && client.userId) {
            try { notePlayerWorld(db, client.userId, worldId); }
            catch { /* stub deps / missing table — scene:data still sent */ }
          }
        };
        if (typeof exportScene !== "function" || !db) {
          send(client.ws, "scene:data", { ok: false, reason: "scene_export_unavailable" });
          stampWorld();
          return;
        }
        let scene;
        try {
          scene = await exportScene(db, worldId);
        } catch (e) {
          send(client.ws, "scene:data", { ok: false, reason: "scene_export_failed", error: String(e?.message || e) });
          stampWorld();
          return;
        }
        // Passthrough verbatim, including honest {ok:false,...} failures. Never fabricate a scene.
        send(client.ws, "scene:data", scene);
        // Interest-set stamp. Unity SoftEnter/Travel send scene:request;
        // getActiveWorldForPlayer must follow or kernel systems stay on Hub.
        stampWorld();
        return;
      }

      case "kingdom:request": {
        const worldId = typeof data.worldId === "string" ? data.worldId : "";
        if (typeof exportKingdom !== "function") {
          send(client.ws, "kingdom:data", { ok: false, reason: "kingdom_export_unavailable" });
          return;
        }
        let kingdom;
        try {
          kingdom = await exportKingdom(db, worldId);
        } catch (e) {
          send(client.ws, "kingdom:data", { ok: false, reason: "kingdom_export_failed", error: String(e?.message || e) });
          return;
        }
        send(client.ws, "kingdom:data", kingdom);
        return;
      }

      case "gift:give": {
        const result = handleGiftGive(db, client.userId, data);
        send(client.ws, "gift:result", result);
        return;
      }

      case "character:create": {
        send(client.ws, "character:created", handleCharacterCreate(db, client.userId, data));
        return;
      }
      case "character:load": {
        send(client.ws, "character:loaded", handleCharacterLoad(db, client.userId, data));
        return;
      }
      case "character:bind": {
        send(client.ws, "character:bound", handleCharacterBind(db, client.userId, data));
        return;
      }
      case "character:unbind": {
        send(client.ws, "character:unbound", handleCharacterUnbind(db, client.userId, data));
        return;
      }
      case "agent:perceive": {
        send(client.ws, "agent:perceived", handleAgentPerceive(db, client.userId, data));
        return;
      }
      case "agent:intent": {
        send(client.ws, "agent:intent:ack", handleAgentIntent(db, client.userId, data));
        return;
      }

      case "scheme:intervene": {
        const result = handleSchemeIntervene(db, client.userId, data);
        send(client.ws, "scheme:intervened", result);
        return;
      }

      case "party:request": {
        const result = handlePartyRequest(client.userId, data);
        send(client.ws, "party:data", result);
        return;
      }

      case "inheritance:request": {
        const result = handleInheritanceRequest(db, data);
        send(client.ws, "inheritance:data", result);
        return;
      }

      case "npc:attack": {
        // P0-14: one NPC strike on this player, resolved by the same
        // lib/npc-attack.js the REST route uses. The ack carries the
        // REST body verbatim plus status; the client records it
        // (ServerStrikeAck) and applies nothing locally.
        // The server's own handler answers when there is one: it reads the
        // world from the player's live position and cleans the creature id.
        // This branch is for a gateway mounted without it.
        if (typeof onClientMessage === "function") {
          try { onClientMessage(client, evt, data); } catch { /* never take down gateway */ }
          return;
        }
        const npcId = typeof data.npcId === "string" ? data.npcId : "";
        const worldId = typeof data.worldId === "string" ? data.worldId : "";
        if (!npcId) { send(client.ws, "npc:attack:ack", { ok: false, reason: "missing_npc", status: 400 }); return; }
        if (!worldId) { send(client.ws, "npc:attack:ack", { ok: false, reason: "missing_world", status: 400 }); return; }
        if (!db) { send(client.ws, "npc:attack:ack", { ok: false, reason: "no_gateway", status: 503 }); return; }
        try {
          const { resolveNpcAttackOnPlayer } = await import("./npc-attack.js");
          const { status, body } = await resolveNpcAttackOnPlayer(db, { worldId, userId: client.userId, npcId });
          send(client.ws, "npc:attack:ack", { ...body, status });
        } catch (e) {
          send(client.ws, "npc:attack:ack", { ok: false, reason: "npc_attack_failed", error: String(e?.message || e), status: 500 });
        }
        return;
      }

      case "player:state": {
        // P0-23 last safe world/position. Flag FF_PLAYER_STATE
        // default off: refuse and store nothing. userId is the
        // authenticated socket's, never the payload's.
        try {
          const ps = await import("./concordia-player-state.js");
          if (!ps.playerStateEnabled()) {
            send(client.ws, "player:state:ack", { ok: false, reason: "flag_off", status: 403 });
            return;
          }
          if (!db) { send(client.ws, "player:state:ack", { ok: false, reason: "no_gateway", status: 503 }); return; }
          const action = typeof data.action === "string" ? data.action : "";
          if (action === "save") {
            send(client.ws, "player:state:ack",
              ps.savePlayerState(db, client.userId, {
                worldId: data.worldId, position: data.position, yaw: data.yaw,
              }));
          } else if (action === "load") {
            send(client.ws, "player:state:ack", ps.getPlayerState(db, client.userId));
          } else {
            send(client.ws, "player:state:ack", { ok: false, reason: "invalid_action", status: 400 });
          }
        } catch (e) {
          send(client.ws, "player:state:ack",
            { ok: false, reason: "player_state_failed", error: String(e?.message || e), status: 500 });
        }
        return;
      }

      case "combat:dodge": {
        const result = handleDodge(client.userId, data);
        send(client.ws, "combat:dodge:ack", result);
        return;
      }

      case "dungeon:open": {
        const result = handleDungeonOpen(db, client.userId, data);
        send(client.ws, "dungeon:data", result);
        return;
      }

      case "dungeon:hit": {
        const result = handleDungeonHit(db, client.userId, data);
        send(client.ws, "dungeon:hit:ack", result);
        return;
      }

      case "run:start": {
        const result = handleRunStart(db, client.userId, data);
        send(client.ws, "run:data", result);
        return;
      }

      case "npc:residents": {
        // The world's living, named NPCs, so a game client's population is
        // the server's people rather than invented extras. Public fields only.
        const worldId = typeof data.worldId === "string" ? data.worldId : "";
        if (!worldId) {
          send(client.ws, "npc:residents", { ok: false, reason: "missing_world" });
          return;
        }
        const residents = listResidentsForGateway(db, worldId, { limit: data.limit });
        send(client.ws, "npc:residents", { ok: true, worldId, residents, count: residents.length });
        return;
      }

      case "world:snapshot": {
        // Phase 2 — clock + weather reads that never go through runMacro.
        // Same public-read surface as GET /api/world/clock and
        // GET /api/world/weather/:worldId (Gate 1 allowlisted). Authenticated
        // WS is stricter-or-equal. Missing worldId is an honest failure, never
        // a fabricated climate.
        const worldId = typeof data.worldId === "string" ? data.worldId : "";
        if (!worldId) {
          send(client.ws, "world:snapshot", { ok: false, reason: "missing_world" });
          return;
        }
        try {
          const phase = getWorldPhase();
          const weather = getWeather(worldId);
          const gossipRows = getVillageGossipFeed(db, worldId, { limit: 8 }) || [];
          const tombRows = getTombsForWorld(db, worldId, 8) || [];
          const bossRows = listActiveBosses(db, worldId) || [];
          const extra = packAaaSnapshot(db, worldId, { userId: client.userId });
          send(client.ws, "world:snapshot", {
            ok: true,
            worldId,
            clock: {
              phase,
              segment: getDayPhase(phase),
              dayLengthMs: WORLD_CLOCK_CONSTANTS.dayLengthMs,
            },
            weather: weather && typeof weather === "object"
              ? {
                  type: weather.type,
                  intensity: weather.intensity,
                  windDirection: weather.windDirection,
                  since: weather.since,
                }
              : null,
            gossip: gossipRows.map((r) => ({
              summary: r.summary || "",
              kind: r.event_kind || "",
              relation: r.relationship_kind || "",
              npcA: r.npc_a_id || "",
              npcB: r.npc_b_id || "",
            })),
            tombs: tombRows.map((r) => ({
              npcId: r.npc_id || "",
              lastWords: r.last_words || "",
              x: r.tomb_x,
              z: r.tomb_z,
            })),
            bosses: bossRows.map((r) => ({
              activeId: r.id || "",
              scheduleId: r.schedule_id || "",
              bossTemplate: r.boss_template || "",
              difficultyTier: r.difficulty_tier || "",
            })),
            gear: snapshotGear(db, client.userId),
            chronicles: snapshotChronicles(db, worldId),
            creatures: snapshotCreatures(db, worldId),
            ecology: snapshotEcology(db, worldId),
            ...extra,
          });
        } catch (e) {
          send(client.ws, "world:snapshot", {
            ok: false,
            reason: "snapshot_failed",
            error: String(e?.message || e),
          });
        }
        return;
      }

      case "lens:run": {
        // Phase 1 of docs/CONCORDIA_UNITY_WIRING_PLAN.md — one verb covers
        // the entire /api/lens/* macro surface. Permission gates are the
        // load-bearing part: this case MUST NOT reimplement Gate 2 or Gate 3.
        // It forwards to deps.runMacro with an HTTP-shaped ctx (path
        // `/api/lens/run`, method POST, authenticated actor) so the same
        // three gates the REST route runs, run here. A missing actor would
        // make runMacro default to system/internal — never omit it.
        if (typeof runMacro !== "function") {
          send(client.ws, "lens:result", { ok: false, reason: "lens_run_unavailable" });
          return;
        }
        const domain = typeof data.domain === "string" ? data.domain : "";
        // Same alias rule as POST /api/lens/run: `action` wins, then `name`.
        const name = typeof data.action === "string"
          ? data.action
          : (typeof data.name === "string" ? data.name : "");
        if (!domain || !name) {
          send(client.ws, "lens:result", { ok: false, reason: "domain_and_name_required" });
          return;
        }
        const input = data.input && typeof data.input === "object" && !Array.isArray(data.input)
          ? data.input
          : {};
        // Resolve the account's real role (like /api/lens/run and MCP do) so
        // role-gated handlers see the operator as the operator in-game too;
        // anything unresolvable stays a plain "user".
        let role = "user";
        try {
          const row = db?.prepare?.("SELECT role FROM users WHERE id = ?").get(client.userId);
          if (row?.role) role = allowedRole(String(row.role));
        } catch { /* keep "user" */ }
        // Echoed so a client can await one specific reply (Unity LensRunAwait).
        const requestId = typeof data.requestId === "string" ? data.requestId.slice(0, 64) : undefined;
        const ctx = {
          actor: {
            userId: client.userId,
            id: client.userId,
            role,
            kind: "user",
            scopes: ["read", "write"],
          },
          userId: client.userId,
          db,
          reqMeta: { path: "/api/lens/run", method: "POST" },
        };
        try {
          const result = await runMacro(domain, name, input, ctx);
          const payload = result && typeof result === "object"
            ? result
            : { ok: false, reason: "lens_run_failed" };
          send(client.ws, "lens:result", {
            ...payload,
            lensDomain: domain,
            lensName: name,
            ...(requestId ? { requestId } : {}),
          });
        } catch (e) {
          const msg = String(e?.message || e);
          send(client.ws, "lens:result", {
            ok: false,
            reason: msg.startsWith("forbidden") ? "forbidden" : "lens_run_failed",
            error: msg,
            ...(requestId ? { requestId } : {}),
          });
        }
        return;
      }

      case "dialogue:request": {
        const requestId = typeof data.requestId === "string" ? data.requestId : "";
        if (typeof composeDialogue !== "function") {
          send(client.ws, "dialogue:data", { ok: false, reason: "dialogue_unavailable", requestId });
          return;
        }
        try {
          const result = await composeDialogue({
            db,
            userId: client.userId,
            worldId: typeof data.worldId === "string" ? data.worldId : "",
            npcId: typeof data.npcId === "string" ? data.npcId : "",
            npcName: typeof data.npcName === "string" ? data.npcName : "",
            line: typeof data.line === "string" ? data.line : "",
            text: typeof data.text === "string" ? data.text : "",
            requestId,
          });
          // Talking holds them where they are, as it does on the web.
          if (result?.ok) breakTheDay(db, { worldId: data.worldId, what: "talk", targetIds: [data.npcId], actorId: client.userId });
          send(client.ws, "dialogue:data", result && typeof result === "object"
            ? result
            : { ok: false, reason: "dialogue_failed", requestId });
        } catch (e) {
          send(client.ws, "dialogue:data", {
            ok: false,
            reason: "dialogue_failed",
            requestId,
            error: String(e?.message || e),
          });
        }
        return;
      }

      case "inspect:request": {
        const npcId = typeof data.npcId === "string" ? data.npcId : "";
        const requestId = typeof data.requestId === "string" ? data.requestId : "";
        if (!npcId) {
          send(client.ws, "inspect:data", { ok: false, reason: "missing_npc", requestId });
          return;
        }
        try {
          const explained = explainNpc(db, npcId, {
            viewerId: client.userId,
            worldId: typeof data.worldId === "string" ? data.worldId : "",
          });
          send(client.ws, "inspect:data", { ...explained, requestId });
        } catch (e) {
          send(client.ws, "inspect:data", {
            ok: false,
            reason: "inspect_failed",
            requestId,
            error: String(e?.message || e),
          });
        }
        return;
      }

      case "webrtc:join": {
        const visitId = typeof data.visitId === "string" ? data.visitId : "";
        const r = joinVoice(client, visitId);
        if (!r.ok) send(client.ws, "webrtc:error", { reason: r.reason, visitId });
        return;
      }

      case "webrtc:leave": {
        const visitId = typeof data.visitId === "string" ? data.visitId : "";
        leaveVoice(client, visitId);
        send(client.ws, "webrtc:left", { visitId });
        return;
      }

      case "webrtc:offer":
        relayVoice(client, "webrtc:offer", data);
        return;
      case "webrtc:answer":
        relayVoice(client, "webrtc:answer", data);
        return;
      case "webrtc:ice":
        relayVoice(client, "webrtc:ice", data);
        return;

      case "concordia:systems": {
        // Integration catalog: which headless systems are wired through
        // the shared consumer, with their flags/actions. Read-only.
        // Pass 3: master gate cf.net.systemClient enforced server-side;
        // flag-off refuses by name and lists nothing.
        const catalogRequestId = typeof data.requestId === "string" ? data.requestId.slice(0, 64) : undefined;
        if (!flagOn("cf.net.systemClient")) {
          send(client.ws, "concordia:systems:result", {
            ok: false, reason: "flag_off", flag: "cf.net.systemClient",
            systems: [], requestId: catalogRequestId,
          });
          return;
        }
        send(client.ws, "concordia:systems:result", {
          ok: true, systems: concordiaSystemCatalog(),
          requestId: catalogRequestId,
        });
        return;
      }

      case "concordia:system": {
        // Integration consumer: authenticated dispatch to a flag-gated
        // Concordia system module. userId is the socket's, never payload.
        const requestId = typeof data.requestId === "string" ? data.requestId.slice(0, 64) : undefined;
        let flags = {};
        try { flags = (typeof getHelloFlags === "function" && getHelloFlags()) || {}; } catch { flags = {}; }
        const result = await dispatchConcordiaSystem({
          db,
          userId: client.userId,
          worldId: typeof data.worldId === "string" ? data.worldId : null,
          system: typeof data.system === "string" ? data.system : "",
          action: typeof data.action === "string" ? data.action : "",
          input: data.input && typeof data.input === "object" && !Array.isArray(data.input) ? data.input : {},
          flags,
          requireMasterFlag: true,
        });
        send(client.ws, "concordia:system:result", { ...result, requestId });
        return;
      }

      case "player:move": {
        // MU-04: enforce one position stream per user when flagged on.
        if (flagOn("cf.mmo.singleStream")
            && streamOwners.get(client.userId) !== client.id) {
          client._refusedMoves = (client._refusedMoves || 0) + 1;
          send(client.ws, "player:move:refused", {
            reason: "superseded_stream", refusedMoves: client._refusedMoves,
          });
          return;
        }
        if (typeof onClientMessage === "function") {
          try { onClientMessage(client, evt, data); } catch { /* never take down gateway */ }
          return;
        }
        send(client.ws, "error", { reason: "unknown_evt", evt });
        return;
      }

      default: {
        if (typeof onClientMessage === "function") {
          try {
            onClientMessage(client, evt, data);
          } catch {
            // onClientMessage must never take down the gateway.
          }
          return;
        }
        send(client.ws, "error", { reason: "unknown_evt", evt });
      }
    }
  }

  // ── Connection setup ──────────────────────────────────────────────────────
  function onConnection(ws, req) {
    const headers = req?.headers || {};
    const client = {
      id: nextClientId(),
      ws,
      // A proxy in front (nginx, a tunnel) makes every visitor's socket read
      // 127.0.0.1. Any forwarding header means this is not a direct local client.
      forwarded: Boolean(headers["x-forwarded-for"] || headers.forwarded
        || headers["x-real-ip"] || headers["cf-connecting-ip"]),
      // The web build's login is the site's httpOnly cookie, sent on the upgrade.
      cookieToken: readCookie(headers.cookie, "concord_auth"),
      authenticated: false,
      userId: null,
      username: null,
      rooms: new Set(),
      isAlive: true,
      _authTimer: null,
    };
    clients.add(ws.__client = client);

    // Auth timeout: unauthenticated sockets are reaped after authTimeoutMs.
    client._authTimer = setTimeout(() => {
      try {
        if (!client.authenticated && ws.readyState === ws.OPEN) {
          send(ws, "auth:error", { reason: "auth_timeout" });
          ws.close(4408, "auth_timeout");
        }
      } catch { /* survive */ }
    }, authTimeoutMs);
    if (client._authTimer.unref) client._authTimer.unref();

    // Serialize per-socket. handleMessage is async (tryAuth awaits
    // verifyToken); a fire-and-forget Promise.resolve lets the WebGL
    // AfterOpen burst (auth + scene:request in one tick) race 4401.
    let msgChain = Promise.resolve();
    ws.on("message", (raw) => {
      msgChain = msgChain
        .then(() => (client.limitedKey ? withoutOwnerPowers(() => handleMessage(client, raw)) : handleMessage(client, raw)))
        .catch(() => { /* survive */ });
    });

    ws.on("pong", () => { client.isAlive = true; });

    // ws emits 'error' on protocol violations (e.g. 1009 oversized past 2× limit);
    // catching it keeps the SERVER process alive. The socket itself may close.
    ws.on("error", () => { /* survive; per-socket only */ });

    ws.on("close", () => {
      if (client._authTimer) { clearTimeout(client._authTimer); client._authTimer = null; }
      // Let the server release per-socket state (e.g. a world host registration)
      // BEFORE the client leaves its rooms, so it can still notify them.
      if (typeof onClientClose === "function") {
        try { onClientClose(client); } catch { /* must never take down the gateway */ }
      }
      leaveAllRooms(client);
      leaveAllVoice(client);
      clients.delete(client);
      // Integration consumer state is per user/world; forget it only when
      // no other live authenticated socket for this user remains (resume
      // sockets keep their state).
      if (client.userId && ![...clients].some((c) => c.authenticated && c.userId === client.userId)) {
        try { forgetConcordiaSystemUser(client.userId); } catch { /* survive */ }
      }
    });
  }

  wss.on("connection", onConnection);

  // ── Upgrade filtering: only claim OUR path so we can coexist with socket.io's
  // engine.io upgrade handling at integration time. We destroy nothing else's socket.
  function onUpgrade(req, socket, head) {
    let pathname;
    try {
      // @env-config-ok: `http://localhost` here is only a dummy base for the WHATWG
      // URL parser — req.url is a relative path and only `.pathname` is read; nothing
      // is ever connected to this "host". Standard Node idiom for parsing a path.
      pathname = new URL(req.url, "http://localhost").pathname;
    } catch {
      return; // not ours; let another handler deal with it
    }
    if (pathname !== path) return; // NOT our path — do not touch this upgrade
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  }
  httpServer.on("upgrade", onUpgrade);

  // ── Heartbeat reaper: ping every heartbeatMs; terminate after
  // maxMissedPongs consecutive missed pongs. The old one-strike version
  // (terminate on the FIRST missed pong ≈ 25s effective timeout) was tighter
  // than socket.io's 60s pingTimeout on the same server, and had a false-kill
  // mode: after a long event-loop stall, Node runs expired TIMERS before
  // draining pending socket I/O — so the overdue reaper tick saw
  // isAlive=false and terminated clients whose pongs were sitting unread in
  // the socket buffer. Every Godot client dropped before any web client did,
  // on every stall. Two strikes ≈ 50s tolerance, matching socket.io's budget.
  const heartbeat = setInterval(() => {
    for (const client of clients) {
      const ws = client.ws;
      if (client.isAlive === false) {
        client.missedPongs = (client.missedPongs || 0) + 1;
        if (client.missedPongs >= maxMissedPongs) {
          try { ws.terminate(); } catch { /* survive */ }
          continue;
        }
      } else {
        client.missedPongs = 0;
      }
      client.isAlive = false;
      try { ws.ping(); } catch { /* survive */ }
    }
  }, heartbeatMs);
  if (heartbeat.unref) heartbeat.unref();

  function close() {
    clearInterval(heartbeat);
    httpServer.removeListener("upgrade", onUpgrade);
    for (const client of clients) {
      try { client.ws.close(1001, "gateway_closing"); } catch { /* survive */ }
    }
    try { wss.close(); } catch { /* survive */ }
    rooms.clear();
    clients.clear();
  }

  return {
    wss,
    emitToRoom,
    broadcast,
    joinRoomForClient,
    close,
    rooms,
    clients,
    getSeq: () => gatewaySeq,
  };
}

/** Read-only equipped affixes. Never inserts a default loadout row. Empty stays []. */
function snapshotGear(db, userId) {
  if (!db || !userId) return [];
  try {
    const row = db.prepare(`SELECT * FROM player_equipment WHERE user_id = ?`).get(userId);
    if (!row) return [];
    const slots = [
      ["rightHand", row.right_hand_id],
      ["leftHand", row.left_hand_id],
      ["head", row.head_id],
      ["body", row.body_id],
      ["accessory", row.accessory_id],
    ];
    const items = [];
    for (const [slot, invId] of slots) {
      if (!invId) continue;
      const it = db.prepare(
        `SELECT id, item_name, affixes_json FROM player_inventory WHERE id = ? AND user_id = ?`,
      ).get(invId, userId);
      if (!it) continue;
      let affixes = [];
      try {
        const parsed = JSON.parse(it.affixes_json || "[]");
        if (Array.isArray(parsed)) {
          affixes = parsed.map((a) => ({
            id: a.id || "",
            label: a.label || "",
            stat: a.stat || "",
            value: a.value,
            element: a.element || null,
          }));
        }
      } catch { affixes = []; }
      items.push({
        id: String(it.id),
        name: it.item_name || "",
        slot,
        affixes,
      });
    }
    return items;
  } catch { return []; }
}

/** Recent match chronicles for this world. Empty stays []. */
function snapshotChronicles(db, worldId) {
  if (!db || !worldId) return [];
  try {
    const rows = db.prepare(`
      SELECT id, title, content FROM dtus
      WHERE content_type = 'match_chronicle'
      ORDER BY rowid DESC LIMIT 8
    `).all();
    const tag = `world:${worldId}`;
    const out = [];
    for (const r of rows) {
      let summary = "";
      let blob = "";
      try {
        const content = typeof r.content === "string" ? JSON.parse(r.content) : r.content;
        summary = content?.human?.summary || "";
        blob = typeof r.content === "string" ? r.content : JSON.stringify(content || {});
      } catch {
        blob = String(r.content || "");
      }
      if (!blob.includes(worldId) && !blob.includes(tag) && !(r.title || "").includes(worldId)) continue;
      out.push({ id: r.id, title: r.title || "", summary });
      if (out.length >= 4) break;
    }
    return out;
  } catch { return []; }
}

/**
 * Bind just the fan-out surface of a gateway handle so the future integration
 * step can mirror realtimeEmit's world:* / user:* room emits into Godot rooms
 * without holding the whole gateway handle.
 * @param {{emitToRoom:Function, broadcast:Function}} gateway
 */
export function createGatewayEmitter(gateway) {
  if (!gateway || typeof gateway.emitToRoom !== "function") {
    throw new Error("createGatewayEmitter: expected a gateway handle with emitToRoom");
  }
  return {
    emitToRoom: (room, evt, payload) => gateway.emitToRoom(room, evt, payload),
    broadcast: (evt, payload) => gateway.broadcast(evt, payload),
  };
}

export default { mountGodotGateway, createGatewayEmitter };
