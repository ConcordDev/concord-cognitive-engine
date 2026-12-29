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
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { makeActorActionCap } from "./agent-guardrails.js";
import { validateMcpToken, authServerMetadata, exchangeCode, issueAuthCode } from "./mcp-oauth.js";
import { dispatchOpsTool, validateOperatorKey, identifyOperatorKey, auditOpsGuardDenial, validateOpsToolArgs, isOpsActor, OPS_KEY_PREFIX, OPS_SCOPE } from "./ops-provisioning.js";

// Per-caller rate cap for MCP tool calls (the endpoint was previously unbounded).
// Keyed by authed userId, else session id, else a shared anon bucket. Override via
// CONCORD_MCP_RATE (calls/min).
const _mcpCap = makeActorActionCap({ perActorPerMin: Number(process.env.CONCORD_MCP_RATE) || 60 });

// sessionId → authenticated actor (populated by the Express handler from the
// Bearer token; read by the tool handler). Cleared on transport close.
const _mcpActors = new Map();
export function resolveMcpActor(extra) {
  return (extra?.sessionId && _mcpActors.get(extra.sessionId)) || extra?.authInfo?.actor || null;
}

/**
 * The identity a session is bound to at initialize time. Sessions
 * never change actor afterwards: a different credential presented
 * mid-session is refused, not swapped in.
 */
export function mcpSessionIdentity(actor) {
  if (!actor) return null;
  return {
    userId: actor.userId || null,
    via: actor.via || null,
    operatorId: actor.operatorId || null,
    keyId: actor.keyId || null,
    isOps: isOpsActor(actor),
  };
}

function identityMatches(bound, actor) {
  if (!bound || !actor) return false;
  return bound.userId === (actor.userId || null)
    && bound.via === (actor.via || null)
    && bound.operatorId === (actor.operatorId || null)
    && bound.keyId === (actor.keyId || null);
}

export function toolCallsInBody(body) {
  const messages = Array.isArray(body) ? body : [body];
  return messages
    .filter((m) => m && typeof m === "object" && m.method === "tools/call" && typeof m.params?.name === "string")
    .map((m) => ({ name: m.params.name, args: m.params.arguments || {} }));
}

/**
 * Decide whether a request may proceed on an existing session.
 * Pure + exported for unit pins.
 *
 * Rules:
 * - An operator-bound session requires the Authorization header on
 *   EVERY request, validating to the same operator key that opened
 *   it. Omitted, invalid, or a different operator's key: refused.
 * - Provisioning tool calls only ever run on an operator-bound
 *   session; presenting an operator key mid-session on an anonymous
 *   or ordinary session does not upgrade/bind it.
 * - Any bound session refuses a presented credential that resolves to
 *   a different actor, or to no actor at all.
 * Denials carry the tool to audit (where one is identifiable).
 */
export function evaluateMcpSessionRequest({ bound, authActor, authorizationPresent, body, method } = {}) {
  const calls = toolCallsInBody(body);
  const opsCalls = calls.filter((c) => c.name.startsWith("concord.ops."));
  if (bound?.isOps) {
    if (!authorizationPresent) {
      return {
        allow: false, status: 401, error: "operator_bearer_required",
        auditTool: opsCalls[0]?.name || "concord.ops.session",
        auditArgs: opsCalls[0]?.args || {},
      };
    }
    if (!identityMatches(bound, authActor)) {
      return {
        allow: false, status: 401, error: "operator_session_mismatch",
        auditTool: opsCalls[0]?.name || "concord.ops.session",
        auditArgs: opsCalls[0]?.args || {},
      };
    }
    return { allow: true };
  }
  if (opsCalls.length) {
    return {
      allow: false, status: 401, error: "operator_scope_required",
      auditTool: opsCalls[0].name, auditArgs: opsCalls[0].args,
    };
  }
  if (bound && authorizationPresent && !identityMatches(bound, authActor)) {
    return {
      allow: false, status: 401, error: "session_actor_mismatch",
      auditTool: calls[0]?.name || null, auditArgs: calls[0]?.args || {},
    };
  }
  return { allow: true };
}

/**
 * Gate one MCP tool call: write/personal tools require an authenticated actor;
 * every call is rate-limited per caller. Pure + exported so it's unit-testable.
 * @returns {{ allow: boolean, error?: string }}
 */
