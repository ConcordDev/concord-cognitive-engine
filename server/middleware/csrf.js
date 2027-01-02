// CSRF middleware. Moved out of server.js so a test can run this exact
// function with NODE_ENV=production and CONCORD_ENFORCE_CSRF=true, without
// booting the process in production (that path process.exit(1)s unless
// every production secret is set).
//
// server.js passes the NODE_ENV and AUTH_MODE values it captured at boot.
// CONCORD_DISABLE_CSRF and CONCORD_ENFORCE_CSRF stay live env reads, same
// as when this lived inline.

import crypto from "node:crypto";

// The one anonymous write under /api/public-share/: a reviewer's comment on a
// proof link (POST /api/public-share/proof/:token/comment). Every gate that
// lets it through matches this exact route, never a prefix.
export const PUBLIC_PROOF_COMMENT_RE = /^\/api\/public-share\/proof\/[^/]+\/comment$/;
// A guest's reply on a published event page, and the door link (its key is in the body,
// so it stays out of access logs). Two exact routes; neither reads a session cookie.
export const PUBLIC_EVENT_RE = /^\/api\/public-share\/(event\/[a-z0-9-]{3,80}\/reply|event-door)$/;
// INC-72: inbound ingest webhook — POST only, token in the path is the credential
// (crypto.randomBytes(16) hex, resolved server-side to one user's endpoint).
export const INGEST_WEBHOOK_RE = /^\/api\/ingest\/webhook\/[a-f0-9]{32}$/;
// Debug lens Sentry-compatible ingest — POST only, exact route. The
// credential is the project's cdi_ ingest key in the X-Sentry-Auth
// header (never a URL, never logged), resolved server-side to exactly
// one project of one user; it can only append grouped error issues
// there. Sentry clients cannot send a CSRF token or a session cookie,
// and there is no browser session to forge — same shape as the
// Stripe webhook exemption in csrfExempt below.
export const DEBUG_INGEST_RE = /^\/api\/debug\/ingest\/[^/]+\/envelope\/?$/;

// Concord Local calls from the person's own computer. It has no session: claim
// carries a one-time pairing code, and the rest carry a device token that each
// route checks (authenticateDevice). Exact shapes only, so the signed-in
// /api/local/* routes and anything added later stay behind sign-in.
const LOCAL_DEVICE_GET_RE = /^\/api\/local\/device\/(poll|approvals\/[^/]+)$/;
const LOCAL_DEVICE_POST_RE = /^\/api\/local\/(pair\/claim|device\/(heartbeat|result|approvals|approvals\/[^/]+\/consume))$/;
export function isLocalDeviceRequest(method, path) {
  return (method === "GET" && LOCAL_DEVICE_GET_RE.test(path)) || (method === "POST" && LOCAL_DEVICE_POST_RE.test(path));
}

// Client links opened by people with no Concord account: a shared deliverable, a
// proposal to sign, a booking page, a client's own page. The token in the path is the only credential
// and resolves to one share, proposal or booking page. Exact shapes only.
const CLIENT_LINK_GET_RE = /^\/api\/(consulting\/portal\/(proposal\/)?|services\/booking\/|client-page\/)[^/]+$/;
const CLIENT_LINK_POST_RE = /^\/api\/(consulting\/portal\/([^/]+\/respond|proposal\/[^/]+\/sign)|services\/booking\/[^/]+\/book|client-page\/[^/]+\/(opened|sign|message|call))$/;
const CLIENT_PAGE_WRITE_RE = /^\/api\/client-page\/[^/]+\/(opened|sign|message|call)$/;
export const isClientPageWrite = (method, path) => method === "POST" && CLIENT_PAGE_WRITE_RE.test(path);
export function isClientLinkRequest(method, path) {
  return (method === "GET" && CLIENT_LINK_GET_RE.test(path)) || (method === "POST" && CLIENT_LINK_POST_RE.test(path));
}

// Public receipt check. Exact path only — a prefix would also open
// /api/receipts/verify/x and /api/receipts/verify-extra.
export const RECEIPT_VERIFY_PATH = "/api/receipts/verify";

