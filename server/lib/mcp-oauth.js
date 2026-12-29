// server/lib/mcp-oauth.js
//
// MCP OAuth 2.1 authorization server (the auth side of the RFC 9728 Protected
// Resource Metadata in mcp-server-host.js). Implements the authorization-code +
// PKCE (S256) flow the MCP spec mandates for remote servers, issuing short-lived
// Bearer tokens scoped to a Concord user. Tokens are signed JWTs (jsonwebtoken,
// already a dependency) so /mcp can validate them statelessly.
//
// The token-issuance + PKCE + validation logic here is pure and unit-tested; the
// authorization endpoint (user consent) reuses Concord's existing web session,
// and a real end-to-end handshake is proven against a live MCP client.

import crypto from "node:crypto";
import jwt from "jsonwebtoken";

const CODE_TTL_MS = 5 * 60 * 1000; // authorization codes are short-lived
const TOKEN_TTL_S = 3600;
const AUDIENCE = "concord:mcp";

// Authorization codes (single-use, in-memory; a code lives ~5 min between
// authorize and token).
const _codes = new Map();

export const MCP_SCOPES = Object.freeze(["concord:read", "concord:write"]);
const MAX_PENDING_CODES = 1000;

function secret() {
  const configured = process.env.MCP_TOKEN_SECRET || process.env.JWT_SECRET;
  if (configured) return configured;
  // Fail closed in production: a known fallback secret lets anyone forge a
  // token for any user. Local dev keeps the fallback so a fresh checkout's
  // MCP flow works before env is configured.
  if (process.env.NODE_ENV === "production") return null;
  return "dev-mcp-oauth-secret-change-me";
}

/** Normalize a requested scope string; null when it asks for anything unknown. */
export function normalizeMcpScope(scope) {
  const parts = String(scope || "concord:read").split(/\s+/).filter(Boolean);
  if (!parts.length) return "concord:read";
  const out = [];
  for (const part of parts) {
    if (!MCP_SCOPES.includes(part)) return null;
    if (!out.includes(part)) out.push(part);
  }
  return out.join(" ");
}

/**
 * Redirect URIs must be https, or http on a loopback host (local MCP
 * clients), with no fragment and no embedded credentials — otherwise the
 * authorize endpoint is an open redirect carrying a live code.
 */
export function isValidMcpRedirectUri(redirectUri) {
  if (!redirectUri) return true; // out-of-band flow carries no redirect
  let u;
  try { u = new URL(String(redirectUri)); } catch { return false; }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === "https:") return true;
  if (u.protocol === "http:") {
    const host = u.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  }
  return false;
}

/**
 * Registered-client allowlist (auditor fix 1). Authorization is only ever
 * granted to a client the operator registered in
 * CONCORD_MCP_OAUTH_CLIENTS (JSON), e.g.
 *   {"example-desktop":{"redirect_uris":["http://127.0.0.1:8765/cb"],
 *                      "scopes":["concord:read"]}}
 * An array of {client_id, redirect_uris, scopes} is also accepted. With no
 * registry configured, no client is registered and authorize fails closed —
 * an arbitrary client_id + attacker redirect_uri must never mint a code
 * against a signed-in user's session.
 */
export function registeredMcpClients(env = process.env) {
  const raw = env?.CONCORD_MCP_OAUTH_CLIENTS;
  if (!raw || typeof raw !== "string") return new Map();
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return new Map(); }
  const entries = Array.isArray(parsed)
    ? parsed.map((c) => [c?.client_id || c?.clientId, c])
    : Object.entries(parsed && typeof parsed === "object" ? parsed : {});
  const out = new Map();
  for (const [clientId, cfg] of entries) {
    // Fix2: skip malformed entries, never throw on them. A registry typo
    // (redirect_uris as a bare string, scopes as a string, a non-object
    // cfg, a non-string client_id) must fail closed for that client —
    // previously a non-array redirect_uris crashed authorize with a
    // TypeError, and a non-array scopes silently defaulted to read.
    if (!clientId || typeof clientId !== "string") continue;
    if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) continue;
    const rawRedirectUris = cfg.redirect_uris ?? cfg.redirectUris;
    if (!Array.isArray(rawRedirectUris)) continue;
    if (cfg.scopes != null && !Array.isArray(cfg.scopes)) continue;
    const redirectUris = rawRedirectUris
      .filter((u) => typeof u === "string" && isValidMcpRedirectUri(u));
    const scopes = (cfg.scopes ?? ["concord:read"])
      .filter((s) => MCP_SCOPES.includes(s));
    if (!redirectUris.length) continue;
    out.set(clientId, { clientId, redirectUris, scopes });
  }
  return out;
}

/**
 * Bind an authorize request to a registered client: exact client_id,
 * exact redirect_uri from that client's registered list, and scopes
 * within that client's allowlist. Returns {ok, client} or {ok:false,error}.
 */
