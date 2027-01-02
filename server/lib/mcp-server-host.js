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
import { realRequesterId } from "./dtu-read-access.js";
import { discoverLensActions, shapeMcpResult, validateLensRunParams, LENS_RUN_PARAMS_MAX_BYTES } from "./mcp-public-tools.js";
import { validateMcpToken, authServerMetadata, exchangeCode, issueAuthCode, normalizeMcpScope, isValidMcpRedirectUri, validateMcpClient } from "./mcp-oauth.js";
import { dispatchOpsTool, validateOperatorKey, identifyOperatorKey, auditOpsGuardDenial, validateOpsToolArgs, isOpsActor, OPS_KEY_PREFIX, OPS_SCOPE } from "./ops-provisioning.js";
import { storeMcpResultDownload } from "./mcp-result-downloads.js";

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
 * - Any bound session requires its credential on EVERY request,
 *   validating to the same actor that opened it. A missing
 *   credential, or one resolving to a different actor (or to no actor
 *   at all), is refused (MCP session hardening).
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
  if (bound && !authorizationPresent) {
    return {
      allow: false, status: 401, error: "session_auth_required",
      auditTool: calls[0]?.name || null, auditArgs: calls[0]?.args || {},
    };
  }
  if (bound && !identityMatches(bound, authActor)) {
    return {
      allow: false, status: 403, error: "session_actor_mismatch",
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
  // A placeholder userId ("anon" / ZWSP-spelled anon / "guest" /
  // array or object variants) is not an authenticated actor, however
  // it was stamped.
  const realUserId = realRequesterId(actor?.userId);
  if (tool?.requiresAuth && !realUserId) {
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
  const callerId = realUserId || (extra?.ip ? `mcp:ip:${extra.ip}` : null) || extra?.sessionId || "mcp:anon";
  if (!cap.tryConsume(callerId)) {
    return { allow: false, error: "rate_limited: too many MCP calls — slow down" };
  }
  return { allow: true };
}


// Allowlist of Concord macros to expose as MCP tools: 12 in total —
// 10 anonymous read/compute tools plus 2 auth-required
// (concord.event_timeline.recent, concord.dtu.create). Each entry
// names the (domain, macro) and a human-readable wrapping. We
// deliberately keep this conservative — destructive write paths and
// admin-only macros are NOT exposed.
const EXPOSED_TOOLS = [
  {
    name: "concord.recipes.list",
    description: "Discover deterministic calculations with required fields and units before running one.",
    domain: "recipes", macro: "list",
    inputSchema: { query: z.string().max(500).optional() },
  },
  {
    name: "concord.recipes.run",
    description: "Run a listed calculation. Report failed checks even when execution succeeds. Never invent missing inputs.",
    domain: "recipes", macro: "run",
    inputSchema: { recipe: z.string().min(1).max(200), inputs: z.record(z.string().max(200), z.unknown()).refine((v) => JSON.stringify(v).length <= 16384, "inputs too large") },
  },
  // Solver registry over the execution bridge (the same paths the
  // in-product agent uses). Authenticated; operator provisioning keys
  // are refused by the guard above. Large results (the solver list is
  // the usual one) come back as a summary plus a signed download URL.
  {
    name: "concord.solver.list",
    description: "List registered solvers with domain, fidelity, and screening flags. Filter by domain or fidelity.",
    domain: "conkay", macro: "solver.list", bridgeTool: "conkay_solver_list",
    inputSchema: { domain: z.string().min(1).max(100).optional(), fidelity: z.number().int().min(0).max(10).optional() },
    requiresAuth: true,
  },
  {
    name: "concord.solver.solve",
    description: "Run one solver from concord.solver.list against a design IR or saved designId. Returns envelopes with signed calc receipts.",
    domain: "conkay", macro: "solver.solve", bridgeTool: "conkay_solve",
    inputSchema: {
      solver_id: z.string().min(1).max(200),
      ir: z.record(z.string().max(200), z.unknown()).optional(),
      designId: z.string().min(1).max(200).optional(),
      target: z.string().min(1).max(200).optional(),
      dry_run: z.boolean().optional(),
    },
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
    name: "concord.lens.discover",
    description: "Discover deterministic lens actions on the public allowlist. Optionally narrow to one domain.",
    domain: "lens", macro: "discover", local: "lens_discover",
    inputSchema: { domain: z.string().min(1).max(100).optional() },
  },
  {
    name: "concord.lens.run",
    description: "Run one allowlisted deterministic lens action from concord.lens.discover. No model call, no writes.",
    domain: "lens", macro: "run", local: "lens_run",
    inputSchema: {
      domain: z.string().min(1).max(100),
      action: z.string().min(1).max(100),
      params: z.record(z.string().max(200), z.unknown()).refine((v) => JSON.stringify(v).length <= LENS_RUN_PARAMS_MAX_BYTES, "params too large").optional(),
    },
  },
  {
    name: "concord.event_timeline.recent",
    description: "Recent substrate events (the unified event timeline). Requires an authenticated Concord token.",
    domain: "event_timeline", macro: "recent",
    inputSchema: { limit: z.number().int().min(1).max(100).optional() },
    requiresAuth: true,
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
    description: "Verify a claim against its cited DTUs. Anonymous: deterministic citation check only, saves nothing. Signed-in adds a council judge.",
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
    name: "concord.receipt.verify",
    description: "Check a signed calculation receipt against the published public keys. Pure signature check, saves nothing.",
    domain: "receipt", macro: "verify", local: "receipt_verify",
    inputSchema: { receipt: z.record(z.string().max(200), z.unknown()) },
  },
  {
    name: "concord.dtu.create",
    description: "Mint a DTU (Discrete Thought Unit) into Concord's substrate. Requires an authenticated Concord token.",
    domain: "dtu", macro: "create",
    inputSchema: { title: z.string().min(1).max(300), body: z.string().max(20000).optional(), tags: z.array(z.string().min(1).max(64)).max(20).optional() },
    requiresAuth: true,
    write: true,
  },
  // Operator provisioning (scope ops:provision): tenant-isolated setup
  // tools for provisioners. Dispatched in-process, not via runMacro.
  {
    name: "concord.ops.business.create",
    description: "Create a business record owned by your operator account. Give hours by day, like {\"monday\": \"9am-5pm\"}, and timezone, like America/New_York, so the agent can say whether it is open right now.",
    domain: "ops", macro: "business.create", opsTool: true, requiresAuth: true,
    inputSchema: {
      name: z.string(), type: z.string(),
      owner_contact: z.object({ name: z.string().optional(), email: z.string().optional(), phone: z.string().optional() }), escalation_contact: z.object({ name: z.string().optional(), email: z.string().optional(), phone: z.string().optional() }),
      hours: z.union([z.string(), z.record(z.string(), z.string())]),
      timezone: z.string().optional(),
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
    description: "Set the agent's mode, greeting, avatar, tone, timezone, never-say phrases, websites that may show the chat (returns the line to paste), booking_url and the default-off web_booking_enabled flag. Fields left out stay as they are; null clears.",
    domain: "ops", macro: "agent.configure", opsTool: true, requiresAuth: true,
    inputSchema: {
      business_id: z.string(), mode: z.enum(["shared", "branded"]).optional(),
      branded_name: z.string().nullable().optional(), greeting: z.string().nullable().optional(),
      avatar_url: z.string().nullable().optional(), tone: z.string().nullable().optional(),
      timezone: z.string().nullable().optional().describe("Like America/New_York"),
      never_say: z.array(z.string()).nullable().optional(),
      websites: z.array(z.string()).nullable().optional().describe("The client's own sites, like shine.example"),
      booking_url: z.string().nullable().optional().describe("An https page where customers book"),
      web_booking_enabled: z.boolean().optional().describe("Allow the in-chat booking flow for website visitors; defaults off"),
    },
  },
  {
    name: "concord.ops.booking.configure",
    description: "Let the business's agent take bookings: services with minutes, mode ask (the owner approves each), auto or off, and how customers pay. Returns what's still missing. Left-out fields don't change.",
    domain: "ops", macro: "booking.configure", opsTool: true, requiresAuth: true,
    inputSchema: {
      business_id: z.string(), mode: z.enum(["off", "ask", "auto"]).optional(),
      services: z.array(z.object({ name: z.string(), minutes: z.number().int(), price: z.string().optional().describe("As customers see it, like $180") })).optional(),
      drop_services: z.array(z.string()).optional().describe("Names to stop offering"),
      jobs_at_once: z.number().int().optional().describe("Bays, chairs or crews working side by side"),
      gap_minutes: z.number().int().optional().describe("Travel or clean-up time after each job"),
      notice_minutes: z.number().int().optional().describe("The soonest someone can book, counted from now"),
      days_ahead: z.number().int().optional(),
      how_to_pay: z.string().nullable().optional().describe("Written on each bill, like: cash or Venmo @shine. Never a card or bank number"),
      payment_due_days: z.number().int().optional().describe("Days until a bill is due, 0 to 90"),
      review_link: z.string().nullable().optional().describe("An https page. Each customer is asked once, the day after a finished job"),
      follow_up: z.enum(["off", "ask", "auto"]).optional().describe("Write to quiet leads after 1, 3 and 7 days: ask has the owner say yes to each round"),
    },
  },
  {
    name: "concord.ops.client.page",
    description: "Your client's private page: make the link, send the agreement to sign or the welcome, read and answer messages, and set a call. read lists the blanks to fill in.",
    domain: "ops", macro: "client.page", opsTool: true, requiresAuth: true,
    inputSchema: {
      business_id: z.string(), do: z.enum(["link", "agreement", "welcome", "read", "reply", "call"]),
      blanks: z.record(z.string(), z.string()).optional().describe("For agreement or welcome: every blank and its words"),
      message: z.string().optional().describe("For reply"),
      call_id: z.string().optional(), when: z.string().optional().describe("For call, like Tuesday at 3 PM Eastern"),
      place: z.string().optional().describe("For call: a phone number or meeting link"),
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
    description: "Create a hosted checkout link. Give a service with the agreed one-time setup_amount_usd, and hosting true to add monthly hosting. Or give a configured plan with optional add_ons.",
    domain: "ops", macro: "checkout.link", opsTool: true, requiresAuth: true,
    inputSchema: {
      business_id: z.string(), plan: z.string().optional(),
      add_ons: z.array(z.string()).optional(),
      service: z.string().optional(),
      setup_amount_usd: z.number().optional(),
      hosting: z.boolean().optional(),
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
 * Translate a public MCP actor into the shape the execution bridge
 * authorizes. The bridge checks mcp:conkay:* scopes; a public token's
 * concord:read / concord:write grant maps onto them (solve is compute,
 * not a write — same footing as recipes.run). Actors with no scope
 * list keep the bridge's historical unrestricted grant; explicit
 * scopes that name neither surface stay as-is and the bridge refuses.
 */
export function bridgeActorForMcp(actor) {
  if (!actor) return null;
  const scopes = Array.isArray(actor.scopes) ? actor.scopes.map(String) : null;
  if (!scopes || !scopes.length) return actor;
  if (scopes.includes("*") || scopes.includes("concord:read") || scopes.includes("concord:write")) {
    return { ...actor, scopes: [...new Set([...scopes, "mcp:conkay:read", "mcp:conkay:compute"])] };
  }
  return actor;
}

async function dispatchBridgeTool(tool, args, ctx, actor) {
  const bridge = await import("./mcp-execution-bridge.js");
  const fn = tool.bridgeTool === "conkay_solver_list" ? bridge.conkaySolverListMcp : bridge.conkaySolveMcp;
  const callCtx = { actor: bridgeActorForMcp(actor) };
  return fn(ctx?.db || null, args || {}, ctx?.state || ctx?.STATE || null, callCtx);
}

/**
 * Summary for a serialized result too large to inline. Authenticated
 * non-operator callers get the full payload stored in SQL plus a
 * signed download URL and the receipt binding its digest; a store
 * failure is named honestly (download_unavailable) and no URL is
 * faked. Anonymous and operator callers keep the plain truncation —
 * there is no owner to bind a download to.
 */
export function summarizeLargeToolResult({ tool, result, text, actor, db }) {
  const summary = { ok: !!result?.ok, truncated: true, preview: text.slice(0, 2400) };
  const ownerId = actor?.userId || actor?.id || null;
  if (tool?.opsTool || !ownerId) return summary;
  let stored;
  try {
    stored = storeMcpResultDownload(db, { ownerId, tool: tool.name, payload: text });
  } catch {
    // Belt and braces: a store failure must never lose the tool
    // result or leak an internal (sqlite) message to the caller.
    return { ...summary, download_unavailable: "download_store_failed" };
  }
  if (!stored.ok) return { ...summary, download_unavailable: stored.error };
  return {
    ...summary,
    download: { url: stored.url, expiresAt: stored.expiresAt, sha256: stored.sha256, bytes: stored.bytes },
    receipt: stored.receipt,
  };
}

/** Run a tool that needs no operator or bridge dispatch, with its parameter bounds. */
async function executePublicTool(t, args, { runMacro, ctx }) {
  if (t.local === "lens_discover") return discoverLensActions(args.domain);
  if (t.local === "lens_run") {
    const check = validateLensRunParams(args.domain, args.action, args.params || {});
    return check.ok ? runMacro(String(args.domain), String(args.action), args.params || {}, ctx) : check;
  }
  if (t.local === "receipt_verify") {
    const { verifyAttestation } = await import("./receipts/attest.js");
    const verdict = verifyAttestation(args.receipt);
    return { ok: verdict.valid === true, ...verdict };
  }
  return runMacro(t.domain, t.macro, args, ctx);
}

const _anonymousTool = (name) => EXPOSED_TOOLS.find((t) =>
  t.name === name && !t.requiresAuth && !t.opsTool && !t.write && !t.bridgeTool) || null;

/** Name, description and JSON schema of a no-sign-in tool, or null. */
export function describeAnonymousTool(name) {
  const t = _anonymousTool(name);
  if (!t) return null;
  const { $schema: _ignored, ...parameters } = z.toJSONSchema(z.object(t.inputSchema));
  return { name: t.name, description: t.description, parameters };
}

/**
 * Run a no-sign-in public tool in-process, exactly as an anonymous /mcp caller
 * would get it. Tools that need a sign-in, write, or provision are refused here.
 */
export async function runAnonymousTool(name, args, { runMacro, ctx }) {
  const t = _anonymousTool(name);
  if (!t) return { ok: false, error: "tool_not_public" };
  const parsed = z.object(t.inputSchema).safeParse(args || {});
  if (!parsed.success) {
    return { ok: false, error: "invalid_arguments", message: parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ") };
  }
  return shapeMcpResult(t.name, await executePublicTool(t, parsed.data, { runMacro, ctx }), null);
}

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
          const authedExtra = { ...extra, ip: extra?.sessionId ? _mcpSessionIps.get(extra.sessionId) : undefined, authInfo: { ...(extra?.authInfo || {}), actor } };
          const ctx = typeof ctxFor === "function" ? ctxFor(authedExtra) : { db: null, actor };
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
            // Provisioning probes are audited against the identifiable
            // actor, including non-operator users and operator keys
            // reaching for non-provisioning tools.
            if (t.opsTool || actor?.via === "ops_key") {
              auditOpsGuardDenial(ctx?.db, actor, t.name, args || {}, guard.error);
            }
            return { content: [{ type: "text", text: guard.error }], isError: true };
          }
          let result;
          if (t.opsTool) {
            result = await dispatchOpsTool(ctx?.db, actor, t.name, args || {}, opsDeps || {});
          } else if (t.bridgeTool) {
            result = await dispatchBridgeTool(t, args || {}, ctx, actor);
          } else {
            result = await executePublicTool(t, args || {}, { runMacro, ctx });
          }
          const shaped = shapeMcpResult(t.name, result, actor);
          const text = JSON.stringify(shaped);
          if (!text || text.length > 16_000) {
            const summary = text
              ? summarizeLargeToolResult({ tool: t, result: shaped, text, actor, db: ctx?.db || null })
              : { ok: false, error: "empty_tool_result" };
            return { content: [{ type: "text", text: JSON.stringify(summary) }], isError: !summary.ok };
          }
          return {
            content: [{ type: "text", text }],
            isError: !shaped?.ok,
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
  return EXPOSED_TOOLS.filter((t) => !t.opsTool && !t.bridgeTool && !t.local && !canResolve(t.domain, t.macro)).map((t) => t.name);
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
      const authorizationPresent = !!(String(req.headers.authorization || "").trim()
        || String(req.headers["x-api-key"] || "").trim());
      // Operator provisioning keys are revalidated against the database
      // on every request, so revocation applies to live sessions too.
      const bearer = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
      // A credential shaped like an operator key must validate as one.
      // Forged, revoked, non-scoped, or wrong-case keys are refused
      // below rather than falling through to an anonymous session.
      const operatorShaped = bearer.toLowerCase().startsWith(OPS_KEY_PREFIX);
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
      if (!auth && !operatorShaped) {
        auth = validateMcpToken(req.headers.authorization)
          || ((req.authMethod === "apiKey" || req.authMethod === "csk_apiKey") && req.user?.id ? { actor: { userId: req.user.id, role: req.user.role || "member", scopes: Array.isArray(req.apiKeyData?.scopes)
              ? req.apiKeyData.scopes.map((scope) => scope === "read" ? "concord:read" : scope === "write" ? "concord:write" : scope)
              : ["__invalid_scopes__"], is_agent: false, via: "api_key" } } : null);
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

      if (operatorShaped && !auth) {
        const firstCall = toolCallsInBody(req.body)[0];
        denySession({
          status: 401,
          error: "operator_key_invalid",
          auditTool: firstCall?.name || "concord.ops.session",
          auditArgs: firstCall?.args || {},
        }, null);
        return;
      }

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
        if (Date.now() - (slot.createdAt || 0) > MCP_SESSION_TTL_MS) {
          sessions.delete(incomingSid); _mcpActors.delete(incomingSid); _mcpSessionIps.delete(incomingSid);
          try { slot.transport.close?.(); } catch { /* ignore */ }
          if (!res.headersSent) res.status(400).json({ error: "mcp_session_expired", message: "Session expired; re-initialize" });
          return;
        }
        const methods = (Array.isArray(req.body) ? req.body : [req.body]).map((m) => m?.method);
        if (!auth && methods.includes("tools/list")) {
          if (!res.headersSent) res.status(401).json({ error: "authentication_required", message: "tools/list requires an authorized Concord token" });
          return;
        }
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
        if (auth?.actor) _mcpActors.set(incomingSid, auth.actor);
        else if (slot.boundActor) _mcpActors.set(incomingSid, slot.boundActor);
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

      if (!auth && (Array.isArray(req.body) ? req.body : [req.body]).some((m) => m?.method === "tools/list")) {
        if (!res.headersSent) res.status(401).json({ error: "authentication_required", message: "tools/list requires an authorized Concord token" });
        return;
      }
      if (!incomingSid && isInitialize(req.body)) {
        const initKeys = ["mcp:init:ip:" + (req.ip || "unknown")];
        if (auth?.actor?.userId) initKeys.push("mcp:init:user:" + auth.actor.userId);
        if (!initKeys.every((k) => _initCap.tryConsume(k))) {
          if (!res.headersSent) res.status(429).json({ error: "rate_limited", message: "Too many MCP initialize requests — slow down" });
          return;
        }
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
        if (req.ip) _mcpSessionIps.set(sessionId, String(req.ip));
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
          _mcpSessionIps.delete(sessionId);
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
    write: !!t.write,
  }));
}

export const MCP_HOST_CONSTANTS = Object.freeze({
  EXPOSED_TOOL_COUNT: EXPOSED_TOOLS.length,
});