// Telegram webhook. Exact POST only: the route verifies the configured
// webhook secret itself, and no neighbouring channel route is opened.
export const TELEGRAM_WEBHOOK_PATH = "/api/channels/telegram/webhook";
export function isTelegramWebhookRequest(method, path) {
  return method === "POST" && path === TELEGRAM_WEBHOOK_PATH;
}

// The chat box on a client's website: the five things a page can ask for.
// Exact shapes only. routes/web-chat.js reads no cookie; the visitor's own secret is in the body.
const WEB_CHAT_RE = /^\/api\/channels\/web\/[a-z0-9][a-z0-9-]{0,79}\/(?:hello|poll|say|contact|forget)$/;
export function isWebChatRequest(method, path) {
  return method === "POST" && WEB_CHAT_RE.test(path);
}

// Texts, calls, Meta's messages and forwarded mail for client shops. Exact shapes only.
// routes/doors.js checks each provider's signature or key itself, and reads no cookie.
const DOOR_RE = /^\/api\/channels\/doors\/(?:sms\/(?:text|call)|meta|mail\/[A-Za-z0-9_-]{24,100})$/;
export function isDoorRequest(method, path) {
  return (method === "POST" && DOOR_RE.test(path)) || (method === "GET" && path === "/api/channels/doors/meta");
}

// Operator provisioning keys are validated by the MCP host on every
// request. Let only that credential shape reach the exact MCP endpoint;
// the login and production write gates do not treat it as a session.
export function isOperatorMcpRequest(req) {
  if (req?.path !== "/mcp") return false;
  if (!["POST", "GET", "DELETE"].includes(req.method)) return false;
  const authorization = String(req.headers?.authorization || "");
  return /^[Bb][Ee][Aa][Rr][Ee][Rr]\s+cops_/.test(authorization);
}

/**
 * @param {object} [opts]
 * @param {string} [opts.nodeEnv]
 * @param {string} [opts.authMode]
 * @param {Function} [opts.auditLog]
 * @param {string} [opts.jwtSecret]
 */
