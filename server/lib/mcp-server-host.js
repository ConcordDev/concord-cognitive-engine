// server/lib/mcp-server-host.js
//
// Sprint 12A — Concord-as-MCP-server.
//
// Exposes a subset of Concord's macros as MCP tools so external MCP
// clients (Claude Desktop, Cursor, OpenAI Apps, future MCP-aware
// agents) can drive Concord remotely via the standard JSON-RPC 2.0
// + SSE protocol.
//
// We mount over Streamable HTTP at /mcp on the existing Express
// server. Auth: requires the standard Concord auth cookie/JWT (the
// `_auth` middleware applied at the route level — caller wires it).
//
// Tool list: by default we expose the most useful read-only +
// commonly-requested macros. The list is allowlisted (not every
// macro is exposed — destructive admin macros stay internal).

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { makeActorActionCap } from "./agent-guardrails.js";
import { validateMcpToken, authServerMetadata, exchangeCode, issueAuthCode, normalizeMcpScope, isValidMcpRedirectUri, validateMcpClient } from "./mcp-oauth.js";

// Per-caller rate cap for MCP tool calls (the endpoint was previously unbounded).
// Keyed by authed userId, else session id, else a shared anon bucket. Override via
// CONCORD_MCP_RATE (calls/min).
const _mcpCap = makeActorActionCap({ perActorPerMin: Number(process.env.CONCORD_MCP_RATE) || 60 });

// sessionId → authenticated actor (populated by the Express handler from the
// Bearer token; read by the tool handler). Cleared on transport close.
const _mcpActors = new Map();
const _mcpSessionIps = new Map(); // sessionId → client IP (anon rate key)
const MCP_SESSION_TTL_MS = 30 * 60 * 1000;
const MCP_MAX_SESSIONS = Math.max(16, Number(process.env.CONCORD_MCP_MAX_SESSIONS) || 512);
export function resolveMcpActor(extra) {
  return (extra?.sessionId && _mcpActors.get(extra.sessionId)) || extra?.authInfo?.actor || null;
}

/**
 * Gate one MCP tool call: write/personal tools require an authenticated actor;
 * every call is rate-limited per caller. Pure + exported so it's unit-testable.
 * @returns {{ allow: boolean, error?: string }}
 */
export function mcpCallGuard(tool, extra, cap = _mcpCap) {
  const actor = extra?.authInfo?.actor;
  if (tool?.requiresAuth && !actor) {
    return { allow: false, error: "authentication_required: connect with an authorized Concord token to use this tool" };
  }
  // Scope enforcement: a token granted only concord:read must not reach
  // write tools (tool.write). Auth-required read/compute tools (recipes)
  // stay reachable with a read grant. Actors with no scope list (legacy
  // API keys, in-process callers) keep their historical unrestricted
  // grant; any explicit scope list must contain concord:write (or *)
  // for a write tool.
  if (tool?.write && Array.isArray(actor?.scopes) && actor.scopes.length
      && !actor.scopes.includes("concord:write") && !actor.scopes.includes("*")) {
    return { allow: false, error: "insufficient_scope: this tool requires the concord:write scope" };
  }
  // Anonymous callers key by IP when the transport supplies one — keying by
  // session id let a caller reset the cap by re-initializing.
  const callerId = actor?.userId || (extra?.ip ? `mcp:ip:${extra.ip}` : null) || extra?.sessionId || "mcp:anon";
  if (!cap.tryConsume(callerId)) {
    return { allow: false, error: "rate_limited: too many MCP calls — slow down" };
  }
  return { allow: true };
}