export function mcpCallGuard(tool, extra, cap = _mcpCap) {
  const actor = extra?.authInfo?.actor;
  // Operator provisioning keys are confined to the provisioning tools,
  // and those tools accept nothing else.
  if (tool?.opsTool && !isOpsActor(actor)) {
    return { allow: false, error: "operator_scope_required: this tool needs an operator provisioning key" };
  }
  if (!tool?.opsTool && actor?.via === "ops_key") {
    return { allow: false, error: "operator_scope_only: this key can only use provisioning tools" };
  }
  if (tool?.requiresAuth && !actor) {
    return { allow: false, error: "authentication_required: connect with an authorized Concord token to use this tool" };
  }
  const callerId = extra?.authInfo?.actor?.userId || extra?.sessionId || "mcp:anon";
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
    inputSchema: { query: z.string().optional() },
    requiresAuth: true,
  },
  {
    name: "concord.recipes.run",
    description: "Run a listed calculation. Report failed checks even when execution succeeds. Never invent missing inputs.",
    domain: "recipes", macro: "run",
    inputSchema: { recipe: z.string().min(1), inputs: z.record(z.string(), z.unknown()) },
    requiresAuth: true,
  },
  {
    name: "concord.dtu.search",
    description: "Search Concord's DTU corpus for matches to a query string.",
    domain: "discovery", macro: "search",
    inputSchema: { query: z.string().describe("Search query"), limit: z.number().int().optional() },
  },
  {
    name: "concord.expert_mode.answer",
    description: "Get a Perplexity-style cited answer over Concord's substrate. Returns answer + numbered sources + provenance.",
    domain: "expert_mode", macro: "answer",
    inputSchema: { query: z.string().describe("Question to answer") },
  },
  {
    name: "concord.web_search",
    description: "Search the web (DuckDuckGo or SearxNG) for current information.",
    domain: "tools", macro: "web_search",
    inputSchema: { query: z.string() },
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
    inputSchema: { limit: z.number().int().optional() },
    requiresAuth: true,
  },
  {
    name: "concord.cross_world_effectiveness.explain",
    description: "Explain how a skill performs in a given Concordia world (cross-world potency).",
    domain: "cross_world_effectiveness", macro: "explain",
    inputSchema: { domain: z.string(), worldId: z.string(), level: z.number().optional() },
  },
  // B2 — the verified-compute wedge: the differentiators that make Concord worth
  // an agent reaching for it. Read-only + deterministic → safe for anonymous use.
  {
    name: "concord.verify",
    description: "Verify a claim against its cited DTUs — a deterministic citation-resolution floor (catches fabricated citations) plus a multi-brain council judge. Returns a grounded/unsupported verdict with evidence. The 'substrate that verifies'.",
    domain: "reason", macro: "verify",
    inputSchema: { claim: z.string().describe("The claim to verify"), citations: z.array(z.string()).optional().describe("DTU ids that back the claim") },
  },
  {
    name: "concord.math",
    description: "Exact symbolic computation (CAS): simplify, differentiate, or integrate an expression. Deterministic — compute, don't guess.",
    domain: "math", macro: "symbolicCompute",
    inputSchema: { expression: z.string().describe("e.g. 'x^2 + 2*x + 1'"), operation: z.string().optional().describe("simplify | differentiate | integrate"), variable: z.string().optional().describe("default 'x'") },
  },
  {
    name: "concord.dtu.create",
    description: "Mint a DTU (Discrete Thought Unit) into Concord's substrate. Requires an authenticated Concord token.",
    domain: "dtu", macro: "create",
    inputSchema: { title: z.string(), body: z.string().optional(), tags: z.array(z.string()).optional() },
    requiresAuth: true,
  },
  // Operator provisioning (scope ops:provision): tenant-isolated setup
  // tools for provisioners. Dispatched in-process, not via runMacro.
  {
    name: "concord.ops.business.create",
    description: "Create a business record owned by your operator account.",
    domain: "ops", macro: "business.create", opsTool: true, requiresAuth: true,
    inputSchema: {
      name: z.string(), type: z.string(),
      owner_contact: z.object({ name: z.string().optional(), email: z.string().optional(), phone: z.string().optional() }), escalation_contact: z.object({ name: z.string().optional(), email: z.string().optional(), phone: z.string().optional() }),
      hours: z.union([z.string(), z.record(z.string(), z.string())]),
    },
  },
  {
    name: "concord.ops.business.list",
    description: "List businesses owned by your operator account (slim entries, paginated; limit max 25).",
    domain: "ops", macro: "business.list", opsTool: true, requiresAuth: true,
    inputSchema: { limit: z.number().int().optional(), offset: z.number().int().optional() },
  },
  {
    name: "concord.ops.agent.configure",
    description: "Configure agent mode (shared or branded), greeting, avatar, tone, and never-say phrases. Unspecified fields keep their stored values; null clears an optional field.",
    domain: "ops", macro: "agent.configure", opsTool: true, requiresAuth: true,
    inputSchema: {
      business_id: z.string(), mode: z.enum(["shared", "branded"]).optional(),
      branded_name: z.string().nullable().optional(), greeting: z.string().nullable().optional(),
      avatar_url: z.string().nullable().optional(), tone: z.string().nullable().optional(),
      never_say: z.array(z.string()).nullable().optional(),
    },
  },
  {
    name: "concord.ops.knowledge.add",
    description: "Add knowledge from exactly one of text, an https URL, or a file payload.",
    domain: "ops", macro: "knowledge.add", opsTool: true, requiresAuth: true,
    inputSchema: {
      business_id: z.string(), text: z.string().optional(), url: z.string().optional(),
      file: z.object({
        name: z.string().optional(), content: z.string().optional(),
        content_base64: z.string().optional(), content_type: z.string().optional(),
      }).optional(),
    },
  },
  {
    name: "concord.ops.agent.test",
    description: "Ask the configured agent a test question; unknowns escalate.",
    domain: "ops", macro: "agent.test", opsTool: true, requiresAuth: true,
    inputSchema: { business_id: z.string(), question: z.string() },
  },
  {
    name: "concord.ops.checkout.link",
    description: "Create a hosted checkout link for a plan and optional add-ons.",
    domain: "ops", macro: "checkout.link", opsTool: true, requiresAuth: true,
    inputSchema: {
      business_id: z.string(), plan: z.string(),
      add_ons: z.array(z.string()).optional(),
    },
  },
  {
    name: "concord.ops.pairing.issue",
    description: "Issue a one-time pairing code, deep link, and QR after payment is confirmed.",
    domain: "ops", macro: "pairing.issue", opsTool: true, requiresAuth: true,
    inputSchema: { business_id: z.string() },
  },
  {
    name: "concord.ops.status",
    description: "Payment, pairing, and escalation status for a business.",
    domain: "ops", macro: "status", opsTool: true, requiresAuth: true,
    inputSchema: { business_id: z.string() },
  },
];