export function createCsrfMiddleware({ nodeEnv, authMode, auditLog, jwtSecret } = {}) {
  function generateCsrfToken(sessionId = "") {
    // Generate a token based on a secret + session identifier
    const secret = String(jwtSecret || "").slice(0, 32);
    const data = `${sessionId}:${Date.now()}`;
    return crypto.createHmac("sha256", secret).update(data).digest("hex").slice(0, 32);
  }

  function validateCsrfToken(token, cookieToken) {
    if (!token || !cookieToken) return false;
    try {
      return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(cookieToken));
    } catch {
      return false;
    }
  }

  function csrfMiddleware(req, res, next) {
    // Skip CSRF for non-browser requests (API keys, no cookies)
    if (req.authMethod === "apiKey") return next();
    // Bearer JWT / Unity kitchen guest without a browser session cookie — API
    // clients (curl harness, ConcordClient HTTP hit/quest) are not CSRF-vulnerable
    // the way cookie-authenticated browsers are.
    if ((req.authMethod === "jwt" || req.authMethod === "unity-local-guest")
        && !req.cookies?.concord_auth) {
      return next();
    }

    // Skip for safe methods
    const safeMethods = ["GET", "HEAD", "OPTIONS"];
    if (safeMethods.includes(req.method)) return next();

    // Skip for public endpoints and core API paths (chat, lens operations)
    // /api/stripe/webhook is authenticated by Stripe's request SIGNATURE (verified
    // in handleWebhook), not a cookie/CSRF token — Stripe can't send one. It must
    // be CSRF-exempt or every webhook 403s and paid coins never mint.
    const csrfExempt = ["/api/auth/login", "/api/auth/register", "/api/auth/refresh", "/api/auth/google", "/api/auth/apple", "/health", "/ready", "/api/chat", "/api/lens", "/api/stripe/webhook", "/mcp", "/api/metrics/vitals", "/api/client-error", "/api/world/perf-telemetry", "/api/welding/portal/", "/api/spectate/", "/api/esign/", "/api/calendar/book/", "/api/calendar/invite/", "/api/consulting/portal/", "/api/services/booking/"];  // "/mcp" added Sprint 54 for local-first MCP server bypass; "/api/auth/refresh" is cookie-authenticated via the httpOnly refresh token (SameSite=lax already blocks cross-site POST) and must work before a CSRF cookie exists. The 3 telemetry paths added 2026-08-24 (found live during a real-browser load test) — all three are reported via navigator.sendBeacon (lib/perf.ts and its error-reporting sibling), which cannot attach a custom X-CSRF-Token header the way a fetch() call can; requiring one made every anonymous beacon 403 unconditionally. All three are fire-and-forget, non-sensitive (perf numbers / error messages / vitals), already have their own Gate-1 POST bypasses in server.js's authMiddleware for the identical reason, and have no state-changing side effect beyond appending to an in-memory buffer — the CSRF gate exists to stop a forged cross-site STATE CHANGE, and there is none here to forge.
    if (csrfExempt.some(p => req.path.startsWith(p))) return next();
    // Telegram cannot send a CSRF token; the exact webhook route verifies
    // its configured secret header before handling an update.
    if (isTelegramWebhookRequest(req.method, req.path) || isWebChatRequest(req.method, req.path) || isDoorRequest(req.method, req.path)) return next();
    // The anonymous proof-link reviewer comment: exactly this one POST route,
    // not the /api/public-share/ prefix. No session cookie exists to forge.
    if (req.method === "POST" && PUBLIC_PROOF_COMMENT_RE.test(req.path)) return next();
    if (req.method === "POST" && PUBLIC_EVENT_RE.test(req.path)) return next();
    if (req.method === "POST" && INGEST_WEBHOOK_RE.test(req.path)) return next();
    if (req.method === "POST" && DEBUG_INGEST_RE.test(req.path)) return next();
    if (isLocalDeviceRequest(req.method, req.path)) return next();
    // A client's private page: exactly its four POST actions, never the /api/client-page/ prefix.
    // The secret in the link is the credential: each action looks it up (lib/ops-client-page.js)
    // and answers 404 if it is wrong. Nothing there reads a cookie or a session, so another site
    // has no sign-in to borrow. To forge a request it would already need the secret link.
    if (isClientPageWrite(req.method, req.path)) return next();
    // POST /api/receipts/verify checks an Ed25519 signature and writes nothing.
    // Exact path, not a prefix, so no other route under /api/receipts/ is opened.
    // The /verify page and third-party verifiers POST JSON with no CSRF header
    // and no session. Rate limit stays write.receipt-verify (routes/receipts.js).
    if (req.method === "POST" && req.path === RECEIPT_VERIFY_PATH) return next();
    // Concord Agents gateway + scoped MCP: exact paths, secret /
    // credential verified in handler, no session cookie to forge.
    if (req.method === "POST" && [
      "/api/concord-agents/gateway/message",
      "/api/concord-agents/gateway/reply",
      "/api/concord-agents/gateway/escalation",
      "/api/concord-agents/mcp",
    ].includes(req.path)) return next();

    // In AUTH_MODE=public, skip CSRF — anonymous users have no session to protect
    if (authMode === "public") return next();

    // CSRF is enforced in production by default. Dev / staging can opt
    // out with CONCORD_DISABLE_CSRF=true when they're running local
    // scripts that don't thread a CSRF token. This matches the original
    // behavior (NODE_ENV !== "production" is implicit opt-out) but
    // flips the default for non-production explicitly so that a
    // staging instance accidentally running without NODE_ENV set still
    // gets protection — unless the operator turns it off.
    if (process.env.CONCORD_DISABLE_CSRF === "true") return next();
    if (nodeEnv !== "production" && process.env.CONCORD_ENFORCE_CSRF !== "true") return next();

    // Validate CSRF token
    const headerToken = req.headers["x-csrf-token"] || req.headers["x-xsrf-token"];
    const cookieToken = req.cookies?.csrf_token;

    if (!validateCsrfToken(headerToken, cookieToken)) {
      auditLog("security", "csrf_failed", { path: req.path, method: req.method, ip: req.ip });
      return res.status(403).json({ ok: false, error: "CSRF token invalid or missing", code: "CSRF_FAILED" });
    }

    return next();
  }

  return { csrfMiddleware, generateCsrfToken };
}