// Allowlist of Concord macros to expose as MCP tools. Each entry
// names the (domain, macro) and a human-readable wrapping. We
// deliberately keep this conservative — destructive write paths and
// admin-only macros are NOT exposed.
const EXPOSED_TOOLS = [
  {
    name: "concord.recipes.list",
    description: "Discover deterministic calculations with required fields and units before running one.",
    domain: "recipes", macro: "list",
    inputSchema: { query: z.string().max(500).optional() },
    requiresAuth: true,
  },
  {
    name: "concord.recipes.run",
    description: "Run a listed calculation. Report failed checks even when execution succeeds. Never invent missing inputs.",
    domain: "recipes", macro: "run",
    inputSchema: { recipe: z.string().min(1).max(200), inputs: z.record(z.string().max(200), z.unknown()).refine((v) => JSON.stringify(v).length <= 16384, "inputs too large") },
    requiresAuth: true,
  },
  {
    name: "concord.dtu.search",
    description: "Search Concord's DTU corpus for matches to a query string.",
    domain: "discovery", macro: "search",
    inputSchema: { query: z.string().min(1).max(2000).describe("Search query"), limit: z.number().int().min(1).max(100).optional() },
  },
  {
    name: "concord.expert_mode.answer",
    description: "Get a Perplexity-style cited answer over Concord's substrate. Returns answer + numbered sources + provenance.",
    domain: "expert_mode", macro: "answer",
    inputSchema: { query: z.string().min(1).max(4000).describe("Question to answer") },
  },
  {
    name: "concord.web_search",
    description: "Search the web (DuckDuckGo or SearxNG) for current information.",
    domain: "tools", macro: "web_search",
    inputSchema: { query: z.string().min(1).max(2000) },
  },
  {
    name: "concord.lens.list",
    description: "List Concord's 200+ lenses with their domains.",
    domain: "lens", macro: "list",
    inputSchema: {},
  },
  {
    name: "concord.event_timeline.recent",
    description: "Recent substrate events (the unified event timeline).",
    domain: "event_timeline", macro: "recent",
    inputSchema: { limit: z.number().int().min(1).max(100).optional() },
  },
  {
    name: "concord.cross_world_effectiveness.explain",
    description: "Explain how a skill performs in a given Concordia world (cross-world potency).",
    domain: "cross_world_effectiveness", macro: "explain",
    inputSchema: { domain: z.string().min(1).max(200), worldId: z.string().min(1).max(200), level: z.number().finite().optional() },
  },
  // B2 — the verified-compute wedge: the differentiators that make Concord worth
  // an agent reaching for it. Read-only + deterministic → safe for anonymous use.
  {
    name: "concord.verify",
    description: "Verify a claim against its cited DTUs — a deterministic citation-resolution floor (catches fabricated citations) plus a multi-brain council judge. Returns a grounded/unsupported verdict with evidence. The 'substrate that verifies'.",
    domain: "reason", macro: "verify",
    inputSchema: { claim: z.string().min(1).max(8000).describe("The claim to verify"), citations: z.array(z.string().min(1).max(200)).max(50).optional().describe("DTU ids that back the claim") },
  },
  {
    name: "concord.math",
    description: "Exact symbolic computation (CAS): simplify, differentiate, or integrate an expression. Deterministic — compute, don't guess.",
    domain: "math", macro: "symbolicCompute",
    inputSchema: { expression: z.string().min(1).max(2000).describe("e.g. 'x^2 + 2*x + 1'"), operation: z.enum(["simplify", "differentiate", "integrate"]).optional().describe("simplify | differentiate | integrate"), variable: z.string().min(1).max(10).optional().describe("default 'x'") },
  },
  {
    name: "concord.dtu.create",
    description: "Mint a DTU (Discrete Thought Unit) into Concord's substrate. Requires an authenticated Concord token.",
    domain: "dtu", macro: "create",
    inputSchema: { title: z.string().min(1).max(300), body: z.string().max(20000).optional(), tags: z.array(z.string().min(1).max(64)).max(20).optional() },
    requiresAuth: true,
    write: true,
  },
];

let _activeMcpServer = null;
let _activeTransports = new Map(); // sessionId → transport

/**
 * Build the MCP server instance and wire each exposed tool to the
 * Concord runMacro path.
 */