let _activeMcpServer = null;
let _activeTransports = new Map(); // sessionId → { transport, server, bound, boundActor, createdAt, lastSeen }

// Live sessions are capped and idle-expired: initialize is reachable
// without credentials (anonymous read tools), so an unbounded session
// map is a memory-exhaustion vector.
function mcpMaxSessions() {
  const n = Number(process.env.CONCORD_MCP_MAX_SESSIONS);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 5000) : 200;
}
function mcpSessionTtlMs() {
  const n = Number(process.env.CONCORD_MCP_SESSION_TTL_MS);
  return Number.isFinite(n) && n > 0 ? Math.max(Math.floor(n), 1000) : 30 * 60 * 1000;
}

/** Close and forget sessions idle past the TTL. Returns the count swept. */
export function sweepMcpSessions(nowMs = Date.now()) {
  const ttl = mcpSessionTtlMs();
  let swept = 0;
  for (const [sid, slot] of _activeTransports) {
    if (nowMs - (slot.lastSeen || slot.createdAt || 0) > ttl) {
      _activeTransports.delete(sid);
      _mcpActors.delete(sid);
      try { slot.transport?.close?.(); } catch { /* already closed */ }
      try { slot.server?.close?.(); } catch { /* already closed */ }
      swept += 1;
    }
  }
  return swept;
}

export function _mcpSessionCount() { return _activeTransports.size; }

/**
 * Build the MCP server instance and wire each exposed tool to the
 * Concord runMacro path.
 */