export function validateMcpClient({ clientId, redirectUri, scope } = {}, env = process.env) {
  if (!clientId || typeof clientId !== "string" || clientId.length > 200) {
    return { ok: false, error: "invalid_client", message: "client_id required" };
  }
  const client = registeredMcpClients(env).get(clientId);
  if (!client) return { ok: false, error: "invalid_client", message: "client is not registered" };
  if (!redirectUri || !client.redirectUris.includes(String(redirectUri))) {
    return { ok: false, error: "invalid_redirect_uri", message: "redirect_uri is not registered for this client" };
  }
  const normalized = normalizeMcpScope(scope);
  if (!normalized) return { ok: false, error: "invalid_scope", message: "supported scopes: concord:read, concord:write" };
  for (const part of normalized.split(/\s+/)) {
    if (!client.scopes.includes(part)) {
      return { ok: false, error: "invalid_scope", message: `scope ${part} is not allowed for this client` };
    }
  }
  return { ok: true, client, scope: normalized };
}

/** PKCE S256: base64url( SHA-256( verifier ) ). */
export function pkceChallengeFromVerifier(verifier) {
  return crypto.createHash("sha256").update(String(verifier || "")).digest("base64url");
}

/** Constant-time PKCE check (length-guarded so timingSafeEqual never throws). */
export function verifyPkce(codeVerifier, codeChallenge) {
  if (!codeVerifier || !codeChallenge) return false;
  const computed = pkceChallengeFromVerifier(codeVerifier);
  if (computed.length !== String(codeChallenge).length) return false;
  return crypto.timingSafeEqual(Buffer.from(computed), Buffer.from(String(codeChallenge)));
}

/** Issue an authorization code bound to the user + PKCE challenge. */
export function issueAuthCode({ userId, clientId = null, redirectUri = null, codeChallenge, scope = "concord:read" } = {}) {
  if (!userId || !codeChallenge) return null;
  if (!secret()) return null; // production without a configured secret: no issuance
  const normalizedScope = normalizeMcpScope(scope);
  if (!normalizedScope) return null;
  if (!isValidMcpRedirectUri(redirectUri)) return null;
  // Bound the pending-code store: sweep expired, then refuse past the cap
  // rather than growing without limit under an authorize flood.
  const now = Date.now();
  for (const [k, v] of _codes) if (v.exp < now) _codes.delete(k);
  if (_codes.size >= MAX_PENDING_CODES) return null;
  const code = crypto.randomBytes(24).toString("base64url");
  _codes.set(code, { userId, clientId: clientId || null, redirectUri: redirectUri || null, codeChallenge, scope: normalizedScope, exp: now + CODE_TTL_MS });
  return code;
}

/** Exchange an authorization code + PKCE verifier for an access token. */
export function exchangeCode({ code, codeVerifier, redirectUri, clientId } = {}) {
  const rec = _codes.get(code);
  if (!rec) return { ok: false, error: "invalid_grant" };
  _codes.delete(code); // single-use, even on a failed exchange
  if (rec.exp < Date.now()) return { ok: false, error: "expired_code" };
  // Exact-match binding: omitting redirect_uri/client_id does not skip the
  // check when the code was issued bound to one (RFC 6749 §4.1.3).
  if (rec.redirectUri && rec.redirectUri !== (redirectUri || null)) return { ok: false, error: "redirect_mismatch" };
  if (rec.clientId && rec.clientId !== (clientId || null)) return { ok: false, error: "client_mismatch" };
  if (!verifyPkce(codeVerifier, rec.codeChallenge)) return { ok: false, error: "invalid_pkce" };
  const signingSecret = secret();
  if (!signingSecret) return { ok: false, error: "server_not_configured" };
  const access_token = jwt.sign(
    { sub: rec.userId, scope: rec.scope, jti: crypto.randomBytes(12).toString("base64url") },
    signingSecret, { expiresIn: TOKEN_TTL_S, audience: AUDIENCE, algorithm: "HS256" },
  );
  return { ok: true, access_token, token_type: "Bearer", expires_in: TOKEN_TTL_S, scope: rec.scope };
}

/** Validate a Bearer token → { actor } or null. */
export function validateMcpToken(authorization) {
  if (!authorization) return null;
  const signingSecret = secret();
  if (!signingSecret) return null;
  try {
    const token = String(authorization).replace(/^Bearer\s+/i, "").trim();
    if (!token || token.length > 4096) return null;
    const payload = jwt.verify(token, signingSecret, { audience: AUDIENCE, algorithms: ["HS256"] });
    if (!payload.sub || typeof payload.sub !== "string") return null;
    return { actor: { userId: payload.sub, scopes: String(payload.scope || "").split(/\s+/).filter(Boolean), is_agent: false, via: "mcp_oauth" } };
  } catch {
    return null;
  }
}

/** RFC 8414 Authorization Server Metadata. */
export function authServerMetadata(baseUrl) {
  const origin = String(baseUrl || process.env.CONCORD_PUBLIC_URL || "").replace(/\/$/, "");
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/mcp/authorize`,
    token_endpoint: `${origin}/mcp/token`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["concord:read", "concord:write"],
  };
}

/** Test seam. */
export function _clearCodes() { _codes.clear(); }