export function buildMcpServer({ runMacro, ctxFor }) {
  const server = new McpServer(
    { name: "concord-cognitive-engine", version: "1.0.0" },
    { capabilities: { tools: {}, resources: {}, prompts: {} } },
  );

  for (const t of EXPOSED_TOOLS) {
    server.registerTool(
      t.name,
      {
        description: t.description,
        inputSchema: t.inputSchema,
      },
      async (args, extra) => {
        try {
          // Resolve the OAuth actor (from the Bearer token, by session) so
          // write/personal tools and per-user rate limits see the real user.
          const actor = resolveMcpActor(extra);
          const authedExtra = { ...extra, ip: extra?.sessionId ? _mcpSessionIps.get(extra.sessionId) : undefined, authInfo: { ...(extra?.authInfo || {}), actor } };
          // Hard argument-size ceiling regardless of per-tool schemas.
          try {
            if (JSON.stringify(args || {}).length > 65536) {
              return { content: [{ type: "text", text: "arguments_too_large: tool arguments exceed 64KB" }], isError: true };
            }
          } catch {
            return { content: [{ type: "text", text: "arguments_not_serializable" }], isError: true };
          }
          // B1 — gate: write/personal tools need auth; every call is rate-limited.
          const guard = mcpCallGuard(t, authedExtra);
          if (!guard.allow) {
            return { content: [{ type: "text", text: guard.error }], isError: true };
          }
          const ctx = typeof ctxFor === "function" ? ctxFor(authedExtra) : { db: null, actor };
          const result = await runMacro(t.domain, t.macro, args || {}, ctx);
          const text = JSON.stringify(result);
          if (!text || text.length > 16_000) {
            const summary = text
              ? { ok: !!result?.ok, truncated: true, preview: text.slice(0, 2400) }
              : { ok: false, error: "empty_tool_result" };
            return { content: [{ type: "text", text: JSON.stringify(summary) }], isError: !summary.ok };
          }
          return {
            content: [{ type: "text", text }],
            isError: !result?.ok,
          };
        } catch (err) {
          return {
            content: [{ type: "text", text: `Concord macro error: ${err?.message || err}` }],
            isError: true,
          };
        }
      },
    );
  }

  _activeMcpServer = server;
  return server;
}

/**
 * Return the names of EXPOSED_TOOLS whose (domain, macro) the supplied predicate
 * can't resolve. The mount site calls this at boot so an advertised-but-dead tool
 * (e.g. a registerLensAction handler unreachable by a macro-only runner — the
 * concord.math regression) surfaces as a startup warning instead of a silent
 * "macro not found" at first call.
 *
 * @param {(domain: string, macro: string) => boolean} canResolve
 * @returns {string[]} unreachable tool names
 */
export function unreachableTools(canResolve) {
  if (typeof canResolve !== "function") return [];
  return EXPOSED_TOOLS.filter((t) => !canResolve(t.domain, t.macro)).map((t) => t.name);
}

/**
 * Mount the MCP server onto an existing Express app at /mcp.
 * Caller is responsible for applying auth middleware before this.
 *
 * @param {object} args
 * @param {object} args.app          Express app
 * @param {Function} args.runMacro   the standard runMacro
 * @param {Function} args.ctxFor     (req) => ctx (with db + actor)
 * @param {Function} [args.authMW]   auth middleware to apply
 */