export function buildMcpServer({ runMacro, ctxFor, opsDeps }) {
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
          const authedExtra = { ...extra, authInfo: { ...(extra?.authInfo || {}), actor } };
          const ctx = typeof ctxFor === "function" ? ctxFor(authedExtra) : { db: null, actor };
          // B1 — gate: write/personal tools need auth; every call is rate-limited.
          const guard = mcpCallGuard(t, authedExtra);
          if (!guard.allow) {
            // Provisioning probes are audited against the identifiable
            // actor, including non-operator users and operator keys
            // reaching for non-provisioning tools.
            if (t.opsTool || actor?.via === "ops_key") {
              auditOpsGuardDenial(ctx?.db, actor, t.name, args || {}, guard.error);
            }
            return { content: [{ type: "text", text: guard.error }], isError: true };
          }
          const result = t.opsTool
            ? await dispatchOpsTool(ctx?.db, actor, t.name, args || {}, opsDeps || {})
            : await runMacro(t.domain, t.macro, args || {}, ctx);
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
  return EXPOSED_TOOLS.filter((t) => !t.opsTool && !canResolve(t.domain, t.macro)).map((t) => t.name);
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
export function mountMcpServer({ app, runMacro, ctxFor, authMW, opsDeps, db, dbFor }) {
  // One McpServer Protocol per session. The SDK throws
  // "Already connected to a transport" if a singleton server.connect()s twice.
  const sessions = _activeTransports; // sessionId → { transport, server }

  const isInitialize = (body) => {
    const msg = Array.isArray(body) ? body[0] : body;
    return !!(msg && typeof msg === "object" && msg.method === "initialize");
  };

  const opsDbFor = (req) => {
    let opsDb = db || (typeof dbFor === "function" ? dbFor(req) : null);
    if (!opsDb && typeof ctxFor === "function") {
      try { opsDb = ctxFor({ authInfo: { actor: null } })?.db; } catch { opsDb = null; }
    }
    return opsDb;
  };

  const handler = async (req, res) => {
    try {
      const incomingSid = req.headers["mcp-session-id"];
      const authorizationPresent = !!String(req.headers.authorization || "").trim();
      // Operator provisioning keys are revalidated against the database
      // on every request, so revocation applies to live sessions too.
      const bearer = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
      let auth = null;
      let identifiedOps = null;
      if (bearer.startsWith(OPS_KEY_PREFIX)) {
        const opsDb = opsDbFor(req);
        identifiedOps = opsDb ? identifyOperatorKey(opsDb, bearer) : null;
        const actor = opsDb ? validateOperatorKey(opsDb, bearer) : null;
        if (actor) auth = { actor };
      }
      // An /mcp sign-in token, or an ordinary access key the server's own auth
      // has already checked (how a person's agent account connects).
      if (!auth && !bearer.startsWith(OPS_KEY_PREFIX)) {
        auth = validateMcpToken(req.headers.authorization)
          || ((req.authMethod === "apiKey" || req.authMethod === "csk_apiKey") && req.user?.id ? { actor: { userId: req.user.id, scopes: req.apiKeyData?.scopes || [], is_agent: false, via: "api_key" } } : null);
      }

      const denySession = (verdict, boundActor) => {
        if (verdict.auditTool) {
          auditOpsGuardDenial(
            opsDbFor(req),
            identifiedOps || auth?.actor || boundActor || null,
            verdict.auditTool, verdict.auditArgs || {}, verdict.error,
          );
        }
        if (!res.headersSent) {
          res.status(verdict.status || 401).json({
            jsonrpc: "2.0",
            error: { code: -32001, message: verdict.error },
            id: null,
          });
        }
      };

      // The SDK validates tool arguments against the zod schemas
      // before the handler runs, so malformed provisioning calls
      // would otherwise leave no audit row. Pre-check the shape,
      // audit failures (throttled in the audit layer), and still let
      // the SDK produce its own validation response.
      const auditInvalidOpsArgs = (boundActor) => {
        for (const call of toolCallsInBody(req.body)) {
          if (!call.name.startsWith("concord.ops.")) continue;
          const verdict = validateOpsToolArgs(call.name, call.args);
          if (!verdict.ok) {
            auditOpsGuardDenial(
              opsDbFor(req),
              identifiedOps || auth?.actor || boundActor || null,
              call.name,
              call.args && typeof call.args === "object" ? call.args : {},
              verdict.error,
            );
          }
        }
      };

      if (incomingSid && sessions.has(incomingSid)) {
        const slot = sessions.get(incomingSid);
        // Session actor is bound at initialize and never swaps. An
        // operator-bound session additionally requires its bearer on
        // every request; omitting it is a denial, not an anonymous
        // continuation of the operator's session.
        const verdict = evaluateMcpSessionRequest({
          bound: slot.bound || null,
          authActor: auth?.actor || null,
          authorizationPresent,
          body: req.body,
          method: req.method,
        });
        if (!verdict.allow) { denySession(verdict, slot.boundActor || null); return; }
        slot.lastSeen = Date.now();
        auditInvalidOpsArgs(slot.boundActor || null);
        if (slot.boundActor) _mcpActors.set(incomingSid, slot.boundActor);
        else _mcpActors.delete(incomingSid);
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

      if (!incomingSid && isInitialize(req.body)) {
        const boundActor = auth?.actor || null;
        const bound = mcpSessionIdentity(boundActor);
        // A batched initialize carrying provisioning calls still has
        // to be operator-bound from the first byte.
        const verdict = evaluateMcpSessionRequest({
          bound, authActor: boundActor, authorizationPresent, body: req.body, method: req.method,
        });
        if (!verdict.allow) { denySession(verdict, boundActor); return; }
        sweepMcpSessions();
        if (sessions.size >= mcpMaxSessions()) {
          if (identifiedOps) {
            auditOpsGuardDenial(opsDbFor(req), identifiedOps,
              "concord.ops.session", {}, "mcp_session_limit");
          }
          if (!res.headersSent) {
            res.status(429).json({
              jsonrpc: "2.0",
              error: { code: -32000, message: "mcp_session_limit" },
              id: null,
            });
          }
          return;
        }
        auditInvalidOpsArgs(boundActor);
        const sessionId = `s_${Date.now()}_${randomBytes(12).toString("hex")}`;
        if (boundActor) _mcpActors.set(sessionId, boundActor);
        const server = buildMcpServer({ runMacro, ctxFor, opsDeps });
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => sessionId,
          enableJsonResponse: true,
          onsessioninitialized: (sid) => {
            sessions.set(sid, {
              transport, server, bound, boundActor,
              createdAt: Date.now(), lastSeen: Date.now(),
            });
          },
        });
        transport.onclose = () => {
          sessions.delete(sessionId);
          _mcpActors.delete(sessionId);
          try { server.close?.(); } catch { /* ignore */ }
        };
        sessions.set(sessionId, {
          transport, server, bound, boundActor,
          createdAt: Date.now(), lastSeen: Date.now(),
        });
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
        return;
      }

      // No live session: provisioning calls are denied here too, and
      // audited against whoever presented (or failed to present) a key.
      const verdict = evaluateMcpSessionRequest({
        bound: null, authActor: auth?.actor || null, authorizationPresent,
        body: req.body, method: req.method,
      });
      if (!verdict.allow) { denySession(verdict, null); return; }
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
  app.get("/mcp/authorize", authGate, (req, res) => {
    const userId = req.user?.id || req.actor?.userId || req.ctx?.actor?.userId;
    if (!userId) return res.status(401).json({ error: "login_required", message: "Sign in to Concord, then retry authorization." });
    const { redirect_uri, code_challenge, code_challenge_method, scope, state, client_id } = req.query;
    if (!code_challenge) return res.status(400).json({ error: "invalid_request", message: "code_challenge required (PKCE)" });
    if (code_challenge_method && String(code_challenge_method).toUpperCase() !== "S256") {
      return res.status(400).json({ error: "invalid_request", message: "only S256 code_challenge_method is supported" });
    }
    const code = issueAuthCode({ userId, clientId: client_id, redirectUri: redirect_uri, codeChallenge: String(code_challenge), scope: String(scope || "concord:read") });
    if (!redirect_uri) return res.json({ code }); // out-of-band
    try {
      const u = new URL(String(redirect_uri));
      u.searchParams.set("code", code);
      if (state) u.searchParams.set("state", String(state));
      return res.redirect(u.toString());
    } catch {
      return res.status(400).json({ error: "invalid_redirect_uri" });
    }
  });
  // Token endpoint — exchanges the code + PKCE verifier for a Bearer token.
  app.post("/mcp/token", (req, res) => {
    const { grant_type, code, code_verifier, redirect_uri } = req.body || {};
    if (grant_type !== "authorization_code") return res.status(400).json({ error: "unsupported_grant_type" });
    const r = exchangeCode({ code, codeVerifier: code_verifier, redirectUri: redirect_uri });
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
    scopes_supported: ["concord:read", "concord:write", OPS_SCOPE],
  };
}

export function listExposedTools() {
  return EXPOSED_TOOLS.map(t => ({
    name: t.name,
    description: t.description,
    domain: t.domain,
    macro: t.macro,
    requiresAuth: !!t.requiresAuth,
  }));
}

export const MCP_HOST_CONSTANTS = Object.freeze({
  EXPOSED_TOOL_COUNT: EXPOSED_TOOLS.length,
});