export function mountMcpServer({ app, runMacro, ctxFor, authMW }) {
  // One McpServer Protocol per session. The SDK throws
  // "Already connected to a transport" if a singleton server.connect()s twice.
  const sessions = _activeTransports; // sessionId → { transport, server }

  // Auditor fix 3: initialize mints a session/transport, so it is
  // rate-limited per IP (and per account when authed) — the global session
  // cap alone let one caller churn sessions up to the ceiling.
  const _initCap = makeActorActionCap({
    perActorPerMin: Math.max(1, Number(process.env.CONCORD_MCP_INIT_RATE) || 30),
  });
  const isInitialize = (body) => {
    const msg = Array.isArray(body) ? body[0] : body;
    return !!(msg && typeof msg === "object" && msg.method === "initialize");
  };

  const handler = async (req, res) => {
    try {
      const incomingSid = req.headers["mcp-session-id"];
      // An /mcp sign-in token, or an ordinary access key the server's own auth
      // has already checked (how a person's agent account connects).
      const auth = validateMcpToken(req.headers.authorization)
        || ((req.authMethod === "apiKey" || req.authMethod === "csk_apiKey") && req.user?.id ? { actor: { userId: req.user.id, scopes: req.apiKeyData?.scopes || [], is_agent: false, via: "api_key" } } : null);

      if (incomingSid && sessions.has(incomingSid)) {
        const slot = sessions.get(incomingSid);
        if (Date.now() - (slot.createdAt || 0) > MCP_SESSION_TTL_MS) {
          sessions.delete(incomingSid); _mcpActors.delete(incomingSid); _mcpSessionIps.delete(incomingSid);
          try { slot.transport.close?.(); } catch { /* ignore */ }
          if (!res.headersSent) res.status(400).json({ error: "mcp_session_expired", message: "Session expired; re-initialize" });
          return;
        }
        // Session↔actor binding: a session initialized by an authenticated
        // actor only ever serves that actor. Presenting the session id
        // without (or with a different) token must not inherit the actor.
        const bound = _mcpActors.get(incomingSid) || null;
        if (bound && !auth) {
          if (!res.headersSent) res.status(401).json({ error: "authentication_required", message: "This MCP session requires its original token" });
          return;
        }
        if (bound && auth && String(auth.actor.userId) !== String(bound.userId)) {
          if (!res.headersSent) res.status(403).json({ error: "session_actor_mismatch", message: "Session is bound to a different account" });
          return;
        }
        // Auditor fix 3: the tool catalogue is not anonymous surface.
        const methods = (Array.isArray(req.body) ? req.body : [req.body]).map((m) => m?.method);
        if (!auth && methods.includes("tools/list")) {
          if (!res.headersSent) res.status(401).json({ error: "authentication_required", message: "tools/list requires an authorized Concord token" });
          return;
        }
        // Auditor fix 2: rebind scopes from the token presented on THIS
        // request. A session initialized with concord:write must not keep
        // write scope when later requests present a read-only token (or a
        // narrowed API key) for the same account.
        if (auth) _mcpActors.set(incomingSid, auth.actor);
        await slot.transport.handleRequest(req, res, req.body);
        return;
      }

      // GET (SSE) and DELETE need an existing session — do not mint a new
      // Protocol here (that was the singleton-reuse 500).
      if (req.method === "GET" || req.method === "DELETE") {
        if (!res.headersSent) {
          res.status(400).json({ error: "mcp_session_required", message: "Missing or unknown mcp-session-id" });
        }
        return;
      }

      if (!auth && (Array.isArray(req.body) ? req.body : [req.body]).some((m) => m?.method === "tools/list")) {
        if (!res.headersSent) res.status(401).json({ error: "authentication_required", message: "tools/list requires an authorized Concord token" });
        return;
      }
      if (!incomingSid && isInitialize(req.body)) {
        const initKeys = [`mcp:init:ip:${req.ip || "unknown"}`];
        if (auth?.actor?.userId) initKeys.push(`mcp:init:user:${auth.actor.userId}`);
        if (!initKeys.every((k) => _initCap.tryConsume(k))) {
          if (!res.headersSent) res.status(429).json({ error: "rate_limited", message: "Too many MCP initialize requests — slow down" });
          return;
        }
        // Bound live sessions: sweep expired, refuse past the cap instead of
        // letting an initialize flood grow transports without limit.
        const nowMs = Date.now();
        for (const [sid, slot] of sessions) {
          if (nowMs - (slot.createdAt || 0) > MCP_SESSION_TTL_MS) {
            sessions.delete(sid); _mcpActors.delete(sid); _mcpSessionIps.delete(sid);
            try { slot.transport.close?.(); } catch { /* ignore */ }
          }
        }
        if (sessions.size >= MCP_MAX_SESSIONS) {
          if (!res.headersSent) res.status(503).json({ error: "mcp_session_capacity", message: "Too many MCP sessions; retry shortly" });
          return;
        }
        const sessionId = `s_${Date.now()}_${randomBytes(12).toString("hex")}`;
        if (auth) _mcpActors.set(sessionId, auth.actor);
        if (req.ip) _mcpSessionIps.set(sessionId, String(req.ip));
        const server = buildMcpServer({ runMacro, ctxFor });
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => sessionId,
          enableJsonResponse: true,
          onsessioninitialized: (sid) => {
            sessions.set(sid, { transport, server, createdAt: Date.now() });
          },
        });
        transport.onclose = () => {
          sessions.delete(sessionId);
          _mcpActors.delete(sessionId);
          _mcpSessionIps.delete(sessionId);
          try { server.close?.(); } catch { /* ignore */ }
        };
        sessions.set(sessionId, { transport, server, createdAt: Date.now() });
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
        return;
      }

      if (!res.headersSent) {
        res.status(400).json({
          jsonrpc: "2.0",
          error: { code: -32000, message: "Bad Request: No valid session ID provided" },
          id: null,
        });
      }
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({ error: "mcp_handler_failed", message: String(err?.message || err) });
      }
    }
  };

  // Streamable HTTP supports POST + GET (long-poll for SSE) + DELETE (cleanup).
  if (authMW) {
    app.post("/mcp", authMW, handler);
    app.get("/mcp", authMW, handler);
    app.delete("/mcp", authMW, handler);
  } else {
    // detector-allow: duplicate-handler — mutually exclusive with the if-branch above (decided once by authMW at module init); never both registered.
    app.post("/mcp", handler);
    // detector-allow: duplicate-handler — same as above.
    app.get("/mcp", handler);
    // detector-allow: duplicate-handler — same as above.
    app.delete("/mcp", handler);
  }

  // B3 — discovery + auth metadata (no auth required; these are public).
  // Tool catalogue for directory listings / human inspection.
  app.get("/mcp/catalog", (_req, res) => res.json({ server: "concord-cognitive-engine", tools: listExposedTools() }));
  // RFC 9728 Protected Resource Metadata — tells MCP clients where to obtain a
  // token for the auth-required tools (write/personal). Anonymous read tools work
  // without it.
  app.get("/.well-known/oauth-protected-resource", (req, res) => {
    res.json(protectedResourceMetadata(`${req.protocol}://${req.get("host")}`));
  });

  // ── OAuth 2.1 authorization server (PKCE) for the auth-required tools ──
  // RFC 8414 metadata.
  app.get("/.well-known/oauth-authorization-server", (req, res) => {
    res.json(authServerMetadata(`${req.protocol}://${req.get("host")}`));
  });
  // Authorization endpoint — reuses Concord's web session (authMW) to identify the
  // user, then issues a PKCE-bound authorization code.
  const authGate = typeof authMW === "function" ? authMW : (_req, _res, next) => next();
  // Per-IP cap on the OAuth endpoints (code issuance + exchange are the
  // credential-minting surface; unbounded they invite flooding/brute force).
  const _oauthCap = makeActorActionCap({ perActorPerMin: Math.max(5, Number(process.env.CONCORD_MCP_OAUTH_RATE) || 30) });
  const oauthRate = (req, res, next) => {
    if (!_oauthCap.tryConsume(`oauth:${req.ip || "unknown"}`)) {
      return res.status(429).json({ error: "rate_limited", message: "Too many authorization attempts — slow down" });
    }
    return next();
  };
  // Auditor fix 1: GET /mcp/authorize renders a consent screen and issues
  // NOTHING. A code is minted only by an explicit POST carrying a
  // single-use, user+parameter-bound CSRF consent token, and only for a
  // client registered in CONCORD_MCP_OAUTH_CLIENTS with that exact
  // redirect_uri and scope allowlist. Previously a bare GET from a
  // signed-in browser immediately redirected a live code to any https
  // redirect_uri — a textbook authorization CSRF / code theft.
  const _consents = new Map(); // sha256(token) -> {userId, fingerprint, exp}
  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  const authorizeParams = (src) => ({
    client_id: src.client_id ? String(src.client_id) : "",
    redirect_uri: src.redirect_uri ? String(src.redirect_uri) : "",
    code_challenge: src.code_challenge ? String(src.code_challenge) : "",
    code_challenge_method: src.code_challenge_method ? String(src.code_challenge_method) : "S256",
    scope: src.scope ? String(src.scope) : "concord:read",
    state: src.state ? String(src.state) : "",
    response_type: src.response_type ? String(src.response_type) : "code",
  });
  const validateAuthorize = (params) => {
    if (params.response_type !== "code") return { error: "unsupported_response_type", message: "only response_type=code is supported" };
    if (!/^[A-Za-z0-9_-]{43,128}$/.test(params.code_challenge)) {
      return { error: "invalid_request", message: "code_challenge required (PKCE S256)" };
    }
    if (params.code_challenge_method.toUpperCase() !== "S256") {
      return { error: "invalid_request", message: "only S256 code_challenge_method is supported" };
    }
    if (params.state.length > 512) return { error: "invalid_request", message: "state too long" };
    if (params.redirect_uri && !isValidMcpRedirectUri(params.redirect_uri)) {
      return { error: "invalid_redirect_uri", message: "redirect_uri must be https or loopback http, without fragment or credentials" };
    }
    const normalizedScope = normalizeMcpScope(params.scope);
    if (!normalizedScope) return { error: "invalid_scope", message: "supported scopes: concord:read, concord:write" };
    const clientCheck = validateMcpClient({
      clientId: params.client_id, redirectUri: params.redirect_uri, scope: normalizedScope,
    });
    if (!clientCheck.ok) return { error: clientCheck.error, message: clientCheck.message };
    return { ok: true, scope: normalizedScope };
  };
  const consentFingerprint = (userId, params) => createHash("sha256")
    .update(JSON.stringify([userId, params.client_id, params.redirect_uri,
      params.code_challenge, params.code_challenge_method.toUpperCase(), params.scope, params.state]))
    .digest("hex");
  const authorizeUser = (req) => req.user?.id || req.actor?.userId || req.ctx?.actor?.userId || null;
  const noStore = (res) => {
    res.set("Cache-Control", "no-store");
    res.set("Referrer-Policy", "no-referrer");
    res.set("X-Frame-Options", "DENY");
    res.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'");
  };

  app.get("/mcp/authorize", oauthRate, authGate, (req, res) => {
    const userId = authorizeUser(req);
    if (!userId) return res.status(401).json({ error: "login_required", message: "Sign in to Concord, then retry authorization." });
    const params = authorizeParams(req.query || {});
    const check = validateAuthorize(params);
    if (!check.ok) return res.status(400).json({ error: check.error, message: check.message });
    params.scope = check.scope;
    const now = Date.now();
    for (const [k, v] of _consents) if (v.exp < now) _consents.delete(k);
    if (_consents.size >= 1000) return res.status(503).json({ error: "temporarily_unavailable" });
    const consentToken = randomBytes(24).toString("base64url");
    _consents.set(createHash("sha256").update(consentToken).digest("hex"), {
      userId: String(userId), fingerprint: consentFingerprint(String(userId), params), exp: now + 10 * 60 * 1000,
    });
    const hidden = Object.entries(params)
      .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("");
    const scopeList = check.scope.split(/\s+/).map((sc) => `<li><code>${esc(sc)}</code></li>`).join("");
    noStore(res);
    return res.status(200).type("html").send(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Authorize MCP client — Concord</title>
<style>body{font-family:system-ui,sans-serif;max-width:520px;margin:3rem auto;padding:0 1rem;line-height:1.55}
button{padding:.6rem 1.2rem;margin-right:.6rem;cursor:pointer}</style></head><body>
<h1>Authorize MCP client</h1>
<p><strong>${esc(params.client_id)}</strong> is asking to act on your Concord account with these scopes:</p>
<ul>${scopeList}</ul>
<p>After approval it will be redirected to <code>${esc(params.redirect_uri)}</code> with a short-lived authorization code.</p>
<form method="post" action="/mcp/authorize">${hidden}
<input type="hidden" name="consent_token" value="${esc(consentToken)}">
<button type="submit" name="decision" value="approve">Approve</button>
<button type="submit" name="decision" value="deny">Deny</button>
</form></body></html>`);
  });

  // Consent POST body: JSON (API/tests) or the form's urlencoded body.
  const consentBody = (req, res, next) => {
    if (req.body && Object.keys(req.body).length) return next();
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 16384) req.destroy();
    });
    req.on("end", () => {
      try {
        req.body = String(req.headers["content-type"] || "").includes("application/json")
          ? JSON.parse(raw || "{}")
          : Object.fromEntries(new URLSearchParams(raw));
      } catch { req.body = {}; }
      next();
    });
    req.on("error", () => { req.body = {}; next(); });
  };
  app.post("/mcp/authorize", oauthRate, authGate, consentBody, (req, res) => {
    const userId = authorizeUser(req);
    if (!userId) return res.status(401).json({ error: "login_required", message: "Sign in to Concord, then retry authorization." });
    const params = authorizeParams(req.body || {});
    const check = validateAuthorize(params);
    if (!check.ok) return res.status(400).json({ error: check.error, message: check.message });
    params.scope = check.scope;
    const token = String(req.body?.consent_token || "");
    const key = createHash("sha256").update(token).digest("hex");
    const consent = token ? _consents.get(key) : null;
    if (consent) _consents.delete(key); // single-use, even on mismatch
    const fingerprint = consentFingerprint(String(userId), params);
    const bound = consent && consent.exp >= Date.now()
      && consent.userId === String(userId)
      && consent.fingerprint.length === fingerprint.length
      && timingSafeEqual(Buffer.from(consent.fingerprint), Buffer.from(fingerprint));
    if (!bound) return res.status(403).json({ error: "consent_required", message: "Authorization requires approving the consent screen" });
    const redirectWith = (fields) => {
      const u = new URL(params.redirect_uri);
      for (const [k, v] of Object.entries(fields)) if (v) u.searchParams.set(k, v);
      noStore(res);
      return res.redirect(u.toString());
    };
    if (String(req.body?.decision || "") !== "approve") {
      return redirectWith({ error: "access_denied", state: params.state });
    }
    const code = issueAuthCode({
      userId, clientId: params.client_id, redirectUri: params.redirect_uri,
      codeChallenge: params.code_challenge, scope: check.scope,
    });
    if (!code) return res.status(503).json({ error: "temporarily_unavailable", message: "Authorization is not available right now" });
    return redirectWith({ code, state: params.state });
  });
  // Token endpoint — exchanges the code + PKCE verifier for a Bearer token.
  app.post("/mcp/token", oauthRate, (req, res) => {
    const { grant_type, code, code_verifier, redirect_uri, client_id } = req.body || {};
    if (grant_type !== "authorization_code") return res.status(400).json({ error: "unsupported_grant_type" });
    const r = exchangeCode({ code, codeVerifier: code_verifier, redirectUri: redirect_uri, clientId: client_id });
    if (!r.ok) return res.status(400).json({ error: r.error });
    return res.json({ access_token: r.access_token, token_type: r.token_type, expires_in: r.expires_in, scope: r.scope });
  });

  return { ok: true, exposedToolCount: EXPOSED_TOOLS.length };
}

/**
 * RFC 9728 Protected Resource Metadata document. Points MCP clients at Concord's
 * OAuth authorization server for the tools that require auth.
 */
export function protectedResourceMetadata(baseUrl) {
  const origin = String(baseUrl || process.env.CONCORD_PUBLIC_URL || "").replace(/\/$/, "");
  const authServer = process.env.CONCORD_OAUTH_ISSUER || origin;
  return {
    resource: `${origin}/mcp`,
    authorization_servers: [authServer],
    bearer_methods_supported: ["header"],
    resource_documentation: `${origin}/mcp/catalog`,
    scopes_supported: ["concord:read", "concord:write"],
  };
}

export function listExposedTools() {
  return EXPOSED_TOOLS.map(t => ({
    name: t.name,
    description: t.description,
    domain: t.domain,
    macro: t.macro,
    requiresAuth: !!t.requiresAuth,
    write: !!t.write,
  }));
}

export const MCP_HOST_CONSTANTS = Object.freeze({
  EXPOSED_TOOL_COUNT: EXPOSED_TOOLS.length,
});
