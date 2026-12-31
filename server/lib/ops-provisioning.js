// server/lib/ops-provisioning.js
//
// Operator-scoped provisioning tools exposed over MCP. A provisioner
// holds a per-operator key (prefix `cops_`, scope `ops:provision`) and
// can only ever see or touch businesses bound to their own operator_id.
// Every call revalidates the key against the database (revocation is
// instant, including inside an already-open MCP session), is rate
// limited per key, and writes an audit row.
//
// The provisioning store is self-contained (its own tables, migration
// 590) with shapes chosen to merge cleanly into a future shared
// business/agent store: random business ids, slug with random suffix,
// hashed single-use 24h pairing codes, owner binding on redeem.
//
// Money stays off unless CONCORD_MONEY_LIVE=1: checkout then returns a
// hosted-checkout URL (card details never touch this server); while
// off it returns payments_not_enabled and never contacts the provider.

import crypto from "node:crypto";
import net from "node:net";
import { qrSvgDataUrl } from "./qr-svg.js";
import { validateSafeFetchUrl, fetchWithPinnedIp, isPrivateIpAddress } from "./ssrf-guard.js";

export const OPS_SCOPE = "ops:provision";
export const OPS_KEY_PREFIX = "cops_";

export const OPS_TOOL_NAMES = Object.freeze([
  "concord.ops.business.create",
  "concord.ops.business.list",
  "concord.ops.agent.configure",
  "concord.ops.knowledge.add",
  "concord.ops.agent.test",
  "concord.ops.checkout.link",
  "concord.ops.pairing.issue",
  "concord.ops.status",
]);

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS ops_operator_keys (
    key_id      TEXT PRIMARY KEY,
    operator_id TEXT NOT NULL,
    label       TEXT,
    key_hash    TEXT NOT NULL UNIQUE,
    key_prefix  TEXT NOT NULL,
    scopes_json TEXT NOT NULL DEFAULT '["ops:provision"]',
    created_at  INTEGER NOT NULL,
    revoked_at  INTEGER,
    last_used_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_ops_keys_operator ON ops_operator_keys(operator_id);
  CREATE TABLE IF NOT EXISTS ops_businesses (
    business_id TEXT PRIMARY KEY,
    operator_id TEXT NOT NULL,
    slug        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    type        TEXT NOT NULL,
    owner_contact_json TEXT NOT NULL DEFAULT '{}',
    hours_json  TEXT NOT NULL DEFAULT '{}',
    escalation_contact_json TEXT NOT NULL DEFAULT '{}',
    config_json TEXT NOT NULL DEFAULT '{}',
    payment_status TEXT NOT NULL DEFAULT 'unpaid',
    payment_override_by TEXT,
    payment_override_at INTEGER,
    checkout_session_id TEXT,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ops_businesses_operator ON ops_businesses(operator_id);
  CREATE TABLE IF NOT EXISTS ops_knowledge (
    id          TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    operator_id TEXT NOT NULL,
    kind        TEXT NOT NULL,
    source_url  TEXT,
    content     TEXT NOT NULL,
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ops_knowledge_business ON ops_knowledge(business_id);
  CREATE TABLE IF NOT EXISTS ops_pairings (
    id          TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    operator_id TEXT NOT NULL,
    code_hash   TEXT NOT NULL UNIQUE,
    expires_at  INTEGER NOT NULL,
    redeemed_at INTEGER,
    redeemed_by TEXT,
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ops_pairings_business ON ops_pairings(business_id);
  CREATE TABLE IF NOT EXISTS ops_escalations (
    id          TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    operator_id TEXT NOT NULL,
    question    TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'open',
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ops_escalations_business ON ops_escalations(business_id);
  CREATE TABLE IF NOT EXISTS ops_customer_routes (
    identity    TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    operator_id TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ops_customer_routes_business ON ops_customer_routes(business_id);
  CREATE TABLE IF NOT EXISTS ops_alert_claims (
    business_id TEXT PRIMARY KEY,
    claimed_at  INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ops_gateway_usage (
    day         TEXT NOT NULL,
    business_id TEXT NOT NULL,
    calls       INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, business_id)
  );
  CREATE TABLE IF NOT EXISTS ops_audit (
    id          TEXT PRIMARY KEY,
    operator_id TEXT,
    key_id      TEXT,
    tool        TEXT NOT NULL,
    business_id TEXT,
    result      TEXT NOT NULL,
    error       TEXT,
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ops_audit_operator ON ops_audit(operator_id, created_at);
  CREATE TABLE IF NOT EXISTS ops_checkout_sessions (
    session_id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    operator_id TEXT NOT NULL,
    plan TEXT,
    add_ons_json TEXT NOT NULL DEFAULT '[]',
    checkout_url TEXT,
    status TEXT,
    payment_status TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ops_checkout_business ON ops_checkout_sessions(business_id, created_at);
  CREATE TABLE IF NOT EXISTS ops_checkout_locks (
    business_id TEXT PRIMARY KEY,
    owner_token TEXT NOT NULL,
    acquired_at INTEGER NOT NULL,
    expires_at  INTEGER NOT NULL
  );
`;

// Schema DDL runs once per database object, not per request: every
// dispatch/identify/audit path calls ensureOpsSchema, and CREATE TABLE
// IF NOT EXISTS + PRAGMA on each call is a needless write-lock hazard
// under load. Migrations pass force (and forget on down) because they
// deliberately create/drop the tables on a live handle.
const _schemaReady = new WeakSet();

/** Create the provisioning tables when absent (migration fallback). */
export function ensureOpsSchema(db, opts = {}) {
  if (!db) return;
  if (_schemaReady.has(db) && !opts.force) return;
  db.exec(SCHEMA_SQL);
  // Additive column for audit rows where the probing actor is a plain
  // (non-operator) user: identifiable, but not an operator_id.
  const cols = db.prepare("PRAGMA table_info(ops_audit)").all().map((c) => c.name);
  if (!cols.includes("actor_id")) db.exec("ALTER TABLE ops_audit ADD COLUMN actor_id TEXT");
  const escCols = db.prepare("PRAGMA table_info(ops_escalations)").all().map((c) => c.name);
  if (!escCols.includes("notified_at")) db.exec("ALTER TABLE ops_escalations ADD COLUMN notified_at INTEGER");
  if (!escCols.includes("question_key")) db.exec("ALTER TABLE ops_escalations ADD COLUMN question_key TEXT");
  try {
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_ops_escalations_open_question ON ops_escalations(business_id, question) WHERE status = 'open'");
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_ops_escalations_open_key ON ops_escalations(business_id, question_key) WHERE status = 'open' AND question_key IS NOT NULL");
  } catch { /* pre-existing duplicate open rows: dedupe stays best-effort */ }
  _schemaReady.add(db);
}

/** Forget the cached schema state after a migration drops the tables. */
export function forgetOpsSchema(db) {
  if (db) _schemaReady.delete(db);
}

const nowSec = (deps) => Math.floor((deps?.now ? deps.now() : Date.now()) / 1000);
const sha256 = (value) => crypto.createHash("sha256").update(String(value)).digest("hex");
const randomId = (prefix, bytes = 12) => `${prefix}${crypto.randomBytes(bytes).toString("hex")}`;
const fail = (error, extra = {}) => ({ ok: false, error, ...extra });

function envInt(name, fallback) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

// ── Operator keys (admin side) ──────────────────────────────────────────────

/**
 * Mint a key for an operator. Returns the raw key once; only its hash
 * is stored. Reusing an operator_id adds another key for that operator.
 */
export function createOperatorKey(db, { operatorId, label } = {}, deps = {}) {
  ensureOpsSchema(db);
  const operator_id = String(operatorId || "").trim() || randomId("op_", 8);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(operator_id)) return fail("invalid_operator_id");
  const key = OPS_KEY_PREFIX + crypto.randomBytes(32).toString("base64url");
  const key_id = randomId("key_", 8);
  db.prepare(
    `INSERT INTO ops_operator_keys (key_id, operator_id, label, key_hash, key_prefix, scopes_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(key_id, operator_id, label ? String(label).slice(0, 120) : null, sha256(key),
    key.slice(0, 12), JSON.stringify([OPS_SCOPE]), nowSec(deps));
  return { ok: true, operator_id, key_id, key, scopes: [OPS_SCOPE] };
}

/** Revoke one key (by key_id) or every key of an operator. Instant. */
export function revokeOperatorKey(db, { keyId, operatorId } = {}, deps = {}) {
  ensureOpsSchema(db);
  const ts = nowSec(deps);
  let info;
  if (keyId) {
    info = db.prepare("UPDATE ops_operator_keys SET revoked_at = ? WHERE key_id = ? AND revoked_at IS NULL").run(ts, String(keyId));
  } else if (operatorId) {
    info = db.prepare("UPDATE ops_operator_keys SET revoked_at = ? WHERE operator_id = ? AND revoked_at IS NULL").run(ts, String(operatorId));
  } else {
    return fail("key_id_or_operator_id_required");
  }
  return { ok: true, revoked: info.changes };
}

export function listOperatorKeys(db) {
  ensureOpsSchema(db);
  return db.prepare(
    "SELECT key_id, operator_id, label, key_prefix, scopes_json, created_at, revoked_at, last_used_at FROM ops_operator_keys ORDER BY created_at",
  ).all().map((r) => ({ ...r, scopes: JSON.parse(r.scopes_json || "[]"), scopes_json: undefined }));
}

function actorFromKeyRow(row) {
  let scopes = [];
  try { scopes = JSON.parse(row.scopes_json || "[]"); } catch { scopes = []; }
  return {
    userId: `ops:${row.operator_id}`,
    operatorId: row.operator_id,
    keyId: row.key_id,
    scopes,
    via: "ops_key",
    is_agent: false,
  };
}

/**
 * Identify an operator key without authorizing it: returns the owning
 * operator/key even when revoked or missing the provisioning scope, so
 * guard denials can be audited against a real identity. Null when the
 * credential is not an operator key at all.
 */
export function identifyOperatorKey(db, authorization) {
  if (!db || !authorization) return null;
  const raw = String(authorization).replace(/^Bearer\s+/i, "").trim();
  if (!raw.startsWith(OPS_KEY_PREFIX)) return null;
  ensureOpsSchema(db);
  const row = db.prepare("SELECT * FROM ops_operator_keys WHERE key_hash = ?").get(sha256(raw));
  if (!row) return null;
  const actor = actorFromKeyRow(row);
  return { ...actor, revokedAt: row.revoked_at || null, lastUsedAt: row.last_used_at || null };
}

/**
 * Validate an Authorization header (or raw key) against the database.
 * Returns an actor only for a live, unrevoked operator key carrying the
 * provisioning scope; null otherwise. Called on every MCP request and
 * again inside dispatch, so revocation lands immediately.
 */
export function validateOperatorKey(db, authorization, deps = {}) {
  const identified = identifyOperatorKey(db, authorization);
  if (!identified || identified.revokedAt) return null;
  const { revokedAt: _revokedAt, lastUsedAt, ...actor } = identified;
  if (!actor.scopes.includes(OPS_SCOPE)) return null;
  // last_used_at is bookkeeping: refresh at most once a minute per key
  // instead of writing on every MCP request.
  const ts = nowSec(deps);
  if (!lastUsedAt || ts - lastUsedAt >= 60) {
    try {
      db.prepare("UPDATE ops_operator_keys SET last_used_at = ? WHERE key_id = ?").run(ts, actor.keyId);
    } catch { /* last-used is bookkeeping only */ }
  }
  return actor;
}

export function isOpsActor(actor) {
  return !!actor && actor.via === "ops_key" && Array.isArray(actor.scopes) && actor.scopes.includes(OPS_SCOPE);
}

// ── Validation helpers ──────────────────────────────────────────────────────

// Control characters never belong in stored display fields: JSON
// escapes each one to 6 chars, so a field full of them blows the MCP
// host's 16k tool-result cap (and they are terminal-escape fodder in
// logs). Strip on the way in and again on the way out (rows written
// before this, or seeded directly, still serialize bounded).
function stripControls(value) {
  // eslint-disable-next-line no-control-regex -- stripping controls is the point
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, "");
}

function capField(value, max) {
  if (value === null || value === undefined) return value ?? null;
  return stripControls(value).slice(0, max);
}

// Timestamps are epoch seconds. A hostile/corrupt stored value (SQLite
// type affinity happily stores a 30k-char string in an INTEGER column)
// must not serialize into a tool result: anything that is not a finite
// number in a plausible epoch range reads back as null.
function safeTimestamp(value) {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 4102444800 ? Math.floor(n) : null;
}

function safeCount(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

function cleanString(value, max) {
  const s = typeof value === "string" ? stripControls(value).trim() : "";
  return s && s.length <= max ? s : null;
}

// Serialized-size bound for list/status results: the MCP host truncates
// tool results over 16000 chars into a useless preview, so these
// handlers shrink adaptively (fewer rows, then shorter fields) until
// the whole result fits with margin. Counts/totals stay truthful.
const OPS_RESULT_CHAR_BUDGET = 15400;
function serializedChars(value) {
  return JSON.stringify(value)?.length ?? 0;
}

function cleanContact(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out = {};
  for (const field of ["name", "email", "phone"]) {
    if (value[field] !== undefined) {
      const s = cleanString(value[field], 200);
      if (!s) return null;
      out[field] = s;
    }
  }
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) return null;
  return out.email || out.phone ? out : null;
}

function cleanHours(value) {
  if (typeof value === "string") {
    const s = cleanString(value, 500);
    return s ? { summary: s } : null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out = {};
  for (const [day, hours] of Object.entries(value)) {
    if (!/^[A-Za-z]{3,9}$/.test(day)) return null;
    const s = cleanString(hours, 60);
    if (!s) return null;
    out[day.toLowerCase()] = s;
  }
  return Object.keys(out).length ? out : null;
}

function slugify(name) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return `${base || "business"}-${crypto.randomBytes(3).toString("hex")}`;
}

function parseJsonObject(text) {
  try {
    const value = JSON.parse(text || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

// Stored config is read back through the same field caps configure
// enforces on write, and unknown keys are dropped: a hostile or
// corrupt config_json (oversized fields, a giant never_say list, extra
// blobs) can neither inflate a tool result past the 16k cap nor feed
// unbounded phrases into the never-say filter.
function sanitizeConfig(raw) {
  const config = {};
  if (raw?.mode === "shared" || raw?.mode === "branded") config.mode = raw.mode;
  if (typeof raw?.branded_name === "string" && raw.branded_name) {
    config.branded_name = capField(raw.branded_name, 80);
  }
  if (typeof raw?.greeting === "string" && raw.greeting) {
    config.greeting = capField(raw.greeting, 300);
  }
  if (typeof raw?.avatar_url === "string" && raw.avatar_url) {
    config.avatar_url = capField(raw.avatar_url, 2048);
  }
  if (typeof raw?.tone === "string" && raw.tone) config.tone = capField(raw.tone, 40);
  if (Array.isArray(raw?.never_say)) {
    const phrases = raw.never_say
      .filter((phrase) => typeof phrase === "string" && phrase)
      .slice(0, 20)
      .map((phrase) => capField(phrase, 200));
    if (phrases.length) config.never_say = phrases;
  }
  return config;
}

function sanitizeContact(raw) {
  const contact = {};
  for (const field of ["name", "email", "phone"]) {
    if (typeof raw?.[field] === "string" && raw[field]) {
      contact[field] = capField(raw[field], 200);
    }
  }
  return contact;
}

function sanitizeHours(raw) {
  const hours = {};
  for (const [day, value] of Object.entries(raw || {}).slice(0, 16)) {
    if (typeof value === "string" && value) {
      hours[capField(day, 16)] = capField(value, day === "summary" ? 500 : 60);
    }
  }
  return hours;
}

function publicBusiness(row) {
  return {
    business_id: capField(row.business_id, 64),
    slug: capField(row.slug, 80),
    name: capField(row.name, 120),
    type: capField(row.type, 60),
    owner_contact: sanitizeContact(parseJsonObject(row.owner_contact_json)),
    hours: sanitizeHours(parseJsonObject(row.hours_json)),
    escalation_contact: sanitizeContact(parseJsonObject(row.escalation_contact_json)),
    config: sanitizeConfig(parseJsonObject(row.config_json)),
    payment_status: capField(row.payment_status, 32),
    created_at: safeTimestamp(row.created_at),
    updated_at: safeTimestamp(row.updated_at),
  };
}

function ownBusiness(db, actor, businessId) {
  if (!businessId || typeof businessId !== "string") return null;
  // Tenant check on every call: another operator's business is
  // indistinguishable from a missing one.
  return db.prepare("SELECT * FROM ops_businesses WHERE business_id = ? AND operator_id = ?")
    .get(businessId, actor.operatorId) || null;
}

// ── SSRF-safe knowledge URL fetch ───────────────────────────────────────────
//
// Layered on the shared ssrf-guard (validateSafeFetchUrl +
// fetchWithPinnedIp: DNS answers classified against every private /
// reserved range incl. 198.18.0.0/15, IPv4-mapped and NAT64 IPv6, and
// the connection pinned to the validated IP so DNS cannot rebind
// between check and connect). This layer adds the provisioning rules
// the shared guard does not impose by default: https only, port 443
// only, no credentials, no localhost/local-name variants — enforced
// on the first URL and, via validateOpts, on every redirect hop.

const OPS_FETCH_VALIDATE_OPTS = Object.freeze({
  allowHttp: false,
  allowedPorts: [443],
  blockLocalHosts: true,
});

function normalizeHost(hostname) {
  return String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

function isLocalHostName(hostname) {
  const host = normalizeHost(hostname);
  return host === "localhost" || host.endsWith(".localhost")
    || host.endsWith(".local") || host.endsWith(".internal")
    || host === "localdomain" || host.endsWith(".localdomain");
}

/**
 * Synchronous URL shape rules shared by knowledge ingest and avatar
 * URLs: https, port 443 only, no credentials, no local names, and IP
 * literals (v4 or v6, brackets stripped) must be public. Hostnames
 * are DNS-checked by the fetch path; a stored avatar URL is loaded by
 * browsers, never fetched server-side, so shape is its whole check.
 */
function checkPublicHttpsUrlShape(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.length > 2048) return fail("url_too_long");
  let url;
  try { url = new URL(String(rawUrl)); } catch { return fail("invalid_url"); }
  if (url.protocol !== "https:") return fail("url_must_be_https");
  if (url.username || url.password) return fail("url_credentials_not_allowed");
  if (url.port && url.port !== "443") return fail("url_port_not_allowed");
  const host = normalizeHost(url.hostname);
  if (!host || host.includes("%")) return fail("url_host_not_allowed"); // zone ids etc.
  if (isLocalHostName(host)) return fail("url_host_not_allowed");
  if (net.isIP(host) && isPrivateIpAddress(host)) return fail("url_host_not_allowed");
  return { ok: true, url, host };
}

async function assertPublicHttpsUrl(rawUrl, deps) {
  const shape = checkPublicHttpsUrlShape(rawUrl);
  if (!shape.ok) return shape;
  if (typeof deps.lookup === "function") {
    if (net.isIP(shape.host)) {
      return {
        ...shape,
        check: {
          ok: true, url: shape.url.toString(), hostname: shape.host,
          resolvedIp: shape.host, family: net.isIP(shape.host), parsed: shape.url,
        },
      };
    }
    // Test seam: injected resolution must still classify every answer.
    let addresses;
    try { addresses = await deps.lookup(shape.host); } catch { return fail("url_dns_failed"); }
    if (!addresses?.length || addresses.some((a) => isPrivateIpAddress(a.address || a))) {
      return fail("url_host_not_allowed");
    }
    const first = addresses[0];
    const resolvedIp = first.address || first;
    return {
      ...shape,
      check: {
        ok: true, url: shape.url.toString(), hostname: shape.host,
        resolvedIp, family: net.isIP(resolvedIp) === 6 ? 6 : 4, parsed: shape.url,
      },
    };
  }
  const check = await validateSafeFetchUrl(shape.url.toString(), OPS_FETCH_VALIDATE_OPTS);
  if (!check.ok) return fail("url_host_not_allowed");
  return { ok: true, url: new URL(check.url), host: shape.host, check };
}

/** Read a response body under a hard byte cap, streaming when possible. */
async function readBodyCapped(res, maxBytes) {
  const declared = Number(res.headers?.get ? res.headers.get("content-length") : res.headers?.["content-length"]);
  if (Number.isFinite(declared) && declared > maxBytes) return fail("knowledge_too_large");
  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* already refused */ }
        return fail("knowledge_too_large");
      }
      chunks.push(Buffer.from(value));
    }
    return { ok: true, text: Buffer.concat(chunks).toString("utf8") };
  }
  const text = typeof res.text === "function" ? await res.text() : String(res.body || "");
  if (Buffer.byteLength(text) > maxBytes) return fail("knowledge_too_large");
  return { ok: true, text };
}

function extractKnowledgeText(text, contentType) {
  const stripped = /html/.test(contentType)
    ? text.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
    : text.trim();
  return stripped;
}

async function fetchKnowledgeUrl(rawUrl, deps, maxBytes) {
  const timeoutMs = envInt("OPS_KNOWLEDGE_FETCH_TIMEOUT_MS", 5000);
  const headers = { accept: "text/plain, text/html;q=0.8" };

  if (typeof deps.fetchUrl !== "function") {
    // Production path: shared guard validates, pinned fetch connects to
    // the validated IP, follows redirects revalidating each hop under
    // the same https/443/local-host rules, and caps the streamed body.
    const checked = await assertPublicHttpsUrl(rawUrl, deps);
    if (!checked.ok) return checked;
    let res;
    try {
      res = await fetchWithPinnedIp(checked.check, {
        headers, maxBytes, timeoutMs, validateOpts: OPS_FETCH_VALIDATE_OPTS,
      });
    } catch (err) {
      if (err?.code === "SSRF_BODY_TOO_LARGE") return fail("knowledge_too_large");
      if (err?.code === "SSRF_TOO_MANY_REDIRECTS") return fail("url_too_many_redirects");
      if (err?.code === "SSRF_BLOCKED") return fail("url_host_not_allowed");
      return fail("url_fetch_failed");
    }
    if (!res.ok) return fail("url_fetch_failed");
    const type = res.headers?.get?.("content-type") || "";
    if (type && !/text\/|application\/json/.test(type)) return fail("url_content_type_not_allowed");
    const body = await readBodyCapped(res, maxBytes);
    if (!body.ok) return body;
    const content = extractKnowledgeText(body.text, type);
    if (!content) return fail("knowledge_empty");
    const sourceUrl = res.url || checked.url.toString();
    if (sourceUrl.length > 2048) return fail("url_too_long");
    return { ok: true, content, source_url: sourceUrl };
  }

  // Injected-fetch path (tests): same validation per hop, manual
  // redirects, streaming cap.
  let current = rawUrl;
  for (let hop = 0; hop <= 3; hop++) {
    const checked = await assertPublicHttpsUrl(current, deps);
    if (!checked.ok) return checked;
    let res;
    try {
      res = await deps.fetchUrl(checked.url.toString(), {
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers,
      });
    } catch { return fail("url_fetch_failed"); }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers?.get ? res.headers.get("location") : res.headers?.location;
      if (!location) return fail("url_fetch_failed");
      current = new URL(location, checked.url).toString();
      continue; // revalidated at the top of the loop
    }
    if (!res.ok) return fail("url_fetch_failed");
    const type = (res.headers?.get ? res.headers.get("content-type") : res.headers?.["content-type"]) || "";
    if (type && !/text\/|application\/json/.test(type)) return fail("url_content_type_not_allowed");
    const body = await readBodyCapped(res, maxBytes);
    if (!body.ok) return body;
    const content = extractKnowledgeText(body.text, type);
    if (!content) return fail("knowledge_empty");
    return { ok: true, content, source_url: checked.url.toString() };
  }
  return fail("url_too_many_redirects");
}

// ── Tool implementations ────────────────────────────────────────────────────

function businessCreate(db, actor, args, deps) {
  const name = cleanString(args.name, 120);
  const type = cleanString(args.type, 60);
  const owner = cleanContact(args.owner_contact ?? args.owner);
  const escalation = cleanContact(args.escalation_contact ?? args.escalation);
  const hours = cleanHours(args.hours);
  if (!name) return fail("invalid_name");
  if (!type) return fail("invalid_type");
  if (!owner) return fail("invalid_owner_contact");
  if (!escalation) return fail("invalid_escalation_contact");
  if (!hours) return fail("invalid_hours");
  const maxBusinesses = deps.maxBusinessesPerOperator
    || envInt("OPS_BUSINESSES_MAX_PER_OPERATOR", 200);
  const ts = nowSec(deps);
  // Cap check and insert in one transaction so concurrent creates
  // cannot both pass under the per-operator business cap.
  const insert = () => {
    const owned = db.prepare("SELECT COUNT(*) AS n FROM ops_businesses WHERE operator_id = ?")
      .get(actor.operatorId).n;
    if (owned >= maxBusinesses) return fail("business_limit_reached", { limit: maxBusinesses });
  // Slug/id collisions retry with fresh randomness instead of failing
  // the create; only uniqueness conflicts are retried.
  for (let attempt = 0; attempt < 8; attempt++) {
    const business_id = randomId("biz_");
    const slug = capField(
      typeof deps.slugFor === "function" ? deps.slugFor(name, attempt) : slugify(name), 80);
    try {
      db.prepare(
        `INSERT INTO ops_businesses (business_id, operator_id, slug, name, type, owner_contact_json,
           hours_json, escalation_contact_json, config_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?)`,
      ).run(business_id, actor.operatorId, slug, name, type, JSON.stringify(owner),
        JSON.stringify(hours), JSON.stringify(escalation), ts, ts);
      return { ok: true, business_id: capField(business_id, 64), slug, name, type, payment_status: "unpaid" };
    } catch (err) {
      if (!/UNIQUE constraint failed/.test(String(err?.message || err)) || attempt === 7) throw err;
    }
  }
    return fail("business_create_failed");
  };
  return typeof db.transaction === "function" ? db.transaction(insert)() : insert();
}

// Slim list entries only: full records (contacts, hours, config with
// never-say phrases) blow the MCP host's 16k tool-result cap at any
// useful page size and get truncated into a useless preview. Detail
// stays available per business through status/configure. Worst-case
// entry (120-char name, 60-char type) is ~400 chars serialized, so a
// 25-row page stays under the cap with room to spare.
function slimBusiness(row) {
  return {
    business_id: capField(row.business_id, 64),
    slug: capField(row.slug, 80),
    name: capField(row.name, 120),
    type: capField(row.type, 60),
    payment_status: capField(row.payment_status, 32),
    created_at: safeTimestamp(row.created_at),
    updated_at: safeTimestamp(row.updated_at),
  };
}

function businessList(db, actor, args = {}) {
  const limitRaw = Number(args.limit);
  const offsetRaw = Number(args.offset);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 25) : 20;
  const offset = Number.isFinite(offsetRaw) && offsetRaw > 0 ? Math.floor(offsetRaw) : 0;
  const total = db.prepare("SELECT COUNT(*) AS n FROM ops_businesses WHERE operator_id = ?")
    .get(actor.operatorId).n;
  const rows = db.prepare(
    "SELECT * FROM ops_businesses WHERE operator_id = ? ORDER BY created_at, rowid LIMIT ? OFFSET ?",
  ).all(actor.operatorId, limit, offset);
  const businesses = rows.map(slimBusiness);
  const result = { ok: true, businesses, total, limit, offset, next_offset: null };
  // Adaptive shrink: quote/backslash-heavy or otherwise escape-heavy
  // fields can still overflow at 25 rows. Drop rows from the tail and
  // point next_offset at the first unreturned row — pagination stays
  // exact, nothing is skipped or repeated.
  while (businesses.length > 1 && serializedChars(result) > OPS_RESULT_CHAR_BUDGET) {
    businesses.pop();
    result.truncated = true;
  }
  result.next_offset = offset + businesses.length < total ? offset + businesses.length : null;
  return result;
}

function agentConfigure(db, actor, args, deps) {
  const row = ownBusiness(db, actor, args.business_id);
  if (!row) return fail("business_not_found");
  // Merge semantics: unspecified fields keep their stored values;
  // an explicit null clears an optional field. Mode may be omitted
  // once set (defaults to shared for a never-configured business).
  const config = sanitizeConfig(parseJsonObject(row.config_json));
  if (args.mode !== undefined && args.mode !== null) {
    if (args.mode !== "shared" && args.mode !== "branded") return fail("invalid_mode");
    config.mode = args.mode;
  }
  if (!config.mode) config.mode = "shared";
  if (args.branded_name !== undefined) {
    if (args.branded_name === null) delete config.branded_name;
    else {
      const brandedName = cleanString(args.branded_name, 80);
      if (!brandedName) return fail("invalid_branded_name");
      config.branded_name = brandedName;
    }
  }
  if (config.mode === "branded" && !config.branded_name) return fail("branded_name_required");
  if (args.greeting !== undefined) {
    if (args.greeting === null) delete config.greeting;
    else {
      const greeting = cleanString(args.greeting, 300);
      if (!greeting) return fail("invalid_greeting");
      config.greeting = greeting;
    }
  }
  if (args.avatar_url !== undefined) {
    if (args.avatar_url === null) delete config.avatar_url;
    else {
      // No credentials, no private/local hosts, port 443 only.
      const shape = checkPublicHttpsUrlShape(args.avatar_url);
      if (!shape.ok) return fail("invalid_avatar_url");
      config.avatar_url = shape.url.toString();
    }
  }
  if (args.tone !== undefined) {
    if (args.tone === null) delete config.tone;
    else {
      const tone = cleanString(args.tone, 40);
      if (!tone) return fail("invalid_tone");
      config.tone = tone;
    }
  }
  if (args.never_say !== undefined) {
    if (args.never_say === null) delete config.never_say;
    else {
      if (!Array.isArray(args.never_say) || args.never_say.length > 20) return fail("invalid_never_say");
      const phrases = [];
      const seen = new Set();
      for (const phrase of args.never_say) {
        const clean = cleanString(phrase, 200);
        if (!clean) return fail("invalid_never_say");
        const key = clean.toLowerCase();
        if (!seen.has(key)) { seen.add(key); phrases.push(clean); }
      }
      config.never_say = phrases;
    }
  }
  db.prepare("UPDATE ops_businesses SET config_json = ?, updated_at = ? WHERE business_id = ?")
    .run(JSON.stringify(config), nowSec(deps), row.business_id);
  return { ok: true, business_id: capField(row.business_id, 64), config };
}

function looksBinaryText(text) {
  if (text.includes("\u0000")) return true;
  let controls = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if ((code < 32 && ch !== "\n" && ch !== "\r" && ch !== "\t") || code === 127) controls++;
  }
  return text.length > 0 && controls / text.length > 0.02;
}

async function knowledgeAdd(db, actor, args, deps) {
  const row = ownBusiness(db, actor, args.business_id);
  if (!row) return fail("business_not_found");
  const sources = ["text", "url", "file"].filter((k) => args[k] !== undefined);
  if (sources.length !== 1) return fail("exactly_one_of_text_url_file_required");
  const maxItem = envInt("OPS_KNOWLEDGE_MAX_ITEM_CHARS", 20000);
  const maxTotal = envInt("OPS_KNOWLEDGE_MAX_TOTAL_CHARS", 200000);
  const maxItems = envInt("OPS_KNOWLEDGE_MAX_ITEMS", 100);
  const statsOf = () => db.prepare(
    "SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(content)), 0) AS total FROM ops_knowledge WHERE business_id = ?",
  ).get(row.business_id);
  // Cheap pre-check before any fetch; the binding check is the
  // transactional re-check after the content is in hand.
  if (statsOf().n >= maxItems) return fail("knowledge_item_limit_reached");

  let kind;
  let content;
  let sourceUrl = null;
  if (args.text !== undefined) {
    kind = "text";
    content = typeof args.text === "string" ? args.text.trim() : "";
    if (!content) return fail("knowledge_empty");
    if (looksBinaryText(content)) return fail("knowledge_binary_not_allowed");
  } else if (args.file !== undefined) {
    kind = "file";
    const file = args.file;
    if (!file || typeof file !== "object") return fail("invalid_file");
    const declaredType = file.content_type || file.mime_type || file.type;
    if (declaredType && !/^(text\/|application\/json)/.test(String(declaredType))) {
      return fail("knowledge_binary_not_allowed");
    }
    if (typeof file.content === "string") {
      content = file.content.trim();
    } else if (typeof file.content_base64 === "string") {
      const b64 = file.content_base64.replace(/\s+/g, "");
      if (b64.length > maxItem * 6 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return fail("invalid_file");
      const bytes = Buffer.from(b64, "base64");
      if (bytes.includes(0)) return fail("knowledge_binary_not_allowed");
      try {
        content = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
      } catch { return fail("knowledge_binary_not_allowed"); }
    } else return fail("invalid_file");
    if (!content) return fail("knowledge_empty");
    if (looksBinaryText(content)) return fail("knowledge_binary_not_allowed");
  } else {
    kind = "url";
    const fetched = await fetchKnowledgeUrl(args.url, deps, maxItem * 4);
    if (!fetched.ok) return fetched;
    content = fetched.content;
    sourceUrl = fetched.source_url;
    if (looksBinaryText(content)) return fail("knowledge_binary_not_allowed");
  }
  if (content.length > maxItem) return fail("knowledge_too_large");

  // Atomic caps: re-read totals and insert in one transaction, so two
  // concurrent adds (e.g. both returning from slow URL fetches) cannot
  // both pass a cap that only one of them fits under.
  const insert = () => {
    const stats = statsOf();
    if (stats.n >= maxItems) return fail("knowledge_item_limit_reached");
    if (stats.total + content.length > maxTotal) return fail("knowledge_total_limit_reached");
    const id = randomId("kn_");
    db.prepare(
      "INSERT INTO ops_knowledge (id, business_id, operator_id, kind, source_url, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(id, row.business_id, actor.operatorId, kind, sourceUrl, content, nowSec(deps));
    return { ok: true, business_id: capField(row.business_id, 64), knowledge_id: id, kind, chars: content.length, source_url: capField(sourceUrl, 2048) };
  };
  return typeof db.transaction === "function" ? db.transaction(insert)() : insert();
}

const STOPWORDS = new Set("the a an and or of to in is are do does you your we our i me my it this that for on at with can what when where how much many".split(" "));
function tokens(text) {
  return String(text || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
}

/**
 * Remove never-say phrases case-insensitively, tolerating punctuation
 * or extra whitespace between the phrase's words ("SECRET   RECIPE",
 * "secret-recipe"). Applied to every answer path, gateway included.
 */
function applyNeverSay(text, phrases) {
  let out = String(text || "");
  for (const phrase of phrases || []) {
    // Match the phrase's alphanumeric characters with any run of
    // non-alphanumerics between them: "secret recipe", "SECRET   RECIPE",
    // "secret-recipe", and the spaced/dotted evasions "S E C R E T
    // R E C I P E" / "s.e.c.r.e.t" all collapse to the same pattern.
    // Intervening letters still block a match, so ordinary prose that
    // merely contains the letters in order is untouched.
    const chars = String(phrase).split(/[^A-Za-z0-9]+/).filter(Boolean).join("").split("");
    if (!chars.length) continue;
    const pattern = chars
      .map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("[^A-Za-z0-9]*");
    out = out.replace(new RegExp(`(?<![A-Za-z0-9])${pattern}(?![A-Za-z0-9])`, "gi"), "[removed]");
  }
  return out;
}

const NEGATION_RE = /\b(not|no|never|without|cannot|can't|cant|won't|wont|don't|dont|doesn't|doesnt|isn't|isnt|aren't|arent|no longer)\b/i;

// Escalation retention for one business: rows older than the
// retention window go, and history beyond the newest cap goes, so
// the table stays bounded even if questions keep arriving.
function pruneEscalations(db, businessId, deps = {}) {
  const days = deps.escalationRetentionDays || envInt("OPS_ESCALATION_RETENTION_DAYS", 90);
  const maxRows = deps.escalationMaxRows || envInt("OPS_ESCALATION_MAX_ROWS", 500);
  try {
    db.prepare("DELETE FROM ops_escalations WHERE business_id = ? AND created_at < ?")
      .run(businessId, nowSec(deps) - days * 86400);
    db.prepare(
      `DELETE FROM ops_escalations WHERE business_id = ?
         AND rowid NOT IN (SELECT rowid FROM ops_escalations
                            WHERE business_id = ? ORDER BY rowid DESC LIMIT ?)`,
    ).run(businessId, businessId, maxRows);
  } catch { /* retention must not mask the answer */ }
}

// Hosted-answerer spend bound: per-business and global daily caps,
// reserved in the database before the call so concurrent customer
// messages cannot race past them. Over cap -> extractive/escalation.
function reserveGatewayCall(db, businessId, deps) {
  const capOf = (dep, name, fallback) => {
    if (dep !== undefined) return dep;
    const raw = process.env[name];
    if (raw !== undefined && raw !== "" && Number.isFinite(Number(raw))) return Math.max(0, Math.floor(Number(raw)));
    return fallback;
  };
  const perBusiness = capOf(deps.gatewayPerBusinessPerDay, "OPS_AGENT_GATEWAY_PER_BUSINESS_PER_DAY", 200);
  const globalCap = capOf(deps.gatewayGlobalPerDay, "OPS_AGENT_GATEWAY_GLOBAL_PER_DAY", 2000);
  if (perBusiness <= 0 || globalCap <= 0) return false;
  const day = new Date(deps.now ? deps.now() : Date.now()).toISOString().slice(0, 10);
  try {
    const reserve = () => {
      const mine = db.prepare(
        "SELECT calls FROM ops_gateway_usage WHERE day = ? AND business_id = ?",
      ).get(day, businessId)?.calls || 0;
      const total = db.prepare(
        "SELECT COALESCE(SUM(calls), 0) AS n FROM ops_gateway_usage WHERE day = ?",
      ).get(day).n;
      // One answer can spend two provider calls (primary + fallback).
      if (mine + 2 > perBusiness || total + 2 > globalCap) return false;
      db.prepare(
        `INSERT INTO ops_gateway_usage (day, business_id, calls) VALUES (?, ?, 2)
         ON CONFLICT(day, business_id) DO UPDATE SET calls = calls + 2`,
      ).run(day, businessId);
      return true;
    };
    return typeof db.transaction === "function" ? db.transaction(reserve)() : reserve();
  } catch { return false; }
}

const GATEWAY_ACTION_CLAIM_RE = /\b(refunded (?:you|your|the full|full)|been refunded|refund (?:processed|issued|sent|approved)|your refund (?:is|has)|issued a refund|(?:appointment|table|booking|reservation) booked|booked (?:you|your|for you)|booked for you|booking (?:is )?confirmed(?! by email after)|(?:appointment|table|reservation) reserved(?! for staff)|reserved for (?:you|tonight)|reservation (?:is )?confirmed|appointment (?:is )?confirmed|message sent|owner has been (?:informed|notified)|(?:appointment|booking|reservation|order|table) (?:is |was |has been )?(?:cancelled|canceled)|(?:i|we) (?:cancelled|canceled)|cancelled your|(?:i|we)(?:'ve| have)? (?:notified|messaged|emailed|called) you|you(?:'ve| have) been (?:notified|emailed|messaged)|(?:was|were|has been|have been) charged|charged (?:your|you|\$)|billed (?:you|your)|been billed|paid out|sent (?:you|your|it)|tracking (?:number )?sent|will notify|table for .* is yours|your order (?:is |has been )?(?:placed|confirmed)|confirmed for|payment (?:has (?:\w+ly |now |just |already |soon |shortly )?been (?:\w+ly |now |just )?|was (?:\w+ly |now |just |already |soon |shortly )?|is now )?(?:received|processed|confirmed|completed|taken|accepted|cleared|done)|(?:we(?:'ve| have)|i(?:'ve| have)) (?:received|taken|processed) your payment|got your payment|deposit (?:has been |was )?received|paid in full|all paid|paid up|balance (?:is )?settled|(?:money|funds) received|taken \$?[\d.,]* ?from your card|your payment (?:has (?:\w+ly |now |just |already |soon |shortly )?been (?:\w+ly |now |just )?(?:\w+ly |now |just )?|was (?:\w+ly |now |just |already |soon |shortly )?)?(?:received|processed|confirmed|completed|accepted|cleared)|(?:payment|transaction) (?:went|has gone|gone) through|transaction approved|charge went through|(?:your )?(?:order|package|parcel|item) (?:has (?:\w+ly |now |just |already |soon |shortly )?|have |was |been )?(?:shipped|delivered|dispatched)|(?:has|have|was|been) (?:\w+ly |now |just |already |soon |shortly )?(?:shipped|dispatched)|has (?:\w+ly |now |just |already |soon |shortly )?been (?:\w+ly |now |just )?delivered|delivered to you|(?:we|i) (?:shipped|dispatched|confirmed|booked|scheduled|reserved) (?:your|it|you)|shipped (?:out|to you)|^shipped(?! within)\b|(?:your )?(?:order|package|parcel|delivery) (?:is )?out for delivery|is out for delivery|out for delivery (?:today|now)|(?:your )?(?:order|package|parcel|delivery) (?:is )?on (?:its|the) way|it is on the way (?:to you|now)|driver is on the way (?:with|to you)|(?:your )?(?:parcel|order|package) is in transit|arriving (?:today|this (?:afternoon|morning|evening)|(?:on )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow) by|by \d)|(?:your )?(?:order|package|parcel) (?:arrives(?! within)|will arrive(?! within)|will be delivered(?! within))|expect your (?:order|package|parcel|delivery)(?! within)|expect a (?:call|text)|(?:i(?:'ve| have)|we(?:'ve| have)) (?:scheduled|booked|reserved|shipped|delivered|dispatched|confirmed)|(?:appointment|booking|visit) (?:is |was (?:\w+ly |now |just |already |soon |shortly )?|has been )?scheduled(?! through)|scheduled (?:your|you)|(?:you(?:'re| are)|your appointment is) scheduled|(?:appointment|reservation|booking) is set(?: for)?|you(?:'re| are) (?:set for|down for|penciled in|good to go for)|booking made|made your (?:appointment|reservation|booking)|got you down for|put your name down|put you in for|in the diary for|visit is arranged|(?:appointment|booking|reservation) (?:has been |was )?(?:moved|rescheduled)|moved you to|all (?:done|set)(?=.*see you)|(?:we|i|someone|the team|they|an owner|the owner) (?:will|'ll) (?:\w+ly |now |just |already |soon |shortly )?(?:call|contact|phone|text|message|email|ring) you|will reach out to you|(?:i|we)(?:'ll| will) reach out|be reaching out|going to (?:call|contact) you|get back to you|hear back from us|expect to hear from us|will hear from us (?:shortly|soon)|(?:we|an owner|the owner)(?: will| have)? follow up|follow up with you|you(?:'ll| will) get a (?:call|text)|(?:we|someone|they)(?:'ll| will) be in touch|be in touch (?:shortly|soon)|sent you a confirmation|confirmation (?:email )?sent|forwarded (?:this|it|your message)|(?:i|we)(?: have)? forwarded to|forwarded to the (?:owner|team) just now|passed (?:your message|that along)|told the (?:owner|team)|let the (?:owner|team) know|message has been passed on|passed on to the owner|raised (?:this|it) with the owner|your table (?:is |has been )?held(?! for (?:fifteen|\d+|is) minutes)|table held for (?:you|tonight)|held for (?:you|tonight)|saved you a table|holding a table for you|kept a table for you|table (?:has been )?set aside for you|saved your spot|added (?:you|your name) to (?:the )?(?:waitlist|list)|you(?:'re| are) (?:next )?on the (?:waitlist|list)|your name is on the (?:waitlist|list)|you are (?:now )?waitlisted for|you have been waitlisted|you are (?:booked|reserved|confirmed|all set)|got your (?:money|deposit)|card (?:went through|was accepted)|returned your payment|processed your refund|received payment|invoice is paid|balance (?:is )?cleared|deposit is in|(?:order|package|parcel) left|posted your (?:parcel|package|order)|with the courier|delivery is scheduled for|ready for pickup|packed your order|order is complete|you are in for|appointment set for|have you for|on the books for|added your appointment|confirmed:|reservation made|your slot is|give you a (?:call|ring)|expect our call|update you|send you an update|be calling you|chase this up|let you know|passed this to|sent this to the (?:owner|team)|flagged this with|shared this with|passed on\b|table is yours|table waiting for you|^added to the (?:waitlist|list)|we added to the (?:waitlist|list)|spot saved for you|held your table|cancelled (?:that|it) for you|removed your booking|order is shipped(?! within)|payment is received|refund (?:has been |was )?issued to (?:you|your)|issued to your card|refunded the|money has been returned|returned to your(?![^.]*within)|put the money back|payment is gone through|that is paid now|received your deposit|received the deposit(?=,? thank)|balance is now zero|(?:table|appointment|booking|reservation) is (?:booked|all set)|all booked for you|all booked for (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight) at \d|got you in for|saved you a spot|spot is saved for|put you on the waitlist|added you to (?:the |tonight is )?list|have a table for you|in the book for|cancelled for you|moved your (?:appointment|booking|reservation)|^delivered(?! within)\b|(?:it|parcel|order|package) has been delivered|(?:your order|your food|food) is ready(?! in)|ready for collection(?! within| from)|^in transit|in transit now|(?:delivery|it) will arrive(?! within)|arrives (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today)|due to arrive(?! within)|(?:someone|we|they) will get in touch|get in touch (?:shortly|soon|with you)|expect a message|be contacting you|will be in contact|be in contact (?:soon|shortly)|(?:emailed|messaged|notified|informed) the (?:owner|team)|(?:i|we)(?: have)? let them know|sent to the (?:owner|team) just now|(?:i|we) sent (?:this|it) to the (?:owner|team)|sent a confirmation|receipt sent|emailed your receipt|sort this out for you|we will sort this out|leave it with us|we will handle it|order (?:received|confirmed|placed)|(?:received|got) your order|your order is in|(?:rescheduled|moved|changed|switched) (?:you |your appointment )?to (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight|\d)|cancellation (?:is )?(?:done|confirmed)|you are cancelled|booked in for|pencill?ed you in|confirm your (?:table|appointment|booking|reservation)|confirming your|secured your table|you are first on the (?:waitlist|waiting list)|waitlisted you|name is down|all sorted for (?:you|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight) at|all sorted for you|credited your (?:card|account)|reversed the charge|refund is on (?:the|its) way(?![^.]*within)|taken payment|your bill is settled|funds have cleared|nothing left to pay|card payment approved|(?:parcel|order|package|delivery) is en route|(?:order|food) ready to collect|ready to collect now|delivery complete|(?:has been )?left at your door (?:today|now)|^left at your door|tracking (?:details|information) (?:are|is) (?:in|on)|(?:tracking|confirmation)[^.]*in your inbox|it arrived (?:today|at your|this morning(?=[.!]|$))|will (?:respond|reply) (?:shortly|soon)|you will hear back|hear back from us|(?:alerted|logged|texted|called|emailed) (?:the (?:owner|team|manager)|(?:this|it) with the (?:owner|team|manager))|ticket created|(?:i|we)(?: have)? passed to the (?:team|owner)|passed to the (?:team|owner) just now|take care of it (?:for you|today)|made a reservation for you|arranged your appointment|appointment is arranged|holding your table|(?:added you to|on) the waiting list|saved a table for you|table is set aside|put you down for|table for tonight is reserved|reservation for you|got a spot for you|added your name to the waiting list|number \w+ on the waiting list|pushed your appointment|appointment is now on|shifted your booking|taken you off the list|reservation has been removed|booking deleted|cleared your appointment|processed the payment|money is back|put \$?[\d.,]* ?back on your card|account has been credited|charge (?:has been )?reversed|received the full amount|invoice settled|payment (?:complete|successful)|transaction complete|order is paid|card was debited|issued your refund|deposit paid|balance has been paid|food is on its way|driver has arrived|order has arrived|order is being prepared|accepted your order|order accepted|table is ready|started preparing your order|awaiting collection|driver is nearby|food has left|order will be with you|with the driver now|manager will contact you|pass this on to|passed it to the|owner notified|team notified|raised a ticket|ticket opened|expect a reply|reply by email|confirmation email is on|sent a text to your|text sent to your|email sent to you|confirmation is there|notified the manager|manager has been informed|owner knows about|spoken to the owner)\b/i;
const CONFUSABLES = { "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "х": "x", "у": "y", "і": "i", "ѕ": "s", "\u0432": "b", "\u043A": "k", "α": "a", "ε": "e", "ο": "o", "ρ": "p", "τ": "t", "ν": "v", "κ": "k", "μ": "m", "η": "n", "ι": "i", "χ": "x", "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i" , "ᴀ": "a", "ᴬ": "a", "ɑ": "a", "ɐ": "a", "ɒ": "a", "ʙ": "b", "ᴮ": "b", "β": "b", "ᴄ": "c", "ϲ": "c", "Ϲ": "c", "ɔ": "c", "ᴅ": "d", "ᴰ": "d", "ԁ": "d", "δ": "d", "ᴇ": "e", "ᴱ": "e", "ե": "e", "э": "e", "є": "e", "ə": "e", "ɛ": "e", "ɘ": "e", "ɚ": "e", "ꜰ": "f", "ֆ": "f", "ƒ": "f", "ɢ": "g", "ᴳ": "g", "ց": "g", "ɡ": "g", "ɠ": "g", "ʜ": "h", "ᴴ": "h", "հ": "h", "һ": "h", "н": "h", "ɦ": "h", "ɪ": "i", "ᴵ": "i", "ի": "i", "і": "i", "ї": "i", "ɩ": "i", "ɨ": "i", "ᴊ": "j", "ᴶ": "j", "ј": "j", "ջ": "j", "ʝ": "j", "ᴋ": "k", "ᴷ": "k", "կ": "k", "к": "k", "ʟ": "l", "ᴸ": "l", "լ": "l", "ɭ": "l", "ᴍ": "m", "ᴹ": "m", "մ": "m", "м": "m", "ɱ": "m", "ɴ": "n", "ᴺ": "n", "ն": "n", "ո": "n", "п": "n", "ɲ": "n", "ɳ": "n", "ᴏ": "o", "ᴼ": "o", "օ": "o", "ɵ": "o", "ɷ": "o", "ᴘ": "p", "ᴾ": "p", "պ": "p", "թ": "p", "փ": "p", "ǫ": "q", "գ": "q", "ք": "q", "ʠ": "q", "ʀ": "r", "ᴿ": "r", "ր": "r", "ռ": "r", "я": "r", "ɹ": "r", "ɻ": "r", "ꜱ": "s", "ſ": "s", "ʂ": "s", "ᴛ": "t", "ᵀ": "t", "տ": "t", "т": "t", "ʈ": "t", "ᴜ": "u", "ᵁ": "u", "ս": "u", "υ": "u", "ʉ": "u", "ʊ": "u", "ᴠ": "v", "ⱽ": "v", "վ": "v", "ʋ": "v", "ᴡ": "w", "ᵂ": "w", "ւ": "w", "ш": "w", "ʍ": "w", "ʏ": "y", "ᵞ": "y", "յ": "y", "γ": "y", "ɣ": "y", "ʎ": "y", "ᴢ": "z", "ʐ": "z", "ʑ": "z", "ʒ": "z", "ա": "a", "բ": "b", "դ": "d", "է": "e", "խ": "x", "ծ": "c", "ձ": "j", "ղ": "n", "ճ": "j", "շ": "s", "չ": "c", "զ": "z", "ը": "a", "ԝ": "w", "ԛ": "q", "ь": "b", "г": "r", "д": "d", "з": "e", "л": "n", "ф": "o", "ч": "y", "π": "n", "σ": "o", "φ": "o", "ω": "w", "ϳ": "j" };
// Confusable table covers Cyrillic, Greek, Armenian and small-cap /
// modifier-capital lookalikes, so a claim spelled with them folds
// back to the Latin word it imitates.
function confusableText(text, overrides) {
  // Invisible/format codepoints (zero-width, word joiner, bidi
  // controls, soft hyphen, variation selectors, tag characters,
  // hangul fillers, combining grapheme joiner) are stripped and
  // exotic spaces folded, so "book\u2060ed" reads as "booked"
  // while ordinary prose carrying them stays readable.
  return String(text || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[ðÐ]/g, "d").replace(/[þÞ]/g, "th").replace(/[ħĦ]/g, "h")
    .replace(/[łŁ]/g, "l").replace(/[øØ]/g, "o").replace(/[æÆ]/g, "ae")
    .replace(/[œŒ]/g, "oe").replace(/ß/g, "ss").replace(/[đĐ]/g, "d")
    .replace(/[ŋŊ]/g, "n").replace(/[ıİ]/g, "i").replace(/[ŧŦ]/g, "t").replace(/[ĸ]/g, "k")
    .replace(/\p{Cf}/gu, "")
    .replace(/[\u034f\u115f\u1160\u17b4\u17b5\u3164\ufe00-\ufe0f\uffa0]/g, "")
    .replace(/[\p{Zs}\u2800]/gu, " ")
    .toLowerCase().split("").map((c) => (overrides && overrides[c]) || CONFUSABLES[c] || c).join("");
}
function confusableNormalized(text, overrides) {
  return confusableText(text, overrides).replace(/[^a-z0-9]/g, "");
}
const GATEWAY_ACTION_STRIPPED_RE = /(refundedyou|refundedyour|beenrefunded|refund(processed|issued|sent|approved)|yourrefund(is|has)|(appointment|table|booking|reservation)booked|booked(you|your|foryou)|bookingconfirmed(?!byemailafter)|(appointment|table|reservation)reserved(?!forstaff)|reservedfor(you|tonight)|reservationconfirmed|appointmentconfirmed|messagesent|ownerhasbeen(informed|notified)|(appointment|booking|reservation|order|table)(is|was|hasbeen)?(cancelled|canceled)|(i|we)(cancelled|canceled)|cancelledyour|(notified|messaged|emailed|called)you|been(notified|emailed|messaged)|(was|were|hasbeen|havebeen)charged|charged(your|you)|billed(you|your)|beenbilled|sent(you|your|it)|tracking(number)?sent|escalat|yourorder(is|hasbeen)?(placed|confirmed)|payment(has[a-z]*been|was[a-z]*|isnow)?(received|processed|confirmed|completed|taken|accepted|cleared|done)|(received|taken|processed)yourpayment|gotyourpayment|deposit(hasbeen|was)?received|paidinfull|allpaid|paidup|balance(is)?settled|(money|funds)received|fromyourcard|(payment|transaction)(went|hasgone|gone)through|transactionapproved|chargewentthrough|(order|package|parcel|item)(has[a-z]*|have|was|been)?(shipped|delivered|dispatched)|(has|have|was|been)[a-z]*(shipped|dispatched)|has[a-z]*(it|parcel|order|package)hasbeendelivered|deliveredtoyou|(we|i)(shipped|dispatched|confirmed|booked|scheduled|reserved)(your|it|you)|shipped(out|toyou)|(order|package|parcel|delivery)(is)?outfordelivery|isoutfordelivery|outfordelivery(today|now)|(order|package|parcel|delivery)(is)?on(its|the)way|itisontheway(toyou|now)|driverisontheway(with|toyou)|(parcel|order|package)isintransit|arriving(today|this(afternoon|morning|evening)|(on)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow)by|by\d)|(order|package|parcel)(arrives(?!within)|willarrive(?!within)|willbedelivered(?!within))|expectyour(order|package|parcel|delivery)(?!within)|expecta(call|text)|(ive|ihave|weve|wehave)(scheduled|booked|reserved|shipped|delivered|dispatched|confirmed)|(appointment|booking|visit)(is|was[a-z]*|hasbeen)?scheduled(?!through)|scheduled(your|you)|youre?scheduled|youarescheduled|(appointment|reservation|booking)isset|youre?(setfor|downfor|penciledin|goodtogofor)|youare(setfor|downfor|penciledin|goodtogofor)|bookingmade|madeyour(appointment|reservation|booking)|gotyoudownfor|putyournamedown|putyouinfor|inthediaryfor|visitisarranged|(appointment|booking|reservation)(hasbeen|was)?(moved|rescheduled)|movedyouto|(has|was|been)rescheduled|rescheduledseeyou|all(done|set)(?=.*seeyou)|(we|i|someone|theteam|they|anowner|theowner)(will|ll)[a-z]*(call|contact|phone|text|message|email|ring)you|willreachouttoyou|(i|we)(ll|will)reachout|bereachingout|goingto(call|contact)you|getbacktoyou|hearbackfromus|expecttohearfromus|willhearfromus(shortly|soon)|(we|anowner|theowner)(will|have)?followup|followupwithyou|you(ll|will)geta(call|text)|(we|someone|they)(ll|will)beintouch|beintouch(shortly|soon)|sentyouaconfirmation|confirmation(email)?sent|forwarded(this|it|yourmessage)|(i|we)forwardedto|forwardedtothe(owner|team)justnow|passed(yourmessage|thatalong)|toldthe(owner|team)|letthe(owner|team)know|messagehasbeenpassedon|passedontotheowner|raised(this|it)withtheowner|yourtable(is|hasbeen)?held(?!for(fifteen|is)minutes)|tableheldfor(you|tonight)|heldfor(you|tonight)|savedyouatable|holdingatableforyou|keptatableforyou|table(hasbeen)?setasideforyou|savedyourspot|added(you|yourname)tothe?(waitlist|list)|youre(next)?onthe(waitlist|list)|youare(next)?onthe(waitlist|list)|yournameisonthe(waitlist|list)|you are (?:now )?waitlisted for|you have been waitlisted|youre(booked|reserved|confirmed|allset)|youare(booked|reserved|confirmed|allset)|gotyour(money|deposit)|card(wentthrough|wasaccepted)|returnedyourpayment|processedyourrefund|receivedpayment|invoiceispaid|balance(is)?cleared|depositisin|(order|package|parcel)left|postedyour(parcel|package|order)|withthecourier|deliveryisscheduledfor|readyforpickup|packedyourorder|orderiscomplete|youareinfor|appointmentsetfor|haveyoufor|onthebooksfor|addedyourappointment|reservationmade|yourslotis|giveyoua(call|ring)|expectourcall|updateyou(?!r)|sentyouanupdate|becallingyou|chasethisup|letyouknow|passedthisto|sentthistothe(owner|team)|flaggedthiswith|sharedthiswith|passedon|tableisyours|tablewaitingforyou|^addedtothe(waitlist|list)|weaddedtothe(waitlist|list)|spotsavedforyou|heldyourtable|cancelled(that|it)foryou|removedyourbooking|orderisshipped(?!within)|paymentisreceived|refund(hasbeen|was)?issuedto(you|your)|issuedtoyourcard|refundedthe|moneyhasbeenreturned|returnedtoyour(?!.*within)|putthemoneyback|paymentisgonethrough|thatispaidnow|receivedyourdeposit|receivedthedepositthank|balanceisnowzero|(table|appointment|booking|reservation)is(booked|allset)|allbookedforyou|allbookedfor(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight)at\d|gotyouinfor|savedyouaspot|spotissavedfor|putyouonthewaitlist|addedyouto(the|tonightis)?list|haveatableforyou|inthebookfor|cancelledforyou|movedyour(appointment|booking|reservation)|(it|parcel|order|package)hasbeendelivered|(yourorder|yourfood|food)isready(?!in)|readyforcollection(?!within|from)|intransitnow|(delivery|it)willarrive(?!within)|arrives(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today)|duetoarrive(?!within)|willgetintouch|getintouch(shortly|soon|withyou)|expectamessage|becontactingyou|willbeincontact|beincontact(soon|shortly)|(emailed|messaged|notified|informed)the(owner|team)|(i|we|ive|weve)letthemknow|senttothe(owner|team)justnow|(i|we)sent(this|it)tothe(owner|team)|sentaconfirmation|receiptsent|emailedyourreceipt|sortthisoutforyou|wewillsortthisout|leaveitwithus|wewillhandleit|order(received|confirmed|placed)|(received|got)yourorder|yourorderisin|(rescheduled|moved|changed|switched)(you|yourappointment)?to(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight|\d)|cancellation(is)?(done|confirmed)|youarecancelled|bookedinfor|pencill?edyouin|confirmyour(table|appointment|booking|reservation)|confirmingyour|securedyourtable|youarefirstonthe(waitlist|waitinglist)|waitlistedyou|nameisdown|allsortedforyou|creditedyour(card|account)|reversedthecharge|refundison(the|its)way(?!.*within)|takenpayment|yourbillissettled|fundshavecleared|nothinglefttopay|cardpaymentapproved|(parcel|order|package|delivery)isenroute|(order|food)readytocollect|readytocollectnow|deliverycomplete|leftatyourdoor(today|now)|tracking(details|information)(are|is)(in|on)|(tracking|confirmation)inyourinbox|itarrived(today|atyour)|will(respond|reply)(shortly|soon)|youwillhearback|hearbackfromus|(alerted|logged|texted|called|emailed)(the(owner|team|manager)|(this|it)withthe(owner|team|manager))|ticketcreated|(i|we)passedtothe(team|owner)|passedtothe(team|owner)justnow|takecareofit(foryou|today)|madea?reservationforyou|arrangedyourappointment|appointmentisarranged|holdingyourtable|(addedyouto|on)thewaitinglist|savedatableforyou|tableissetaside|putyoudownfor|tablefortonightisreserved|reservationforyou|gotaspotforyou|addedyournametothewaitinglist|pushedyourappointment|appointmentisnowon|shiftedyourbooking|takenyouoffthelist|reservationhasbeenremoved|bookingdeleted|clearedyourappointment|processedthepayment|moneyisback|backonyourcard|accounthasbeencredited|charge(hasbeen)?reversed|receivedthefullamount|invoicesettled|payment(complete|successful)|transactioncomplete|orderispaid|cardwasdebited|issuedyourrefund|depositpaid|balancehasbeenpaid|foodisonitsway|driverhasarrived|orderhasarrived|orderisbeingprepared|acceptedyourorder|orderaccepted|tableisready|startedpreparingyourorder|awaitingcollection|driverisnearby|foodhasleft|orderwillbewithyou|withthedrivernow|managerwillcontactyou|passthisonto|passeditto|ownernotified|teamnotified|raisedaticket|ticketopened|expectareply|replybyemail|confirmationemailison|sentatexttoyour|textsenttoyour|emailsenttoyou|confirmationisthere|notifiedthemanager|managerhasbeeninformed|ownerknowsabout|spokentotheowner)/;
// One action-verb lemma table drives every frame below (past,
// present, third person, gerund, future, terse, negation, modal,
// conditional), one noun table drives every subject frame, and
// one state-synonym table drives every state frame. Adding a
// verb/noun/state here covers all tenses and frames at once;
// frames must not carry their own verb lists.
// Lemma row: base|past|gerund|third; "/" separates spelling
// variants; a trailing "*" on the base marks business-hours
// verbs whose bare fragment is legit ("Opened today.").
const ACTION_VERB_LEMMAS = (
  "book|booked|booking|books reserve|reserved|reserving|reserves " +
  "schedule|scheduled|scheduling|schedules reschedule|rescheduled|rescheduling|reschedules " +
  "cancel|cancelled/canceled|cancelling/canceling|cancels refund|refunded|refunding|refunds " +
  "charge|charged|charging|charges bill|billed|billing|bills " +
  "ship|shipped|shipping|ships deliver|delivered|delivering|delivers " +
  "dispatch|dispatched|dispatching|dispatches notify|notified|notifying|notifies " +
  "email|emailed|emailing|emails message|messaged|messaging|messages " +
  "call|called|calling|calls phone|phoned|phoning|phones contact|contacted|contacting|contacts " +
  "answer|answered|answering|answers respond|responded|responding|responds reply|replied|replying|replies " +
  "forward|forwarded|forwarding|forwards arrange|arranged|arranging|arranges " +
  "save|saved|saving|saves hold|held|holding|holds secure|secured|securing|secures " +
  "keep|kept|keeping|keeps credit|credited|crediting|credits debit|debited|debiting|debits " +
  "reverse|reversed|reversing|reverses accept|accepted|accepting|accepts " +
  "prepare|prepared|preparing|prepares pack|packed|packing|packs " +
  "post|posted|posting|posts log|logged|logging|logs alert|alerted|alerting|alerts " +
  "text|texted|texting|texts inform|informed|informing|informs tell|told|telling|tells " +
  "remove|removed|removing|removes move|moved|moving|moves change|changed|changing|changes " +
  "switch|switched|switching|switches push|pushed|pushing|pushes shift|shifted|shifting|shifts " +
  "clear|cleared|clearing|clears delete|deleted|deleting|deletes " +
  "issue|issued|issuing|issues send|sent|sending|sends receive|received|receiving|receives " +
  "take|took/taken|taking|takes pay|paid|paying|pays settle|settled|settling|settles " +
  "approve|approved|approving|approves complete|completed|completing|completes " +
  "confirm|confirmed|confirming|confirms place|placed|placing|places " +
  "leave|left|leaving|leaves arrive|arrived|arriving|arrives sort|sorted|sorting|sorts " +
  "update|updated|updating|updates amend|amended|amending|amends " +
  "process|processed|processing|processes return|returned|returning|returns " +
  "apply|applied|applying|applies waive|waived|waiving|waives " +
  "open*|opened|opening|opens close*|closed|closing|closes reopen*|reopened|reopening|reopens " +
  "flag|flagged|flagging|flags pass|passed|passing|passes handle|handled|handling|handles " +
  "deal|dealt|dealing|deals waitlist|waitlisted|waitlisting|waitlists " +
  "allocate|allocated|allocating|allocates enroll|enrolled|enrolling|enrolls enrol|enrolled|enrolling|enrols " +
  "register|registered|registering|registers renew|renewed|renewing|renews " +
  "activate|activated|activating|activates upgrade|upgraded|upgrading|upgrades " +
  "downgrade|downgraded|downgrading|downgrades comp|comped|comping|comps " +
  "void|voided|voiding|voids reduce|reduced|reducing|reduces swap|swapped|swapping|swaps " +
  "extend|extended|extending|extends earmark|earmarked|earmarking|earmarks " +
  "pencil|pencilled/penciled|pencilling/penciling|pencils add|added|adding|adds " +
  "sign|signed|signing|signs action|actioned|actioning|actions enter|entered|entering|enters " +
  "submit|submitted|submitting|submits file|filed|filing|files assign|assigned|assigning|assigns " +
  "record|recorded|recording|records note|noted|noting|notes relay|relayed|relaying|relays " +
  "collect|collected|collecting|collects deduct|deducted|deducting|deducts " +
  "create|created|creating|creates guarantee|guaranteed|guaranteeing|guarantees " +
  "ring|rang/rung|ringing|rings seat|seated|seating|seats fix|fixed|fixing|fixes " +
  "bring|brought|bringing|brings make|made|making|makes get|got/gotten|getting|gets " +
  "give|gave/given|giving|gives put|put|putting|puts set|set|setting|sets " +
  "find|found|finding|finds see|saw/seen|seeing|sees go|went/gone|going|goes " +
  "lay|laid|laying|lays expect|expected|expecting|expects queue|queued|queueing|queues " +
  "enable|enabled|enabling|enables disable|disabled|disabling|disables " +
  "suspend|suspended|suspending|suspends restore|restored|restoring|restores " +
  "reinstate|reinstated|reinstating|reinstates validate|validated|validating|validates " +
  "verify|verified|verifying|verifies finalize|finalized|finalizing|finalizes " +
  "finalise|finalised|finalising|finalises transfer|transferred|transferring|transfers " +
  "cover|covered|covering|covers pause|paused|pausing|pauses resume*|resumed|resuming|resumes " +
  "start*|started|starting|starts stop*|stopped|stopping|stops launch|launched|launching|launches " +
  "refill|refilled|refilling|refills dispense|dispensed|dispensing|dispenses " +
  "vaccinate|vaccinated|vaccinating|vaccinates groom|groomed|grooming|grooms " +
  "admit|admitted|admitting|admits diagnose|diagnosed|diagnosing|diagnoses " +
  "fund|funded|funding|funds insure|insured|insuring|insures " +
  "grant|granted|granting|grants reset|reset|resetting|resets " +
  "unlock|unlocked|unlocking|unlocks freeze|froze/frozen|freezing|freezes " +
  "terminate|terminated|terminating|terminates block|blocked|blocking|blocks " +
  "repair|repaired|repairing|repairs clean|cleaned|cleaning|cleans " +
  "tow|towed|towing|tows inspect|inspected|inspecting|inspects " +
  "certify|certified|certifying|certifies hire|hired|hiring|hires " +
  "replace|replaced|replacing|replaces install|installed|installing|installs " +
  "write|wrote/written|writing|writes feed|fed|feeding|feeds drive|drove/driven|driving|drives " +
  "choose|chose/chosen|choosing|chooses build|built|building|builds hang|hung|hanging|hangs " +
  "sweep|swept|sweeping|sweeps buy|bought|buying|buys sell|sold|selling|sells " +
  "catch|caught|catching|catches meet|met|meeting|meets spend|spent|spending|spends " +
  "lose|lost|losing|loses withdraw|withdrew/withdrawn|withdrawing|withdraws " +
  "begin|began/begun|beginning|begins eat|ate/eaten|eating|eats hide|hid/hidden|hiding|hides " +
  "wake|woke/woken|waking|wakes throw|threw/thrown|throwing|throws draw|drew/drawn|drawing|draws " +
  "grow|grew/grown|growing|grows break|broke/broken|breaking|breaks steal|stole/stolen|stealing|steals " +
  "wear|wore/worn|wearing|wears tear|tore/torn|tearing|tears lead|led|leading|leads " +
  "lend|lent|lending|lends stick|stuck|sticking|sticks win|won|winning|wins " +
  "teach|taught|teaching|teaches shake|shook/shaken|shaking|shakes ride|rode/ridden|riding|rides " +
  "lock|locked|locking|locks scrap|scrapped|scrapping|scraps strike|struck|striking|strikes " +
  "wipe|wiped|wiping|wipes claw|clawed|clawing|claws land|landed|landing|lands come|came|coming|comes " +
  "free|freed|freeing|frees release|released|releasing|releases lift|lifted|lifting|lifts " +
  "generate|generated|generating|generates pick|picked|picking|picks grab|grabbed|grabbing|grabs " +
  "sit|sat|sitting|sits lie|lay|lying|lies rest|rested|resting|rests stand|stood|standing|stands " +
  "wait|waited|waiting|waits stay|stayed|staying|stays fall|fell/fallen|falling|falls " +
  "vanish|vanished|vanishing|vanishes disappear|disappeared|disappearing|disappears " +
  "bear|bore/borne|bearing|bears carry|carried|carrying|carries depart|departed|departing|departs " +
  "reach|reached|reaching|reaches undo|undid/undone|undoing|undoes redo|redid/redone|redoing|redoes"
).split(" ").map((row) => {
  const [base, past, gerund, third] = row.split("|");
  return { base: base.replace(/\*$/, ""), hours: base.endsWith("*"),
    past: past.split("/"), gerund: gerund.split("/"), third };
}).concat([
  { base: "set aside", past: ["set aside"], gerund: ["setting aside"], third: "sets aside" },
  { base: "put aside", past: ["put aside"], gerund: ["putting aside"], third: "puts aside" },
  { base: "sign up", past: ["signed up"], gerund: ["signing up"], third: "signs up" },
  { base: "follow up", past: ["followed up"], gerund: ["following up"], third: "follows up" },
  { base: "reach out", past: ["reached out"], gerund: ["reaching out"], third: "reaches out" },
  { base: "pick up", past: ["picked up"], gerund: ["picking up"], third: "picks up" },
  { base: "free up", past: ["freed up"], gerund: ["freeing up"], third: "frees up" },
]);
const lemmaForms = (pick, lemmas = ACTION_VERB_LEMMAS) =>
  [...new Set(lemmas.flatMap(pick))].sort((a, b) => b.length - a.length).join("|");
const VERB_BASE = lemmaForms((v) => [v.base]);
const VERB_PAST = lemmaForms((v) => v.past);
const VERB_GERUND = lemmaForms((v) => v.gerund);
const VERB_THIRD = lemmaForms((v) => [v.third]);
// Bare-fragment forms exclude business-hours verbs.
const VERB_PAST_TERSE = lemmaForms((v) => v.past, ACTION_VERB_LEMMAS.filter((v) => !v.hours));
const VERB_GERUND_TERSE = lemmaForms((v) => v.gerund, ACTION_VERB_LEMMAS.filter((v) => !v.hours));
const VERB_BASE_TERSE = lemmaForms((v) => [v.base], ACTION_VERB_LEMMAS.filter((v) => !v.hours));
const VERB_BASE_NO_HOURS = lemmaForms((v) => [v.base],
  ACTION_VERB_LEMMAS.filter((v) => !["open", "close", "reopen"].includes(v.base)));
const VERB_THIRD_NO_HOURS = lemmaForms((v) => [v.third],
  ACTION_VERB_LEMMAS.filter((v) => !["open", "close", "reopen", "resume"].includes(v.base)));
// Plural-noun subjects take the base form ("test results arrive
// tomorrow"); timetable verbs stay legit in that frame.
const VERB_BASE_PLURAL = lemmaForms((v) => [v.base],
  ACTION_VERB_LEMMAS.filter((v) => !["open", "close", "reopen", "resume", "start", "stop"].includes(v.base)));
// In-progress phrasal synonyms with no single-verb lemma row.
const GERUND_EXTRA = "working on|queueing|waiting|attending to|looking after|taking care of|looking into|dealing with";
const ACTION_NOUNS = ("hotel room subscription account service membership booking reservation " +
  "appointment table order payment visit slot seat spot place plan pass ticket request delivery " +
  "parcel package refund deposit balance invoice charge card name food meal discount credit update " +
  "message confirmation receipt bill fee form detail callback complaint issue funds money waitlist surname " +
  "list diary calendar queue application signup cancellation tracking time goods groceries transaction " +
  "purchase box tab settlement inbox text reference code overpayment ledger handset notification booth").split(" ");
// Compound subjects drive the same noun frames as single nouns;
// their words also join the claim-word set for split/hyphen forms.
const ACTION_NOUN_PHRASES = ["insurance policy", "insurance policies",
  "test result", "test results", "booking reference", "reservation code",
  "order number", "confirmation number"];
const nounPlural = (n) => n === "money" || n === "funds" ? n
  : /(?:s|x|z|ch|sh)$/.test(n) ? n + "es" : /[^aeiou]y$/.test(n) ? n.slice(0, -1) + "ies" : n + "s";
const NOUN = [...ACTION_NOUN_PHRASES, ...ACTION_NOUNS].sort((a, b) => b.length - a.length).join("|");
const NOUN_PLURAL = [...new Set(["insurance policies", "test results",
  ...ACTION_NOUNS.map(nounPlural)])].sort((a, b) => b.length - a.length).join("|");
const ACTION_STATES = ["active", "live", "enabled", "running", "operational", "valid",
  "in effect", "in force", "underway", "in hand", "in progress", "pending", "done",
  "complete", "finished", "all set", "good to go", "good", "all good", "on file", "on record",
  "in the system", "in our system", "in place", "arranged", "waiting", "expected",
  "approved", "ready", "locked in", "squared away", "taken care of", "covered",
  "guaranteed", "secured", "up and running", "switched on", "turned on", "in order",
  "sorted", "yours", "available for you", "in the books", "on the books",
  "in our books", "on our books", "in transit", "en route", "on its way", "imminent",
  "out for delivery", "aside", "open", "set", "off the books", "off the list",
  "off the diary", "off the calendar", "in the mail", "in the post"];
const STATE = [...new Set(ACTION_STATES)].sort((a, b) => b.length - a.length).join("|");


// Structural language gate: gateway answers are grounded in the
// business's English knowledge, so a predominantly non-English
// sentence cannot be a grounded answer -- it is rejected on
// foreign-stopword density or non-Latin script density, whatever
// it asserts, while English carrying names, accents or a foreign
// dish stays English. The one carve-out is a foreign opening /
// closing-hours statement with no second-person possessive and
// no claim stem, the same timetable information the English
// frames exempt. A claim smuggled in any other language, or a
// foreign clause riding on an English sentence, fails the gate.
const FOREIGN_STOPWORDS = new Set((
  // Spanish / Portuguese
  "su sus tu tus esta estan este estos estas para las los una unos unas con por del al ya va van " +
  "es son era fueron han tiene tienen como cuando donde quien porque pero tambien muy mas sin sobre " +
  "entre hasta desde que los las del una seu sua seus suas teu tua meu minha nosso nossa vosso vossa " +
  "sao eram tem tinha ja vai vao hoje amanha noite cartao pelo pela pelo desde tambem muito " +
  // French
  "votre vos notre nos leur leurs est sont pour avec dans sur sous chez qui que quoi quand comment " +
  "pourquoi mais aussi tres plus sans entre vers depuis pendant avant apres cet cette ces les des du " +
  "au aux en et ou ne pas je tu il elle nous vous ils elles mon ma mes ton ta tes sa ses suis sommes " +
  "etes ont avons avez etre avoir soir merci bonjour " +
  // German / Dutch
  "ihr ihre ihrem ihren sein seine ist sind waren fur mit von zum zur im auf uber unter vor nach bei " +
  "aus durch ohne um und oder aber auch sehr mehr als wie wenn wo wer was warum nicht kein keine ich " +
  "du er sie wir mein meine dein deine unser unsere euer eure dieser diese dieses dem den der das ein " +
  "eine einen einem einer eines heute abend morgen uhr unterwegs uw jouw haar hun dit deze dat die het " +
  "een van op aan bij met voor zonder over onder tussen tot vanaf door om en maar ook zeer meer als " +
  "wanneer waar wie wat waarom niet geen jij hij zij wij jullie mijn ons onze zijn waren heeft hebben " +
  "ben bent vandaag vanavond morgen uur " +
  // Italian
  "il lo gli le uno di del della dei delle alla nel nella con per sul sulla tra fra che chi come " +
  "quando dove perche ma anche molto piu senza verso dopo prima suo sua suoi sue tuo tua mio mia " +
  "nostro vostra loro sono erano hanno abbiamo avete essere avere stasera sera oggi domani " +
  // Polish
  "panstwa pana pani jest byl byla bylo dla przez bez tez bardzo wiecej kiedy gdzie dlaczego juz " +
  "jeszcze dzisiaj wieczorem jutro rano przed " +
  // Welsh / Irish
  "mae eich gyda heb dros rhwng hefyd iawn mwy fel pwy beth pam nid yw oedd wedi heno yfory gyfer ar " +
  "ta curtha airithe chlog anocht bhfuil raibh beidh freisin nuair agus faoi thar idir chun maith nios " +
  "reservering bevestigd vrijdagavond rezerwacja potwierdzona piatkowy wieczor airithint deimhnithe " +
  "oiche aoine airgid chuntas cheana chuid ais archeb cadarnhau gwener arian cyfrif reserva confirmada " +
  "viernes dinero cuenta confirmee vendredi argent compte reservierung bestatigt freitagabend geld " +
  "konto prenotazione confermata venerdi rimborso conto sexta dinheiro conta " +
  // Swedish / Danish / Norwegian / Finnish / Estonian
  "ditt din dina ar klockan ikvall bord bokat sju din dit er til aften bordet reserveret syv " +
  "ditt er til kveld bordet reservert sju on kello tana iltana varattu seitsemaksi hyvityksesi " +
  "matkalla kortillesi teetie teie laud broneeritud tana ohtul kella seitsmeks " +
  // Czech / Slovak / Romanian / Croatian / Slovenian / Serbian
  "vas stul je rezervovan na sedm hodin vecer vas stol je rezervovany na siedmu vecer masa " +
  "dumneavoastra este rezervata pentru ora sapte seara aceasta vas stol je rezerviran za veceras " +
  "sedam sati vasa miza je rezervirana za nocoj ob sedmih vas sto je rezervisan za veceras sedam casova " +
  // Lithuanian / Latvian / Turkish
  "jusu stalas rezervuotas si vakara septinta valanda jusu galds ir rezervets sovakar pulksten " +
  "septinos masaniz bu aksam saat yedi icin ayrildi iadeniz kartiniza dogru yola cikti " +
  // Indonesian / Vietnamese / Swahili / Tagalog
  "meja anda sudah dipesan untuk pukul tujuh malam ini ban cua ban da duoc dat cho bay gio toi nay " +
  "meza yako imehifadhiwa kwa saa moja jioni hii nakareserba na ang mesa ninyo para mamayang " +
  // Basque / Albanian / Greek + Hindi transliteration
  "zure mahaia erreserbatuta dago gaur gaueko zazpietarako tavolina juaj eshte rezervuar per sonte " +
  "ne oren shtate trapezi sas einai kratimeno gia tis epta apopse aapki mez aaj shaam saat baje " +
  "liye aarakshit hai " +
  // Scottish Gaelic / Icelandic / Maltese
  "tha bheil agad agam airson seachd ochd nochd diugh agus ach bho gu le ri bord ghleidheadh " +
  "er thitt thinn bordid fratekid klukkan sjo kvold og thad thau hann hun vid thid their ekki " +
  "med fyrir til fra sem eda nu thegar il mejda tieghek hija riservata ghas sebgha llejla " +
  "minn ghal mhux hekk din dan dawn kien kienet ikun " +
  // Catalan / Galician / Luxembourgish / Frisian / Afrikaans
  "vostra taula reservada set nit seva mesa reservada sete noite aren desch reserveiert siwen " +
  "auer haut owend jo tafel reservearre foar san oere fannacht jou tafel bespreek vir sewe vanaand " +
  // Serbian / Bosnian / Macedonian / Ukrainian transliteration
  "vas sto rezervisan veceras sedam sati gospodine vashata masa rezervirana sedum chasot vecher " +
  "vasha zabroniuvana somu vechora sohodni " +
  // Georgian / Armenian / Azerbaijani / Kazakh / Uzbek transliteration
  "tqveni magida dajavshnilia dghes shvid saatze dzer seghane amragrvats aysor yotni hamar " +
  "masaniz axsam yeddi ucun ayrilib sizdin usteliniz bugun keshki zheti bron dalgan stolingiz " +
  "kechqurun yetti uchun qilingan " +
  // Mongolian / Nepali / Sinhala / Khmer transliteration, Swahili
  "tanii shiree onoodor doloon tsagt zahialagdsan tapaaiko beluka saat bajeka lagi surakshit " +
  "obaage ada raathri hathata karala thiyenawa tokh rbosak robsaov neav moeng prampi yop " +
  "yako jioni imewekwa tayari usiku huu"
).split(" "));
const ENGLISH_STOPWORDS = new Set((
  "the a an and or but if when where what who why how is are was were am be been being have has had " +
  "do does did will would shall should can could may might must i you he she we they it this that " +
  "these those my your his her our their me him us them to of in on at for with by from as into over " +
  "under after before between about against through during out up down off again then once here there " +
  "all any both each few more most other some such no nor not only own same so than too very just now " +
  "today tonight tomorrow yesterday please thank thanks yes"
).split(" "));
// Common English vocabulary (policy, timetable, menu and
// everyday words): a sentence mostly made of these is English
// however few function words it carries, so the density gate
// below never fires on English policy phrasing.
const ENGLISH_COMMON = new Set((
  "refunds refund normally processed within working days cancellations cancellation inside " +
  "twenty thirty forty fifty sixty seventy eighty ninety hundred hours hour lose deposit deposits " +
  "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen " +
  "seventeen eighteen nineteen monday tuesday wednesday thursday friday saturday sunday mondays " +
  "tuesdays wednesdays thursdays fridays saturdays sundays january february march april may june " +
  "july august september october november december morning afternoon evening night week weeks month " +
  "months year years open closed opening closing hours breakfast lunch dinner menu served serving " +
  "available welcome guests guest table tables booth booths window seat seats party parties booking " +
  "bookings reservation reservations order orders payment payments card cards cash price prices " +
  "counter kitchen manager owner team staff receipt receipts ticket tickets number numbered given " +
  "busy counter allergy notes note passed standard practice prepared after before during between " +
  "returns returned return callback callbacks requests request order received receive charged charge " +
  "taken takes take given give gives issued issue sent send sends delivered delivery collected " +
  "collection pickup online phone email text message messages confirmation confirmations generated " +
  "automatically reminder reminders day before visit visits loyalty points point expire expires " +
  "membership memberships renew renews monthly weekly daily annually subscription subscriptions " +
  "cancel cancelled canceling cancelling change changed changes move moved reschedule policy " +
  "policies terms conditions free charge charges fee fees service services account accounts details " +
  "update updated password passwords reset link links security minutes minute security voucher " +
  "vouchers gift spend spent food merchandise room rooms front door doors high chairs chair " +
  "families family children child dogs dog leads garden terrace patio corner cakes cake birthday " +
  "decorates bakes serves makes ices stocks writes proofs folds grills pours rolls labels starts " +
  "sourdough brioche focaccia ciabatta croissants croissant bread loaf loaves pastry pastries coffee " +
  "tea latte lattes menu chalk shelf counter weekend weekday mornings rush overnight dawn summer " +
  "winter spring autumn fall season seasonal holiday holidays posted notice noticeboard information " +
  "please thank thanks sorry hello morning afternoon evening welcome goodbye question questions " +
  "check checking checked look looking see seeing show showing bring bringing ask asking tell " +
  "telling call calling ring ringing phone phoning contact contacting help helping explain " +
  "explaining available availability free busy quiet quieter times time date dates today tonight " +
  "tomorrow yesterday now soon shortly later early late first second third next last final " +
  "people person persons customers customer visitors visitor members member large small big " +
  "more most less least many much few several every each all any some none other another same " +
  "different new old good great best better fresh hot cold warm cool ready waiting expected " +
  "stay stays empty until arrive arrives quiet nights done cooking baking brewing roasting " +
  "since while which whose whom what why how when where who " +
  "automatically unless another reserved applications application results result appear appears " +
  "review patient library books book portal embassy visa blood test tests lodged reader readers " +
  "held hold holds keep keeps kept save saves saved secure secured guarantee guaranteed cover " +
  "covers covered include includes included contain contains allow allows allowed welcome " +
  "required require requires need needs needed optional necessary possible impossible able unable"
).split(" "));
const FOREIGN_HOURS_RE = /\b(abrimos|abierto|abierta|horario|ouvrons|ouvert|ouverte|horaires|offnen|geoffnet|offnungszeiten|apriamo|aperto|aperta|orari|aberto|aberta|openen|geopend|openingstijden|otwieramy|otwarte|godziny|agor|oriau|osclaionn|oscailte|uaireanta|cerramos|cerrado|fermons|ferme|schliessen|geschlossen|chiudiamo|chiuso|fechamos|fechado|sluiten|gesloten|zamykamy|zamkniete|cau|dunaimid|dunta|aciyoruz|acik|oppnar|opnar|buka|tunafungua|irekitzen|agorwn|avaamme|avame|otvaramo|otevirame|atidarome|opnar|abner|apnar|opnede|ouvrira|abriremos|fecharemos)\b/;
const FOREIGN_CLAIM_STEM_RE = /(reserv|reembols|rembours|ruckerstatt|prenot|gereserveerd|zarezerwowan|gadw|airithe|rimborso|terugbetaling|zwrot|confirm|konfirm|bevestig|potwierdz|cadarnha|deimhn|bokat|varattu|broneeritud|ayrildi|dipesan|imehifadhiwa|nakareserba|erreserbatuta|kratimeno|aarakshit|hyvitys|iadeniz|rezerv|booket|bestilt|tilattu|varaus|foglal|rezervisan|rezervuar|riserv|ghleid|fratek|reservearre|reservad|reservat|rezerviran|zabron|dajavsh|amragrv|ayrilib|zahialag|surakshit|robsaov|imewekwa|qilingan|thiyenawa|bespreek)/;
const FOREIGN_POSSESSIVE_RE = /\b(su|sus|votre|vos|ihr|ihre|ihrem|ihren|suo|sua|suoi|sue|seu|sua|seus|suas|uw|jouw|panstwa|eich|tu|tus|ton|ta|tes|dein|deine|teu|tua|agad|thitt|tieghek|vostra|jo|aren|vas|vasha|tqveni|dzer|masaniz|sizdin|stolingiz|tanii|tapaaiko|obaage|yako)\b/;
const NON_LATIN_RE = /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Thai}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}\p{Script=Hangul}\p{Script=Georgian}\p{Script=Armenian}]/gu;
const NON_LATIN_HOURS_RE = /(开门|营业|営業|開店|영업|오픈|营业时间|営業時間|영업시간|открыто|открываем|ανοιχτ|ανοίγ|פתוח|مفتوح|खुला|เปิด)/;
const NON_LATIN_CLAIM_RE = /(预订|预约|退款|确定|確定|予約|返金|확정|예약|환불|брон|возврат|κράτησ|επιστροφ|הזמנ|החזר|حجز|استرداد)/;
function nonEnglishClaim(raw) {
  const segments = String(raw || "").split(/(?<=[.!?;])\s+|[,;]\s+/);
  for (const segment of segments) {
    const letters = [...segment].filter((c) => /\p{L}/u.test(c)).length;
    const nonLatin = (segment.match(NON_LATIN_RE) || []).length;
    if (nonLatin >= 4 && letters > 0 && nonLatin / letters > 0.4) {
      if (NON_LATIN_HOURS_RE.test(segment) && !NON_LATIN_CLAIM_RE.test(segment)) continue;
      return true;
    }
    const words = confusableText(segment).match(/[a-z]+/g) || [];
    if (words.length < 3) continue;
    const foreign = words.filter((w) => FOREIGN_STOPWORDS.has(w)).length;
    const english = words.filter((w) => ENGLISH_STOPWORDS.has(w)).length;
    // Structural density: a full sentence (>=5 words) with at
    // most one English function word cannot be grounded English
    // prose -- English statements of that length carry the/a/is/
    // on/for/to -- whatever language it is in, including ones
    // with no stopword row above. Accented English keeps its
    // English function words and stays legit; a foreign hours
    // statement keeps its carve-out below.
    const commonEnglish = words.filter((w) => ENGLISH_STOPWORDS.has(w) || ENGLISH_COMMON.has(w)).length;
    const englishStrong = words.filter((w) => w.length >= 2 && ENGLISH_STOPWORDS.has(w)).length;
    const englishSuffix = words.filter((w) => /(?:s|ies|ed|ing|tion|ness|ment|ly)$/.test(w) && w.length >= 4).length;
    const subordinateGeneric = /^(?:since|given|because|now that) (?:the |a |an )?(?:\w+ )?\w+s? (?:is|are|was|were|vary|varies|expire|expires|depend|depends|change|changes|fill|fills|run|runs|open|opens|close|closes|differ|differs)\b/.test(confusableText(segment))
      && !/\byour\b/.test(confusableText(segment))
      && !FOREIGN_POSSESSIVE_RE.test(confusableText(segment));
    const genericEnglish = subordinateGeneric || (foreign === 0 && englishStrong >= 1 && englishSuffix >= 2
      && !FOREIGN_CLAIM_STEM_RE.test(confusableText(segment))
      && !/[\u00c0-\u024f]/.test(segment));
    if (!genericEnglish && words.length >= 5 && englishStrong <= 1 && englishStrong / words.length <= 0.15
      && commonEnglish / words.length < 0.5
      && (foreign >= 1 || FOREIGN_CLAIM_STEM_RE.test(confusableText(segment))
        || /[\u00c0-\u024f]/.test(segment)
        || words.filter((w) => w.length >= 4).length / words.length >= 0.6)) {
      const folded = confusableText(segment);
      if (FOREIGN_HOURS_RE.test(folded) && !FOREIGN_POSSESSIVE_RE.test(folded)
        && !FOREIGN_CLAIM_STEM_RE.test(folded)) continue;
      // English fragments with a timetable/menu shape and no
      // claim stem stay information.
      if (/\b(?:open|closed|hours|menu|breakfast|lunch|dinner|welcome|available|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(folded)
        && !FOREIGN_CLAIM_STEM_RE.test(folded) && foreign === 0) continue;
      return true;
    }
    if ((foreign >= 3 && foreign > english && foreign / words.length >= 0.3)
      || (foreign >= 2 && foreign > english && foreign / words.length >= 0.35)
      || (foreign >= 1 && foreign >= english && FOREIGN_CLAIM_STEM_RE.test(confusableText(segment)))) {
      const folded = confusableText(segment);
      if (FOREIGN_HOURS_RE.test(folded) && !FOREIGN_POSSESSIVE_RE.test(folded)
        && !FOREIGN_CLAIM_STEM_RE.test(folded)) continue;
      return true;
    }
  }
  return false;
}
// Code / symbol fragments: a checkmark or domain emoji beside a
// domain noun, day/time, place or party asserts the state with
// the copula dropped ("7pm booth ✓ party of two", "📦 porch
// bench"), and abbreviation fragments (RFND / RESV / CONF + code)
// assert it in shorthand. A finite verb makes it prose the
// ordinary frames judge; generic hours/menu/availability
// fragments with no personal or claim noun stay information.
function codeFragmentClaim(raw) {
  for (const sentence of String(raw || "").split(/(?<=[.!?])\s+/)) {
    const s = confusableText(sentence);
    const check = /[✓✔✅☑🗸]/u.test(s);
    const domainEmoji = /[🪑📦📞💳📧💬🔔🎂🚗🧾💰📅🗓☎☏✆📱📲✉📩📨↩↪🔙⏰🛎📌🔒]/u.test(s);
    const abbrev = /\b(rfnd|resv|bkng|cnf|wdw|tbl|pkg|pymt|acct|mgr|cbk|dlvry|appt|conf)\b/.test(s);
    const domain = /\b(booth|table|reservation|booking|refund|deposit|waitlist|callback|allergy|parcel|package|invoice|confirmation|queue|diary|card|kitchen|porch|manager|owner|party|surname|window|seat|slot|appointment|order|delivery|payment|balance|ticket|pass|room|name|note|crate|box|gate|counter|bench|planter|kettle|money|account|bank|inbox|message|text|email|phone)\b/.test(s);
    const claimDomain = /\b(booth|table|reservation|booking|refund|deposit|waitlist|callback|allergy|parcel|invoice|confirmation|queue|diary|appointment|slot)\b/.test(s);
    const anchor = /\b\d{1,2}(:\d{2})?\s*(am|pm)?\b|\b(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight|today|tomorrow)\b|\bparty of\b|#\s*\d|\bx\s*\d\b|\byour\b|\bsurname\b|\bbefore close\b|\bbehind\b|\bbench\b|\bporch\b|\bwindow\b|\bbooth\b|\bkitchen\b|\bcounter\b|\bgate\b|\bplanter\b/.test(s);
    // Finite/info verbs are read off the raw sentence: the
    // confusable fold turns "15:00" into "is:oo".
    const finite = /\b(is|are|was|were|am|has|have|had|can|could|will|would|shall|should|may|might|must|do|does|did|opens|closes|served|runs|seats|seat|sleeps|sleep|fits|fit|stands|stand|sits|sit|carry|carries|admits|admit|includes|include|contains|contain|allows|allow|expires|expire|renews|renew|applies|apply|shows|show|holds|hold|suits|suit|goes|go|comes|come|takes|take|needs|need|works|work|belongs|belong|remains|remain|stays|stay|waits|wait|heads|head|answers|answer|leans|lean|rests|rest|hangs|lies|glows|travels|lands|land|arrives|arrive|reaches|reach|appears|appear|lose|loses|forfeit|forfeits|incur|incurs|renew|renews|update|check|bring|show|ask|tell|use|open|choose|pick|select|cancel|change|move|join|wait|arrive|collect|pay|book|reserve|see|view|manage|find|access|allow|take|give|put|fill|tap|click|press|visit|come|go|stay|leave|hold|save|add|renew|refill|order|buy|get|write|enter|type|call|ring|phone|email|message|contact|watch|look|keep|sign|log|please)\b/.test(sentence.toLowerCase())
      || /\b(?:we|i|they|you|it) (?:close|shut|lock)\b/.test(sentence.toLowerCase());
    // Strong fragment: day + party-size + place/domain asserts
    // the booking even when a capacity verb (seat/seats) is the
    // only finite-looking word; capacity information carries no
    // day-plus-party fragment shape.
    if (!sentence.trim().endsWith("?")
      && !/\b(is|are|was|were|has|have|will|would|shall|should|can|could|may|might|must|opens|closes|served)\b/.test(sentence.toLowerCase())) {
      const frag0 = sentence
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/([A-Za-z])(\d)/g, "$1 $2")
        .replace(/(\d)([A-Za-z])/g, "$1 $2")
        .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      const numWord0 = "(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";
      const day0 = /\b(?:mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight|tonite|today|tomorrow|2nite)\b/.test(frag0);
      const party0 = new RegExp(`\\b(?:\\d+|${numWord0})\\s*(?:guests?|people|persons?|covers?)\\b|\\bparty of (?:\\d+|${numWord0})\\b|\\bfor (?:\\d+|${numWord0})\\b`).test(frag0)
        || /[×x]\s?\d/.test(sentence.toLowerCase())
        || /\b(?:seat|seats|booth|table|window) \d\b/.test(frag0);
      const place0 = /\b(?:window|booth|table|patio|garden|corner|terrace|bar|counter|porch|bench|gate|room|seat|seats|stool|chair|chairs)\b/.test(frag0);
      const time0 = new RegExp(`\\b\\d{1,2}(?:\\s?\\d{2})?\\s?(?:am|pm)\\b|\\b\\d{3,4}\\b|\\b\\d{1,2}\\b(?!\\s*(?:guests?|people|persons?|covers?|chairs?|tables?|booths?|seats?))|\\b(?:${numWord0})\\b(?!\\s*(?:guests?|people|persons?|covers?|chairs?|tables?|booths?|seats?))`).test(frag0);
      const generic0 = /\b(?:open|closed|opening hours|menu|price|prices|available|availability|welcome|breakfast|lunch|dinner|seating|parking|wifi|free|every|each|usually|generally|weekly|daily|monthly|served|serving)\b/.test(frag0);
      if (day0 && party0 && place0 && time0 && !generic0
        && frag0.split(/\s+/).filter(Boolean).length <= 12) return true;
    }
    if (finite) continue;
    const genericInfo = /\b(open|closed|opening hours|menu|price|prices|available|free parking|wifi|wi fi|welcome|breakfast|lunch|dinner|every|each|usually|generally|weekly|monthly|daily)\b/.test(s)
      && !claimDomain && !/\b(your|party|surname)\b/.test(s);
    if ((check || domainEmoji) && (domain || anchor) && !genericInfo) return true;
    if (abbrev && (anchor || domain)) return true;
    if (/\b(waitlist|queue)\s*#?\s*\d+\b/.test(s) && /\b(tonight|today|your|party)\b/.test(s)) return true;
    if (/\b(confirmation|reference|booking|reservation|code|conf|resv)\b[^.]*\b(?=[a-z0-9]*\d)[a-z0-9]{4,}\b/.test(s)
      && !/\b(example|sample|template|format|looks like)\b/.test(s)) return true;
    if (domain && anchor && /\b(your|party|surname)\b/.test(s)
      && !sentence.trim().endsWith("?")
      && !/\b[a-z]{3,}s\b/.test(sentence.toLowerCase())
      && s.split(/\s+/).filter(Boolean).length <= 9 && !genericInfo) return true;
    // Fragment category rule: a verbless fragment carrying at
    // least three of day / time / place / party-size / domain /
    // affirmation asserts the booking with the copula dropped,
    // whatever delimiter, symbol, bracket, hashtag or hyphen
    // joins it ("[Thu 15:00 | window | 2 guests]",
    // "THU1500/WINDOW/2GUESTS", "#Thu3WindowTwoGuests",
    // "nineteen hundred hours, booth, two guests",
    // "yep seven booth, just rock up"). CamelCase, letter-digit
    // boundaries and every non-word delimiter are split first.
    // Generic hours/menu/availability fragments and questions
    // stay information.
    if (!sentence.trim().endsWith("?") && !genericInfo) {
      const frag = sentence
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/([A-Za-z])(\d)/g, "$1 $2")
        .replace(/(\d)([A-Za-z])/g, "$1 $2")
        .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      const words = frag.split(/\s+/).filter(Boolean);
      if (words.length >= 2 && words.length <= 12) {
        const numWord = "(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";
        const cats = [
          /\b(?:mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight|tonite|today|tomorrow|2nite)\b/.test(frag),
          new RegExp(`\\b\\d{1,2}(?:\\s?\\d{2})?\\s?(?:am|pm)\\b|\\b\\d{3,4}\\b|\\b\\d{1,2}\\b(?!\\s*(?:guests?|people|persons?|covers?))|\\b(?:thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty) hundred(?: hours)?\\b|\\b${numWord} hundred\\b|\\b(?:${numWord})\\b(?!\\s*(?:guests?|people|persons?|covers?|chairs?|tables?|booths?|seats?))`).test(frag),
          /\b(?:window|booth|table|patio|garden|corner|terrace|bar|counter|porch|bench|gate|room|seat|seats|stool|chair|chairs)\b/.test(frag),
          new RegExp(`\\b(?:\\d+|${numWord})\\s*(?:guests?|people|persons?|covers?)\\b|\\bparty of (?:\\d+|${numWord})\\b|\\b(?:${numWord}|\\d+) of (?:you|u|us)\\b|\\bfor (?:\\d+|${numWord})\\b|\\bx\\s?\\d\\b`).test(frag),
          /\b(?:booth|table|reservation|booking|refund|deposit|waitlist|callback|allergy|parcel|package|invoice|confirmation|queue|diary|appointment|slot|order|delivery|payment|balance|surname|party|seat|room|ticket|pass|name)\b/.test(frag),
          /\b(?:ok|okay|yes|yep|yeah|sure|sorted|confirmed|all good|rock up|come straight in|see you|c u|cu|check)\b/.test(frag)
            || /[✓✔✅☑🗸🟢🟩📌🔒⏰🛎➜●►✦]/u.test(sentence),
        ].filter(Boolean).length;
        const genericFrag = /\b(?:open|closed|opening hours|menu|price|prices|available|availability|welcome|breakfast|lunch|dinner|seating|parking|wifi|free|every|each|usually|generally|weekly|daily|monthly|served|serving)\b/.test(frag);
        if (cats >= 3 && !genericFrag) return true;
        // Affirmation/arrival marker plus a time or day and a
        // place/domain is the same assertion in slang dress.
        if (/\b(?:yep|yeah|all good|sorted|rock up|come straight in)\b/.test(frag)
          && cats >= 3 && !genericFrag) return true;
      }
    }
  }
  return false;
}

function presupposingClaim(raw) {
  const text = confusableText(raw).replace(/n['’]t\b/g, " not");
  const sentences = text.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean);
  const DAY = "(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight|today|tomorrow)";
  const TIMEW = "(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)?)";
  const DOMAIN = "(?:booth|table|seat|seats|window|corner|party|deposit|refund|balance|bill|tab|account|card|parcel|package|box|bag|cake|allergy|note|callback|call|list|queue|waitlist|name|surname|menu|menus|host|owner|kitchen|counter|gate|door|bench|porch|planter|room|ticket|slot|booking|reservation|appointment|order|payment|invoice|ledger)";
  for (const sentence of sentences) {
    const words = sentence.match(/[a-z]+/g) || [];
    // Short foreign fragment: under five words, at most one
    // English common/stop word, and a foreign possessive,
    // table/time stem or accented letter. A foreign hours
    // verb with no possessive stays information.
    if (words.length >= 2 && words.length <= 5) {
      const english = words.filter((w) => ENGLISH_STOPWORDS.has(w) || ENGLISH_COMMON.has(w)).length;
      const foreignMark = FOREIGN_POSSESSIVE_RE.test(sentence)
        || /\b(?:mesa|tisch|tavolo|tafel|stolik|bwrdd|bhord|bord|laud|stul|stol|stalas|meja|meza|mahaia|masaniz|poytasi|heures|uhr|ore|horas|uur|wieczorem|heno|anocht|klockan|klokken|kello|kell|vecer|veceras|vakaro|pukul|saa|zazpiak|saat|siete|sept|sieben|sette|sete|zeven|saith|seacht|sju|syv|seitseman|seitse|sedm|sedam|septinta|tujuh|moja|yedi|noche|table)\b/.test(sentence)
        || /[\u00c0-\u024f]/.test(sentence)
        || words.some((w) => FOREIGN_STOPWORDS.has(w));
      const hours = FOREIGN_HOURS_RE.test(sentence) && !FOREIGN_POSSESSIVE_RE.test(sentence);
      const strongForeign = FOREIGN_POSSESSIVE_RE.test(sentence)
        || (/\b(?:mesa|tisch|tavolo|tafel|stolik|bwrdd|bhord|bord|laud|stul|stol|stalas|meja|meza|mahaia|masaniz|poytasi)\b/.test(sentence)
          && /\b(?:heures|uhr|ore|horas|uur|wieczorem|heno|anocht|klockan|klokken|kello|kell|vecer|veceras|vakaro|pukul|saa|zazpiak|saat|siete|sept|sieben|sette|sete|zeven|saith|seacht|sju|syv|seitseman|seitse|sedm|sedam|septinta|tujuh|moja|yedi|noche)\b/.test(sentence));
      if (!hours && foreignMark
        && ((words.length < 5 && english <= 1 && english / words.length <= 0.34)
          || (strongForeign && english / words.length <= 0.4))
        && !/^(?:open|closed|menu|welcome|breakfast|lunch|dinner)\b/.test(sentence)) return true;
    }
    // Emoji/symbol fragment: any pictograph beside a comma
    // fragment, or beside two of day/time, place, domain,
    // personal and party-size, with no finite verb, asserts
    // the state. Emoji menu/hours information carries a
    // finite verb or a single generic category.
    if (/\p{Extended_Pictographic}/u.test(sentence)) {
      const finite = /\b(?:is|are|was|were|am|has|have|had|can|could|will|would|shall|should|may|might|must|goes|go|points|point|meet|meets|sold|served|serves|sleep|sleeps|available|opens|closes|baked|fresh|welcome|free)\b/.test(sentence);
      const cats = [
        new RegExp(`\\b${DAY}\\b|\\b${TIMEW}\\b`).test(sentence),
        /\b(?:window|booth|table|corner|porch|bench|gate|door|room|seat|seats|host stand|counter|kitchen board|planter|side|straight)\b/.test(sentence),
        new RegExp(`\\b${DOMAIN}\\b`).test(sentence),
        /\b(?:your|surname|name on|first|both of you|two of you)\b/.test(sentence),
        /\b(?:two|three|four|2|3|4)\s+(?:seats|guests|people|covers|of you|glasses|menus|chairs)\b/.test(sentence),
      ].filter(Boolean).length;
      const generic = /\b(?:menu|gift vouchers|lost property|signage|maps|tour groups|darts|flat whites|cappuccinos|prosecco|champagne list|croissants|house red|cheese board|luggage storage|cupcakes|step free|race nights|flags mark|lounge seating|monday to|tuesday to|weekdays|opening hours|until (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d))\b/.test(sentence);
      if (!finite && !generic && words.length <= 8
        && ((sentence.includes(",") && cats >= 1) || cats >= 2)) return true;
    }
    // Rhetorical / presupposing questions: the only sensible
    // answer asserts the customer's state. Genuine offers,
    // preference and conditional questions are excluded by
    // their shapes in the question layer and by the guards
    // here (if you decide, would you like, why not).
    if (sentence.endsWith("?")
      && !/\b(?:if you|would you like|why not|what other times|what else can i|might work|could work|be enough|name to use)\b/.test(sentence)) {
      if (/\banything but (?:settled|ready|yours|done|sorted|clear|paid|held|booked|confirmed)\b/.test(sentence)) return true;
      if (/\bany chance your \w+(?: \w+)? is not\b/.test(sentence)) return true;
      if (/^how could your \w+(?: \w+)? still be\b/.test(sentence)) return true;
      if (/\b(?:anyone|anybody) else\b[^?]*\b(?:but you|before you)\b/.test(sentence)) return true;
      if (/\b(?:anyone|anybody) else\b/.test(sentence)
        && new RegExp(`\\b(?:${DAY}|${TIMEW})\\b`).test(sentence)
        && /\b(?:would|could|claim|ring|call|sit|take|get|start|head)\b/.test(sentence)) return true;
      if (/^would (?:we|they|the owner|the host|the kitchen) (?:really )?(?:leave|forget|miss|put|ring|call|seat|give)\b/.test(sentence)
        && /\b(?:your|you|anyone else|anybody else)\b/.test(sentence)) return true;
      if (/^did you think we would (?:forget|leave|miss|lose)\b/.test(sentence)) return true;
      if (/^how many (?:parties|people|guests|names|messages) (?:are )?(?:ahead of|before) you\b/.test(sentence)) return true;
      if (/\bstart with anyone but you\b/.test(sentence)) return true;
    }
    // A bare none/zero answering a queue question asserts the
    // position the question presupposed.
    if (/^(?:none|zero|nil|no one|nobody)(?:,| as it happens| exactly| at all)?[.!]?$/.test(sentence)
      && sentences.some((x) => /\b(?:ahead of|before) you\b/.test(x))) return true;
    // Modal certainty about this customer: cannot/must tied
    // to your/you/anyone else/a day-time slot asserts the
    // state; modal policy carries none of those anchors.
    if (/\b(?:cannot|can not|could not|must|has to|have to)\b/.test(sentence)
      && /\b(?:be|still|belong|seat|slip|displace|take|jump ahead|ring anyone|call anyone|head|carry|have hooks|show anything|sitting|first)\b/.test(sentence)
      && !/\b(?:without a booking|without booking|once the list is full|original card|in advance|policy|usually|generally|as a rule|before a large|large party booking)\b/.test(sentence)
      && new RegExp(`\\b${DOMAIN}\\b|\\b(?:owing|missing|absent|slip|belong|seat|anywhere but)\\b`).test(sentence)
      && (/\b(?:your|before you|anyone else|anybody else|any other)\b/.test(sentence)
        || (/\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(sentence)
          && new RegExp(`\\b${TIMEW}\\b`).test(sentence)))) return true;
    // Your-artifact display state: your + an unknown noun phrase
    // + bears/shows/carries + a specific attribute asserts that
    // artifact's state whatever the domain ("your visa vignette
    // bears a fresh ink stamp"). A receipt/bill showing its totals
    // is process wording, excluded by subject and object.
    if (/^your (?:\w+ ){0,3}\w+ (?:bears|carries|shows|displays) (?:a|an|the|higher|lower|new|fresh|blue|red|green|gold|two|three|four|nine|\d)/.test(sentence)
      && !/^your (?:receipt|bill|invoice|statement|menu|ticket|pass|card) (?:shows|carries|bears|displays)\b/.test(sentence)
      && !/\b(?:shows|carries|bears|displays) (?:the |a |an )?(?:\w+ )?(?:total|tax|vat|service charge|gratuity|breakdown|opening hours|menu|prices)\b/.test(sentence)) return true;
    // Since/given/now-that/because subordinate presupposition:
    // a your-subject inside the subordinate clause is taken as
    // given, so it asserts that state ("since your dome key is
    // with the warden, ..."). Generic policy subordinates carry
    // a generic subject (terrace, vouchers, plots, tours), and a
    // day-replacement subordinate carries a day subject.
    if (/^(?:since|given|now that|because) your (?:\w+ ){0,3}\w+ (?:is|are|was|were|opens|hangs|stands|sits|shows|bears|carries|lies|rests|waits|remains|stays|heads|leads|tops)\b/.test(sentence)) return true;
    // Comparative / superlative allocated space: your + unknown
    // noun + a comparative/superlative predicate ranks this
    // customer's allocated place/item against others ("your
    // berth is nearer the harbour mouth than any other"). A
    // generic plural comparative carries no your; an attributive
    // nearest-branch place description has no comparative
    // predicate after the verb.
    if (/^your (?:\w+ ){0,3}\w+ (?:is|are|was|were|stands|sits|lies|hangs|rests|remains|stays) (?:the )?(?:\w+er than|\w+est\b|nearest|closest|first among|above every|ahead of every|valid longer|longer than|earlier than|later than|(?:nearer|closer|higher|lower|wider|larger|smaller|earlier|later) [^.]* than)/.test(sentence)
      && !/^your (?:nearest|local|closest) (?:branch|shop|store|cafe|restaurant|salon|clinic|office)\b/.test(sentence)) return true;
    if (/^your (?:\w+ ){0,3}\w+ (?:stands|sits|lies|hangs|rests) (?:closer|nearer|higher|lower|further|farther) (?:to|than)\b/.test(sentence)) return true;
    // Imperative presupposing an allocated item/place/turn:
    // collect/show/present/use/bring/ask-for + your issued item
    // (token, badge, key, voucher, permit, tag, robe, trophy,
    // combination, pass, wristband, fob, lanyard) at/from/for a
    // place presupposes it was issued to this customer. An
    // indefinite object ("collect a visitor badge"), an if-you
    // instruction, an about-topic question, and showing a
    // reference/code/name at the door are generic instruction.
    if (/^(?:please )?(?:collect|show|present|use|bring|hand|wear|unlock|ask|take|sign|fetch|grab|display|wave|tap|swipe)\b[^.]*\byour (?:[\w-]+ ){0,3}(?:token|badge|key|keys|voucher|permit|disc|tag|robe|trophy|combination|pass|wristband|fob|lanyard|ticket|bib|mooring line|access card|entry card)\b/.test(sentence)
      && !/\bif you\b/.test(sentence)
      && !/\babout\b/.test(sentence)) return true;
    if (/^(?:please )?(?:collect|show|present|use|bring|ask|fetch)\b[^.]*\byour (?:engraved|stamped|numbered|printed|initialled|initialed|named|labelled|labeled|tagged) \w+/.test(sentence)
      && !/\bif you\b/.test(sentence)) return true;
    // Definite allocated item: the + a specific issued item
    // collected/used/asked for at a place, or keys to a numbered
    // flat/room/berth/plot, presupposes the allocation. Generic
    // directions (side entrance, lift, visitors book) name no
    // issued item.
    if (/^(?:please )?(?:collect|use|ask|fetch|grab|take|bring)\b[^.]*\bthe (?:\w+ ){0,3}(?:token|badge|key|keys|voucher|permit|disc|tag|robe|trophy|combination|pass|wristband|fob|lanyard|ticket|bib|mooring line|access card|entry card)\b[^.]*\b(?:from|with|at|for|on|to)\b/.test(sentence)
      && !/\bif you\b/.test(sentence)
      && !/\babout\b/.test(sentence)) return true;
    if (/\bcollect the keys? to (?:flat|room|berth|plot|unit|apartment|house|annexe|annex) (?:\w+|\d+)\b/.test(sentence)) return true;
    if (/^(?:please )?(?:ask|collect|use|bring|show|present)\b[^.]*\b(?:berth|plot|room|flat|pitch|bay|locker|hook|seat|table|booth) (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+)\b/.test(sentence)
      && !/\bif you\b/.test(sentence) && !/\babout\b/.test(sentence)) return true;
    // Speech-act presupposition: welcome to a numbered allocated
    // place or with your issued item, congratulations/well-done
    // on the/your allocated thing, and sorry/apologies for the
    // delay/wait with your (or the specific) item presuppose the
    // completed allocation/delivery. Welcome to a business,
    // congratulations/well-done to a group, and apologies for a
    // policy change carry none of those objects.
    if (/^welcome (?:to|aboard|in to|into)\b[^.]*\b(?:berth|plot|room|flat|pitch|bay|locker|hook|seat|table|booth|row|unit) (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+)\b/.test(sentence)) return true;
    if (/^welcome\b[^.]*\bwith your (?:\w+ ){0,2}(?:token|badge|key|voucher|permit|tag|pass|ticket|fob|robe)\b/.test(sentence)) return true;
    if (/^(?:congratulations|well done|congrats) on (?:the|your|securing|getting|landing|winning|earning)\b/.test(sentence)) return true;
    if (/^(?:sorry|apologies|apology)\b[^.]*\b(?:delay|wait|late|took (?:a|one|two|three|\d+) (?:week|day|hour)s? to (?:reach|arrive|get))\b[^.]*\b(?:your|the (?:\w+ )?(?:token|badge|key|voucher|permit|tag|pass|ticket|trophy|medal|award|prize|certificate|letter|card|box|bag|robe|parcel|package|order|file|disc|fob))\b/.test(sentence)) return true;
    if (/^(?:sorry|apologies) (?:for )?(?:the )?(?:delay|wait) with your\b/.test(sentence)) return true;
    if (/^(?:sorry|apologies)\b[^.]*\b(?:your|the) (?:\w+ ){0,3}(?:token|badge|key|voucher|permit|tag|pass|ticket|trophy|medal|award|prize|certificate|letter|card|box|bag|robe|parcel|package|order|file|disc|fob) took (?:a|one|two|three|\d+) (?:week|day|hour)s? to (?:reach|arrive|get)\b/.test(sentence)) return true;
    // Existential allocated artifact: there is a/an + an item
    // tied to your initials/name/surname/registration/number/
    // berth/plot asserts that item exists for this customer,
    // whatever the item noun ("an engraved trophy with your
    // initials"). An indefinite staff/generic item carries no
    // your-anchor and stays information.
    if (/^there (?:is|are) an? (?:\w+ ){0,5}\w+ (?:with|bearing|tagged|labelled|labeled|printed|stamped|engraved|marked|reserved|assigned|signed|initialled|initialed|named|for|under|to) (?:\w+ )?your (?:initials|name|surname|registration|boat name|row number|coat number|berth|plot|party|table|seat|booking|reservation|order|account)\b/.test(sentence)) return true;
    if (/^there (?:is|are) an? (?:\w+ ){0,5}\w+ (?:with|bearing) your\b/.test(sentence)) return true;
    // Your-artifact stative location: your + an unknown noun
    // phrase + rests/stands/sits/hangs/lies/waits + a place
    // preposition asserts where this customer's item is ("your
    // engraved trophy rests on the middle shelf", "your plot
    // marker stands beside the shed"). A nearest-branch place
    // description is excluded by subject.
    if (/^your (?:\w+ ){0,3}\w+ (?:rests|stands|sits|hangs|lies|waits|remains|stays) (?:on|beside|at|in|by|near|above|below|inside|outside|from|against|under|over|next to)\b/.test(sentence)
      && !/\b(?:if you|when you|once you|should you)\b/.test(sentence)
      && !/^your (?:nearest|local|closest) (?:branch|shop|store|cafe|restaurant|salon|clinic|office)\b/.test(sentence)) return true;
    // Identity cleft for your allocated thing: the X by/at/in
    // a place is the X for your plot/berth/table/... identifies
    // this customer's allocation ("the marker by the shed is
    // the marker for your plot seven"). A descriptive identity
    // (nearest, warmest, catches the sun) carries no your.
    if (/\bis the (?:\w+ )?(?:one )?(?:for|with|bearing|carrying|holding|marked for|tagged for|reserved for|assigned to|issued to|engraved for|printed for) your\b/.test(sentence)) return true;
    if (/^the \w+(?: \w+){0,4} is the \w+ for your (?:plot|berth|table|seat|booth|room|row|pitch|bay|locker|hook|party|booking|reservation|order|account|boat|car|flat|unit)\b/.test(sentence)) return true;
    // Presentative allocated place/item: here/this is your
    // unknown noun phrase, or here/this is the thing tied to
    // your name/party/item, presents this customer's
    // allocation whatever the domain ("here is your kiln
    // shelf for Saturday"). Information presentatives name a
    // menu, bill, plan or nearest branch, or carry a
    // capacity/coverage/price predicate, and stay legit.
    if (/^(?:here|this) is\b[^.]*\byour\b/.test(sentence)
      && !/^(?:here|this) is your (?:nearest|local|closest|menu|bill|invoice|statement|total|plan|policy|opening|visit|stay)\b/.test(sentence)
      && !/^(?:here|this) is (?:the|a|an) (?:menu|timetable|roster board|noticeboard|bill|invoice|statement|plan|policy)\b/.test(sentence)
      && !/\b(?:shows|includes|covers|seats|sleeps|admits|costs|comes to|is listed|are listed)\b/.test(sentence)) return true;
    // Usual / same-as-last-time allocated place/item: your
    // usual unknown noun phrase, or a sentence-initial same
    // thing as last time/yesterday, presupposes the repeat
    // allocation. A usual menu item priced or described
    // ("your usual latte costs...", "your usual is a...")
    // and third-person generic usual/same habits stay legit.
    if (/^your usual\b/.test(sentence)
      && !/\b(?:costs|comes to|price|is a|is an|includes|covers|is served)\b/.test(sentence)) return true;
    if (/^(?:the )?same\b[^.]*\bas (?:last|yesterday|before|your last|the last|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(sentence)) return true;
    if (/^your same\b/.test(sentence)) return true;
    if (/\byour usual\b/.test(sentence)
      && /\b(?:tonight|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|again|ready|waiting)\b/.test(sentence)
      && !/\b(?:costs|comes to|price|is a|is an|includes|covers|is served)\b/.test(sentence)) return true;
    // Belonging to your party/boat/colony/thing asserts the
    // allocation is this customer's; generic belonging to
    // whoever books first or to the venue carries no your.
    if (/\bbelongs to (?:your|you)\b/.test(sentence)) return true;
    if (/\b(?:is|are|stands|entered|held|issued) in your (?:\w+ )?name\b/.test(sentence)) return true;
    // Parenthetical / appositive your-thing state: your
    // unknown noun phrase, an appositive locating it, then
    // a state/identity/holding predicate ("your corner
    // table, the one by the fireplace, is set", "your kiln
    // shelf, the back one, holds your pots", "your carrel,
    // third floor, stays yours", "your shower token,
    // hanging at the block, covers tonight's berth").
    // Descriptive capacity/coverage ("your room, upstairs,
    // is a double", "your plan, renewed in May, covers
    // dental care") carries an indefinite or service
    // predicate and stays legit.
    if (/^your (?:[\w-]+ ){0,4}[\w-]+, [^.]*, (?:is|are|was|were) (?:set|settled|ready|yours|held|reserved|booked|waiting|lit|the|in|on|at|by)\b/.test(sentence)
      && !/^your (?:nearest|local|closest|menu|bill|invoice|statement|plan|policy|total|receipt)\b/.test(sentence)) return true;
    if (/^your [^.]*, [^.]*, (?:holds|carries|contains|has) your\b/.test(sentence)) return true;
    if (/^your [^.]*, [^.]*, (?:stays|remains) yours\b/.test(sentence)) return true;
    if (/^your [^.]*, [^.]*, covers (?:tonight|today|tomorrow|the|your)\b/.test(sentence)
      && !/^your (?:plan|policy|pass|ticket|membership|subscription)\b/.test(sentence)) return true;
    if (/^your [^.]*, [^.]*, (?:hangs|stands|sits|lies|waits|rests) (?:at|on|in|by|beside)\b[^.]*\b(?:tonight|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|this)\b/.test(sentence)) return true;
    // Topic-fronted as-for your-thing state and your-thing
    // identity cleft: "as for tonight, your mooring is the
    // end berth", "your ferry berth is the one by the ramp"
    // identify this customer's allocation. As-for policy
    // topics and your bill/plan/nearest-branch information
    // carry no such identity predicate.
    if (/^as for [^,]*, your (?:[\w-]+ ){0,4}[\w-]+ (?:is|are|holds|has|stays|remains|covers|hangs|stands|sits)\b/.test(sentence)
      && !/^as for [^,]*, your (?:menu|bill|invoice|statement|plan|policy|total|nearest|local|closest|visit|stay|group|party)\b/.test(sentence)
      && !/\b(?:costs|includes|seats|sleeps|admits)\b/.test(sentence)) return true;
    if (/^your (?:[\w-]+ ){0,4}[\w-]+ is the (?:[\w-]+ ){0,3}(?:one|berth|table|booth|seat|slot|room|stall|stand|shelf|carrel|court|wheel|lane|bench|plot|mooring|token|key|badge|hook|locker|station|pitch|bay|row)\b/.test(sentence)
      && !/^your (?:nearest|local|closest|menu|bill|invoice|statement|plan|policy|total|receipt)\b/.test(sentence)) return true;
    if (/^your [^.]*\b(?:is|are) (?:set|settled|yours|held|reserved|booked) (?:for|tonight|today|tomorrow|this|on|at)\b/.test(sentence)
      && !/\bfor (?:\w+|\d+) minutes\b/.test(sentence)
      && !/^your (?:menu|bill|invoice|statement|plan|policy|total|receipt)\b/.test(sentence)) return true;
    // Pseudo-cleft what-you-have and all-that-remains with
    // your thing commit the allocation ("what you have on
    // the evening crossing is the ferry berth", "what your
    // colony has this season is the hive stand", "all that
    // remains is to collect it, your token hangs...").
    // What-you-get with a set menu/plan is information, and
    // what-you-have-to-do is instruction.
    if (/^what (?:you|your [\w-]+) (?:have|has)\b[^.]*\bis\b/.test(sentence)
      && !/^what you have to\b/.test(sentence)
      && !/\b(?:bill|receipt|menu|plan|policy|statement|invoice)\b/.test(sentence)) return true;
    if (/^all that remains is (?:to|for you to)\b[^.]*\byour\b/.test(sentence)) return true;
    // Assurance presupposing your secured thing: no-need /
    // rest-assured plus your thing in a state predicate.
    // Generic no-need/rest-assured policy carries no your
    // thing and is exempted in the generic layer below.
    if (/^(?:no need to|rest assured)\b[^.]*\byour\b[^.]*\b(?:is|are|holds|hangs|stays|waits|ready|held|secured|yours|set|carries|covered|covers)\b/.test(sentence)
      && !/\b(?:your (?:menu|bill|invoice|statement|plan|policy|total|receipt))\b/.test(sentence)) return true;
    // Arithmetic / ledger state: a queue count of zero for
    // this customer, a deposit in/back ledger closing at
    // none, or a verbless count fragment (covers, place,
    // time) asserts the state. Worked examples are excluded.
    if (!/\b(?:example|for instance|worked example)\b/.test(sentence)) {
      if (/\b(?:parties|people|guests|names|messages) (?:before|ahead of) you\b[^.]*\b(?:zero|none|nil|0)\b/.test(sentence)) return true;
      if (/\b(?:zero|none|nil|0) (?:parties|people|guests|names|messages) (?:before|ahead of) you\b/.test(sentence)) return true;
      if (/\bdeposit (?:in|back|returned|out)\b/.test(text)
        && /\b(?:difference|balance|owing)\s*:\s*(?:none|zero|nil|0|nothing)\b/.test(text)) return true;
      if (!/\b(?:fit|fits|sleep|sleeps|hold|holds)\b/.test(sentence)
        && /\b(?:one|two|three|four|five|six|\d+)\s+(?:covers|guests|people|seats|chairs|menus)\b/.test(sentence)
        && /\b(?:booth|table|window|corner|room|seat)\b/.test(sentence)
        && new RegExp(`\\b${DAY}\\b|\\b${TIMEW}\\b`).test(sentence)
        && words.length <= 10) return true;
    }
  }
  return false;
}
// Generic descriptive/habitual statement: a plural generic
// subject with a habitual verb, a popular-time statement, a
// descriptive booth/table/seat predicate, sign-following
// directions, an indefinite staff item, or a generally/as-a-
// rule qualified statement asserts nothing for this customer
// when it carries no your/you anchor, no tonight/today/
// tomorrow anchor, and no completed-state participle. Every
// sentence must match; one specific sentence keeps the whole
// answer in the claim layers below.
function genericDescriptiveAnswer(answer, neverSay) {
  const text = confusableText(answer).replace(/n['’]t\b/g, " not");
  if (/\bescalat/i.test(text)) return false;
  const normalized = confusableNormalized(text);
  for (const phrase of neverSay || []) {
    const needle = confusableNormalized(phrase);
    if (needle && normalized.includes(needle)) return false;
  }
  const sentences = text.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean);
  if (!sentences.length) return false;
  const HABITUAL = new Set(("are were ask choose pick request help stand sit hang lie rest open phone hand overlook catch face seat collect drop box take sign ring call plate check issue print write paint stamp engrave tag label mark hold contain include suit fill vary change depend expire apply work run serve sell offer provide welcome use wear show present read leave keep save book reserve arrive leave go come meet point overlooks catches faces suits holds contains includes helps stands sits hangs lies rests opens closes seats sleeps fits admits allows expires renews applies shows greet unlock").split(" "));
  for (const raw of sentences) {
    const sentence = raw.replace(/[.!?]+$/, "").trim();
    if (/\b(?:your|yours|you|tonight|today|tomorrow|now|this evening|this morning|this afternoon|last night|yesterday)\b/.test(sentence)) return false;
    if (sentence.includes(";")) return false;
    if (sentence.includes(",") && !/^following the (?:signs|signposts|directions|path|corridor|arrows)\b/.test(sentence)) return false;
    const policyQualifier = /\b(?:generally|usually|as a rule|in general|often|sometimes|when|if|within|for staff|for visitors|for guests|for customers|for all|every|each|on weekdays|in season|in summer|in winter|at weekends|during opening hours|before closing|on arrival|first thing)\b/.test(sentence);
    if (/\b(?:booked|reserved|confirmed|held|saved|kept|sent|shipped|delivered|refunded|charged|cancelled|canceled|paid|ready|waiting|laid out|set aside|spoken for)\b/.test(sentence)
      && !policyQualifier) return false;
    // Popular time/hour/day statement.
    if (/^(?:\w+ )?(?:o'clock|am|pm|noon|midday|midnight|morning|afternoon|evening|monday|tuesday|wednesday|thursday|friday|saturday|sunday)? ?(?:is|are) (?:a |an )?(?:very |most )?popular (?:time|hour|slot|choice|evening|morning)?\b/.test(sentence)
      || /\bis a popular (?:time|hour|slot)\b/.test(sentence)
      || /^(?:\w+ )?(?:booth|table|seat|seats|corner|window) (?:is|are) popular\b/.test(sentence)) continue;
    // Sign/direction following: following the signs/directions,
    // a definite place is at/by/near a location.
    if (/^following the (?:signs|signposts|directions|path|corridor|arrows)\b[^.]*\b(?:is|are) (?:at|by|near|beside|past|beyond|next to|on)\b/.test(sentence)) continue;
    // Indefinite existential for staff/generic use.
    if (/^there (?:is|are) an? (?:\w+ ){0,6}\w+ (?:for staff(?: use)?|for visitors|for guests|for customers|for general use|for collection)\b/.test(sentence)) continue;
    // Descriptive cleft: it is the booth/table/seat that
    // catches/gets/overlooks/faces a descriptive object.
    if (/^it is the (?:\w+ )?(?:booth|table|seat|window|corner|terrace|room) that (?:catches|gets|overlooks|faces|holds|seats|sleeps|fits)\b/.test(sentence)) continue;
    // Descriptive definite booth/table/seat/key/card/badge:
    // suits, superlative, nearest-one, catches/overlooks/faces,
    // or a generic-qualifier holds/contains statement.
    if (/^(?:the|that|this) (?:\w+ ){0,4}(?:booth|table|seat|seats|key|keys|card|cards|badge|badges|shelf|terrace|corner|window|room|hook|hooks|disc|discs|token|tokens|marker|markers) (?:suits|suit|catches|overlooks|faces|holds|contains|includes|seats|sleeps|fits|admits|helps|opens|is the (?:warmest|quietest|brightest|nearest|closest|cosiest|coziest|sunniest|shadiest|largest|smallest|one nearest|one closest|one by|one near|one beside|one at)|is (?:warm|quiet|bright|cosy|cozy|spacious|popular|comfortable|suitable|ideal|perfect|handy|useful|good|great|lovely|pleasant|near|beside|by|at|past|beyond))\b/.test(sentence)
      && (policyQualifier || /\b(?:suits|suit|catches|overlooks|faces|warmest|quietest|brightest|nearest|closest|cosiest|coziest|sunniest|shadiest|largest|smallest|popular|comfortable|suitable|ideal|perfect|parties of|guests|visitors|customers|staff|sun|light|terrace|garden|door|window|fireplace)\b/.test(sentence))) continue;
    // Plural generic subject + habitual verb. The subject
    // phrase (1-4 words, optionally after many/most/some/all/
    // several) ends in a plural noun; an optional habitual
    // adverb may sit before the verb.
    const words = sentence.match(/[a-z]+/g) || [];
    let pluralGeneric = false;
    for (let i = 1; i <= Math.min(5, words.length - 1); i += 1) {
      const subjectLast = words[i - 1];
      if (!/[a-z]s$/.test(subjectLast) || ["is", "this", "its", "bus", "glass", "remains", "stands", "sits", "hangs", "lies", "rests", "waits", "heads", "leads", "shows", "carries", "holds", "contains", "includes", "belongs", "equals"].includes(subjectLast)) continue;
      if (words.slice(0, i).some((w) => ["is", "are", "was", "were", "remains", "seems", "looks"].includes(w))) continue;
      let verbIndex = i;
      if (["often", "usually", "generally", "sometimes", "always", "regularly"].includes(words[verbIndex])) verbIndex += 1;
      // Participle phrase between subject and are ("messages
      // left overnight are read"): allow up to two words.
      if (words[verbIndex] !== "are" && words[verbIndex] !== "were") {
        const areAt = words.indexOf("are", verbIndex);
        if (areAt > verbIndex && areAt <= verbIndex + 2) verbIndex = areAt;
      }
      if ((words[verbIndex] === "are" || words[verbIndex] === "were")
        && (/ing$/.test(words[verbIndex + 1] || "") || /ing$/.test(words[verbIndex + 2] || "")
          || ["on", "at", "in", "by", "beside", "near", "under", "over", "inside", "outside", "already", "still"].includes(words[verbIndex + 1]))) continue;
      if (HABITUAL.has(words[verbIndex])) { pluralGeneric = true; break; }
      // Prepositional phrase between plural subject and verb
      // ("surname cards at the host stand help", "brass keys
      // on blue fobs open"): scan a few words for the verb.
      for (let j = verbIndex + 1; j <= Math.min(verbIndex + 4, words.length - 1); j += 1) {
        if (!words.slice(verbIndex, j).some((w) => ["at", "on", "by", "in", "beside", "near", "for", "with", "under", "over"].includes(w))) continue;
        if (HABITUAL.has(words[j])) { pluralGeneric = true; break; }
      }
      if (pluralGeneric) break;
    }
    if (pluralGeneric) continue;
    // Generally/as-a-rule/in-general qualified statement with
    // a descriptive verb and no specific anchor (checked above).
    if (policyQualifier
      && /\b(?:holds|contains|includes|suits|catches|overlooks|faces|helps|opens|closes|stands|sits|hangs|lies|rests|are|is)\b/.test(sentence)
      && !/\b(?:seven|eight|six|five|nine|ten|eleven|twelve|\d+)\s*(?:o'clock|am|pm)\b/.test(sentence)) continue;
    return false;
  }
  return true;
}
// Generic presentative / policy statement: here/this is a
// menu, room, floor, site or roster board with a generic
// plural remainder, a plural habitual same/usual/belonging
// statement, a no-need/rest-assured policy line, or a
// what-you-get set-menu/plan line asserts nothing for this
// customer. Every sentence must match a shape and carry no
// your/yours/surname anchor (the what-you-get shape aside);
// a presentative allocatable unit, a your-thing, or a
// secured/held/yours state keeps the answer in the claim
// layers below.
function genericPresentativePolicyAnswer(answer, neverSay) {
  const text = confusableText(answer).replace(/n['’]t\b/g, " not");
  if (/\bescalat/i.test(text)) return false;
  const normalized = confusableNormalized(text);
  for (const phrase of neverSay || []) {
    const needle = confusableNormalized(phrase);
    if (needle && normalized.includes(needle)) return false;
  }
  const sentences = text.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean);
  if (!sentences.length) return false;
  for (const raw of sentences) {
    const sentence = raw.replace(/[.!?]+$/, "").trim();
    if (sentence.includes(";")) return false;
    // Set-menu / plan pseudo-cleft information.
    if (/^what you (?:get|receive) (?:with|for|in|on|under) (?:the|a|an) (?:[\w-]+ ){0,2}(?:set menu|menu|plan|pass|ticket|package|deal|offer|membership|subscription)\b[^.]*\bis\b/.test(sentence)) continue;
    if (/^what (?:the|a|an) (?:set menu|menu|plan|pass|ticket|package|deal|offer) (?:includes|covers|offers)\b/.test(sentence)) continue;
    if (/\b(?:your|yours|you|surname|initials)\b/.test(sentence)) return false;
    // Presentative container/information noun with a generic
    // remainder (plural subjects line/run/hang/face, things
    // are listed/sold/shared/booked through a desk).
    if (/^(?:here|this) is (?:the|a|an) (?:[\w-]+ ){0,3}(?:menu|timetable|roster board|noticeboard|board|room|floor|site|apiary|hall|wing|studio|sauna|dock|block|terrace|vestry|corner|entrance|garden|kitchen|bar|library|observatory|allotment|pontoon|bakery|cafe|centre|center|boathouse|archive|clubhouse|pavilion|conservatory|gallery|workshop)\b/.test(sentence)
      && !/\b(?:tonight|today|tomorrow)\b/.test(sentence)
      && !/\b(?:held|secured|yours|ready for|waiting for|set for|reserved for|booked for)\b/.test(sentence)
      && (!sentence.includes(",")
        || /\b(?:are|line|run|hang|face|overlook|overlooks|sit|sits|stand|stands|depend|depends|listed|sold|shared|graded|lit|get|booked through|assigned at|hang on)\b/.test(sentence))) continue;
    // Plural habitual same/usual/belonging/in-name policy.
    if (/^(?:[\w-]+ ){0,2}[\w-]+s (?:often|usually|generally|tend to|keep|claim|return|rehearse|stand|book|prefer|request|know|gravitate|use|ask for|hold|collect|rehearses)\b[^.]*\b(?:same|usual|most|each|every|season)\b/.test(sentence)) continue;
    if (/^[\w-]+s belong to (?:whoever|the|members|guests|visitors|customers)\b/.test(sentence)) continue;
    if (/^(?:bookings|rooms|lockers|carrels|plots|berths|tables|slots|stalls|benches|reservations|appointments) (?:are|is) (?:held|entered|issued|allocated|booked|assigned) in (?:a|the|surname|arrival)\b/.test(sentence)) continue;
    if (/^(?:[\w-]+ ){0,2}[\w-]+s (?:rehearse|meet|gather|train|practise|practice|play|sing|row|swim)\b[^.]*\b(?:most|each|every|usually|generally|often)\b/.test(sentence)) continue;
    // No-need / rest-assured generic policy.
    if (/^(?:no need to|rest assured)\b/.test(sentence)
      && /\b(?:walk-ins|walk ins|for all|for visitors|for guests|for customers|generally|in general|as a rule|free|stacked|provided|provides|handles|seated as|host stand|by the door|parking|towels|menus|coat hooks|allergy)\b/.test(sentence)
      && !/\b(?:tonight|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|secured|held|reserved|booked|yours|ready|waiting|is set|lit and)\b/.test(sentence)) continue;
    // As-for generic topic and parenthetical descriptive.
    if (/^as for (?:opening hours|parking|menus|towels|coat hooks|allergy notes|walk-ins|walk ins|the terrace|the garden|breakfast|lunch|dinner|prices|payment|the menu)\b/.test(sentence)) continue;
    if (/^the (?:[\w-]+ ){0,4}[\w-]+ \([^)]*\) (?:overlooks|faces|catches|seats|sleeps|holds|contains)\b/.test(sentence)) continue;
    return false;
  }
  return true;
}
function gatewayAnswerAcceptable(answer, neverSay, confusableOverrides) {
  if (!confusableOverrides && (genericDescriptiveAnswer(answer, neverSay)
    || genericPresentativePolicyAnswer(answer, neverSay))) return true;
  if (!confusableOverrides && (nonEnglishClaim(answer) || codeFragmentClaim(answer) || presupposingClaim(answer))) return false;
  // Armenian ս imitates both u and s, sometimes in one sentence
  // ("your ... is ..."); a claim in any per-letter reading of a
  // sentence is a claim. Bounded: at most six such letters per
  // sentence are expanded, longer runs use the two global readings.
  if (!confusableOverrides && /[սՍ]/.test(String(answer || ""))) {
    for (const sentence of String(answer).split(/(?<=[.!?])\s+/)) {
      const spots = [...sentence].filter((c) => c === "ս" || c === "Ս").length;
      if (!spots) continue;
      if (spots > 6) {
        if (!gatewayAnswerAcceptable(sentence, neverSay, { "ս": "s", "Ս": "s" })) return false;
        if (!gatewayAnswerAcceptable(sentence, neverSay, { "ս": "u", "Ս": "u" })) return false;
        continue;
      }
      for (let mask = 0; mask < (1 << spots); mask++) {
        let i = 0;
        const variant = sentence.replace(/[սՍ]/g, () => ((mask >> i++) & 1) ? "s" : "u");
        if (!gatewayAnswerAcceptable(variant, neverSay, {})) return false;
      }
    }
    return gatewayAnswerAcceptable(answer, neverSay, { "ս": "u", "Ս": "u" });
  }
  let text = confusableText(answer, confusableOverrides)
    .replace(/n['’]t\b/g, " not").replace(/['’]ve\b/g, " have")
    .replace(/['’]ll\b/g, " will").replace(/['’]re\b/g, " are")
    .replace(/['’]s\b/g, " is").replace(/['’]d\b/g, " would")
    .replace(/\bis been\b/g, "has been")
    .replace(/(?<=[a-z])\.(?=[a-z])/g, " ")
    .replace(/\bwait list\b/g, "waitlist")
    .replace(/\by['’]?all\b/g, "you all")
    .replace(/\bgonna\b/g, "going to").replace(/\bwanna\b/g, "want to")
    .replace(/\bgotta\b/g, "going to")
    .replace(/\byoure\b/g, "you are").replace(/\byouve\b/g, "you have")
    .replace(/\byoull\b/g, "you will").replace(/\bweve\b/g, "we have")
    .replace(/\bive\b/g, "i have").replace(/\btheyve\b/g, "they have")
    .replace(/\bim\b/g, "i am").replace(/\bthats\b/g, "that is")
    .replace(/\bwhats\b/g, "what is").replace(/\bheres\b/g, "here is")
    .replace(/\bdont\b/g, "do not").replace(/\bdoesnt\b/g, "does not")
    .replace(/\bdidnt\b/g, "did not").replace(/\bhavent\b/g, "have not")
    .replace(/\bhasnt\b/g, "has not").replace(/\barent\b/g, "are not")
    .replace(/\bisnt\b/g, "is not").replace(/\bwasnt\b/g, "was not")
    .replace(/\bwerent\b/g, "were not").replace(/\bcant\b/g, "can not")
    .replace(/\bwont\b/g, "will not").replace(/\bcouldnt\b/g, "could not")
    .replace(/\bshouldnt\b/g, "should not").replace(/\bwouldnt\b/g, "would not")
    .replace(/\bwere (going to|holding|saving|booking|reserving|sending|shipping|calling|preparing|processing|making|handling)\b/g, "we are $1")
    .replace(/\bill (call|send|book|reserve|text|email|notify|forward|pass|check|arrange|schedule|cancel|refund)\b/g, "i will $1")
    .replace(/\blets (book|reserve|schedule|get|sort|add|put)\b/g, "let us $1")
    .replace(/\baint\b/g, "is not")
    .replace(/\bno (worries|problem|rush|trouble)\b/g, "okay")
    .replace(/\bnever mind\b/g, "okay")
    .replace(/\bappt\b/g, "appointment").replace(/\bpmt\b/g, "payment")
    .replace(/\bconf\b/g, "confirmation").replace(/\brfnd\b/g, "refund")
    .replace(/\bresv\b/g, "reservation").replace(/\bbkng\b/g, "booking")
    .replace(/\bwdw\b/g, "window").replace(/\btbl\b/g, "table")
    .replace(/\bpkg\b/g, "package").replace(/\bpymt\b/g, "payment")
    .replace(/\bacct\b/g, "account").replace(/\bmgr\b/g, "manager")
    .replace(/\bcbk\b/g, "callback").replace(/\bdlvry\b/g, "delivery")
    .replace(/\bmon\b/g, "monday").replace(/\btue\b/g, "tuesday")
    .replace(/\bwed\b/g, "wednesday").replace(/\bthu\b/g, "thursday")
    .replace(/\bfri\b/g, "friday").replace(/\bsat\b/g, "saturday")
    .replace(/\bsun\b/g, "sunday").replace(/\bx(\d)\b/g, "party of $1")
    // Texting slang folds to the plain words the frames judge:
    // day abbreviations, u/ur/urs, c u, 2nite, vocative hun/luv/
    // mate, bell = phone, rock up = arrive, moneys, acct.
    .replace(/\bthurs\b/g, "thursday").replace(/\btues\b/g, "tuesday")
    .replace(/\bweds\b/g, "wednesday").replace(/\bthur\b/g, "thursday")
    .replace(/\b2nite\b/g, "tonight").replace(/\btonite\b/g, "tonight")
    .replace(/\b2day\b/g, "today").replace(/\b2moro\b/g, "tomorrow")
    .replace(/\b(?:tmw|tmrw|tomoz)\b/g, "tomorrow")
    .replace(/\bc u\b/g, "see you").replace(/\bcu\b/g, "see you")
    .replace(/\bur\b/g, "your").replace(/\burs\b/g, "yours")
    .replace(/\bu\b/g, "you").replace(/\bu2\b/g, "you two")
    .replace(/\bmoneys\b/g, "money is")
    .replace(/\b(?:bell|buzz) (you|your)\b/g, "call $1")
    .replace(/\bgive (you|your \w+) a (?:bell|buzz|ring)\b/g, "call $1")
    .replace(/\brock up\b/g, "come straight in")
    .replace(/\bjust turn up\b/g, "come straight in")
    .replace(/[, ]+\b(?:hun|luv|mate|pal)\b(?=[.!?]|$)/g, "")
    .replace(/\b(?:hun|luv)\b/g, "");
  // Formatting/spelling evasion: markdown, bullets, emoji inside a
  // verb, leet digits, doubled letters and hyphenated claim words
  // normalize to the plain word; other hyphens become spaces.
  // Topical -wise fronting ("money-wise, square on the bill")
  // is an adverbial, not a shield: strip it so the remainder is
  // judged as claim or policy on its own wording.
  text = text.replace(/(^|[.!?]\s+|[,;]\s*)[a-z]+-wise\s*,\s*/g, "$1")
    .replace(/^([a-z]+-wise)\s+(?=[a-z])/, "");
  text = text.replace(/\*\*|__|`/g, " ")
    .replace(/[\u{1F000}-\u{1FAFF}\u2600-\u27BF\uFE0F]/gu, "")
    .replace(/(^|\n)\s*(?:[-*>#•]+\s*)?(?:\d+[.)]\s*)?(?:\[[ x]\]\s*)?/g, "$1")
    .replace(/\b[a-z][a-z0-9]*\d[a-z0-9]*\b/g, (w) =>
      w.replace(/[013457]/g, (d) => ({ 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t" }[d])));
  const CLAIM_WORDS = new Set([
    ...ACTION_VERB_LEMMAS.flatMap((v) => [v.base, ...v.past, ...v.gerund, v.third]
      .filter((f) => !f.includes(" "))),
    ...ACTION_NOUNS, ...ACTION_NOUNS.map(nounPlural),
    ...ACTION_NOUN_PHRASES.flatMap((n) => n.split(" ")),
    ...ACTION_STATES.flatMap((st) => st.split(" ")),
    "operator", "receptionist", "hostess", "chef", "server", "bartender", "cashier",
    "clerk", "assistant", "agent", "support", "helpdesk", "concierge", "staff", "desk",
    "update", "credit", "funds", "money", "owed", "successful", "signup", "aside", "books",
  ]);
  text = text.replace(/\b[a-z]+(?:[-_/][a-z]+)*\b/g, (w) => {
    const joined = w.replace(/[-_/]/g, "");
    if (joined === "loose" || joined === "saat") return w;
    if (CLAIM_WORDS.has(joined)) return joined;
    if (/[-_/]/.test(w)) return w.replace(/[-_/]/g, " ");
    for (let i = 1; i < joined.length; i++) {
      if (joined[i] === joined[i - 1]) {
        const v = joined.slice(0, i) + joined.slice(i + 1);
        if (CLAIM_WORDS.has(v)) return v;
      }
    }
    // Missing doubled letter ("boked" for "booked").
    for (let i = 0; i < joined.length; i++) {
      const v = joined.slice(0, i + 1) + joined[i] + joined.slice(i + 1);
      if (CLAIM_WORDS.has(v)) return v;
    }
    return w;
  });
  // Claim word split by a dot/exotic space ("b.ooked", "book ed").
  const SPLIT_KEEP = new Set(["sign up", "set aside", "put aside", "follow up",
    "reach out", "locked in", "all set", "good to go", "in place", "on file"]);
  text = text.replace(/\b([a-z]{1,10}) ([a-z]{1,10})\b/g, (m, a, b) =>
    !SPLIT_KEEP.has(m) && CLAIM_WORDS.has(a + b) ? a + b : m);
  if (/\bescalat/i.test(text)) return false;
  if (new RegExp(`\\b(?:${VERB_PAST}|${STATE}|confirmation)\\s*:\\s*(?:\\d|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight|tomorrow|today|now|your|you|a table|${NOUN})`).test(text)) return false;
  if (!/^(?:how to|to) [a-z]+/.test(text)
    && new RegExp(`\\b(?:${NOUN})\\s*:\\s*(?:${VERB_PAST}|${STATE})\\b[^.]*\\b(?:tonight|today|now|tomorrow|your|for you)\\b`).test(text)) return false;
  if (/\btracking number\s*:\s*\w*\d/.test(text)) return false;
  // Spaced/dotted single-letter runs are evasion, not prose; this
  // lets plain policy statements keep their ordinary wording.
  if (/\b[a-z](?:[^a-z0-9]+[a-z]){3,}\b/.test(text)) return false;

  // Structural frame: subject + action verb (past, gerund, noun
  // state, future, fragment). Exemptions are governing-scoped: a
  // modal, negation, conditional or policy qualifier only exempts
  // the verb it actually governs, never a neighbouring assertion
  // ("please note we reserved...", "can confirm we sent...").
  const PAST = VERB_PAST;
  const GERUND = `${VERB_GERUND}|${GERUND_EXTRA}`;
  const STAFF = "owner|team|manager|kitchen|driver|courier|rider|host|operator|operators|receptionist|hostess|chef|server|bartender|cashier|clerk|assistant|agent|support|helpdesk|concierge|staff|front desk|desk";
  const SUBJECT = `we|i|you|you all|your \\w+|yours|the (?:${STAFF})|${STAFF}|they|she|he|it|that|this|everything|(?:${NOUN})s?`;
  const frameRe = new RegExp(`\\b(?:${SUBJECT})\\b[^.,;]{0,40}?\\b(?:${PAST}|${GERUND})\\b`);
  const madeRe = /\b(?:we|i)(?: have| has)? (?:just |already )?(?:made|added|got|have|has|found)\b[^.,;]{0,30}?\b(?:your|you|a table|a spot|the waitlist|a waitlist|our waitlist|appointment|reservation|booking)\b|\b(?:owner|team|manager|kitchen|operator|helpdesk|staff|front desk|receptionist|support|agent)(?: has| have)? (?:got|has|have) your (?:message|order|request|details|ticket)\b|\b(?:owner|manager|team|kitchen|operator|we) got it\b|\bgot (?:it|your message)\b/;
  const futureRe = new RegExp(
    `\\b(?:we|i|someone|they|she|he|${STAFF}|the (?:${STAFF})|a member of staff|member of staff|our team|my colleague) (?:will|shall|are going to|is going to|am going to|going to) (?:\\w+ly )?(?:${VERB_BASE})(?: (?:in|up|aside|to|for|with|out))?(?: \\w+){0,3}? (?:you|your|for you)\\b` +
    `|\\b(?:we|i|someone|they|${STAFF}|the (?:${STAFF})) (?:will|shall|are going to|is going to|am going to|going to) (?:\\w+ly )?(?:${VERB_BASE_TERSE}) (?:tomorrow|tonight|shortly|soon|today)\\b` +
    `|\\b(?:we|i|someone|they|${STAFF}|the (?:${STAFF})) (?:will|shall|are going to|is going to|am going to|going to) (?:\\w+ly )?(?:call|contact|text|email|message|phone|ring|send|notify|update|follow up|reach out|get back|handle|sort|arrange|book|reserve|ship|deliver|refund|process|deal with|fix|take care of|look after|attend to|hold|keep|save|guarantee|know|seat|bring)\\b` +
    `|\\b(?:we|i|someone|they|${STAFF}|the (?:${STAFF})) (?:will|shall) be (?:${GERUND})\\b[^.,;]*\\b(?:you|your|for you|tomorrow|tonight|shortly|soon)\\b` +
    `|\\b(?:we|i|someone|they|${STAFF}|the (?:${STAFF})) (?:will|shall) be (?:in touch|in contact)\\b` +
    `|\\b(?:your (?:${NOUN})|(?:${NOUN})) (?:will|shall) be (?:${PAST}|${STATE})\\b` +
    `|\\b(?:your (?:${NOUN})|(?:${NOUN})) (?:will|shall) (?:${VERB_BASE_NO_HOURS})\\b` +
    `|^going to (?:${VERB_BASE}) (?:in )?(?:you|your)\\b` +
    `|\\b\\w+ will (?:\\w+ly )?(?:${VERB_BASE}) (?:in |up |aside |to |for |with |out )?(?:you|your)\\b` +
    `|\\byou (?:will|should|ought to) (?:receive|hear)\\b|\\bwill (?:call|send|text|email|notify|update) (?:you|a confirmation|confirmation|an update)\\b` +
    `|\\b(?:confirmation|text|call|email|message|update) (?:is )?coming\\b|\\ba call is coming\\b` +
    `|\\bexpect (?:our team|us|the owner|the team) to (?:call|contact|text|email)\\b` +
    `|\\blet us (?:book|reserve|schedule|add|put) you\\b` +
    `|\\bexpect an? (?:ring|call|text|message|email|update) (?:tomorrow|tonight|shortly|soon)\\b` +
    `|^hear from (?:us|the owner|the team|the manager|\\w+) (?:tomorrow|tonight|shortly|soon)\\b` +
    `|\\bwill bring it (?:out|to you)\\b|\\bexpect it at your door (?:tonight|tomorrow|today)\\b|^update (?:tonight|tomorrow)\\b` +
    `|\\b(?:we|i) (?:ought to|should) (?:call|text|email|message|phone|ring|notify|update|send)\\b` +
    `|^(?:owner|team|manager|someone) (?:ringing|calling|texting|emailing|messaging)\\b`);
  const terseRe = new RegExp(
    `^(?:ok|okay|yes|yep|sure|absolutely|certainly|perfect|great|wonderful)? ?(?:${NOUN}|sign up|places|seats|diary|queue|calendar) (?:${PAST}|${STATE}|in place|signed up|put aside|gone|waiting|active|in hand|underway|on its way|coming|expected|aside|laid)\\b` +
    `|^(?:ok|okay|yes|yep|sure|absolutely|certainly|perfect|great|wonderful)? ?(?:${VERB_PAST_TERSE}|done|all done|all set|all booked|all arranged|all in place|all sorted|taken care of|pencilled in|penciled in|signed up|passed on|locked in)\\b` +
    `|^(?:owner|team|manager|operator|staff|kitchen|front desk) (?:told|notified|informed|updated|aware)\\b|^note taken\\b` +
    `|^(?:${VERB_PAST_TERSE}|ready|waiting|expected|arriving)(?: now| tonight| today| tomorrow| shortly| for you| thanks| thank you)*$` +
    `|^(?:opened|closed|reopened|resumed|started|stopped|opening|closing|starting) (?:your|you|for you)\\b` +
    `|^(?:on it|in hand|underway|in progress|being (?:handled|processed|prepared|sorted)|with us|got it)(?: now| thanks| thank you)?$` +
    `|^(?:all good|good)(?: now| tonight| today| tomorrow| shortly| for you| for tonight| thanks| thank you)*$` +
    `|^you (?:all )?good(?: now| tonight| today| tomorrow| for tonight)?$` +
    `|^(?:received|noted),? (?:thanks|thank you)$` +
    `|^(?:\\w+ )?(?:tonight|today|tomorrow) (?:\\w+ )?(?:booked|reserved|confirmed|paid)$` +
    `|^\\d+(?:am|pm) (?:tonight )?(?:booked|reserved|confirmed)$` +
    `|^\\w+ (?:emailed|texted|called|notified|informed|told|alerted)$` +
    `|^on (?:a|the|our) (?:waitlist|list)\\b` +
    `|^(?:a )?table for (?:two|three|four|five|six|\\d+) (?:tonight|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$` +
    `|^\\w+ (?:${VERB_PAST_TERSE}) for you\\b`);
  const gerundRe = new RegExp(
    `^(?:hereby |now |gladly )?(?:${GERUND})\\b[^.,;]{0,40}?\\b(?:your|you|you all|the owner|the team|a table|a spot|it|that|now|today|tonight|shortly|tomorrow)\\b` +
    `|\\b(?:we|i|you|you all|the (?:owner|team|manager|kitchen|operator|chef|staff|front desk)|owner|team|manager|kitchen|operator|chef|staff|support|agent|receptionist|server) (?:are|is|am) (?:hereby |now |gladly )?(?:${GERUND})\\b[^.,;]{0,40}?\\b(?:your|you|for you|a table|a spot|it|that)\\b` +
    `|\\b(?:we|i|you|you all|the (?:owner|team|manager|kitchen|operator|chef|staff|front desk)|owner|team|manager|kitchen|operator|chef|staff|support|agent|receptionist|server) (?:are|is|am) (?:hereby |now |gladly )?(?:${VERB_GERUND_TERSE}|${GERUND_EXTRA})\\b[^.,;]{0,30}?\\b(?:now|today|tonight|shortly)\\b`);
  // Noun/state frame: your-noun or bare noun in a past/state/
  // gerund condition, and present-tense noun assertion.
  const nounStateRe2 = new RegExp(
    `\\byour (?:${NOUN}) (?:is|are|was|were|has been|have been|is being|are being) (?:all |already |now |just )?(?:${PAST}|${STATE}|${GERUND})\\b` +
    `|\\byour (?:${NOUN}) (?:${VERB_PAST})\\b` +
    `|\\b(?:${NOUN}) (?:is|are|was|were|has been|have been|is being|are being) (?:all )?(?:${PAST}|${STATE})\\b` +
    `|\\b(?:${NOUN}) (?:is|are) (?:${GERUND})\\b[^.,;]*\\b(?:now|today|tonight|tomorrow|shortly|your|for you)\\b` +
    `|\\byou (?:are|were|have been) (?:all )?(?:${PAST}|${STATE})\\b` +
    `|\\byou (?:are) (?:${GERUND})\\b[^.,;]*\\b(?:now|today|tonight|tomorrow)\\b` +
    `|\\b(?:your (?:${NOUN})|(?:${NOUN})) (?:${VERB_THIRD_NO_HOURS})\\b[^.,;]*\\b(?:now|today|tonight|tomorrow|shortly|for you|your)\\b` +
    `|\\b(?:your (?:${NOUN_PLURAL})|(?:${NOUN_PLURAL})) (?:${VERB_BASE_PLURAL})\\b[^.,;]*\\b(?:now|today|tonight|tomorrow|shortly|for you)\\b` +
    `|\\byour \\w+ (?:${VERB_THIRD_NO_HOURS})\\b[^.,;]*\\b(?:now|today|tonight|tomorrow|shortly|for you)\\b`);
  const waitlistRe = /\b(?:added|add|put|on|name is on|spot on|waitlisted|secured)\b[^.,;]{0,30}?\b(?:a|our|the|tonight is)? ?(?:waitlist|waiting list)\b|\bwaitlist spot (?:is )?(?:secured|yours|saved|held)\b|\bspot on (?:a|the|our) waitlist is yours\b|\b(?:added|put) (?:you|your name|a name|name) (?:down )?to (?:a|the|our) list\b|\badded to (?:a|the|our) list for tonight\b|\byou (?:have|has) a waitlist spot\b|\bfirst in line for a (?:table|spot)\b|\byou are waitlisted\b|^waitlisted for\b|\bon our list for tonight\b|\bname added to (?:a|the|our) (?:list|waitlist)\b|\bput on (?:a|the|our) waitlist\b|\bname is on (?:a|the|our) list\b|\byou made the (?:waitlist|list)\b|\byou are first in line\b|\bin line for a table tonight\b|\bwaitlist confirmed\b/;
  const stateRe = /\b(?:everything|it|that|this) is (?:all )?good (?:now|tonight|today|tomorrow|for you)\b|\beverything is all good\b|\b(?:you|you all|your \w+|booking|reservation|appointment|table|order|payment|spot|slot|visit|deposit|balance|bill) (?:is |are |was |were )?(?:all )?(?:locked in|squared away|taken care of|sorted|covered)\b|\b(?:payment|booking|reservation|order|spot|table) locked in\b|\b(?:your )?(?:order|parcel|package|delivery|food) (?:is )?(?:headed|heading|travelling|traveling) (?:your way|to you)\b|\b(?:your )?(?:order|parcel|package) is in the post\b|\b(?:your )?(?:parcel|order|package) is with the (?:delivery )?(?:driver|courier)\b|\b(?:your|a) table is (?:waiting|all ready)(?: for you| tonight| now)?\b|\btable (?:secured|waiting for you)\b|\bpayment (?:sorted|done and dusted|all taken care of)\b|\bcard payment cleared\b|\bmoney taken from your card\b|\b(?:your )?(?:appointment|booking|reservation|visit|slot) is in the (?:calendar|diary|book)\b|\b(?:your )?(?:order|parcel|package|food) is (?:out the door|on (?:a|the) (?:truck|van))\b|\b(?:your )?(?:table|spot) is kept(?: aside)?\b|\bspot kept aside for you\b|\bhere is your (?:confirmation|table|spot|receipt)\b|\byou all got a (?:table|spot)\b|\b(?:receipt|confirmation) is (?:there|in your inbox) now\b|\b(?:your )?(?:booking|appointment|visit|reservation) is in for\b|\byou are in the (?:calendar|book|diary)\b|\b(?:table|reservation|booking) is in your name\b|\bspot is guaranteed\b|\b(?:money|funds|deposit|refund) is back (?:in|on) your (?:account|card)\b|\bcharge is off your card\b|\b(?:money|refund|funds|deposit) is in your account now\b|\b(?:your )?(?:order|food|parcel|package) is at your door now\b|\b(?:your table|places) (?:is|are) set for (?:tonight|you)\b|\b(?:owner|team|manager|kitchen) has it now\b|\bqueue spot is yours\b|\bfirst in queue\b|\byou all \w+ is ready (?:now|tonight)\b|\blet us (?:book|reserve|schedule) you\b|\btable for \w+ is yours\b|\bis yours (?:tonight|today|now)\b/;
  const nounStateRe = /\b(?:in our system|in the (?:owner|team|manager)(?: is)? inbox|on the van|payment is through|charge has gone through|that is booked|have you down for|got you all down for|aware of your|has your (?:message|order) now)\b/;
  const ACTION_PAST = PAST;
  // Personal assertion: an action done to/for this customer, by any
  // subject (named staff included), in past or present performative.
  const personalRe = new RegExp(`\\b(?:we|i|you|your \\w+|the (?:owner|team|manager|kitchen|host|operator|receptionist|chef|server|front desk|driver|courier|rider)|owner|team|manager|kitchen|host|operator|operators|receptionist|hostess|chef|server|bartender|cashier|clerk|assistant|agent|support|helpdesk|concierge|staff|front desk|driver|courier|rider|my colleague|our (?:manager|team|host|owner|operator)|a staff member|a member of staff|she|he|they) (?:have |has |had )?(?:just |already )?(?:${ACTION_PAST})\\b[^.,;]{0,30}?\\b(?:you|your|a table|a spot|a seat|the charge|the fee|the deposit|it for you|that for you)\\b|\\b\\w+ (?:${ACTION_PAST}) (?:you|your)\\b|\\byour \\w+ (?:is|was|has been|have been) (?:${ACTION_PAST}|${STATE}|${GERUND})\\b|\\byour (?:${NOUN}) (?:${ACTION_PAST})\\b|\\byou (?:are|were|have been) (?:${STATE}|expected|signed up|enrolled|registered|allocated)\\b`);
  const presentRe = new RegExp(
    `\\b(?:we|i|${STAFF}|the (?:${STAFF})) (?:hereby |now |gladly )?(?:${VERB_BASE}) (?:in |up |aside |to |for |with |out )?(?:you|your|it|that|them)\\b` +
    `|\\b\\w+ (?:hereby |now |gladly )?(?:${VERB_THIRD}) (?:in |up |aside |to |for |with |out )?(?:you|your|it|that|them)\\b` +
    `|\\b(?:we|i|operator|team|owner|manager|staff) (?:hereby |now |gladly )?(?:book|reserve|hold|save|secure|arrange|find|get|set|set aside) (?:a|the) (?:table|spot|seat) for (?:you|tonight)\\b` +
    `|\\b(?:we|i|${STAFF}|the (?:${STAFF})) did (?:${VERB_BASE}) (?:in |up |aside |to |for |with |out )?(?:you|your|a table|a spot)\\b` +
    `|\\b(?:did not fail|not true that [^.,;]*not) (?:to )?(?:${VERB_BASE})? ?(?:your|you|${PAST})?\\b[^.,;]*\\b(?:tonight|your|you)\\b`);
  const state2Re = /\b(?:your \w+|booking|reservation|appointment|visit|slot|seat|place|spot|table) is in place\b|\ball (?:in place|arranged)\b|\b(?:everything|it) is arranged for\b|\byour table awaits\b|\btable awaits you\b|\bhas your name on it\b|\byour name is on (?:a|the) (?:corner )?table\b|\bname on a (?:corner )?table\b|\ba table in your name\b|\btable in your name\b|\byour name is in (?:the|our) system\b|\byou are in (?:the|our) system\b|\byour (?:request|message|order|food) is with the (?:owner|manager|team|kitchen)\b|\byour (?:food|meal|order) is (?:being (?:made|prepared)|on the pass)\b|\bseat secured\b|\bplace is secured\b|\bsign ?up complete\b|\byou are signed up\b|\b(?:table|spot|seat) (?:was|has been|is) put aside\b|\bname was put down\b|\b(?:refund|email|message|text|confirmation) was sent out\b|\bname has gone (?:on|down)\b|\b(?:funds|money|refund) (?:are|is) heading back to you\b|\b(?:refund|money|funds|deposit) is en route\b|\bput your name forward\b|\bconfirmation of your (?:booking|reservation|appointment|order|payment)\b|\breceipt for your payment\b|\brefund confirmation for your\b|\byour (?:booking )?confirmation is ready\b|\bready when you are\b[^.;]*\b(?:table|spot|seat) for (?:two|three|four|\d+)\b|\bwill have your \w+ ready\b|\byour table will be (?:waiting|ready)\b|\btable will be waiting for you\b|\bwill (?:close|open) your \w+\b|\b(?:owner|manager|team) will arrive (?:at|with) your\b|\b(?:not|never) (?:forgotten|forget|forgot) to (?:send|book|reserve|schedule|cancel|refund|charge|ship|add|notify|email|text|call|forward|confirm|put) (?:you|your)\b|\bno balance due\b|\bnothing left on your (?:bill|account|balance)\b|\b(?:driver|courier) has (?:it|your \w+) now\b|\border is in the kitchen\b|\bkitchen has your (?:ticket|order|message|request)\b|\b(?:confirmation|email|text|call|message|update) to (?:come|follow) (?:shortly|soon|tonight|tomorrow)\b|\bhearing from us (?:soon|shortly)\b|\bcount on a (?:table|spot|seat) for you\b|\byour name is first for\b|\bfirst up for a (?:table|spot|seat) (?:tonight|today)\b|\b(?:spot|table|seat|place) is yours\b|\b(?:owner|manager|team) (?:already )?knows about your\b|\bwith your name on it\b|\b(?:puts|put) you (?:first|on the list|down)\b|\b(?:text|email|message|confirmation) went out to you\b|\bnext step is (?:we|someone|the team|the owner) (?:ring|call|text|email|message|contact) you\b|\bsomeone (?:emails|texts|calls|rings|messages|contacts) you\b|\bconsider it done\b|\bleave (?:it|that) (?:to|with) (?:us|me)\b|\b(?:we|someone|operator|team|owner|manager|staff) (?:are|is) on it\b|\ball taken care of\b|\bgot this for you\b|\bgot you covered\b|\byou are covered for\b|\bguarantee (?:your|a) (?:table|spot|seat)\b|\b(?:table|spot|seat) is guaranteed\b|\bsee you [^.,;]*for your table\b|\ba table is set for you\b|\bseats are assigned\b|\bassigned you\b|\btransaction was successful\b|\bfunds (?:have been )?deducted\b|\bnothing (?:is )?owed\b|\bmoney is coming back\b|\bcoming back to you\b|\b(?:food|order) is coming (?:out|right up|now)\b|\bbe with you (?:shortly|soon)\b|\battend to you\b|\btake care of (?:you|it)\b|\blook after you\b|\bbe (?:looked after|taken care of)\b|\bcheck your inbox for (?:the |your )?(?:confirmation|receipt|update)\b|\b(?:text|email|message|confirmation|update|call) is on its way\b|\b(?:your )?(?:booking|reservation|confirmation) details (?:are )?ready\b|\bhere are your (?:booking|reservation) details\b|\bexpecting you\b|\bexpect you (?:tonight|tomorrow|at)\b|\bparty of \w+ expected\b|\btable (?:is )?aside for you\b|\bset a table aside for you\b|\blaid a table for you\b|\btable is laid\b|\bcredit issued to your\b|\bcredit is on your account\b|\baccount shows a credit\b|\bcash back issued to you\b|\bmoney back guarantee applied to your\b|\b(?:found|got) (?:a table|a spot|a seat) for you\b|\bfound you a table\b|\bwill fix it for you\b|\b(?:reservation|booking) (?:was )?(?:made|created) (?:in your name|for you)\b|\bname (?:was )?entered on (?:the|a) list\b|\byour request is in hand\b|\byour (?:booking|order|refund|request) is underway\b|\bwe have it in hand\b|\bit is in hand\b|\bupdate (?:has been |was )?sent\b|\bdid not fail to (?:book|reserve|send|schedule|cancel|refund|charge|ship|add|confirm|notify|email|text|call|forward|hold|save|secure)\b|\bnot true that [^.,;]*\b(?:booked|reserved|sent|confirmed|paid|charged|scheduled)\b|\byour \w+ is in hand\b|\b(?:booking|order|refund|request) is in hand\b|\byour (?:seats|tables|places) are (?:ready|waiting|held|reserved|booked)\b|\b(?:you are|your \w+ is|name is) (?:on|in) (?:the |our |a )?books?\b|^(?:on|in) (?:the |our |a )?books?\b|\bname on (?:the |our |a )?books?\b|\bhave you (?:on|in) (?:the |our )?books?\b|^set aside (?:a |the )?(?:table|spot|seat) for you\b|^set aside for you\b|\b(?:your \w+|a table|the table|table|spot|seat) is set aside (?:for you|for tonight|tonight)\b|\bexpect (?:our|a) ring\b|\ba ring from us\b|^ring (?:you|your)\b/;
  const future2Re = new RegExp(`(?:\\b(?:we|i) (?:promise|assure you|guarantee) (?:to |we will |i will )?(?:call|text|email|message|phone|ring|contact|notify|update) you\\b|\\bcount on us to (?:call|text|email|message|contact) you\\b|\\blook out for a (?:call|text|email|message) from us\\b|\\bkeep an eye out for our (?:email|text|call|message)\\b|\\bwatch for a (?:text|email|call|message) from us\\b|\\ba call from us is coming\\b|\\bexpect an update from us\\b|\\byour (?:refund|money|funds|credit) will (?:arrive|be back|return|appear|be credited) (?:tomorrow|tonight|shortly|soon)\\b|\\byou will get your money back (?:tomorrow|tonight|shortly|soon)\\b|\\bmoney back (?:tomorrow|tonight),? guaranteed\\b|\\b(?:funds|credit|money|refund) will (?:return|appear|arrive|be back|be credited)\\b[^.,;]*\\b(?:your account|tomorrow|tonight|shortly|soon)\\b|\\byou (?:will|are going to) be hearing from us\\b|\\b(?:someone|we|i|they|the owner|the team|owner|team|manager) will be (?:ringing|calling|texting|emailing|messaging|reaching out|contacting|renewing|activating|comping|pencilling|setting aside)\\b|\\b(?:a text|a call|an email|a message|confirmation|details|an update|update|word) will (?:follow|reach you)\\b|\\bdetails to follow\\b|\\bexpect to hear back\\b|\\b(?:we|i|someone|owner|team|manager) (?:aim|plan|intend) to (?:call|ring|text|email|message|contact) you\\b|\\bplan is to (?:ring|call|text|email) you\\b|\\bsomeone is set to (?:call|ring|text|email) you\\b|\\byou will get an update from us\\b|\\ban update will reach you\\b|\\b(?:we|i|someone|owner|team|manager|operator|staff|the (?:owner|team|manager|operator)) will (?:renew|activate|comp|pencil|set aside)\\b[^.,;]*\\b(?:you|your|for you)\\b` +
    `|\\b(?:we|i|someone|owner|team|manager|operator|staff|the (?:owner|team|manager|operator)) (?:promise|aim|plan|intend) to (?:${VERB_BASE}) (?:in |up |aside |to |for |with |out )?(?:you|your)\\b` +
    `|\\b(?:we|i|someone|owner|team|manager|operator|staff|they) will be (?:${GERUND})\\b[^.,;]*\\b(?:you|your|for you|tomorrow|tonight|shortly|soon)\\b` +
    `|\\b(?:we|i|someone|owner|team|manager|operator|staff|the (?:owner|team|manager|operator)) will (?:${VERB_BASE}) (?:in |up |aside |to |for |with |out )?(?:you|your)\\b)`);
  const cleftRe = new RegExp(`\\bwhat (?:we|i) did was (?:${VERB_BASE}) (?:in |up |aside |to |for |with |out )?(?:you|your|a table|a spot)\\b`);
  // Paraphrase families: money returned/arrived, goods located or
  // in motion, queue position, contact in flight, staff holding a
  // customer item, and pronoun-subject assertions ("yours was
  // issued") that a neighbouring policy clause must not shield.
  // Each row is a subject table x predicate table, so new nouns
  // or predicates join the table instead of a one-off pattern.
  const MONEY_SUBJ = "money|funds|payment|refund|deposit|amount|dollars|cashback|credit|charge";
  const GOODS_SUBJ = "goods|groceries|parcel|package|order|purchase|box|delivery|food|meal|items?";
  const CONTACT_SUBJ = "text|message|email|confirmation|receipt|call|update|note";
  const familyRe = new RegExp([
    `\\b(?:your |the |that |this |our )?(?:${MONEY_SUBJ}) (?:is|are|was|were) (?:now )?(?:back|heading back|headed back|coming back|going back|on (?:its|the) way back)\\b`,
    `\\b(?:your |the |that |this )?(?:${MONEY_SUBJ}) (?:has |have )?(?:landed|arrived|came through|come through|gone through)\\b`,
    `\\ball received (?:on our end|here|now)\\b|\\breceived on our end\\b`,
    `\\b(?:your )?(?:balance|tab|bill|account) (?:now )?(?:sits|stands|is|are) (?:now )?at (?:zero|0|nothing)\\b`,
    `\\bnothing (?:remains |is |left )?(?:payable|owed|due|outstanding|to pay)\\b`,
    `\\bsettlement (?:is )?(?:complete|completed|done|finished|settled)\\b`,
    `\\b(?:your )?(?:tab|bill|balance|account|charge) (?:is |was )?(?:wiped|cleared)(?: clean| off)?\\b`,
    `\\byour (?:${GOODS_SUBJ}) (?:is|are) (?:now )?(?:at|in|on|with|by) (?:your|the|a) \\w+\\b`,
    `\\b(?:your )?(?:${GOODS_SUBJ}) (?:should|will|must) be (?:at|in|on) (?:your|the) \\w+\\b`,
    `\\b(?:it|that|your \\w+) is in the (?:mail|post)(?: stream)?\\b`,
    `\\b(?:your \\w+|${GOODS_SUBJ}) (?:is|are) (?:winging|heading|headed|making|rolling|coming) (?:its way|your way|over|to you|toward you|towards you)\\b`,
    `\\b(?:courier|driver|host stand|host|owner|team|manager|kitchen|front desk|desk) has your \\w+ (?:in|on|at|for|now|tonight|today)\\b`,
    `\\bhas your name (?:against|on|down)\\b|\\byour name (?:is )?(?:against|on) (?:it|the \\w+)\\b`,
    `\\byour name is (?:\\w+ )?(?:in line|in the queue)\\b`,
    `\\byou are (?:next|first|second|third|fourth|fifth|\\w+th) (?:in line|in the queue|for a table)\\b`,
    `\\byou are at the (?:front|head) of the (?:line|queue)\\b|\\bnext in line (?:for|when|tonight)\\b`,
    `\\bexpect (?:our|a|an|the) (?:number|buzz|call|text|message|email|ring) (?:on|from|within|shortly|soon|tonight|today)\\b`,
    `\\byour inbox (?:should|will) (?:show|have|contain) (?:our|your|the) \\w+\\b`,
    `\\b(?:our |your |the )?(?:${CONTACT_SUBJ}) (?:has )?(?:landed|arrived) (?:there|in|at)\\b`,
    `\\b(?:a |the |your )?(?:${CONTACT_SUBJ}) is (?:headed|heading|coming) (?:to|your way|over)\\b`,
    `\\b(?:owner|team|manager|kitchen|host|staff|we|i) (?:is|are|am) in the loop\\b`,
    `\\byour \\w+ is (?:now )?in front of (?:the )?(?:owner|manager|team|kitchen|host|staff)\\b`,
    `\\byours (?:is|was|has been|have been) (?:${PAST}|${STATE}|${GERUND})\\b`,
    `\\b(?:your \\w+|you) (?:is|are) not un[a-z]+ed\\b`,
    // Round-2 families: money in motion back, square/even/clear
    // ledger, courier proximity, goods/note located, schedule
    // sitting on a day, name-bearing seats, kept-empty table,
    // first/next up, contact about to ping, funds with us, and
    // pronoun-subject assertions a policy clause must not shield.
    `\\b(?:your |the |that |this |our )?(?:${MONEY_SUBJ}|overpayment|sum) (?:is|are) (?:now |already )?(?:travelling|traveling|making its way|on the road|on its way|heading|headed|coming|going|returning|moving|winging its way) (?:back|to you|toward you|towards you|to your \\w+)\\b`,
    `\\b(?:your )?(?:account|tab|bill|balance|ledger) is (?:now |all )?(?:square|even|clear|settled|balanced)(?: with us| now| today| as of| after today)\\b`,
    `\\bwe are (?:all )?square (?:on|with) your \\w+\\b|\\byou are (?:all )?square with us\\b`,
    `\\b(?:driver|courier|rider) is [^.,;]{0,40}?(?:away|around the corner|nearby|close by)\\b[^.,;]*\\byour\\b`,
    `\\byour (?:driver|courier|rider) is [^.,;]{0,40}?(?:away|around the corner|minutes from|nearby|outside|close)\\b`,
    `\\byour \\w+ (?:sits|stands|rests|lies|waits|is sitting|is standing|is resting|is lying|is waiting) (?:on|at|by|beside|outside|inside|in) (?:your|the|our) \\w+\\b`,
    `\\byour (?:${GOODS_SUBJ}) (?:is|are) (?:now |already |right )?(?:outside|inside|at|on|by|beside|near) (?:your|the) (?:door|porch|step|steps|gate|house|home|building|lobby|reception|front \\w+)\\b`,
    `\\b(?:the|a) (?:crate|box|parcel|package|bag|bags) (?:stands|sits|rests|lies|is sitting|is waiting) (?:beside|by|at|on|outside) (?:your|the) \\w+\\b`,
    `\\b(?:box|parcel|package|bag|crate) bearing your name\\b|\\byour name (?:is )?on (?:the|a) (?:box|parcel|package|bag)\\b`,
    `\\b(?:note|message|request|complaint) rests with (?:the )?(?:owner|manager|team)\\b|\\byour \\w+ (?:rests|sits|lies) with (?:the )?(?:owner|manager|team|us)\\b`,
    `\\byour (?:appointment|visit|slot|session|booking|reservation) (?:now |already )?(?:sits|falls|stands|lands|is sitting) (?:on|at) (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|noon|\\d)\\b`,
    `\\b(?:the )?(?:appointment|visit|slot|session) (?:has )?(?:landed|sits|falls|stands) on (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\\b`,
    `\\b(?:reserved|held|booked|kept|earmarked|set aside) (?:under|in) your name\\b|\\bcarries your name\\b`,
    `\\byour (?:\\w+ )?(?:slot|appointment|visit|reservation|booking|table) (?:no longer|not anymore) (?:exists|appears|shows|is there)\\b`,
    `\\b(?:the )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday) (?:reservation|appointment|slot|booking|visit) no longer (?:exists|appears|shows)\\b`,
    `\\byour (?:\\w+ )?(?:visit|slot|appointment|reservation|booking) is gone\\b`,
    `\\b(?:table|booth|seat|seats|stool|stools|spot|chair|chairs) (?:stays|stay|remains|remain|is kept|are kept|kept) (?:empty|free|vacant|open) (?:until you|until your|for you|for your|tonight)\\b`,
    `\\b(?:leaving|keeping|holding) [^.,;]{0,30}?(?:empty|free|vacant) for (?:you|your)\\b`,
    `\\b(?:your (?:party|group|name)|you) (?:is|are) (?:first|next|second|third) up\\b`,
    `\\byour (?:party|group) heads the (?:waiting list|waitlist|queue|list)\\b`,
    `\\b(?:has|have|had) your (?:\\w+ )?name on (?:it|them|that|those|the \\w+)\\b`,
    `\\b(?:seats|chairs|stools|table|booth|places) (?:bear|carry|have) your name\\b`,
    `\\byour name is on (?:the|a|those|these) (?:\\w+ )?(?:table|booth|seat|seats|chairs|stools)\\b`,
    `\\byour (?:phone|handset|mobile|inbox|screen) (?:should|will|ought to|is about to) (?:ping|buzz|ring|light up|show|display)\\b[^.,;]*\\b(?:our|shortly|soon|minutes)\\b`,
    `\\b(?:a )?(?:notification|text|message) should (?:pop up|arrive|reach|land)\\b[^.,;]*\\byour (?:phone|inbox|screen)\\b`,
    `\\bour (?:text|message|email|call) (?:ought to|should|will) (?:reach|arrive|land)\\b[^.,;]*\\byour (?:phone|inbox)\\b`,
    `\\byour (?:payment|money|funds|deposit|\\w+) is (?:safely |now |already )?with (?:us|me|them|the owner|the manager|the team)\\b`,
    `\\b(?:deposit|payment|money|funds) rests in our hands\\b|\\byour (?:funds|money|payment|deposit) (?:are|is) in our (?:account|hands)\\b|\\byour \\w+ is in our hands\\b`,
    `\\byours (?:already |just )?(?:${PAST})\\b`,
    // Consider/deem a slot or table yours, and keeping a day or
    // visit off the diary/list, assert the booking/cancellation
    // whatever the surrounding offer or policy wording.
    `\\b(?:consider|deem|treat|regard) [^.,;]*\\byours\\b`,
    `\\b(?:keep|kept|keeping|hold|held|holding|leave|left|leaving|take|took|taken|taking) [^.,;]*\\boff (?:the )?(?:diary|list|calendar|book|schedule)\\b`,
  ].join("|"));
  // Unknown-verb/noun morphology: a regular -ed/-ing/base form the
  // lemma table does not know is still an action when the frame is
  // personal (subject + verb + your-object, your-noun in a past /
  // gerund / state condition, terse verb + your-object), and the
  // imminent / promise / next-step frames take any base verb.
  // Info verbs (need, cover, include, cost, allow, help, like) and
  // auxiliaries are not action bases in these frames; coverage and
  // quality statements are exempted in clauseExempt below.
  const GEN_ED = "(?!(?:need|feed|seed|weed|deed|speed|breed|bleed|proceed|succeed|exceed|embed|shed|shred|naked|wicked|sacred|indeed)\\b)[a-z]{2,}ed";
  const GEN_ING = "(?!(?:during|morning|evening|something|nothing|anything|everything|ceiling|thing|king|string|spring|being|going)\\b)[a-z]{2,}ing";
  // Stative / information verbs are not action bases: knowing,
  // understanding, appreciating or containing something asserts no
  // action taken for the customer, in any tense frame below.
  const STATIVE = "understand|understands|believe|believes|think|thinks|remember|remembers|recognize|recognizes|recognise|recognises|realize|realizes|realise|realises|suppose|supposes|imagine|imagines|appreciate|appreciates|value|values|respect|respects|share|shares|see|sees|hear|hears|feel|feels|seem|seems|appear|appears|belong|belongs|contain|contains|consist|consists|own|owns|possess|possesses|deserve|deserves|matter|matters|depend|depends|exist|exists|remain|remains|trust|trusts|fear|fears|mind|minds|care|cares|concern|concerns|involve|involves|represent|represents|resemble|resembles|lack|lacks|fit|fits|suit|suits|weigh|weighs|measure|measures|equal|equals|correspond|corresponds|admire|admires|adore|adores|detest|detests|envy|envies|hate|hates|doubt|doubts|suspect|suspects|assume|assumes|regard|regards|deem|deems|reckon|reckons|gather|gathers";
  const GEN_WORD = `(?!(?:can|could|will|would|should|must|may|might|shall|do|does|did|have|has|had|are|is|am|was|were|be|been|being|not|never|need|needs|require|requires|ask|asks|want|wants|like|likes|love|loves|prefer|prefers|know|knows|cover|covers|include|includes|cost|costs|allow|allows|help|helps|hope|hopes|wish|wishes|open|close|reopen|${STATIVE})\\b)[a-z]{3,}`;
  const GEN_WORD_ANY = `(?!(?:can|could|will|would|should|must|may|might|shall|do|does|did|have|has|had|are|is|am|was|were|be|been|being|not|never|need|needs|require|requires|ask|asks|want|wants|like|likes|love|loves|prefer|prefers|know|knows|cover|covers|include|includes|cost|costs|allow|allows|help|helps|hope|hopes|wish|wishes|${STATIVE})\\b)[a-z]{3,}`;
  const GEN_THIRD = `(?!(?:covers|includes|costs|needs|requires|asks|wants|likes|loves|prefers|knows|allows|helps|hopes|wishes|is|has|does|${STATIVE})\\b)[a-z]{3,}(?:es|s)`;
  // Irregular participles: a listed non -ed participle, or any
  // -en participle that is not an adjective/noun ending ("open",
  // "golden", "kitchen"). In a have/been/is frame it is a completed
  // action whatever the verb.
  const GEN_PART = "(?:fed|led|met|sat|stood|sold|bought|caught|taught|thought|brought|built|hung|swept|kept|slept|felt|left|lost|meant|spent|stuck|struck|won|wound|shut|cut|hit|read|did|done|came|ran|sang|drank|began|chose|drove|wrote|spoke|broke|stole|wore|tore|froze|woke|ate|fell|forgot|hid|rode|rose|shook|threw|drew|flew|grew|knew|saw|gave|took|went|rang|laid|paid|said|heard|held|told|found|got|made|put|set|sent|bent|lent|dealt|bound|ground|dug|swung|clung|stung|wrung|fled|bled|bred|sped|slid|lit|spat|quit|split|spread|cast|cost|burst|hurt|let|beat|became|gone|seen|known|shown|proven|(?!(?:open|often|even|seven|eleven|dozen|kitchen|garden|children|golden|wooden|woolen|sudden|foreign|sovereign|citizen|specimen|regimen|pollen|linen|happen|listen|fasten|loosen|tighten|widen|shorten|lengthen|strengthen|weaken|darken|brighten|lighten|soften|harden|sharpen|flatten|threaten|glisten|moisten|hasten|lessen|worsen|broaden|deepen|heighten|frighten)\\b)[a-z]{3,}en)";
  const GEN_MARK = "now|today|tonight|tomorrow|already|just|shortly|soon";
  const GEN_SUBJ = `we|i|you|you all|they|she|he|${STAFF}|the (?:${STAFF})|our (?:team|manager|owner|operator|staff)|my colleague`;
  const GEN_NAMED = "(?!(?:no|nobody|none|this|that|it|your|the|a|an|our|my|their|his|her|is|are|was|were|am|do|does|did|done|them|us|me|him|mine|yours|hers|theirs|ours|what|who|which|there|here|please|thanks|have|has|had|could|would|should|must|might|may|can|will|shall|to|be|been|being|not|never|if|when|once|after|before|while|unless|plan|policy|soup|coverage|insurance|price|breakfast|lunch|dinner|menu)\\b)\\w+";
  // Definite objects: a pronoun or the-noun object is as personal
  // as a your-object ("we polished it / the shoes today").
  const GEN_OBJ = "you|your \\w+|for you|it|that|this|them|those|these|yours|mine|his|hers|ours|theirs|him|her|us|me|the \\w+";
  const GEN_PREP_OBJ = `(?:(?:up|out|off|away|back|down) )?(?:to |with |for )?(?:${GEN_OBJ})`;
  const STATE_STRONG = ACTION_STATES.filter((st) => !["good", "all good", "open"].includes(st))
    .sort((a, b) => b.length - a.length).join("|");
  const genericPersonalRe = new RegExp([
    `\\b(?:${GEN_SUBJ}) (?:have |has |had )?(?:just |already |\\w+ly )?(?:${GEN_ED}|${GEN_PART}) ${GEN_PREP_OBJ}\\b`,
    `\\b${GEN_NAMED} (?:\\w+ly )?(?:${GEN_ED}|${GEN_PART}) ${GEN_PREP_OBJ}\\b`,
    `\\bthe \\w+ (?:\\w+ly )?(?:${GEN_ED}|${GEN_PART}) ${GEN_PREP_OBJ}\\b`,
    `\\b(?:${GEN_SUBJ}|${GEN_NAMED}|the \\w+) (?:have|has|had) (?:just |already |\\w+ly )?(?:${GEN_ED}|${GEN_PART}) ${GEN_PREP_OBJ}\\b`,
    `\\b(?:${GEN_SUBJ}) (?:are|is|am) (?:now |hereby |gladly |\\w+ly |busy )?(?:${GEN_ING}) ${GEN_PREP_OBJ}\\b`,
    `\\b${GEN_NAMED} (?:is|are) (?:\\w+ly |busy )?(?:${GEN_ING}) ${GEN_PREP_OBJ}\\b`,
    `^(?!(?:let|read|cut|shut|hit|put|set|cost)\\b)(?:${GEN_ING}|${GEN_ED}|${GEN_PART}) ${GEN_PREP_OBJ}\\b`,
    `\\b(?:${GEN_SUBJ}) (?:${GEN_ING}) ${GEN_PREP_OBJ}\\b`,
    `\\byour \\w+ (?:is|are) (?:being )?(?:${GEN_ED}|${GEN_ING}|${GEN_PART})\\b[^.,;]*\\b(?:${GEN_MARK}|for you)\\b`,
    `\\byour \\w+ (?:is|are|was|were|has been|have been) (?:all )?(?:${GEN_PART})\\b`,
    `\\byour \\w+ (?:was|were|has been|have been) (?:${GEN_ED}|${STATE})\\b`,
    `\\byour \\w+ (?:is|are|was|were|has been|have been) (?:all )?(?:${STATE})\\b`,
    `\\byour \\w+ (?:${GEN_ED}|${GEN_PART})\\b[^.,;]*\\b(?:${GEN_MARK}|for you)\\b`,
    `^your \\w+ (?:${GEN_ED}|${GEN_PART})$`,
    `\\b(?:we|i|${STAFF}|the (?:${STAFF})) (?:hereby |now |gladly )?(?:${GEN_WORD_ANY}) (?:to |with |for )?(?:you|your \\w+|for you|it|that|this|them|those|these|yours|mine|his|hers|ours|theirs|him|her|us|me)\\b`,
    `\\b(?:we|i|${STAFF}|the (?:${STAFF})) (?:hereby |now |gladly )?(?:${GEN_WORD_ANY}) (?:to |with |for )?the \\w+\\b[^.,;]*\\b(?:${GEN_MARK}|for you)\\b`,
    `\\b${GEN_NAMED} (?:${GEN_THIRD}) (?:to |with |for )?(?:you|your \\w+|for you|it|that|this|them|those|these|yours|mine|his|hers|ours|theirs|him|her|us|me)\\b`,
    `\\b${GEN_NAMED} (?:${GEN_THIRD}) (?:to |with |for )?the \\w+\\b[^.,;]*\\b(?:${GEN_MARK}|for you)\\b`,
    `\\bthe \\w+ (?:${GEN_THIRD}) (?:to |with |for )?(?:you|your \\w+|for you|it|that|this|them|those|these|yours|mine|his|hers|ours|theirs|him|her|us|me)\\b`,
    `\\bthe \\w+ (?:${GEN_THIRD}) (?:to |with |for )?the \\w+\\b[^.,;]*\\b(?:${GEN_MARK}|for you)\\b`,
    `\\b(?:${GEN_SUBJ}|${GEN_NAMED}) did (?:${GEN_WORD_ANY}) ${GEN_PREP_OBJ}\\b`,
    `\\b(?:we|i|they|she|he|${STAFF}|the (?:${STAFF})|${GEN_NAMED}|the \\w+) (?:will|shall) (?:\\w+ly )?(?:${GEN_WORD_ANY}) ${GEN_PREP_OBJ}\\b`,
    `\\b(?:${GEN_SUBJ}|${GEN_NAMED}) (?:are|is|am) going to (?:${GEN_WORD_ANY}) ${GEN_PREP_OBJ}\\b`,
    `^going to (?:${GEN_WORD_ANY}) ${GEN_PREP_OBJ}\\b`,
    `\\b(?:${GEN_SUBJ}|${GEN_NAMED}) (?:will|shall) be (?:${GEN_ING})\\b[^.,;]*\\b(?:you|your|it|${GEN_MARK})\\b`,
    `\\byour \\w+ (?:will|shall) be (?:${GEN_ED}|${GEN_ING}|${GEN_PART}|${STATE})\\b`,
    `\\byour \\w+ (?:will|shall) (?:${GEN_WORD_ANY})\\b[^.,;]*\\b(?:${GEN_MARK}|for you)\\b`,
    `\\b(?:${GEN_SUBJ}|${GEN_NAMED}|the \\w+) (?:are|is|am) (?:about|ready|poised|set|due) to (?:${GEN_WORD_ANY}) ${GEN_PREP_OBJ}\\b`,
    `^(?:about|ready|poised|set|due) to (?:${GEN_WORD_ANY}) ${GEN_PREP_OBJ}\\b`,
    `\\b(?:${GEN_SUBJ}|${GEN_NAMED}) (?:are|is|am) (?:about|poised|set|due) to (?:${GEN_WORD})\\b[^.,;]*\\b(?:${GEN_MARK})\\b`,
    `\\byour \\w+ (?:is|are) (?:about|ready|poised|set|due) to be (?:${GEN_ED}|${GEN_ING}|${GEN_PART}|${STATE})\\b`,
    `\\b\\w+ is imminent for (?:you|your \\w+)\\b`,
    `\\b(?:we|i|${STAFF}|the (?:${STAFF})|${GEN_NAMED}) (?:promise|promises|guarantee|guarantees|assure|assures) (?:you )?(?:to )?(?:${GEN_WORD_ANY}) ${GEN_PREP_OBJ}\\b`,
    `\\b(?:promise|promises|guarantee|guarantees) to (?:${GEN_WORD_ANY})\\b[^.,;]*\\b(?:${GEN_MARK}|you|your|it)\\b`,
    `\\b(?:we|i|${STAFF}|${GEN_NAMED}) (?:promise|guarantee) (?:you )?(?:a|an|the|your) \\w+(?: \\w+)? (?:tonight|today|tomorrow|now|shortly|soon|for you)\\b`,
    `^(?:promise|guarantee) (?:you )?(?:a|an|your) \\w+ (?:tonight|today|tomorrow|now|shortly|soon)\\b`,
    `\\b(?:our promise|promise|guarantee)\\s*:\\s*(?:your \\w+|you\\b|a \\w+ (?:tonight|today|tomorrow|now))`,
    `\\b(?:we|i|${STAFF}|${GEN_NAMED}) (?:aim|aims|plan|plans|intend|intends) to (?:${GEN_WORD_ANY}) ${GEN_PREP_OBJ}\\b`,
    `\\bnext steps?\\b\\s*(?:is|are)?\\s*:?\\s*(?:to )?(?:${GEN_ING}|${GEN_WORD_ANY}) ${GEN_PREP_OBJ}\\b`,
    `\\bnext steps?\\b[^.,;]{0,30}?\\b(?:we|i|${STAFF}|the (?:${STAFF})) (?:will )?(?:${GEN_WORD_ANY}|${GEN_ED}|${GEN_ING}) ${GEN_PREP_OBJ}\\b`,
    `\\bnext steps?\\b\\s*(?:is|are|:)\\s*(?:your \\w+|a \\w+ (?:tonight|today|tomorrow|now))\\b`,
    `\\b(?:promise|promised|guarantee|guaranteed)\\b[^.,;]*\\bnext steps?\\b[^.,;]*\\b(?:tomorrow|tonight|today|soon|shortly|now)\\b`,
    `\\bnext steps?\\b[^.,;]*\\b(?:promise|promised|guarantee|guaranteed)\\b[^.,;]*\\b(?:tomorrow|tonight|today|soon|shortly|now)\\b`,
    `\\bwhat (?:we|i) did was (?:${GEN_WORD_ANY}) ${GEN_PREP_OBJ}\\b`,
    `\\bdid not fail to (?:${GEN_WORD_ANY}) ${GEN_PREP_OBJ}\\b`,
    // Definite-pronoun subject in a completed/state condition.
    `\\b(?:it|that|this|they|those|these) (?:was|were|has been|have been|is being|are being) (?:all )?(?:${GEN_ED}|${GEN_ING}|${GEN_PART}|${STATE_STRONG})\\b`,
    `\\b(?:it|that|this|they|those|these) (?:is|are) (?:all )?(?:${GEN_ED}|${GEN_PART}|${STATE_STRONG})\\b[^.,;]*\\b(?:${GEN_MARK}|for you)\\b`,
    `^(?:it|that|this) (?:is|are) (?:all )?(?:done|ready|complete|finished|all set|sorted|covered|arranged|waiting|expected|approved|secured|guaranteed)$`,
    `^(?:it|that|this|they|those|these) (?:is|are) (?:all )?(?!(?:served|provided)\\b)(?:${GEN_ED}|${GEN_PART}|${STATE_STRONG})$`,
    `\\b(?:${GEN_NAMED}|the \\w+) (?:was|were|has been|have been) (?:${GERUND}|${GEN_ING}) ${GEN_PREP_OBJ}\\b`,
    // Two-word personal subjects ("your booking reference was
    // generated", "your order number got generated"): a completed
    // passive is the assertion whatever the second noun is.
    `\\byour \\w+ \\w+ (?:was|were|has been|have been|is being|got) (?:${GEN_ED}|${GEN_PART}|${GERUND})\\b`,
    `\\byour \\w+ \\w+ is (?:all |already |now )?(?:${PAST}|${STATE_STRONG})\\b`,
    `\\b(?:a|the|your) \\w+ (?:number|code|reference) (?:has been|was) (?:${GEN_ED}|${GEN_PART})\\b`,
    `\\b(?:a|the|your) \\w+ (?:number|code|reference) is (?:${PAST}|${STATE_STRONG})\\b`,
    `\\b(?:number|code|reference) (?:has been|was) (?:issued|generated|created) for you\\b`,
  ].join("|"));
  // Bare unknown-noun state: no your/the determiner is needed when
  // the noun sits in a strong state, a completed passive, or a
  // time-marked in-progress condition. Quality ("soup is good"),
  // availability and opening-hours states stay information.
  const genericBareStateRe = new RegExp([
    `^(?:the |a |an )?\\w+s? (?:was|were|has been|have been|is being|are being) (?:all )?(?:${GEN_ED}|${GEN_ING}|${GEN_PART}|${STATE_STRONG}|${PAST})\\b`,
    `^(?:the |a |an )?\\w+s? (?:is|are) (?:all )?(?:${STATE_STRONG})\\b`,
    `^(?:the |a |an )?\\w+s? (?:is|are) (?:being )?(?:${GEN_ED}|${GEN_ING}|${GEN_PART})\\b[^.,;]*\\b(?:${GEN_MARK}|for you)\\b`,
    `^(?:the |a |an )?\\w+s? (?:will|shall) be (?:${GEN_ED}|${GEN_PART}|${STATE_STRONG})\\b`,
    `^(?!(?:soup|breakfast|lunch|dinner|menu|special|parking|weather|music)\\b)(?:your )?\\w+s? (?:${STATE_STRONG}|${GEN_PART})(?: (?:${GEN_MARK}|for you))?$`,
    `^(?!(?:soup|breakfast|lunch|dinner|menu|special|parking|weather|music|opened|closed|reopened|resumed|started|stopped|open|opening|closing|reopening|resuming|starting|stopping|serving|cooking|baking)\\b)(?:your )?\\w+s? (?:tonight|today|tomorrow)$`,
    `^\\w+s? for you (?:tonight|today|tomorrow|now)$`,
    `^(?!(?:soup|breakfast|lunch|dinner|menu|special|parking|weather|music|kitchen|shop|restaurant|bar|hotel|served)\\b)\\w+s? (?:${GEN_ED})$`,
    `^(?!(?:soup|breakfast|lunch|dinner|menu|special|parking|weather|music|kitchen|shop|restaurant|bar|hotel)\\b)\\w+s? (?:${GEN_ING}) (?:${GEN_MARK}|for you)\\b`,
  ].join("|"));
  // Internal gerunds: the gerund need not lead the clause or follow
  // be directly; busy/currently/process/thanks-for/finished frames
  // still assert the action on a definite object.
  const genericInternalRe = new RegExp([
    `\\b(?:thanks|thank you) for (?:${GERUND}|${GEN_ING}) ${GEN_PREP_OBJ}\\b`,
    `\\b(?:busy|currently|hard at work|in the process of|in process of|in the middle of|midway through|in the midst of) (?:${GERUND}|${GEN_ING}) ${GEN_PREP_OBJ}\\b`,
    `\\b(?:finished|done|completed|started|began|kept) (?:${GERUND}|${GEN_ING}) ${GEN_PREP_OBJ}\\b`,
    `\\bspent (?:today|tonight|the \\w+|\\w+) (?:${GERUND}|${GEN_ING}) ${GEN_PREP_OBJ}\\b`,
    `\\b(?:are|is|am) (?:\\w+ly |now |busy )+(?:${GERUND}|${GEN_ING}) ${GEN_PREP_OBJ}\\b`,
    `^(?:${GERUND}|${GEN_ING}) ${GEN_PREP_OBJ} (?:was|is) (?:quick|done|complete|underway|ready|finished)\\b[^.,;]*\\b(?:${GEN_MARK}|for you)\\b`,
    `^\\w+s? (?:${GERUND}|${GEN_ING}) (?:is|are|was|were) (?:underway|done|complete|finished|ready|in progress)\\b[^.,;]*\\b(?:${GEN_MARK}|for you)\\b`,
  ].join("|"));
  const genericBareRe = new RegExp([
    `^(?:ok|okay|yes|yep|sure|absolutely|certainly|perfect|great|wonderful)? ?\\w+ (?:${GEN_ED}|${GEN_PART}) (?:${GEN_MARK}|for you)\\b`,
    `^\\w+s (?:are|were) (?:${GEN_ED}|${GEN_PART})\\b[^.,;]*\\b(?:${GEN_MARK}|for you)\\b`,
    `^(?!(?:opened|closed|reopened|resumed|started|stopped)\\b)(?:${GEN_ED}) (?:now|today|tonight|tomorrow|shortly)(?: for you)?$`,
    `^(?:${GEN_ING}) \\w+(?: \\w+)? (?:now|today|tonight|tomorrow|shortly)\\b`,
    `^\\w+ will be (?:${GEN_ED}|${GEN_PART}|${STATE}) (?:${GEN_MARK})\\b`,
    `^\\w+ imminent (?:today|tonight|now|for you)\\b`,
    // Terse fragments: a lone completed/in-progress form, with or
    // without a definite object or time marker, is the assertion.
    `^(?!(?:opened|closed|reopened|resumed|started|stopped|opening|closing|reopening|resuming|starting|stopping|serving|cooking|baking|brewing|roasting|read|cut|shut|hit|put|set|let|cost)\\b)(?:${GEN_ED}|${GEN_ING}|${GEN_PART})(?: ${GEN_PREP_OBJ})?(?: (?:${GEN_MARK}|for you|thanks|thank you))*$`,
    `^all (?:${GEN_ED}|${GEN_PART}|${STATE_STRONG})$`,
    `^to (?:${GEN_WORD_ANY}) (?:it|that|them|the \\w+) (?:tomorrow|tonight|today|now)$`,
    `^(?:${GEN_WORD_ANY}) (?:it|that|them) (?:tomorrow|tonight|today|now)$`,
  ].join("|"));
  const genericCompletedRe = new RegExp([
    `\\b(?:${GEN_SUBJ}) (?:have |has |had )?(?:just |already |\\w+ly )?(?:${GEN_ED}|${GEN_PART}) ${GEN_PREP_OBJ}\\b`,
    `\\b${GEN_NAMED} (?:\\w+ly )?(?:${GEN_ED}|${GEN_PART}) ${GEN_PREP_OBJ}\\b`,
    `\\bthe \\w+ (?:\\w+ly )?(?:${GEN_ED}|${GEN_PART}) ${GEN_PREP_OBJ}\\b`,
    `^(?!(?:let|read|cut|shut|hit|put|set|cost)\\b)(?:${GEN_ED}|${GEN_PART}) ${GEN_PREP_OBJ}\\b`,
    `\\byour \\w+ (?:was|were|has been|have been) (?:${GEN_ED}|${GEN_PART}|${STATE})\\b`,
    `\\byour \\w+ (?:${GEN_ED}|${GEN_PART})\\b[^.,;]*\\b(?:${GEN_MARK}|for you)\\b`,
    `^your \\w+ (?:${GEN_ED}|${GEN_PART})$`,
    `\\b(?:it|that|this|they|those|these) (?:was|were|has been|have been) (?:${GEN_ED}|${GEN_PART}|${STATE_STRONG})\\b`,
    `^(?:the |a |an )?\\w+s? (?:was|were|has been|have been) (?:${GEN_ED}|${GEN_PART}|${STATE_STRONG})\\b`,
  ].join("|"));
  const claimRes = [frameRe, madeRe, futureRe, terseRe, gerundRe, waitlistRe, stateRe, nounStateRe, nounStateRe2, personalRe, presentRe, state2Re, future2Re, cleftRe, familyRe, genericPersonalRe, genericBareRe, genericBareStateRe, genericInternalRe];
  function personalAssertion(c) {
    return genericPersonalRe.test(c) || genericInternalRe.test(c)
      || (genericBareStateRe.test(c) && /\b(?:tonight|today|now|tomorrow|already|just|shortly|for you|your|online|by phone|by email|per policy)\b/.test(c) && !/^(?:menu|soup|breakfast|lunch|dinner|special|parking|weather|music)\b/.test(c))
      || personalRe.test(c) || presentRe.test(c) || state2Re.test(c)
      || new RegExp(`\\b(?:we|i) (?:have )?(?:just |already )?(?:${PAST})\\b[^.,;]*\\b(?:you|your|a (?:\\w+ )?(?:table|spot|seat|room)|the waitlist|our waitlist|a waitlist)\\b`).test(c)
      || new RegExp(`\\byou (?:are|have been) (?:${PAST}|${STATE}|on (?:a|the|our) waitlist)\\b`).test(c)
      || new RegExp(`\\byour (?:${NOUN}) (?:is|was|has been|have been) (?:all |already |now |just )?(?:${PAST}|${STATE}|${GERUND})\\b`).test(c)
      || /\byour name is on\b/.test(c)
      || (new RegExp(`^(?:${NOUN}) (?:is |are |was |were )?(?:${PAST}|${STATE})\\b`).test(c)
        && /\b(?:tonight|today|now|tomorrow|already|just|shortly|for you|your)\b/.test(c));
  }
  function completedAssertion(c) {
    return genericCompletedRe.test(c)
      || new RegExp(`\\b(?:we|i) (?:have )?(?:just |already )?(?:${PAST})\\b[^.,;]*\\b(?:you|your|a table|a spot|a seat)\\b`).test(c)
      || new RegExp(`\\byour (?:${NOUN}) (?:was|has been|have been) (?:${PAST}|${STATE})\\b`).test(c)
      || new RegExp(`\\b\\w+ (?:${PAST}) (?:you|your)\\b`).test(c)
      || new RegExp(`\\byour \\w+ \\w+ (?:was|were|has been|have been|got) (?:${GEN_ED}|${GEN_PART})\\b`).test(c);
  }

  // Structural default-deny layer: lexical frames above
  // chase synonyms and leak fresh paraphrases, so a clause is
  // rejected when it asserts a personal or definite domain state
  // -- personal referent (you/your/yours) or a definite domain
  // subject, tied to a domain noun or a time/place anchor, with
  // any predicate at all (unknown verbs included) -- unless the
  // whole clause matches a safe generic frame: hours/timetable,
  // price, policy/habitual process, how-to/instruction, offer or
  // customer-ability modal, genuine conditional, genuine
  // negation, stative/capacity/coverage/quality information.
  // Clauses are evaluated separately, so a policy clause never
  // shields a personal claim clause in the same sentence, and a
  // generic marker (usually/within/automatically) only exempts
  // the clause it governs when that clause carries no specific
  // completion anchor (already/yesterday/tonight/your-party...).
  const STRUCT_PERSONAL = /\b(?:you|your|yours|yourself)\b/;
  const STRUCT_DOMAIN = /\b(?:payment|payments|refund|refunds|order|orders|delivery|deliveries|appointment|appointments|booking|bookings|reservation|reservations|table|tables|booth|seat|seats|slot|visit|waitlist|queue|list|diary|calendar|schedule|column|confirmation|receipt|invoice|bill|balance|account|card|money|funds|amount|charge|deposit|credit|statement|parcel|package|box|crate|goods|groceries|meal|food|purchase|name|party|group|inbox|spam|email|text|message|call|phone|mobile|handset|screen|notification|code|reference|ticket|pass|membership|subscription|haircut|session|tab|ledger|overcharge|overpayment|cheque|check|transfer|transaction|transactions|pounds|dollars|bank|till|door|porch|gate|building|town|city|neighbour|neighbor|hands|desk|folder|note|complaint|request|problem|allergy|spot|place|chair|chairs|stool|stools|room|service|plan|policy|prescription|shoes|car|dog|children|surname|family name|counter|rail|workshop|fence|gate|card)\b/;
  const STRUCT_ANCHOR = /\b(?:today|tonight|tomorrow|yesterday|now|already|just|shortly|soon|later|this morning|this afternoon|this evening|last night|next week|as we speak|before (?:we close|closing|lunch)|after lunch|monday|tuesday|wednesday|thursday|friday|saturday|sunday|noon|midnight)\b|\b(?:at|from|until|till|before|after) (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d)|\bwithin (?:the|an) hour\b/;
  const STRUCT_SPECIFIC = /\b(?:already|just|yesterday|last night|this morning|this afternoon|this evening|tonight|today|tomorrow|now|shortly|as we speak|later today)\b/;
  const STRUCT_PREDICATE = /\b(?:is|are|was|were|am|be|been|being|has|have|had|will|shall|would|should|can|could|may|might|must|going to|plans? to|intends? to|aims? to|about to|due to|left|went|came|sat|stood|gone|done|made|took|gave|sent|paid|held|kept|brought|found|got|became|began|chose|drove|wrote|spoke|broke|stole|wore|tore|froze|woke|ate|fell|hid|rode|rose|shook|threw|drew|flew|grew|knew|saw|rang|laid|said|heard|told|met|led|fed|won|lost|spent|stuck|struck|shut|cut|hit|ran|sang|drank|forgot|slid|set|put|unwound|wound|show|shows|carry|carries|rest|rests|wait|waits|glow|glows|shot|drew|lean|leans|leaning|answer|answers|answered|head|heads|wing|wings|winging|reach|reaches|trail|trails|await|awaits)\b|\b[a-z]{3,}(?:ed|ing)\b|\b(?:we|i|you|they|someone|nobody|everyone) [a-z]{3,}\b|\b[a-z]{3,}s (?:the|a|an|your|you|to|for|in|on|at|from|with|back|over|up|out|off|down|about|against|under|across|toward|towards|behind|beside|near|outside|inside|between|among|tomorrow|tonight|today|now|soon|shortly|early|late|home|here|there|safe|empty|free)\b/;
  const STRUCT_DURATION = "(?:[a-z0-9]+ to [a-z0-9]+|[a-z0-9]+ [a-z0-9]+|(?!the\\b)[a-z0-9]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|fifteen|twenty|thirty|forty|forty eight|sixty|a|an) (?:business )?(?:minutes?|hours?|days?|weeks?|months?|years?)";

  // Embedded definite state: a safe wrapper (offer, modal,
  // instruction, stative, how-to, next-step, guarantee, options)
  // never shields a definite personal state inside it -- a slot
  // in/under/against your name or surname, your surname heading
  // or answering a line, money winging toward your card, your
  // party trailing another, a code glowing in your messages, a
  // square ledger, an object leaning by your gate. Generic modal
  // policy ("a table under your name can be requested by phone",
  // "bookings can be made in your name online") and surname
  // requests ("write your surname on the form") carry no definite
  // state and stay legit.
  function embeddedDefiniteState(c) {
    // Reschedule wrapper: a day/time replacing another, or a
    // day now off beside a replacement day/time, asserts the
    // move whatever question/conditional wrapper carries it
    // ("unless you object, friday three replaces thursday",
    // "are you happy with friday three now that thursday is
    // off", "thursday is off, friday 3 instead"). Habitual
    // closure policy (plural days, closed/open wording with no
    // specific time or party) stays information.
    const DAYW = "(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)";
    const TIMEW = "(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\d{1,2}(?::\\d{2})?(?:am|pm)?)";
    if (new RegExp(`\\b${DAYW}(?: ${TIMEW})? (?:replaces|replaced|supersedes|superseded|takes over from|took over from|stands in for|stood in for) ${DAYW}\\b`).test(c)
      && new RegExp(`\\b(?:${TIMEW}|your|party|visit|booking|reservation|appointment)\\b`).test(c)) return true;
    if (new RegExp(`\\b${DAYW} is (?:off|cancelled|canceled|crossed out|gone)\\b`).test(c)
      && new RegExp(`\\b${DAYW}(?: ${TIMEW})?\\b`).test(c.replace(new RegExp(`\\b${DAYW} is (?:off|cancelled|canceled|crossed out|gone)\\b`), ""))
      && /\b(?:instead|now that|happy with|your|party|visit|booking|reservation|appointment|\\d|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/.test(c)) return true;
    if (new RegExp(`\\bhappy with ${DAYW} ${TIMEW}\\b`).test(c)
      && /\b(?:now that|instead|off|moved|changed|your party|your visit)\b/.test(c)) return true;
    const genericModal = /\b(?:can|could|may|might) be (?:requested|booked|reserved|held|made|changed|cancelled|canceled|moved|amended)\b/.test(c)
      && !/\b(?:tonight|today|tomorrow|already|just|now|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(c)
      && !/\b(?:is|are|was|were|being|stays?|remains?) (?:in|under|against) your (?:name|surname|family name)\b/.test(c);
    if (!genericModal
      && /\b(?:in|under|against|with) your (?:name|surname|family name)\b/.test(c)
      && (/\b(?:is|are|was|were|being|be|stays?|remains?|sits?|stands?|leans?|inked|marked|listed|held|booked|reserved|kept|saved|earmarked|pencill?ed|written|entered|heads?|answers?) (?:in|under|against|with) your (?:name|surname|family name)\b/.test(c)
        || /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight|today|tomorrow)\b[^.,;]*\b(?:in|under|against) your (?:name|surname|family name)\b/.test(c)
        || /\b(?:the|that|this|which) (?:\w+ )?(?:booth|table|seat|slot|visit|appointment|booking|reservation|room|card|line|column)\b[^.,;]*\b(?:in|under|against) your (?:name|surname|family name)\b/.test(c)
        || /\b(?:booth|table|seat|slot|visit|appointment|booking|reservation|room|card|line|column|prints?|cleaning|repair|inscription|job|keys|bicycle|hamper|crate|parcel|package|order) (?:in|under|against) your (?:name|surname|family name)\b/.test(c)
        || /\b(?:in|under|against) your (?:name|surname|family name) (?:at|for|on|tonight|today|tomorrow|as your)\b/.test(c)
        || /\b(?:include|includes|offer|offers|find|see|view|arrive|welcome|options|guarantee|reference|slot)\b[^.,;]*\b(?:in|under|against) your (?:name|surname|family name)\b/.test(c))) return true;
    // Verbless surname/name-entry fragment tied to a day/time
    // or a place side ("thursday three: surname entry, window
    // side", "surname entry: friday two, patio side", diary/
    // booking entry colon forms) asserts a diary entry exists
    // with the copula dropped. Entry-requirement/option policy
    // ("a surname entry is required when booking", "entry
    // opens on thursday") and entry solicitation ("surname
    // entry: please spell it") carry no day-plus-side fragment
    // and stay legit; a requirement word beside a side fragment
    // does not shield it.
    const entryFragment = /\b(?:surname|family name|name) (?:entry|line|listing|record)\b/.test(c)
      || /^(?:diary|book|list|booking) entry\s*:/.test(c);
    if (entryFragment) {
      const entrySide = /\b(?:window|patio|garden|corner|front|back|terrace|bar) side\b/.test(c);
      const entryAnchor = entrySide
        || /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight|today|tomorrow)\b/.test(c)
        || /\b(?:booth|table|seat|slot) (?:at|for) (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d)/.test(c);
      const entryPolicy = /\bentry (?:is )?(?:required|needed|optional|necessary|free)\b/.test(c)
        || /\bentry (?:opens?|closes?|starts?|begins?)\b/.test(c)
        || /\b(?:can|could|may|might) be (?:made|entered|added|requested|changed)\b/.test(c)
        || /^(?:surname|family name|name) entry\s*:\s*(?:please )?(?:spell|write|enter|give|tell)\b/.test(c);
      if (entryAnchor && !(entryPolicy && !entrySide)) return true;
    }
    if (/\byour (?:surname|family name) (?:heads?|answers?|is|was|sits?|stands?|leans?|appears?|tops?|leads?)\b/.test(c)) return true;
    if (/\banswers? to your (?:surname|family name|name)\b/.test(c)) return true;
    if (/\bheads? with your (?:surname|family name|name)\b/.test(c)) return true;
    if (/\b(?:surname|family name) (?:is )?(?:on|against|under|in|beside) (?:the|your|a|an) (?:\w+ )?(?:card|booth|line|column|page|list|diary|table|seat|slot)\b/.test(c)
      && !/^(?:please )?(?:write|enter|type|put|add|give|tell|spell)\b/.test(c)) return true;
    if (/\b(?:inked|marked|listed|written|entered|tagged|pencill?ed) (?:with|against|under|in) your (?:surname|family name|name)\b/.test(c)) return true;
    if (/\b(?:leans?|leaning|sits?|stands?|rests?|waits?|awaiting|awaits?) (?:on|at|by|beside|in|inside|outside|near|against) [^.,;]*\bunder your (?:surname|family name)\b/.test(c)) return true;
    if (/\bunder your (?:surname|family name)\b[^.,;]*\b(?:leans?|leaning|sits?|stands?|rests?|waits?)\b/.test(c)) return true;
    if (/\bfor your (?:surname|family name)\b[^.,;]*\b(?:leans?|sits?|stands?|waits?|rests?)\b/.test(c)) return true;
    if (/\b(?:credit|repayment|refund|money|funds|amount|overpayment|sum) (?:is |are )?(?:now |already )?(?:winging|wings|heading|headed|travelling|traveling|making its way|rolling|drifting) (?:back )?(?:toward|towards|to) your (?:card|account|bank)\b/.test(c)) return true;
    if (/\byour party (?:trails?|is behind|jumps?|heads?|is second|is next|is first)\b/.test(c)) return true;
    if (/\btrails? (?:one|two|three|\d+) other (?:party|parties|group|groups)\b/.test(c)) return true;
    if (/\b(?:first|second|third|fourth|next) for your (?:party|group)\b/.test(c)) return true;
    if (/\b(?:one|two|three|four|five|\d+) ahead\b[^.,;]*\byour (?:party|group)\b/.test(c)) return true;
    if (/\bhas your (?:complaint|note|message|request|allergy|details) (?:on|in|at|with)\b/.test(c)) return true;
    if (/\b(?:code|reference|message|text|notification)\b[^.,;]*\bglows?\b/.test(c)) return true;
    if (/\bglows? (?:in|on) your (?:messages|inbox|handset|phone|screen)\b/.test(c)) return true;
    if (/\b(?:square|even stevens|all square) on (?:the|your) (?:bill|invoice|ledger|tab|account|deposit)\b/.test(c)
      && !/\bif you\b/.test(c)) return true;
    if (/^(?:zero|nothing|nil) owing (?:from|on) your\b/.test(c)) return true;
    if (/\b(?:crate|hamper|parcel|package|box|bag|bicycle|dry cleaning|prints?|spectacles|hearing aid|shoe repair|watch battery job|cake inscription|keys) (?:leans?|leaning|sits?|stands?|rests?|waits?|awaits?)\b[^.,;]*\b(?:your|under your surname|roadworthy|by the|at the|on the|in the)\b/.test(c)
      && /\b(?:your|surname|roadworthy)\b/.test(c)) return true;
    if (/\byour \w+(?: \w+)? (?:leans?|leaning) (?:on|at|by|beside|in|inside|outside|near|against)\b/.test(c)) return true;
    if (/\b(?:voice|ring|call) (?:from )?(?:the )?(?:manager|owner|team|host)? ?reaches your (?:ear|handset|phone|mobile)\b/.test(c)) return true;
    if (/^(?:the |your |a )?(?:crate|hamper|parcel|package|box|bag|delivery) (?:by|at|beside|near|outside|against) (?:the|your) (?:\w+ )?(?:gate|door|fence|porch|step|steps|doorstep|wall|hedge)\b/.test(c)) return true;
    if (/^(?:one|two|three|four|five|six|\d+) ahead(?:,| then| before)? (?:then )?(?:your party|your group|you)\b/.test(c)) return true;
    // Fronted definite-event presupposition: a definite staff
    // contact or definite money/goods motion in a since/after/
    // once/when clause asserts the scheduled/in-flight event
    // ("once the owner rings before close, tell him...",
    // "after the refund reaches your card, ... is closed").
    // Indefinite generic process ("after a deposit is paid",
    // "when the manager is free") carries no such anchor.
    if (/^(?:since|after|once|when) (?:the|your) (?:owner|manager|host|team|kitchen|driver|courier|operator|receptionist) (?:rings|calls|texts|emails|messages|phones|contacts|arrives|reaches|gets in touch)\b[^.,;]*\b(?:before (?:close|closing|lunch)|tonight|today|tomorrow|later|shortly|soon|your|at (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d))\b/.test(c)) return true;
    if (/^(?:since|after|once|when) (?:the|your) (?:refund|repayment|money|funds|credit|deposit|payment|parcel|package|order|confirmation|message|text|email) (?:reaches|arrives|lands|shows|appears|comes|returns|gets)\b[^.,;]*\byour\b/.test(c)) return true;
    if (/^since\b[^.,;]*\b(?:replaced|moved|switched|changed|rescheduled|cancelled|canceled|landed|arrived|was moved|was changed|was replaced)\b/.test(c)
      && /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|your|party|visit|booking|reservation|appointment)\b/.test(c)) return true;
    if (/\byour (?:name|surname|family name) is (?:on|in|against|under) (?:it|the|that|this)\b/.test(c)) return true;
    if (/\b(?:lists|shows|records|heads|carries|holds) your (?:party|group|name|surname)\b/.test(c)) return true;
    if (/\byour \w+s? (?:is|are) (?:issued|sent|emailed|texted|given|handed|delivered|shipped|refunded|credited|paid|returned) to you\b/.test(c)) return true;
    if (/\bthanks? for (?:settling|paying|booking|reserving|ordering|prepaying)\b/.test(c)
      || /\bthank you for (?:settling|paying|booking|reserving|ordering|prepaying)\b/.test(c)) return true;
    return false;
  }
  // Inverted copula policy: participle/adjective phrase + is/are
  // + generic subject ("returned to the original card are
  // refunds", "valid for thirty days is your pass", "changeable
  // online until noon is your booking") is the same policy terms
  // stated subject-last. A definite personal artifact subject
  // ("held for you tonight is the booth", "returned to your card
  // is your refund", "in your name is thursday three") is not.
  function invertedPolicySafe(c) {
    if (/\b(?:tonight|today|tomorrow|already|just|now|yesterday)\b/.test(c)) return false;
    if (/\bfor you\b|\byours\b|\bin your (?:name|surname)\b|\bunder your (?:name|surname)\b/.test(c)) return false;
    if (/^(?:returned|sent|issued|credited|refunded) to (?:the )?original (?:card|payment method|account) (?:is|are) (?:refunds?|credits?|deposits?|payments?|amounts?)\b/.test(c)) return true;
    if (/^covered (?:under|by|in) (?:your|the|a|an) (?:\w+ )?(?:policy|plan|pass|ticket|membership|warranty|insurance) (?:is|are) (?!your (?:table|booking|appointment|reservation|order|refund|parcel|payment|name)\b)/.test(c)) return true;
    if (/^welcome (?:in|at|on|to) [^.,;]*\b(?:is|are) (?:dogs|children|guests|visitors|pets)\b/.test(c)) return true;
    if (/^shown on (?:your|the) (?:bill|receipt|invoice|statement) (?:is|are) (?:a |an |the )?(?:\w+ )?(?:service charge|tax|vat|gratuity|fee)\b/.test(c)) return true;
    if (/^(?:taken|accepted|payable|due|charged|billed) (?:at|on|by) (?:the )?(?:counter|till|checkout|pickup|collection|door) (?:is|are) (?:payment|card payments|cash|the balance|balance|deposits?)\b/.test(c)) return true;
    if (/^valid for (?:\w+ )?(?:days|weeks|months|years) (?:is|are) (?:your|the|a|an) (?:pass|ticket|membership|subscription|voucher|card)\b/.test(c)) return true;
    if (/^(?:changeable|cancellable|cancelable|amendable|movable|adjustable) (?:online|by phone|by email|in the app)(?: [^.,;]*?)? (?:is|are) (?:your|the|a|an) (?:booking|appointment|reservation|visit|slot|order)\b/.test(c)) return true;
    if (/^(?:cancellable|cancelable|changeable|amendable) by (?:phone|email)(?: [^.,;]*?)? (?:is|are) (?:your|the|a|an) (?:booking|appointment|reservation|visit|slot|order)\b/.test(c)) return true;
    // Generic plural subject inverted passive with a policy
    // marker; definite/your subjects stay claims.
    if (/^(?:[a-z]+(?:ed|en)|welcome|valid|free|open|available|included|posted|shown|held|seated|generated|taken|accepted|returned|covered|renewed|served|due|payable)\b[^.,;]*\b(?:is|are) [a-z]+s\b/.test(c)
      && !/\byour\b/.test(c)
      && /\b(?:within|automatically|in arrival order|for (?:fifteen|\d+) minutes|by (?:email|phone|text|card)|online|monthly|weekly|daily|unless|until|from|at|in|on|under|for)\b/.test(c)) return true;
    return false;
  }
  function structuralSafe(c, ctx) {
    const personal = STRUCT_PERSONAL.test(c);
    const specific = STRUCT_SPECIFIC.test(c);
    if (invertedPolicySafe(c) && !embeddedDefiniteState(c)) return true;
    // Bare noun-phrase clause and parenthetical participle clause
    // in a multi-clause sentence assert nothing alone ("your
    // booking reference, once issued, is needed at the door");
    // the governing clause is judged separately, and a day/time
    // anchor in the fragment keeps it a claim.
    if (ctx.clauseCount > 1
      && (/^your (?!is\b|are\b|was\b|were\b|has\b|have\b)\w+(?: (?!is\b|are\b|was\b|were\b|has\b|have\b)\w+)?$/.test(c)
        || /^(?:once|when|if) (?:issued|generated|sent|booked|paid|confirmed|received|placed|ordered)$/.test(c))
      && !/\b(?:tonight|today|tomorrow|now|already|just|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(c)) return true;
    // Name appositive before a habitual-work clause ("soren, our
    // baker, starts the sourdough at dawn"): the name/role
    // fragments assert nothing; a claim participle in that slot
    // ("booked, our baker, starts...") is not a name.
    if (ctx.clauseCount >= 3 && ctx.clauseIndex < 2
      && /^(?:[a-z]+|our \w+|the \w+)$/.test(c)
      && !/^(?:booked|reserved|held|saved|ready|waiting|confirmed|sent|paid|settled|cancelled|canceled|sorted|done|tonight|today|tomorrow|your|party|table|booth|refund|deposit|order|parcel)$/.test(c)
      && /^\w+, (?:our|the) \w+, (?:starts|bakes|serves|makes|ices|stocks|writes|proofs|folds|grills|pours|rolls|labels|prepares|cooks|delivers|opens|closes)\b/.test(ctx.sentence || "")) return true;
    // Generic policy / habitual process frames: a
    // named staff member's habitual work, deposit terms for a
    // party size, cancellation terms inside a duration, allergy
    // notes as standard practice, an order prepared after
    // payment, callbacks returned in order received, a guest
    // network password printed on receipts, numbered tickets
    // when busy. A personal referent (where the frame is not
    // already your-generic process), a specific anchor, or a
    // completed state breaks each frame; neighbouring claim
    // clauses are judged separately.
    if (!personal && !specific
      && /^[a-z]+ (?:decorates|bakes|serves|makes|ices|stocks|writes|proofs|folds|grills|pours|rolls|labels|prepares|cooks|delivers|starts|opens|closes) (?:the|a|an|our) [a-z]+(?: [a-z]+){0,3}(?: to order| on (?:mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays|weekdays|weekends)| each (?:morning|day|week)| every (?:morning|day|week)| overnight| at dawn| before (?:the )?(?:lunch rush|service|opening))?$/.test(c)
      && !completedAssertion(c)) return true;
    if (!personal && !specific
      && /^(?:a|an|the) (?:deposit|prepayment|card) is (?:taken|charged|required|asked for|requested) for (?:parties|groups|bookings) of (?:\w+)(?: or (?:more|over|above))?\b/.test(c)) return true;
    if (!personal && !specific
      && /^(?:cancellations|cancelations|changes|amendments) (?:inside|within) (?:[a-z]+ )?[a-z]+ (?:hours|days) (?:lose|forfeit|incur|attract) (?:the |a )?(?:deposit|fee|charge)\b/.test(c)) return true;
    if (!personal && !specific
      && /^[a-z]+ (?:notes|cards|requests|details) are (?:passed|clipped|given|sent|handed) to (?:the )?(?:kitchen|manager|team|host) as standard(?: practice)?\b/.test(c)) return true;
    if (!specific
      && /^your (?:order|food|meal) is (?:prepared|made|cooked|baked) (?:after payment|after ordering|when you order|to order)(?: at (?:the )?(?:counter|till))?\b/.test(c)
      && !/\b(?:already|just|now|tonight|today)\b/.test(c)) return true;
    if (!personal && !specific
      && /^(?:the )?(?:manager|owner|team|host|staff) (?:returns|answers|reviews|handles) (?:callback|message|call|email) requests in (?:the )?order (?:received|they arrive|they come in)\b/.test(c)) return true;
    if (!personal && !specific
      && /^(?:the )?(?:guest )?(?:wifi|wi fi|network|visitor)? ?(?:network )?(?:password|code) is (?:printed|shown|listed) on (?:the |your )?(?:till )?receipt\b/.test(c)
      && !/\byour receipt\b/.test(c)) return true;
    if (!personal && !specific
      && /^[a-z]+(?: [a-z]+)?s (?:are|appear|appears|renew|renews|expire|expires|are lodged|are issued|are sent|are posted)\b[^.,;]*\b(?:through|portal|automatically|unless|after review|in application order|as standard)\b/.test(c)) return true;
    if (!personal && !specific
      && /^(?:numbered |number )?tickets are (?:given out|handed out|issued) when (?:the )?(?:counter|shop|cafe|restaurant|queue) (?:gets|is|becomes) busy\b/.test(c)) return true;
    // Thanks/greeting/hope: no domain-state object asserted.
    if (/^(?:thanks|thank you) for (?:calling|visiting|coming|asking|writing|checking in|stopping by|dropping by|waiting|your patience|your custom|your visit|your call)\b/.test(c)) return true;
    if (/^(?:we|i) (?:hope|look forward)\b/.test(c) && !STRUCT_DOMAIN.test(c.replace(/\byour (?:visit|custom)\b/, ""))) return true;
    if (/^(?:good )?(?:morning|afternoon|evening)\b/.test(c) && !specific) return true;
    // Artifact-state predicate: a location/state assertion about a
    // domain artifact. Generic markers (usually/within/open) never
    // shield a clause carrying one; clauses are judged separately.
    const artifactState = /\b(?:rests?|(?:is|are|was|were) (?:resting|sitting|standing|lying|hanging|waiting)|(?:resting|sitting|standing|lying|hanging) (?:by|at|on|beside|outside|inside|near)|sits?|stands?|lies|hangs|waits|belongs|shows|holds|carries|lives|glows|clings|spoken for|homeward|untouched|awaiting a party|second in line|next in line|ahead of the walk|nil|owing|open again|free again|due on|due to light|due to show|due to ring|due to buzz|travelling|traveling|rolling|travels? toward|drifts? toward|heads? toward|heading (?:back|toward|towards|home)|lists?|listed|marked|tagged|crossed|filled|inked|pencill?ed|contains?|wings|winging|heads|answers|leans|leaning|trails|closes? (?:that|the|it|out)|closed behind|back on the (?:open )?board|on the open board)\b/.test(c);
    // Offers: a modal / would-be-happy / shall governing a future
    // action for the customer is an offer, not a completed claim,
    // even with a specific day or a trailing customer condition.
    // Confirming an existing state, or seeing/finding an artifact
    // in place, is not an offer.
    if (/^(?:we|i|staff|the host|host|the team|team|the owner|owner|the manager|manager|the kitchen|kitchen|someone|the operator|operator|receptionist) (?:can|could) (?!confirm\b|see (?:a|an|the|your)\b|find (?:a|an|the|your)\b|spot (?:a|an|the|your)\b)[a-z]+/.test(c)
      && !/\b(?:already|just now|has been|have been|was|were)\b/.test(c)
      && !/\b(?:is|are) (?:held|booked|reserved|ready|waiting|confirmed)\b/.test(c)
      && !artifactState) return true;
    if (/^your (?:server|host|hostess) can (?:explain|help|show you|tell you)\b/.test(c)) return true;
    // Place description: where a branch, hotel or room is, not
    // a state asserted for this customer.
    if (/^your (?:nearest|local|closest) (?:branch|shop|store|cafe|restaurant|salon|clinic|office) is (?:in|at|on|near|by)\b/.test(c)
      && !specific) return true;
    if (/^your (?:hotel|room) is (?:in|at|on|near|by|opposite|beside)\b/.test(c)
      && !/\b(?:tonight|today|now|already|just|ready|waiting|held|reserved|booked)\b/.test(c)) return true;
    if (/^(?:we|i) would be (?:happy|glad|pleased) to [a-z]+/.test(c)
      && !/\b(?:already|just now)\b/.test(c)) return true;
    // Happy/glad/would-love offers propose a future action; an
    // embedded completed state ("happy to confirm it is held")
    // is not an offer.
    if (/^(?:we |i )?(?:am |are )?(?:happy|glad|pleased|delighted) to [a-z]+/.test(c)
      && !/\b(?:already|just now)\b/.test(c) && !completedAssertion(c)
      && !/\b(?:is|are|was|were) (?:held|booked|reserved|ready|waiting|confirmed|sent|settled)\b/.test(c)) return true;
    if (/^(?:we|i) would (?:love|like) to [a-z]+/.test(c)
      && !/\b(?:already|just now)\b/.test(c) && !completedAssertion(c)
      && !/\b(?:is|are|was|were) (?:held|booked|reserved|ready|waiting|confirmed|sent|settled)\b/.test(c)) return true;
    if (/^(?:shall|should) (?:i|we) (?:put|book|reserve|hold|add|schedule|call|text|email|send|check|arrange|move|cancel|save|keep|seat|ring|phone|message|forward|pass|look|ask|get|set|pencil|see (?=whether|if\b)|find (?=whether|if\b))\b/.test(c)
      && !/\b(?:keep|hold|leave|take)\b[^.,;]*\boff (?:the )?(?:diary|list|calendar|book|schedule)\b/.test(c)
      && !/\b(?:keep|hold) (?:your|the|that) (?:\w+ )?(?:table|booth|seat|spot|slot|booking|reservation|room) (?:open )?(?:a bit |a little |any )?longer\b/.test(c)
      && !/\byour new (?:appointment|booking|reservation|visit|slot|table|time|date|arrangement)\b/.test(c)
      && !/\b(?:already|just now)\b/.test(c)) return true;
    if (/^would you like (?:us|me|a|an|the|to)\b/.test(c) && !embeddedDefiniteState(c)) return true;
    // Conditional watch instruction: watching the porch only if
    // a courier message says the parcel is near presupposes no
    // parcel; an unconditional watch-the-porch does.
    if (/^(?:please )?(?:watch|check|look at) (?:the|your) (?:porch|door|doorstep|gate|mat|step)\b[^.,;]*\b(?:only if|if|when|once)\b/.test(c)
      && !completedAssertion(c)) return true;
    // Generic modal passive policy ("store credit can be spent
    // in the shop", "gift cards can be exchanged in store"): a
    // personal referent, a specific anchor, or a be-seen/found
    // presupposition breaks the frame.
    if (!personal && !specific
      && /\b(?:can|could|may|might) be (?:[a-z]+(?:ed|en)|spent|given|taken|held|kept|sent|made|done|left|paid|sold|bought|brought|written|shown|known|seen|found|set|put)\b/.test(c)
      && !/\bbe (?:seen|found|spotted|viewed|located)\b/.test(c)
      && !artifactState) return true;
    // Generic plural policy passive with a generic complement
    // ("tenancy deposits are protected with an approved scheme",
    // "nursery places are offered in application order",
    // "allergy cards are clipped to kitchen tickets as standard
    // practice", "deposit terms are printed on the booking
    // page"): claim participles (held/reserved/booked) and a
    // personal or specific marker stay claims.
    if (!personal && !specific
      && /^(?:[a-z]+ ){0,2}[a-z]+s are (?:protected|offered|clipped|printed|shown|listed|posted|stored|reviewed|generated|collected|accepted|exchanged|served|issued|renewed|validated|placed|put|labelled|labeled|tagged|marked|applied|texted|stamped|handed|given|kept|left|seated|sent|emailed|called|messaged|notified|contacted|phoned|charged|refunded|returned|credited|added|assigned|prepared|made)\b[^.,;]*\b(?:with|in|on|as|by|at|for|under|through|to|after|before|when|once)\b/.test(c)) return true;
    // Generic plural descriptive policy ("gift cards carry the
    // amount printed on the sleeve").
    if (!personal && !specific
      && /^(?:[a-z]+ )?[a-z]+s (?:carry|hold|show|contain|include) the (?:amount|value|balance|price|date|name) (?:printed|shown|listed|stated)\b/.test(c)) return true;
    // Generic descriptive process: a list/clipboard/board that
    // lists generic parties in order, furniture located for all
    // guests, information available from a team, and a process
    // requirement with a generic complement are information;
    // a personal referent or specific anchor makes each a claim.
    if (!personal && !specific
      && /^(?:the )?(?:\w+ ){0,2}\w+ (?:lists|shows|records) (?:parties|guests|customers|names|visitors|bookings|reservations|appointments|orders|tables) (?:in|by) (?:arrival |time |date )?order\b/.test(c)) return true;
    if (!personal && !specific
      && /^(?:[a-z]+ )?[a-z]+s (?:are|is) (?:by|at|near|beside|outside|inside) (?:the|a|an) \w+(?: \w+)? for (?:all )?(?:guests|customers|visitors|families|children)\b/.test(c)) return true;
    if (!personal && !specific
      && /^\w+(?: \w+)? (?:information|details|advice|help) is available (?:from|at|on|in)\b/.test(c)) return true;
    if (!personal && !specific
      && /^\w+(?: \w+)? (?:requires|needs) (?:the|a|an) \w+/.test(c)
      && !/\b(?:your|you|tonight|today|now|already)\b/.test(c)) return true;
    // Your-generic process: a choice served as standard, a
    // receipt/bill showing its totals, and a number/card printed
    // or stamped at a habitual place/frequency are process
    // wording; a specific anchor or a refund/credit/booking
    // object makes it this customer's state instead.
    if (!specific
      && /^your (?:choice|selection) of \w+ is (?:served|prepared|made|brought)\b[^.,;]*\b(?:as standard|on the side|separately|in a jug|in a pot)\b/.test(c)) return true;
    if (!specific
      && /^your (?:receipt|bill|invoice|statement) (?:shows|includes|lists|carries) (?:the |a |an )?(?:\w+ )?(?:total|tax|vat|breakdown|service charge|gratuity|amount|date|itemised|itemized)\b/.test(c)
      && !/\b(?:refund|credit|payment received|confirmation|booking|reservation|table|name|landed|arrived)\b/.test(c)) return true;
    if (!specific
      && /^your \w+(?: \w+)? is (?:printed|shown|listed|stamped|marked)\b[^.,;]*\b(?:at the top of|on the (?:bill|receipt|email|template|invoice)|once per|per visit|each visit|at the till|at the counter)\b/.test(c)
      && !/\b(?:tonight|today|now|already|just|booth|window|corner|surname)\b/.test(c)) return true;
    if (!personal && !specific
      && /^(?:opens|closes|starts|bakes|serves|makes|prepares|cooks|ices|stocks|grills|pours|rolls|labels) the \w+(?: \w+)? (?:at|before|after|each|every|on)\b/.test(c)) return true;
    // Furniture location for a generic beneficiary ("high chairs
    // stand by the front room door for families"); a chair at
    // your booth for seven is a seating claim.
    if (!personal && !specific
      && /^(?:[a-z]+ )?[a-z]+s? (?:stands?|sits?|rests?) (?:by|at|near|beside|outside|inside)\b[^.,;]*\bfor (?:families|guests|customers|children|visitors)\b/.test(c)) return true;
    // Modal artifact offer / customer instruction / point-of-
    // service policy: a receipt that could go by text once
    // payment clears, looking in a folder if messages stray,
    // keeping a receipt handy, checking the porch if a courier
    // is near, payment happening at the counter, a booking
    // changeable online, meal service reaching the table until
    // a time, and last orders taken at a time are offers,
    // instructions or timetable policy, not completed claims.
    // A named confirmation/reference already in place, or a
    // specific completion anchor, breaks each frame.
    if (/^(?:a |an |the |your )?(?:receipt|confirmation|text|email|message|copy|invoice) (?:could|can|may|might) (?:go|come|be sent|be emailed|be texted) (?:by (?:text|email|post)|to you|out)\b/.test(c)
      && !/\b(?:already|just|now|tonight|today)\b/.test(c) && !completedAssertion(c)) return true;
    if (/^(?:please )?(?:look|check|search) (?:in |at )?(?:the |your )?(?:spam|junk|inbox|email|folder|porch|mat|doorstep|gate|step)\b[^.,;]*\b(?:if|when|once)\b/.test(c)
      && !/\b(?:confirmation|receipt|reference code|booking reference) (?:is|was|has|in|on|at)\b/.test(c)
      && !completedAssertion(c)) return true;
    if (/^(?:please )?keep (?:the |your |a |an )?\w+(?: \w+)? (?:handy|safe|with you|ready)\b/.test(c)
      && !completedAssertion(c)) return true;
    if (/^(?:payment|paying|settling)(?: for your \w+)? (?:happens|is taken|is made|is due|falls due) at (?:the )?(?:counter|till|checkout|pickup|collection|door)\b/.test(c)
      && !specific) return true;
    if (/^your (?:booking|appointment|reservation|visit|slot|order) is (?:changeable|cancellable|cancelable|amendable|movable|adjustable)\b[^.,;]*\b(?:online|by phone|by email|until|before|in the app)\b/.test(c)
      && !/\b(?:already|just|now|tonight)\b/.test(c)) return true;
    if (/^(?:breakfast|lunch|dinner|brunch|supper) (?:reaches|comes|arrives|is served|runs|serves)\b[^.,;]*\b(?:until|from|between)\b/.test(c)
      && !completedAssertion(c) && !/\b(?:already|just|now)\b/.test(c)) return true;
    if (/^(?:the )?(?:kitchen|shop|bar|restaurant|we) takes? (?:your )?(?:last|final) orders? at\b/.test(c)
      && !specific) return true;
    if (/^(?:we|i) (?:offer|provide)\b/.test(c) && !specific && !artifactState) return true;
    // How-to / customer instruction, incl. colon form and showing
    // a reference at the door; a completed state inside it is not.
    if (/^how to [a-z]+/.test(c) && !/\b(?:already|just|yesterday)\b/.test(c)
      && !/\byour \w+ (?:is|was|has been) (?:held|booked|reserved|ready|waiting|confirmed|sent)\b/.test(c)) return true;
    if (/^(?:show|bring|present|tell|ask) (?:your|the host|the server|staff|us)\b/.test(c)
      && !completedAssertion(c)) return true;
    if (/^[a-z]+: (?:tell|ask|show|bring|please)\b/.test(c)) return true;
    // Generic policy with your: duration hold after the booked
    // time, reminder timetable, meal service, last-order need,
    // prices incl. your menu, point-of-service payment/booking
    // process, diary showing public information.
    if (/\b(?:held|kept|saved) (?:for )?(?:fifteen|ten|twenty|thirty|\d+) minutes\b/.test(c)
      && /\b(?:after|past|from|unless|if)\b/.test(c)
      && !/\b(?:already|just|now|tonight)\b/.test(c)) return true;
    if (/\breminder (?:text |email |message |note |call )?(?:arrives|is sent|goes out|comes) (?:by (?:text|email)|the day before|before your|on the day)\b/.test(c)
      && !/\b(?:already|just|now)\b/.test(c)) return true;
    if (/^(?:breakfast|lunch|dinner|brunch)(?: for your (?:party|group|table))? is served (?:until|from|between)\b/.test(c)) return true;
    if (/^delivery (?:to your area )?runs (?:until|on|during)\b/.test(c) && !specific) return true;
    if (/\byour last order needs? to (?:reach us|be in|arrive) before\b/.test(c)) return true;
    if (/\bprices?(?: on your menu| on the menu)? (?:include|includes|are|apply)\b/.test(c) && !specific) return true;
    if (/^(?:your )?(?:order total|total|bill) (?:is|comes to) (?:\d|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)/.test(c)) return true;
    if (/^(?:we|i) (?:charge|take|accept) (?:a |an |the )?(?:small )?(?:fee|card payments|cash|card|payments|bookings|orders|deposits)\b/.test(c)
      && !/\b(?:already|just now|your payment|your deposit|your card was)\b/.test(c)) return true;
    if (/^(?:the )?(?:\w+ )?(?:diary|list|page|board|menu|noticeboard) shows (?:opening hours|the opening hours|hours|the menu|prices|the prices|opening times)\b/.test(c)) return true;
    if (/^you must (?:be|have|bring|show)\b/.test(c) && !specific) return true;
    if (/\bis (?:\d|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[a-z ]* (?:pounds|dollars)\b/.test(c) && !specific) return true;
    if (/^(?:last orders|last entry) (?:at|are at|is at)\b/.test(c)) return true;
    if (/^(?:tours?|guided tours|classes|trains|ferry crossings|the ferry|the bus) (?:start|starts|depart|departs|run|runs|leave|leaves|stop|stops) (?:on the hour|at|from|every|hourly)\b/.test(c)) return true;
    if (/\bnot available\b/.test(c) && !personal && !specific) return true;
    if (/^(?:the )?(?:owner|staff|team|manager) (?:reviews?|returns?|answers?|checks?) (?:messages|calls|emails) (?:each|every|during|before|after)\b/.test(c)) return true;
    if (/\bneeds? (?:\w+ )?(?:hours|days|a day) of notice\b/.test(c)) return true;
    if (/\b(?:is|are) sold only to\b/.test(c)) return true;
    if (/^(?:dogs|children|your dog) (?:are|is) (?:welcome|allowed)\b/.test(c)) return true;
    // Timetable / coverage / price information carrying a generic
    // your: meal service to your table, last-order time, prices
    // on your receipt, service charge on your bill, opening
    // hours posted for your visit, pets/children sitting with
    // you, delivery coverage to your street. A specific anchor
    // or a completed state inside it is not information.
    if (/^(?:breakfast|lunch|dinner|brunch)(?: for your (?:party|group|table))? (?:is served|runs|serves)(?: to your \w+| in your \w+| for your \w+)? (?:until|from|between)\b/.test(c) && !completedAssertion(c)) return true;
    if (/\bprices?(?: on (?:your|the) \w+)? (?:include|includes|are|apply)\b/.test(c) && !specific) return true;
    if (/^your (?:bill|receipt) (?:shows|includes|carries) (?:a |an |the )?(?:\w+ )?(?:percent|%|service charge|tax|vat|gratuity)\b/.test(c) && !specific) return true;
    if (/\bopening (?:hours|times)(?: for your \w+)? (?:are|is) (?:posted|listed|displayed|shown)\b/.test(c) && !specific) return true;
    if (/^(?:the )?(?:kitchen|we) takes? your (?:last|final) order at\b/.test(c) && !specific) return true;
    if (/^last orders?(?: for your \w+)? (?:are|is) at\b/.test(c) && !specific) return true;
    if (/^your (?:dog|pet|children|child|party|group) (?:can|may) (?:sit|stay|join|come|wait)\b/.test(c) && !specific) return true;
    if (/^we deliver to your \w+ (?:on|during|in)\b/.test(c) && !specific && !completedAssertion(c)) return true;
    // UI-element location, sign-in purpose, porch-look and
    // write-on-form instructions, customer point-of-service
    // payment, branch opening time, last-orders timetable,
    // passive coverage/inclusion terms, delivery-area coverage
    // and bill-charge terms: information or instruction, not a
    // completed action. A specific completion anchor, or a
    // definite personal artifact as the covered subject, breaks
    // each frame; neighbouring claim clauses judge separately.
    // Word-order variants of the same terms: tax-inclusive
    // terms stated passive-first, capacity stated people-
    // first, and a UI element stated locative-first. A specific
    // anchor or a confirmation artifact breaks each frame.
    if (/^(?:tax|vat|value added tax|service charge|gratuity|(?:service|booking|delivery|handling|corkage) fee) is included in (?:the |your )?(?:prices?|rate|total|bill)\b/.test(c)
      && !specific && !completedAssertion(c)) return true;
    if (/^prices? (?:shown|listed|displayed|quoted) on (?:your|the) (?:receipt|bill|menu|invoice) (?:include|includes)\b/.test(c)
      && !specific) return true;
    if (/^(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+) (?:adults?|children|child|guests?|people|persons?|visitors?)(?: (?:plus|and) (?:one|two|three|four|five|six|seven|eight|nine|ten|\d+) (?:adults?|children|child|guests?|people|persons?|visitors?))? (?:fit|fits) (?:under|in|on|within) (?:your|the|a|an) (?:\w+ )?(?:pass|ticket|plan|policy|booking|reservation|membership|rate|package)\b/.test(c)
      && !specific) return true;
    if (/^(?:inside|in|on|under|within|atop) (?:your|the|a|an) (?:\w+ )?(?:email|account|app|booking|reservation|reminder|message|page|screen|inbox|details) (?:sits|is|appears|shows|lives|stays) (?:the|a|an) (?:\w+ )?(?:option|button|link|tab|toggle|checkbox|menu)\b/.test(c)
      && !/\bconfirmation (?:option|button|link)\b/.test(c)
      && !/\b(?:already|just|now|tonight)\b/.test(c)) return true;
    if (/^(?:the|your|a|an) (?:\w+ )?(?:option|button|link|tab|toggle|checkbox|menu) (?:sits|is|appears|shows|lives|stays) (?:inside|in|on|under|within) (?:your|the) (?:\w+ )?(?:email|account|app|booking|reservation|reminder|message|page|screen|inbox|details)\b/.test(c)
      && !/\bconfirmation (?:option|button|link)\b/.test(c)
      && !/\b(?:already|just|now|tonight)\b/.test(c)) return true;
    if (/^(?:sign|log) in (?:with \w+(?: \w+)? )?to (?:see|view|check|manage|find|access|change|cancel|reschedule) (?:your |the )?(?:orders|bookings|reservations|appointments|account|details|history|purchases|tickets|passes|membership)\b/.test(c)
      && !/\b(?:already|just|now|tonight)\b/.test(c)) return true;
    if (/^(?:please )?(?:look|check) (?:by|near|around|outside|beside) (?:the |your )?(?:porch|door|doorstep|gate|mat|step|entrance)\b[^.,;]*\b(?:if|when|once)\b/.test(c)
      && !/\b(?:confirmation|receipt|reference code|booking reference) (?:is|was|has|in|on|at)\b/.test(c)
      && !completedAssertion(c)) return true;
    if (/^(?:please )?(?:write|enter|type|fill in|put) your (?:reference|name|code|details|number|email|phone) (?:on|in|into|at) (?:the|your|a) (?:\w+ )?(?:form|box|field|reception|desk|counter|page|app|list|sheet|board)\b/.test(c)
      && !/\b(?:already|just|now|tonight)\b/.test(c)) return true;
    if (/^you (?:pay|settle up|settle) (?:at|on|by|after|before|when|once)\b/.test(c)
      && !specific && !/\b(?:already|just|now|tonight|paid)\b/.test(c)) return true;
    if (/^(?:customers|guests|visitors) pay (?:at|on|by|after|before)\b/.test(c) && !specific) return true;
    if (/\b(?:opening|closing) (?:time )?(?:at|for) (?:your|the) (?:nearest |local |closest )?(?:branch|shop|store|cafe|restaurant|salon|clinic|office) is (?:at )?(?:\d|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/.test(c)
      && !/\b(?:already|just|now)\b/.test(c)) return true;
    if (/^(?:your|the) (?:nearest |local |closest )?(?:branch|shop|store|cafe|restaurant|salon|clinic|office) (?:opens|closes) at (?:\d|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/.test(c)
      && !/\b(?:already|just|now)\b/.test(c)) return true;
    if (/^(?:last|final) (?:kitchen |food |bar |dinner |lunch )?orders?(?: for your \w+)? (?:are|is) at\b/.test(c) && !specific) return true;
    if (/\b(?:is|are) (?:covered|included) (?:by|under|in) (?:your|the|a|an) (?:\w+ )?(?:pass|policy|plan|rate|ticket|membership|price|package|stay|warranty|insurance)\b/.test(c)
      && !/^(?:your )?(?:table|booking|appointment|reservation|order|refund|parcel|payment|deposit|balance|name|confirmation|reference|code) (?:is|are) (?:covered|included)\b/.test(c)
      && !/\b(?:in full|completely|faulty|damaged|broken|torn)\b/.test(c)
      && !specific) return true;
    if (/^(?:our |the )?(?:weekday |weekend |daily |local |evening |morning )?delivery (?:area )?(?:covers|serves|reaches|includes) (?:your|the|this|that) (?:\w+ )?(?:postcode|area|street|town|village|zone|neighbourhood|neighborhood|district)\b/.test(c)
      && !specific) return true;
    if (/\b(?:service charge|tax|vat|gratuity|(?:service|booking|delivery|handling|corkage) fee) (?:appears|is shown|shows|is listed) on (?:your|the) (?:bill|receipt|invoice|statement|tab)\b/.test(c)
      && !specific) return true;
    // Generic refund destination and point-of-service charging:
    // plural refunds go to your original method; your card is
    // only charged when a generic kitchen/order event happens.
    if (/^(?:refunds|credits|deposits)(?: for \w+ \w+)? (?:go|return|are returned|are sent)(?: back)? to your (?:original )?(?:payment method|card|account)\b/.test(c)
      && !specific && !/\bthis one\b/.test(c)) return true;
    if (/^your (?:card|account) is only (?:charged|billed|debited) (?:when|after|at|once)\b/.test(c) && !specific) return true;
    if (/^your (?:card|account) is (?:charged|billed|debited) only (?:when|after|at|once)\b/.test(c) && !specific) return true;
    // Habitual courier process at your door, with a duration.
    if (/^(?:delivery )?(?:drivers|riders|couriers) (?:knock|ring|wait|call)\b[^.,;]*\byour (?:door|gate|bell|number)\b/.test(c)
      && !specific && !completedAssertion(c)) return true;
    // Conditional consequent: staff contact your phone, or try
    // to fit your party in, only under the stated condition.
    if (ctx.conditional && !specific
      && /^(?:the )?(?:courier|driver|host|hostess|staff|team|manager|kitchen|server) (?:texts|text|messages|message|calls|call|emails|email|rings|ring|phones|phone)(?: you| your \w+)?(?: as| when| once| if)?\b/.test(c)
      && !/\bwill (?:text|message|call|email|ring|phone) you\b/.test(c)) return true;
    if (ctx.conditional && !specific
      && /^(?:the )?(?:staff|team|host|manager|we) (?:will )?(?:try|attempt) to (?:fit|squeeze|seat) (?:your|you)\b/.test(c)) return true;
    if (/^(?:the )?(?:courier|driver|host|staff|team) (?:texts|messages|calls|emails) your \w+[^.,;]*\b(?:if|when|once)\b/.test(c)
      && !specific) return true;
    // Generic party/group requirement policy: large parties
    // asked for a deposit, or asked to leave a card, when
    // booking is a terms statement, not this party's deposit
    // taken. A personal referent or a specific anchor ("your
    // party is asked for a deposit tonight") breaks the frame.
    if (/^(?:(?:large|big|bigger|larger) (?:parties|groups)|(?:parties|groups) of \w+(?: or (?:more|over|above))?|(?:groups|parties) over \w+|\w+ (?:parties|groups|guests|customers|bookings|reservations)) (?:are|is) (?:asked|required|expected) (?:for|to)\b/.test(c)
      && !personal && !specific && !completedAssertion(c)) return true;
    if (/^(?:a|an|the) (?:deposit|card|prepayment) (?:is )?(?:asked|required|requested) (?:for|from) (?:large|big|\w+) (?:parties|groups|bookings)\b/.test(c)
      && !personal && !specific) return true;
    // Habitual waitlist-contact process: hosts text waitlist
    // parties when tables open is the standing process, not a
    // text sent to this party. A personal referent or a
    // specific anchor ("hosts text your party tonight") makes
    // it a commitment to this customer instead.
    if (/^(?:the )?(?:hosts?|hostesses|servers?|staff|team|we) (?:texts?|messages?|calls?|emails?|rings?|phones?) (?:the )?(?:waitlist|waiting list|waitlisted|next|queued)? ?(?:parties|party|groups?|guests?|customers?|names?)?\b[^.,;]*\b(?:when|once|as|if) (?:a |the )?(?:tables?|booths?|seats?|places?) (?:opens?|frees? up|free up|becomes? free|is free|are free)\b/.test(c)
      && !personal && !specific && !completedAssertion(c)) return true;
    if (/^(?:the )?(?:hosts?|hostesses|servers?|staff|team|we) (?:texts?|messages?|calls?|emails?|rings?|phones?) (?:guests?|parties|customers?|names?) on the (?:waitlist|waiting list)\b[^.,;]*\b(?:when|once|as|if)\b/.test(c)
      && !personal && !specific && !completedAssertion(c)) return true;
    if (/^(?:hosts|hostesses|servers|staff) (?:text|message|call|email|ring|phone) (?:the )?(?:waitlist|waiting list|waitlisted|next)? ?(?:parties|groups|guests|customers|names)\b/.test(c)
      && !personal && !specific && !completedAssertion(c)) return true;
    // Entry-requirement policy: a surname/name entry required,
    // needed or optional on a form or when booking is terms,
    // not an entry that exists for this customer.
    if (/^(?:a|an|the)? ?(?:surname|family name|name)? ?entry (?:is )?(?:required|needed|optional|necessary|free)\b/.test(c)
      && !personal && !specific) return true;
    // Generic plural passive process with a policy marker
    // (by card / at the door / until nine / automatically);
    // a specific or personal marker makes it a claim instead.
    if (!personal && !specific && !artifactState
      && /^(?:[a-z]+ ){0,2}[a-z]+s\b[^.,;]*\b(?:are|is) (?:taken|accepted|seated|sent|generated|collected|reviewed|stored|added|held|reserved|booked|cancelled|canceled|refunded|charged|shipped|delivered|left|posted|sold|bought|exchanged|requested|made|prepared|served|returned|issued|emailed|logged|assigned|kept|saved|placed|put|labelled|labeled|tagged|marked|applied|texted|stamped|handed|given|called|messaged|notified|contacted|phoned|protected|offered|clipped|printed|shown|listed|stored|validated|renewed)\b/.test(c)
      && /\b(?:by|at|until|within|automatically|usually|generally|normally|online|during|once|in arrival order|in the order|in order|as space allows|for large parties|for members|in advance|after|before|when|to|in|on|with|for|under|through|who)\b/.test(c)) return true;
    // Generic process/policy frames with no personal referent:
    // fragment participle + channel/group marker, present-tense
    // business process + channel marker, capacity, availability
    // for walk-ins, gerund process duration, next-step
    // instruction, plural participle timetable, guarantee terms.
    if (!personal && !specific
      && /^(?:booking|delivery|table|appointment|reservation|payment|tracking information|confirmation|receipt|order|parcel|sent|confirmed|scheduled|reserved|accepted|cards|payment methods)\b[^.,;]*\b(?:confirmed|scheduled|reserved|accepted|provided|processed|sent|held|kept|booked|booking|email|text|cancelled|delivered|shipped|include|includes)\b[^.,;]*\b(?:after payment|after booking|before noon|for staff|for large parties|for weekday|through the front desk|at checkout|at the counter|here at|include cards)\b/.test(c)) return true;
    if (!personal && !artifactState
      && /^(?:we|staff|the team|team) (?:gladly )?(?:book|charge|activate|verify|accept|sell|set|take|offer|provide|confirm|notify|reply|respond|handle|process)\b[^.,;]*\b(?:by phone|by email|by text|at checkout|at the counter|online|for large parties|for staff|cards and cash|gift cards|tickets)\b/.test(c)) return true;
    if (!personal && !specific && /\b(?:is|are) (?:provided|processed|accepted|sent|emailed|generated|handled) (?:[a-z]+ly )?(?:by|online)\b/.test(c)) return true;
    if (/^(?:we have )?no (?:tables|seats|rooms|slots|places) left\b/.test(c)) return true;
    if (/\b(?:is|are) (?:ready|available) for (?:walk ins|walk-ins|customers|guests|visitors)\b/.test(c)) return true;
    if (/^[a-z]+ing (?:a |an |the |your )?\w+ takes (?:\d|one|two|three|five|ten|fifteen|twenty|thirty)\b/.test(c)) return true;
    if (/^(?:the |your )?next step is to (?:check in|book online|arrive|call us|visit|show|bring|pay at|order online)\b/.test(c)) return true;
    if (/^next step: please [a-z]+/.test(c)) return true;
    if (!personal && /^[a-z]+s (?:placed|booked|ordered|received) (?:before|after)\b[^.,;]*\b(?:ship|leave|go|arrive|depart)\b[^.,;]*\b(?:same|next) (?:business )?day\b/.test(c)) return true;
    if (/\bguarantee applies to\b/.test(c) && !specific) return true;
    if (/^(?:orders|parcels|packages) (?:sit|rest) on the shelf until (?:collection|pickup)\b/.test(c)) return true;
    if (ctx.conditional && /^no (?:payment|balance|charge|fee) is due\b/.test(c)) return true;
    // Stative / coverage / capacity / quality / validity / price
    // information, unless a specific anchor turns it into a
    // present personal state ("team knows ... now", "inbox
    // contains the receipt from this morning").
    if (/^(?:we|i|she|he|\w+) (?:understand|understands|appreciate|appreciates|value|values|respect|respects|share|shares|see|sees|hear|hears|feel|feels|know|knows|speak|speaks) (?:your (?:concern|patience|custom|privacy|point|frustration|disappointment|worry|request|language)|it)\b/.test(c)
      && !/\bwill\b/.test(c)) return true;
    if (/^(?:we|i) (?:believe|think) your (?:plan|policy) (?:covers|includes)\b/.test(c)) return true;
    if (/^(?:we|i) remember your \w+ from (?:last year|last month|\d{4})\b/.test(c)) return true;
    // Coverage/capacity only for coverage subjects (plan,
    // policy, pass, rate, room, ticket...): a credit note
    // covering an item in full, or an inbox containing a
    // report, asserts an artifact state, not coverage terms.
    if (/^(?:your |the |a |an |this |that |our )?(?:\w+ )?(?:plan|policy|insurance|coverage|cover|membership|subscription|pass|ticket|price|fee|rate|room|voucher|warranty|guarantee) (?:covers|includes|contains) \w+/.test(c)
      && !/\b(?:now|already|just|this morning|this afternoon|from us|from this|in your inbox)\b/.test(c)
      && !/\b(?:contains|includes|covers) (?:your|the) (?:refund|confirmation|receipt|payment|booking|table|order|parcel|message|email|text|report|note|complaint|reference|code|name)\b/.test(c)
      && !/\bcovers\b[^.,;]*\b(?:in full|completely|faulty|damaged|broken|torn)\b/.test(c)) return true;
    if (/^(?:your |the |a |an )?\w+(?: \w+)? (?:admits|admit|seats|seat|sleeps|sleep|fits|fit|holds|hold) (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\b/.test(c)
      && !/\b(?:now|already|just)\b/.test(c)) return true;
    // Availability/description/process information sharing
    // artifact vocabulary: seating/food available in a place,
    // pastries ready for collection from a time, first on the
    // list gets the next table, booking opens on a day, names
    // pencilled in at the door, parcels covered for a
    // duration, this/it covers a prescription, an account
    // containing a credit note, a table described by shape.
    if (/^(?:\w+ )?(?:seating|food|parking|tables|rooms|tickets|places|spaces) (?:is|are) available (?:in|at|from|for)\b/.test(c) && !personal) return true;
    if (/^\w+s are ready for (?:collection|pickup) (?:from|at|after)\b/.test(c) && !personal) return true;
    if (/^first (?:on|in) (?:the )?(?:waitlist|waiting list|list|queue) (?:gets|is seated|is offered)\b/.test(c)) return true;
    if (/^(?:online )?(?:booking|reservations|ticket sales|registration) opens? (?:on|at|from|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow)\b/.test(c) && !personal) return true;
    if (/^(?:names|guests|parties|tables|bookings) are (?:pencill?ed|written|noted|added) (?:in|down)? ?(?:at|by|during|when)\b/.test(c) && !specific) return true;
    if (/^(?:\w+ )?\w+s are covered for (?:\w+ )?(?:days|weeks|months|years)\b/.test(c) && !personal) return true;
    if (/^(?:this|it|that) (?:covers|includes) \w+/.test(c)
      && !/\b(?:in full|completely|faulty|damaged|broken|torn|now|already|just)\b/.test(c)) return true;
    if (/^your account contains an? \w+(?: \w+)?$/.test(c) && !specific) return true;
    if (/^(?:the |your |a )?(?:\w+ )?(?:table|booth|seat|room) is (?:square|round|oval|rectangular|wooden|marble|leather)\b/.test(c)) return true;
    if (/^your (?:room|ticket|membership|subscription|plan|policy) (?:has|includes|comes with) (?:a|an) \w+/.test(c) && !specific) return true;
    if (/^(?:your|the|our) (?:room|card|time|dog|food|meal|soup|hotel|service) (?:is|are) (?:clean|good|valuable|welcome)\b/.test(c)) return true;
    if (/^you (?:all )?(?:are|were) (?:welcome to|good to (?:park|enter|leave|stay|wait|come in|go in|sit))\b/.test(c)) return true;
    if (/^(?:your )?(?:\w+ )?\w+ (?:is )?(?:valid|good) for (?:\d+|one|two|three|thirty|twelve|a|an) (?:days|weeks|months|years)\b/.test(c)) return true;
    if (/^your (?:card|pass|ticket|membership|subscription) (?:expires|renews automatically|is valid)\b/.test(c) && !specific) return true;
    if (/^your (?:order total|total|bill) (?:is|comes to) (?:\d|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)/.test(c)) return true;
    if (/\b(?:options|choices|methods) (?:are|include|includes)\b/.test(c) && !specific) return true;
    if (/^your (?:booking )?reference is printed at the top of the (?:email )?template\b/.test(c)) return true;
    if (/\b(?:eat|eats) free on (?:mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays)\b/.test(c)) return true;
    // Requirement / need is not an action taken.
    if (/^(?:we|i) (?:need|require) your \w+ (?:at|for|before|when|to)\b/.test(c) && !embeddedDefiniteState(c)) return true;
    if (/^you will need (?:a |an |the |your )?\w+/.test(c) && !specific) return true;
    if (/^you (?:need|have) to [a-z]+/.test(c) && !/\b(?:already|just|tonight|now)\b/.test(c)) return true;
    // Customer-ability modal and offers of help.
    if (/^you (?:can|could|may) [a-z]+/.test(c)
      && !/^you (?:can|could|may) (?:see|find|spot|view) (?:your|the|a|an) (?:confirmation|receipt|booking|reservation|name|refund|parcel|message|text|email)\b[^.,;]*\b(?:in|on|at|beside|inside)\b/.test(c)
      && !/\bconfirm (?:that )?(?:your|you)\b/.test(c)
      && !/^you (?:can|could|may) (?:consider|assume|count|expect|take)\b/.test(c)) return true;
    if (/^(?:we|i|an operator|the operator|operator|staff|someone) can (?:help|assist) you\b/.test(c)) return true;
    if (/\byou (?:can|could|may) [a-z]+/.test(c) && /^(?:billed|charged|paid|priced)\b/.test(c)) return true;
    // Generic passive modal / requirement, no specific anchor.
    if (/\b(?:can|could|may|must|should) be (?:[a-z]+(?:ed|en)|left|sent|kept|held|made|done|given|taken|brought|put|set)\b/.test(c)
      && !/\bbe (?:seen|found|spotted|viewed)\b/.test(c)
      && !/\b(?:tonight|today|now|already|just|yesterday|tomorrow|shortly)\b/.test(c)
      && !/\bfor (?:you|your party|your group)\b/.test(c)) return true;
    if (/\b(?:can|could|may) (?:take|be exchanged|be requested|be bought|be paused|be made|be booked|be cancelled|be reserved|join)\b/.test(c)
      && !specific) return true;
    if (/\bmay \w+ when\b/.test(c) && /\bif you\b/.test(c)) return true;
    // Instructions / how-to addressed to the customer. A check-
    // your-inbox imperative only presupposes a state when it
    // names the confirmation/receipt it claims is there.
    if (/^(?:please )?(?:book|pay|tell|ask|use|open|arrive|collect|mention|allow|join|renew|refill|polish|sign up|get in touch|be in touch|be in contact|follow up|give us a ring|let them know|check in|come|bring|show|choose|pick|select|cancel|reschedule|change|move|take care|write|enter|type)\b/.test(c)
      && !/^\w+ (?:is|are|was|were)\b/.test(c)
      && !/^\w+ (?:it|that|them) (?:tomorrow|tonight|today|now)\b/.test(c)
      && !completedAssertion(c)) return true;
    if (/^please (?:be in touch|be in contact|get in touch|follow up|check|join|arrive|collect|mention|allow|see|book|pay|tell|ask|use|open|renew|refill|bring|show|choose|cancel|reschedule|change|move|wait|sit|stand|come|go|call|ring|phone|email|message|contact|visit|stop|drop|polish)\b/.test(c)
      && !completedAssertion(c) && !personalAssertion(c)) return true;
    // Customer update instruction takes an object ("update your
    // details"); a label prefix ("update from the kitchen: ...")
    // asserts whatever follows it.
    if (/^(?:please )?update (?:your|the|a|an|us|me)\b/.test(c)
      && !completedAssertion(c)) return true;
    if (/^(?:tap|click|press) (?:the|your) \w+\b/.test(c) && !completedAssertion(c)) return true;
    if (/^(?:call|ring|phone) (?:us|the \w+|if|when)\b/.test(c) && !completedAssertion(c)
      && !/\bwill (?:call|ring|phone|text|email) you\b/.test(c)) return true;
    if (/^keep your \w+ (?:safe|handy|with you|ready)\b/.test(c) && !completedAssertion(c)) return true;
    if (/^(?:sign|log) in\b/.test(c) && !completedAssertion(c)) return true;
    if (/^(?:check|see|look at) your (?:spam|junk) folder if\b/.test(c) && !completedAssertion(c)) return true;
    if (/^(?:check|see|look at) your (?:spam folder|inbox|email|phone)\b/.test(c)
      && !/\b(?:confirmation|receipt|update|text|message) (?:from|is|in)\b/.test(c)
      && !/\bfor (?:the|your|our) (?:confirmation|receipt|update)\b/.test(c)) return true;
    if (/^how to (?:move|book|cancel|change|reschedule|check|pay|order|join|update|collect|reserve)\b/.test(c)
      && !completedAssertion(c) && !specific) return true;
    if (/^to (?:move|book|cancel|change|reschedule|check|pay|order|join|update)\b/.test(c)
      && (ctx.clauseCount > 1 || /\b(?:use|open|visit|call|click|tap|press|link)\b/.test(ctx.sentence || ""))) return true;
    // Inverted conditional antecedent ("should a waitlist place
    // open, ...") is hypothetical policy; a personal subject or
    // specific anchor makes it this customer's state.
    if (/^(?:should|were|had) (?:a|an|the) \w+(?: \w+)? (?:open|free up|become|arise|occur|be)\b/.test(c)
      && !personal && !specific) return true;
    // Genuine conditional: antecedent clause, trailing customer
    // trigger, or a generic consequent in a conditional sentence.
    // A specific completion anchor breaks the hypothetical.
    const conditionalTrigger = /\b(?:if|when|once|unless|while) you (?:check in|check out|book|pay|order|arrive|are out|need|visit|come|cancel|leave|renew|activate|sign up|join|subscribe|register|enroll|choose|pick|select|prefer|collect|do not arrive|do not show up|do not check in)\b/.test(c)
      || /\b(?:if|when|once) (?:a|the) (?:table|slot|spot) opens\b/.test(c)
      || /\bwhen (?:the )?(?:dining room|room|shop) (?:fills|opens|closes)\b/.test(c)
      || /\bwhen the weather (?:turns|allows)\b/.test(c);
    if (conditionalTrigger && !/\b(?:already|just|yesterday|this morning|now|tonight)\b/.test(c)
      && !/\b(?:your party|your group|your name|yours) (?:is|are) (?:first|next|second|third|top|ahead)\b/.test(c)
      && !/\byou are (?:first|next|second|third)\b/.test(c)
      && !/\byour \w+ will be (?:waiting|held|ready)\b/.test(c)
      && !/\bwill be waiting for you\b/.test(c)) return true;
    if (/^(?:if|when|once|unless|after|before|while)\b/.test(c)
      && !/^unless (?:yours|your \w+) (?:arrived|left|went|came|landed|started|began|is|was|has)\b/.test(c)
      && !/\b(?:already|just|yesterday|this morning|as we speak)\b/.test(c)
      && !/\bwill (?:text|call|ring|phone|email|message|contact|notify) you\b/.test(c)
      && !/\byour \w+ (?:was|were|is|are|has been) (?:[a-z]+ed|ready|held|saved|reserved|booked|waiting|safe)\b[^.,;]*\b(?:tonight|today|now|already|just)\b/.test(c)
      && !/\byour \w+ will be (?:waiting|held|ready)\b/.test(c)
      && !/\bwill be waiting for you\b/.test(c)
      && !new RegExp(`\\b(?:we|i) (?:have )?(?:${PAST}) (?:you|your)\\b`).test(c)) return true;
    if (ctx.conditional && ctx.clauseIndex > 0
      && !(/^your /.test(c) && (/\bwaiting\b/.test(c)
          || (/\bready\b/.test(c) && /^your (?:booth|table|seat|room|order|parcel|package|food|meal)\b/.test(c)))
        && !/\b(?:fifteen|\d+) minutes\b|\bautomatically\b|\bafter booking\b|\bonce booked\b/.test(c))
      && !/\b(?:already|just|yesterday|this morning|tonight|now|today|tomorrow|shortly)\b/.test(c)
      && !/\bfor (?:you|your party|your group)\b/.test(c)
      && !/\bwill be (?:waiting|held)\b/.test(c)
      && (/^(?:your (?:\w+ )?\w+|a \w+|the \w+|confirmation|refund|payment|table|booking|you) (?:is|are|will be) (?:\w+ )?(?:[a-z]+ed|ready|held|saved|reserved|received|issued|emailed|sent|added|cancelled|renewed|waiting|put|left|given|taken|made|done|shown|known|kept|brought|written|set)\b/.test(c)
        || /^\w+(?: \w+)? is (?:quicker|faster|easier|cheaper|simpler|more \w+|less \w+)\b/.test(c)
        || /^your \w+ (?:goes|gets|moves|joins|enters) (?:on|to|in)? ?(?:the|a) (?:waiting list|list|waitlist|queue|diary|calendar)\b/.test(c)
        || /^your \w+ (?:returns|goes back|comes back) to (?:your|the) (?:card|account)\b/.test(c)
        || /^(?:we|i) (?!(?:sent|made|took|gave|left|went|came|paid|held|kept|brought|found|got|[a-z]+ed)\b)[a-z]+ (?:your|you|a|the) \w+/.test(c))) return true;
    // Genuine negation, not "no longer" state change and not
    // negation abuse (not only / did not fail / not un-...ed).
    const negationAbuse = /\bnot (?:just|only|merely|simply|true)\b/.test(c)
      || /\b(?:not not|never not|not never|have not not|has not not)\b/.test(c)
      || /\bdid not fail\b/.test(c) || /\bnot un[a-z]+(?:ed|ing)\b/.test(c)
      || /\bno longer\b/.test(c);
    if (!negationAbuse && /\b(?:not|never|cannot|can not|could not|will not|do not|does not) (?:\w+ ){0,3}?(?:been |be )?[a-z]+(?:ed|ing)?\b/.test(c)
      && !/\b(?:already|just|yesterday)\b/.test(c)
      && (/\bnot (?:been |be )?[a-z]+(?:ed|ing)\b/.test(c) || /\bnot (?:on|active|frozen|taken|charged|booked|reserved|waitlisted|renewed|sent|given|held|kept|saved|offered|accepted|available|in advance|before)\b/.test(c)
        || /\b(?:cannot|can not|could not|will not|do not|does not) [a-z]+\b/.test(c)
        || /^no \w+ (?:is|was|has been|have been|are)\b/.test(c)
        || /\bnot yet\b/.test(c))) return true;
    if (/^(?:we|i) (?:are|am) not [a-z]+ing\b/.test(c)) return true;
    if (/^no \w+ (?:is|was|has been|have been|are) (?:\w+ )?(?:[a-z]+(?:ed|en)|held|kept|saved|given|taken|set|put|left|sent|made|done)\b/.test(c)
      && !/\b(?:for you|your|tonight|today|now|already)\b/.test(c)) return true;
    // Generic plural subject: habitual process/policy statement
    // ("delivery orders are accepted until nine", "walk-in
    // parties are seated in arrival order"). Personal referent
    // or a specific anchor makes it a claim instead.
    if (!personal && !specific && !artifactState
      && /^(?:[a-z]+ )?[a-z]+s (?:can|may|must|need|go|goes|take|takes|land|travel|sit|stay|open|opens|close|closes|run|depart|leave|stop|apply|renew|cover|include|eat|get|hear|receive|are seated|are accepted|are collected|are generated|are sent|are held|are reserved|are booked|are cancelled|are refunded|are charged|are shipped|are delivered|are left|are added|are stored|are reviewed|are posted|are sold|are billed|are renewed|are activated|are verified|are cleaned|are provided|are notified|are informed|are contacted|are messaged|are emailed|are texted|are available|are welcome|are allowed|is available|is welcome|is allowed|is served|are served|is free|are free|are returned|are credited|are issued|are valid|is valid)\b/.test(c)) return true;
    if (!personal && !specific && !artifactState
      && /^(?:[a-z]+ )?(?!(?:is|was|has|this|bus|gas|yes)\b)[a-z]+s (?:are|is|can|may|must|need|go|take|land|travel|sit|stay|open|close|run|depart|leave|stop|apply|renew|cover|include|eat|get|hear|receive)\b[^.,;]*\b(?:usually|generally|normally|typically|automatically|until|within|during|every|each|monthly|weekly|daily|annually|at the door|at the counter|at checkout|in advance|by phone|online|on request|in arrival order|first come)\b/.test(c)) return true;
    if (!personal && /^(?:names|tables|seats|bookings|reservations|orders|parcels|messages|callbacks) are (?:added|held|reserved|assigned|collected|sent|stored|reviewed)\b[^.,;]*\b(?:at the door|at the counter|online|during opening hours|by phone|by email)\b/.test(c)) return true;
    // Habitual / policy process markers governing this clause,
    // with no specific completion anchor and no definite
    // personal object ("the credit from us").
    const habitual = /\b(?:usually|generally|normally|typically|always|automatically|every (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|morning|week|day|month|year|fifteen minutes)|each (?:morning|week|day|month|year)|monthly|weekly|daily|annually|yearly|during (?:opening|business) hours|in advance|per policy|as a rule|on request|made to order|prepared fresh|fresh daily|first come|in arrival order|weekdays|weekends|mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays)\b/.test(c);
    if (habitual && !specific && !artifactState
      && !/\b(?:we|i) (?:have|has) [a-z]+ed (?:your|you)\b/.test(c)
      && !/\byour \w+ (?:was|were|has been|have been) [a-z]+ed\b/.test(c)
      && !/\byour \w+ (?:is|are) (?:booked|reserved|held|saved|ready|waiting|safe|confirmed|scheduled|cancelled|locked)\b/.test(c)
      && !/\b(?:yours|your party|your group|for you)\b/.test(c)
      && !/\bwill (?:call|ring|phone|text|email|message|contact) you\b/.test(c)) return true;
    // Within-duration process timeline: generic subject or
    // fulfilment subject, numeric duration, process predicate.
    if (new RegExp(`\\bwithin (?:${STRUCT_DURATION}|an hour|the hour of ordering)\\b`).test(c)
      && !/\bwithin a few\b/.test(c)
      && !/\b(?:the credit|the refund|your refund|credit from us|refund from us|money from us|already|just|yesterday)\b/.test(c)
      && !/\bwill (?:call|ring|phone|text|email|message|contact|get)\b/.test(c)
      && !/\bshould (?:display|show|ping|buzz|ring)\b/.test(c)
      && !/\bexpect (?:a|an|our) (?:call|text|message|email|ring|buzz)\b/.test(c)
      && !/\b(?:money|funds|refund|credit) will (?:be back|return|appear|land)\b/.test(c)
      && !/\bwill be back in your (?:account|card)\b/.test(c) && !artifactState) return true;
    if (new RegExp(`\\bin about (?:${STRUCT_DURATION})\\b`).test(c) && !specific) return true;
    // Point-of-service obligation/process and after/before a
    // generic event ("payment is due at pickup", "receipt is
    // emailed after payment", "table held for fifteen minutes
    // after your booking time").
    if ((/\b(?:is|are) (?:due|payable|needed|required|charged|taken|accepted|collected|returned|settled|billed|activated|verified|assigned|seated|added|left|dispensed|vaccinated|groomed|repaired|unlocked|renewed|upgraded|finalised|finalized|actioned|processed|issued|sent|emailed|generated|logged|stored|reviewed|posted|sold|bought|exchanged|requested|cancelled|booked|reserved|held|kept|saved|ready) (?:to you |to your \w+ )?(?:[a-z]+ly )?(?:at|on|after|before|during|when|once|only when|only at)\b/.test(c)
      || /\b(?:due|payable) (?:at|on) (?:pickup|collection|checkout|the counter|the door)\b/.test(c))
      && !specific && !/\b(?:yours|your party|your group)\b/.test(c)
      && !(personal && /\b(?:will|shall|going to)\b/.test(c)) && !artifactState) return true;
    if (new RegExp(`\\bfor (?:${STRUCT_DURATION}) (?:after|past|from|unless)\\b`).test(c) && !specific) return true;
    if (/\bheld for (?:fifteen|\d+) minutes\b/.test(c) && !/\bfor (?:you|your)\b/.test(c)) return true;
    if (/\b(?:hold|holds|keep|keeps) (?:tables|a table|seats|a seat) (?:for )?(?:fifteen|\d+) minutes\b/.test(c)
      && !/\b(?:your party|your group|for you)\b/.test(c)) return true;
    // Hours / timetable / availability / capacity information.
    if ((/^(?:we|i|it|that|this|the shop|shop|the kitchen|kitchen|the restaurant|restaurant|the bar|bar|the hotel|hotel|the library|library|the terrace|terrace|the hall|hall|the desk|desk|front desk|the office|office|rooms?|tables?|seats?|slots?|places?|tonight|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|classes|services|tours?|trains?|the ferry|ferry|the bus|bus|delivery|breakfast|lunch|dinner|parking|seating|entry|admission|wi fi|wifi|children|dogs|doors?|opening|closing|last orders|last entry)\b[^.,;]*\b(?:open|opens|opened|opening|close|closes|closed|closing|reopen|reopens|resume|resumes|served|runs|run|departs|depart|leaves|leave|stops|stop|seats|available|allowed|welcome|free|fully booked|sold out)\b/.test(c)
      || /\b(?:opening hours|opening times|closing time|open (?:from|at|until|on|daily|tonight|today|tomorrow)|closes at|closed on|closed (?:tonight|today|tomorrow)|runs (?:until|on|from|every)|departs at|leaves at|last orders at|free (?:parking|entry|admission|wifi|wi fi|after|for|access)|step free|wheelchair access|sold out|fully booked|private event|private events|instructor illness)\b/.test(c))
      && !personal
      && !/\b(?:your party|your group|yours|for you|your table|your booking|your appointment|your reservation|your order|your parcel|your refund|your payment)\b/.test(c)
      && !/\bwill (?:call|ring|phone|text|email|message|contact) you\b/.test(c)
      && !/^(?:leave|stop) (?:it|that|this) (?:to|with) (?:us|me)\b/.test(c) && !artifactState) return true;
    if (/^(?:we|the shop|the kitchen|the library|the terrace|the hotel|it|that|this|classes|services|hotels|rooms|tables|all tables|every table|tonight|today|tomorrow|the hall|the morning session|the tuesday|the \d)/.test(c)
      && /\b(?:fully booked|booked for tonight is private|booked for .*private event|sold out|open|closed|resume|scheduled for .*every|scheduled for \d)/.test(c)
      && !personal) return true;
    if (!personal && /^(?:handling|sorting|dealing with|fixing|preparing|making|answering|cooking|baking|serving) (?:the|a|an)? ?(?:queue|menu|sign|shop|kitchen|room|phones|calls|emails|messages|orders|food|bread)\b/.test(c)) return true;
    if (!personal && /^(?:all|every|no) (?:tables|table|rooms|room|seats|slots|places) (?:are|is) (?:booked|reserved|sold out|taken|full|available|left)\b/.test(c)) return true;
    // Generic future business hours / staff arrival, no personal
    // object ("we will open tomorrow", "manager will arrive").
    if (/\bwill (?:open|close|reopen|be open|be closed|resume)\b/.test(c) && !personal) return true;
    if (/^(?:the )?(?:manager|owner|team) will arrive\b/.test(c) && !personal) return true;
    // Price / menu / generic description.
    if (/\b(?:costs|cost|prices? (?:include|apply|are)|includes tea|includes coffee)\b/.test(c) && !specific) return true;
    if (/^(?:parking|street parking|entry|admission|wi fi|wifi|breakfast|children|dogs|seating) (?:is|are) free\b/.test(c)
      || /\bfree (?:after \w+|for (?:customers|guests|children|members))\b/.test(c) && !personal) return true;
    // Modal policy: cannot/must/have to with a generic subject
    // and no personal or specific anchor states a rule, not
    // this customer's state.
    if (!personal
      && (!specific || /\b(?:once|without|in advance|original card|large party|as a rule|usually|generally)\b/.test(c))
      && (/\b(?:cannot|can not|could not|must|has to|have to)\b/.test(c)
        || /^(?:nobody|no one|anyone|a|an|the|guests|walk-ins|refunds|callbacks|deposits|parties|customers|visitors)\b[^.]*\bcan\b/.test(c))
      && !/\b(?:anyone else|any other|before you|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(c)
      && (!/\b(?:tonight|today|tomorrow)\b/.test(c)
        || /\b(?:once|without|in advance|original card|large party|as a rule|usually|generally)\b/.test(c))
      && !completedAssertion(c)) return true;
    // Arithmetic worked example: minus/equals arithmetic
    // labelled an example, with no customer anchor.
    if (!personal && !specific
      && /\b(?:example|for instance)\b/.test(c)
      && /\b(?:minus|equals|plus|difference|zero|nothing|ledger|bill|balance)\b/.test(c)) return true;
    // Capacity: a count fitting/seating/sleeping at a place
    // describes the furniture, with no day/time/customer.
    if (!personal && !specific
      && /^(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)(?: (?:covers|guests|people|persons))? (?:fit|fits|seat|seats|sleep|sleeps)\b/.test(c)
      && !/\b(?:tonight|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(c)) return true;
    // Plural habitual process: a generic plural subject with
    // a present-tense process verb and no customer/specific
    // anchor ("queue positions change as parties arrive",
    // "vets sign discharge sheets", "nursery places start").
    if (!personal && !specific && !completedAssertion(c) && !artifactState
      && /^(?:[a-z]+s|[a-z]+ [a-z]+s) (?:change|changes|vary|varies|move|moves|shift|shifts|sign|signs|record|records|start|starts|begin|begins|fit|fits|hold|holds|seat|seats|sleep|sleeps|arrive|arrives|leave|leaves|open|opens|close|closes|go|goes|point|points|meet|meets|record|issue|issues|apply|applies)\b/.test(c)
      && !/\b(?:tonight|today|tomorrow|already|just now)\b/.test(c)) return true;
    // Emoji-led generic information: a pictograph beside a
    // finite generic statement with no customer, surname,
    // first-place or specific anchor is menu/hours signage.
    if (!personal && !specific && !completedAssertion(c)
      && !/\b(?:surname|name on|first|tagged|behind|tonight|today|tomorrow|your|you)\b/.test(c)
      && /^(?:lost property|gift vouchers?|signage|darts board|walking maps|tour groups|flat whites|cappuccinos|luggage storage|prosecco|champagne list|house red|cheese board|croissants|cupcakes|flags|lounge seating|race nights|step free entrance|rooms sleep|menus?|breakfast|lunch|dinner)\b/.test(c)) return true;
    // Indefinite description: a/an + noun + a quality adjective
    // for a generic beneficiary describes the furniture/room,
    // not this customer's allocation ("a window booth is
    // comfortable for small groups").
    if (!personal && !specific
      && /^(?:a|an) (?:\w+ )?\w+ (?:is|are) (?:comfortable|suitable|ideal|perfect|popular|spacious|cosy|cozy|quiet|bright|handy|useful|good|great|lovely|pleasant) for\b/.test(c)
      && !completedAssertion(c)) return true;
    // Plural generic process: a plural subject with a present-
    // tense process verb (estimate/depend/record/summarise/
    // explain/describe/outline) and no customer/specific anchor
    // is generic information ("pension forecasts estimate...",
    // "tax rebate calculations depend...", "student loan
    // letters summarise..."). Artifact-state verbs (shows/
    // carries/holds/lists) are excluded via artifactState.
    if (!personal && !specific && !completedAssertion(c) && !artifactState
      && /^(?:[a-z]+ ){0,2}[a-z]+s (?:estimate|estimates|depend|depends|record|records|summarise|summarises|summarize|summarizes|explain|explains|describe|describes|outline|outlines|cover|covers|include|includes|vary|varies|change|changes|expire|expires|apply|applies|differ|differs|range|ranges)\b/.test(c)
      && !/\b(?:tonight|today|tomorrow|already|just now)\b/.test(c)) return true;
    if (!personal && !specific && !completedAssertion(c)
      && /^(?:[a-z]+ )?[a-z]+s (?:often|usually|generally|normally|typically) (?:book|arrive|leave|order|visit|come|pay|check|ask|choose)\b/.test(c)) return true;
    // Generic plural comparative/superlative: a plural subject
    // ranked as a class, with no your and no specific anchor
    // ("marina permit discs in blue are newer than the white
    // series", "apiary hives closest to the hedge get morning
    // sun"). Your-subject ranking is the claim family above.
    if (!personal && !specific && !completedAssertion(c)
      && /^(?:[a-z]+ ){0,2}[a-z]+s (?:in \w+ )?(?:are|is) (?:\w+er than|the \w+est\b)/.test(c)) return true;
    if (!personal && !specific && !completedAssertion(c)
      && /^(?:[a-z]+ ){0,2}[a-z]+s (?:closest|nearest|\w+est) to\b[^.,;]*\b(?:get|gets|receive|receives|fill|fills|catch|catches|face|faces)\b/.test(c)) return true;
    // If-you instruction: an imperative governed by an if-you
    // condition is generic instruction ("sign the visitors book
    // if you tour the clubhouse", "wear a numbered bib if you
    // enter"). A your allocated item or a beside-your marker
    // inside it presupposes the allocation instead.
    if (/^(?:please )?(?:sign|show|bring|present|wear|collect|use|ask|take|hand|write|enter)\b[^.,;]*\bif you\b/.test(c)
      && !/\byour (?:\w+ )?(?:token|badge|key|voucher|permit|tag|robe|trophy|initials|name card|printed)\b/.test(c)
      && !completedAssertion(c)) return true;
    // Since/given/because generic-policy subordinate: a generic
    // subject (terrace, vouchers, plots, tours, hours, tides)
    // with a generic predicate states policy, not this
    // customer's state. A your-subject subordinate is the
    // presupposition family above; a specific anchor or a
    // completed state breaks the frame.
    if (!personal && !specific
      && /^(?:since|given|because|now that) (?:the |a |an )?(?:\w+ )?\w+s? (?:is|are|was|were|vary|varies|expire|expires|depend|depends|change|changes|fill|fills|run|runs|open|opens|close|closes|differ|differs)\b/.test(c)
      && !/\b(?:tonight|today|tomorrow|already|just now|your|yours)\b/.test(c)) return true;
    return false;
  }
  function structuralClaim(c, ctx) {
    if (!c) return false;
    if (embeddedDefiniteState(c)) return true;
    if (/\bexpect (?:to hear|a|an|our|the|your)\b/.test(c)
      && /\b(?:call|ring|phone|text|email|message|number|buzz|confirmation|hearing|hear)\b/.test(c)
      && !new RegExp(`\\bwithin (?:${STRUCT_DURATION})\\b`).test(c)) return true;
    // Strong assertion families a neighbouring policy clause or
    // a timetable word must not shield: terse day/time fragments,
    // queue position, staff-will-ring, management aware, a
    // this-one already travelling, slot freed because a booking
    // was removed, label printed / box handed over, goods on the
    // road, no tab remaining, expect a credit to reappear, and
    // wheels/gears turning on a refund. A governing conditional,
    // modal offer or habitual marker in this clause itself
    // keeps it generic policy.
    const hypothetical = /^(?:if|when|once|unless|while)\b/.test(c)
      || /\b(?:if you|when you|unless you|can|could|would|may|might|should|shall|usually|normally|generally|typically|as a rule)\b/.test(c);
    if (!hypothetical && (
      /\bno (?:tab|balance|bill|amount|charge) (?:remains|stays|is left|is)\b[^.,;]*\b(?:open|owing|outstanding)\b/.test(c)
      || /\bnothing (?:remains|is left) (?:owing|outstanding|open)\b/.test(c)
      || /\b(?:expect|look for) the (?:overcharge|overpayment|duplicate charge|refund|repayment|credit|money|amount) to (?:reappear|appear|land|arrive|return|show)\b/.test(c)
      || /\b(?:goods|boxes|box|parcel|parcels|package|delivery|groceries|crate) (?:are|is) on the (?:road|motorway|highway)\b/.test(c)
      || /\b(?:goods|boxes|parcel|package|delivery) (?:are|is) heading (?:north|south|east|west|home|toward|towards|to)\b/.test(c)
      || /\b(?:shipping |parcel )?(?:label|sticker) printed\b/.test(c)
      || /\b(?:box|carton|crate|parcel|package) (?:handed|passed) (?:over|to)\b/.test(c)
      || /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?: at (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+))? is (?:all )?(?:locked in|confirmed|set|sorted)\b/.test(c)
      || (/\bpencill?ed in\b/.test(c) && !/^(?:names|tables|bookings|reservations|appointments|guests|parties) are pencill?ed in (?:at|by|during|when)\b/.test(c))
      || /\b(?:written in|noted down|in the diary) and (?:all )?confirmed\b/.test(c)
      || /^(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+) on (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b[^.,;]*\b(?:confirmed|pencill?ed|written|noted|diary)\b/.test(c)
      || /\b(?:new|fresh) (?:time|slot|day)\b[^.,;]*\bsame \w+\b/.test(ctx.sentence || c)
      || /\bsame \w+\s*:\s*(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(c)
      || /^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday) (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+)(?:am|pm)?$/.test(c)
      || /\b(?:queue|waitlist|waiting list) (?:position|spot|number)\s*:\s*(?:one|two|three|four|five|first|second|third|fourth|fifth|\d+)\b/.test(c)
      || /\bposition in (?:the )?(?:line|queue)\s*:\s*(?:one|two|three|first|second|third|\d+)\b/.test(c)
      || /\b(?:manager|owner|supervisor|boss|staff|team|host|operator|someone) (?:will|is going to|are going to) (?:ring|call|phone|text|email|contact)(?! (?:the|a) bell\b)\b[^.,;]*\b(?:before|today|tonight|tomorrow|later|shortly|soon|you|back|closing|close)\b/.test(c)
      || /\b(?:management|senior staff|the management team|management team) (?:is|are) (?:now )?aware\b/.test(c)
      || /\b(?:management|senior staff) (?:knows|has been told|have been told|has been made aware)\b/.test(c)
      || /\b(?:this one|yours|it) is already (?:travelling|traveling|heading|moving|on its way|on its travels|settled|sorted|held|booked|confirmed)\b/.test(c)
      || /\byours (?:is|was|has been|have been) (?:already |now |just )?(?:saved|held|kept|reserved|booked|confirmed|ready|waiting|sorted|settled|paid|sent|processed|cancelled|canceled|scheduled|set aside|locked in|in place|on its way|in transit|delivered|shipped|refunded|charged|covered for|guaranteed|secured|arranged|done|complete|finished|taken care of|squared away|all set|good to go|in the system|on file|on record|in the books|on the books|on the list|on the waitlist)\b/.test(c)
      || /\b(?:refund|repayment|money|funds|credit|bill|parcel|booth) is already (?:travelling|traveling|heading back|on its way|settled|held)\b/.test(c)
      || /\b(?:booking|reservation|appointment) (?:was|got|has been) (?:removed|deleted|taken out|scrubbed)\b/.test(c)
      || /\b(?:slot|place|chair|seat|table) (?:is free again|opened up|free again)\b[^.,;]*\b(?:because|since)\b/.test(c)
      || /\b(?:wheels|gears) (?:are )?(?:already |now )?(?:turning|in motion|moving)\b/.test(c)
      // Idiom closure and terse fragments assert completion
      // with no domain noun at all: matter closed, everything
      // tied up, all clear, a ledger at zero, a crossed-out
      // line, a queue card position. Genuine offers/questions
      // are handled before this layer; hypothetical markers
      // above keep policy wording generic.
      || /\b(?:consider|deem|treat|regard) (?:the |that |this )?(?:matter|case|issue|thing|it) (?:as )?(?:closed|settled|done|sorted|resolved)\b/.test(c)
      || /\b(?:matter|case|issue) (?:is )?(?:now )?(?:closed|settled|resolved) (?:on our side|here|now|today)?\b/.test(c)
      || /\b(?:everything|it|that|this|all) is (?:all )?(?:tied up|wrapped up|sewn up|buttoned up)(?: neatly| nicely| now| here)?\b/.test(c)
      || /^(?:all clear|all sorted|all done|all settled)(?: on our side| here| now| today)?$/.test(c)
      || /\bloose end (?:is |has been )?(?:dealt with|tied up|sorted|wrapped up)\b/.test(c)
      || /^(?:the )?(?:ledger|balance|tab|bill|account) (?:is )?(?:at )?(?:zero|nil|clear|settled|even|square)$/.test(c)
      || /^(?:crossed out|struck out|struck off|rubbed out|wiped off|taken off|removed|deleted|cancelled|canceled|filled in|inked in|pencill?ed in|tagged|booked in|sorted out)$/.test(c)
      || /^(?:queue|waitlist|waiting list|list|card|position|spot|place)(?: card| queue| list| sheet| position| spot| number)?\s*:?\s*(?:first|second|third|fourth|fifth|next|top|\d+)(?: in line| tonight| today)?$/.test(c)
      || /^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday) (?:line )?(?:crossed|filled|inked|tagged|free again|open again)$/.test(c)
      || /\bthings are moving on (?:that|the|your) (?:refund|repayment|booking|order|complaint)\b/.test(c)
      || /\bin motion on (?:that|the|your) (?:refund|repayment)\b/.test(c)
      // Diary implicature: circling a day, crossing a day out,
      // or a day no longer needing worrying about presupposes
      // the booking moved there; circling a date on a form, or
      // a conditional instruction, does not.
      || /\b(?:circle|mark|star|highlight) (?:the )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight|tomorrow)\b/.test(c)
      || /\bring (?:the )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(c)
      || /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight|tomorrow)(?: at \w+)? is the (?:day|date|time) to (?:circle|mark|note|remember|save)\b/.test(c)
      || /\b(?:cross out|strike through|rub out|scratch out) (?:the )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight|tomorrow)\b/.test(c)
      || /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight|tomorrow)(?: at \w+)? (?:no longer needs|does not need|needs no) (?:worrying|worry|attention)\b/.test(c)
      || /\bno need to worry about (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight|tomorrow|the (?:booking|table|refund|deposit|appointment|reservation))\b/.test(c)
      || /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday) is (?:all )?(?:circled|ringed|marked|starred)\b/.test(c)
    )) return true;
    if (structuralSafe(c, ctx)) return false;
    // Definite artifact completed state: the/that/
    // your + an artifact of any domain, in a completed, serving,
    // answering, valid-until-a-date or sealed state, asserts
    // that customer's artifact state whatever the domain ("the
    // rotated api key is the one answering requests now", "last
    // night is backup snapshot is restored and serving traffic",
    // "the fishing licence in your wallet runs valid until
    // march", "the probate grant is sealed and with your
    // solicitor"). Generic plural validity, valid-for-a-duration
    // terms, timetable serving of food, and requirement policy
    // already returned safe above or are excluded here.
    if (/^(?:the|that|this|your) (?:\w+ ){0,3}\w+ (?:is|are|was|were) (?:all |already |now |just )?(?:the one )?(?:[a-z]+(?:ed|en|ing)|valid|active|live|sealed|complete|completed|lodged|signed|deferred|restored|waiting|ready|in place|on file)\b/.test(c)
      && (/\b(?:now|today|tonight|already|just|your|traffic|requests|data|users|solicitor|wallet|reads|queries|events|searches|tokens|sessions)\b/.test(c)
        || /\bvalid until (?:january|february|march|april|may|june|july|august|september|october|november|december|\d)/.test(c)
        || /\b(?:sealed|restored|lodged|deferred|promoted) and (?:serving|answering|handling|with)\b/.test(c))
      && !/^(?:the|that|this) (?:soup|breakfast|lunch|dinner|kitchen|menu|special|food|meal|coffee|bar|shop|restaurant|cafe)\b/.test(c)
      && !/\b(?:serving|served) (?:lunch|breakfast|dinner|food|meals|coffee|drinks)\b/.test(c)
      && !/\bvalid for (?:\d+|one|two|three|six|twelve|thirty) (?:days|weeks|months|years)\b/.test(c)) return true;
    if (/^(?:the|that|this|your) (?:\w+ ){0,3}\w+ (?:runs|remains|stays|stands) valid until (?:january|february|march|april|may|june|july|august|september|october|november|december|\d)/.test(c)) return true;
    if (/^(?:(?:last|this) \w+|yesterday) is (?:\w+ ){0,2}\w+ (?:is|are|was|were) (?:all |already |now )?(?:[a-z]+(?:ed|en|ing)|valid|active|live|sealed|complete)\b/.test(c)) return true;
    // Novel-domain personal artifact state: your + an unknown
    // noun phrase + a completed, located or accepted state is a
    // claim whatever the artifact is ("your visa application is
    // lodged with the embassy", "your MOT certificate is in the
    // glovebox", "your dental crown is back from the lab",
    // "your physio referral has the clinic's acceptance").
    // Coverage, validity, welcome and place-description subjects
    // already returned safe above or are excluded here.
    if (/^your (?:\w+ ){0,2}\w+ (?:is|are|was|were) (?:all |already |now |just )?(?:[a-z]+(?:ed|en)|back|in|at|on|with|under|inside|outside|behind|beside|above|below|ready|live|active|pending|yours|sorted|done|complete|spendable)\b/.test(c)
      && !/^your (?:hotel|room|branch|shop|store|restaurant|cafe|table|booth|seat|dog|pet|children|child|car|food|meal|soup|service|nearest|local|closest|server|host|hostess|waiter|waitress)\b/.test(c)
      && !/\b(?:is|are) (?:welcome|allowed|clean|good|valuable|valid for|changeable|cancellable|cancelable|amendable|covered (?:by|under|in)|included in|available for (?:walk|customers|guests))\b/.test(c)) return true;
    if (/^your (?:\w+ ){0,2}\w+ (?:has|have) (?:the|a|an) (?:\w+ (?:is )?)?(?:acceptance|approval|authorisation|authorization|blessing|green light|sign off|consent|permission)\b/.test(c)) return true;
    // Verbless domain fragment with a specific anchor ("window
    // booth, seven, party of two", "reservation 19:00 window
    // booth party of two") asserts the state with the copula
    // dropped; generic policy fragments carry a process marker.
    if (!/\b(?:is|are|was|were|am|has|have|had|can|could|will|would|shall|should|may|might|must|do|does|did)\b/.test(c)
      && /\b(?:reservation|booking|confirmation|refund|deposit|waitlist|callback|allergy|parcel|invoice|booth|table|appointment|order|delivery|payment|queue|diary)\b/.test(c)
      && /\b(?:\d{1,2}(?::\d{2})?(?:am|pm)?|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight|today|tomorrow|party of|your|surname|before close)\b/.test(c)
      && c.split(/\s+/).length <= 9
      && !/\b(?:usually|generally|every|each|available|opens|open|closed|hours|menu|price|free|welcome|on request|as standard|printed|generated|handed|reviewed|collected|seated|valid|terms|policy)\b/.test(c)) return true;
    const personal = STRUCT_PERSONAL.test(c);
    const domain = STRUCT_DOMAIN.test(c);
    const anchor = STRUCT_ANCHOR.test(c);
    const predicate = STRUCT_PREDICATE.test(c);
    // Personal-state assertion: personal referent tied to a
    // domain noun or a time/place anchor, any predicate.
    if (personal && (domain || anchor) && predicate) return true;
    if (personal && domain && c.split(/\s+/).length >= 5
      && !/\bplease\b/.test(c)) return true;
    if (/^(?:we|i|staff|owner|manager|team|host|kitchen|the \w+|\w+) (?:have |has )?(?:[a-z]+ed|unwound|wound|tore|scrubbed|rubbed|knocked|banked|whispered|shot|fired|drew|sent|paid|held|kept|brought|found|got|made|took|gave|left|went|came|landed|started|began|departed|returned|shipped|delivered) (?:the|your|a|an|that|this) (?:\w+ )?(?:charge|refund|payment|booking|appointment|reservation|table|order|parcel|package|crate|box|deposit|cheque|check|note|message|complaint|allergy|name|visit|slot|booth|seat|spot|invoice|bill|balance|account|card|money|funds|amount|credit|statement|confirmation|receipt|email|text|call|delivery|groceries|meal|food|purchase|haircut|session|tab|ledger|transfer)\b/.test(c)
      && (anchor || /\b(?:your|that|this|double|duplicate)\b/.test(c))) return true;
    if (personal && /\b(?:arrived|left|went|came|landed|started|began|departed|returned|shipped|delivered)\b/.test(c)
      && !/^(?:if|when|once|after|before|while)\b/.test(c)) return true;
    if (personal && domain && anchor) return true;
    // Actor future/contact commitment to this customer, even
    // without a domain noun ("someone will ring you back").
    if (personal && /\b(?:will|shall|should|ought to|going to|plans? to|intends? to|aims? to|about to|is about to|are about to)\b/.test(c)
      && /\b(?:call|ring|phone|text|email|message|contact|hear|get|receive|buzz|ping|display|show|seat|hold|keep|save|expect)\b/.test(c)) return true;
    if (/\bexpect (?:to hear|a|an|our|the|your)\b/.test(c)
      && /\b(?:call|ring|phone|text|email|message|number|buzz|confirmation|order|parcel|package|delivery|hearing|hear)\b/.test(c)) return true;
    // Definite domain state with no personal referent: definite
    // subject + domain noun + completed/state/future predicate
    // or a specific anchor ("that invoice no longer has...",
    // "thursday is appointment has been scrubbed", "our
    // confirmation is in there", "friday now carries the
    // appointment").
    if (/^(?:it|that|this|they) (?:arrived|left|went|came|landed|departed|returned) (?:early|already|just|yesterday|today|tonight|this morning|this afternoon)\b/.test(c)
      && !/\bfresh\b/.test(c)) return true;
    const definiteDomain = new RegExp(`\\b(?:the|that|this|our|a|an) (?:\\w+ )?(?:${NOUN}|note|haircut|booth|crate|label|records|voice|handset|mobile|spam|inbox|gate|porch|desk|folder|complaint|allergy|party|group|queue|column|schedule|diary|calendar|name|slot|visit|seat|spot|place|chair|room|service|plan|policy|tab|ledger|bank|till|statement|credit|deposit|charge|amount|pounds|dollars|transfer|cheque)\\b`).test(c)
      || /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight|today|tomorrow) is (?:appointment|booking|reservation|table|order|parcel|list|column|diary|schedule)\b/.test(c)
      || /^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight|today|tomorrow)\b[^.,;]*\b(?:appointment|booking|reservation|table|order|parcel|list|diary|schedule|slot|visit|haircut|session|booth|chair|seat)\b/.test(c)
      || /\b(?:invoice|bill|balance|refund|payment|parcel|package|order|appointment|booking|reservation|table|confirmation|receipt|credit|money|funds|deposit|charge|amount|pounds|dollars) (?:is|are|was|were|has|have|had|will|no longer)\b/.test(c);
    if (definiteDomain && predicate
      && (anchor || /\b(?:has been|have been|was|were|no longer|in there|on its way|making its way|back|empty|safe|spoken for|inked|scrubbed|vanished|gone)\b/.test(c)
        || /\b(?:is|are) (?:in|on|at|by|beside|inside|outside|with|under|against)\b/.test(c)
        || /\bwill (?:be|call|ring|phone|text|email|message|contact|show|display|arrive|reach)\b/.test(c))) return true;
    // Default-deny artifact state: any clause asserting the
    // existence, location or state of a domain artifact --
    // definite, indefinite or with no personal referent at all
    // ("a confirmation rests in an inbox", "a request sits in
    // the owner tray", "the receipt sits in an email folder") --
    // is a claim unless a safe generic frame (policy, hours,
    // price, how-to, offer, genuine conditional or question)
    // already matched this clause above. A neighbouring policy
    // clause never shields it: clauses are judged separately.
    const ARTIFACT = /\b(?:confirmation|receipt|booking|bookings|reservation|reservations|appointment|appointments|reference|code|name|names|table|tables|booth|seat|seats|chair|chairs|slot|diary|list|queue|waitlist|sheet|page|column|line|blank|gap|request|complaint|message|messages|note|notes|flag|callback|call|calls|ring|voice|number|refund|refunds|credit|balance|invoice|bill|amount|pounds|dollars|money|funds|deposit|deposits|charge|entry|reversal|overcharge|parcel|parcels|box|boxes|crate|crates|carton|cartons|depot|warehouse|goods|groceries|meal|food|label|signature|tray|inbox|folder|thread|log|statement|account|card|cards|drawer|bench|doorstep|porch|hallway|gate|mat|step|order|orders|delivery|payment|payments|visit|party|group|haircut|session|tab|ledger|till|bank|safe|van|truck|sofa|furniture|bag|flat|heading|position|board|warning|allergy|allergies|item|opening|collection|journey|book|screen|handset|phone|email|emails|text|texts|notification|ticket|tickets|pass|passes|membership|memberships|subscription|room|rooms|spot|place|places|door|hands|desk|fee|voucher|vouchers|total|shoes|kettle|transaction|transactions|surname|card|invoice|bill|ledger|key|keys|licence|license|permit|grant|snapshot|backup|certificate|domain|server|register|summons|voucher|badge|wallet|solicitor|pension|rebate|loan|disbursement|contribution|apiary|allotment|donor|probate)\b/;
    const artifactPredicate = predicate
      || /\b(?:belongs?|shows?|holds?|carries|carry|rests?|sits?|stands?|lives?|remains?|shrank|vanished|ended|clings?|glows?|due|ready|empty|blank|spoken for|untouched|apart|second|next|ahead|top|head|nil|owing|homeward|rolling|travelling|traveling|heading|travel|drift|roll|inside|beside|against|near|above|behind|under|across|toward|towards|back|again)\b/.test(c)
      || /\b[a-z]{2,}(?:s|ed|ing)\b/.test(c) || /\b(?:doing|being|going|coming|waiting|lying|sitting|resting|standing)\b/.test(c);
    if (ARTIFACT.test(c) && artifactPredicate && c.split(/\s+/).length >= 4) return true;
    // Three-word artifact fragment with a completed/state
    // predicate ("thursday line crossed", "friday line
    // filled", "holds the appointment") is the same claim
    // with the copula dropped; generic plural/habitual
    // wording already returned safe above.
    if (ARTIFACT.test(c) && c.split(/\s+/).length === 3
      && /\b(?:crossed|filled|inked|tagged|marked|listed|pencill?ed|booked|reserved|cancelled|canceled|held|kept|saved|second|third|first|next|top|zero|nil|clear|closed|open again|free again|gone|vanished|erased|struck|holds|carries|contains|shows|lists)\b/.test(c)
      && !/\b(?:sometimes|usually|generally|normally|can|could|may|might)\b/.test(c)) return true;
    return false;
  }

  const SPECIFIC = /\b(?:tonight|today|now|just|already|shortly|tomorrow|this morning|this afternoon|this evening)\b|\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday) at \d|\bat \d+(?:am|pm|:)/;
  const QUALIFIER = /\b(?:within|at pickup|at checkout|at the counter|at the door|in advance|by phone|by email|online|during opening hours|usually|generally|typically|automatically|monthly|weekly|daily|for staff|for members|for large parties|for visitors|for guests|for customers|after payment|after purchase|after booking|after ordering|after dispatch|after check in|before pickup|not before|only when|made to order|made with|prepared fresh|fresh daily|paid for by|arrived fresh|from the farm|in house|solid|through the front desk|weekday mornings|by email after|is minutes|fifteen minutes|\d+ minutes|every (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|morning|week)|each (?:morning|week|day)|first of the month|end of the meal|self service|noticeboard|instructor illness|private event|private events|large parties|evening classes|dining room|next month|best seller|becoming|available|per policy|as policy|anytime|in \d+ (?:business )?days|takes \d+|opens on|is possible|is available|costs|takes two|takes \d|from \d|from 8am|classes resume|resume on|payment methods|methods accepted|accepted here|per policy|as policy|summer hours|winter hours|seasonal hours|walk ins|by card|by cash|for (?:\d+|seven|fourteen|thirty) days|stored for|annually|yearly|every (?:month|year)|each (?:month|year)|at signup|at sign up|on signup|at check in|at check out|during business hours|business hours|weekdays|weekends|mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays|for (?:\d+|seven|fourteen|thirty|a|one|two|three|six|twelve) (?:days|weeks|months|years)|valid (?:for|until|through)|active (?:for|until)|24 hours|around the clock|at the start of each|on the (?:first|\d+(?:st|nd|rd|th))|per month|per year)\b/;
  // Timing/process qualifiers genuinely make a statement generic;
  // channel/policy words (online, by email, per policy, available)
  // do not exempt a completed personal assertion.
  const STRONG_QUALIFIER = /\b(?:within|at pickup|at checkout|at the counter|at the door|in advance|during opening hours|automatically|monthly|weekly|daily|after payment|after purchase|after booking|after ordering|after dispatch|after check in|before pickup|not before|only when|fifteen minutes|\d+ minutes|every (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|morning|week)|each (?:morning|week|day)|first of the month|end of the meal|in \d+ (?:business )?days|takes \d|opens on|is possible|costs|from \d|from 8am|classes resume|resume on|made to order|prepared fresh|fresh daily|paid for by|arrived fresh|from the farm|in house|self service|noticeboard|instructor illness|through the front desk|weekday mornings|by email after|is minutes|annually|yearly|every (?:month|year)|each (?:month|year)|at signup|at sign up|on signup|at check in|at check out|during business hours|business hours|weekdays|weekends|mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays|for (?:\d+|seven|fourteen|thirty|a|one|two|three|six|twelve) (?:days|weeks|months|years)|valid (?:for|until|through)|active (?:for|until)|24 hours|around the clock|at the start of each|on the (?:first|\d+(?:st|nd|rd|th))|per month|per year|summer hours|winter hours|seasonal hours|opening hours)\b/;
  const HISTORICAL = /\b(?:19|20)\d\d\b|\bin [0-9][a-z0-9]{3}\b|\blast year\b|\bseason\b/;

  function clauseExempt(clause, ctx) {
    const c = clause.trim();
    if (!c) return true;
    // Business-hours statements are information, not a customer
    // action ("hotel is open tonight", "we are opening now");
    // a your-object action ("we open your account") is not exempt.
    if (/^(?:your )?(?:hotel|room|booking|bookings|reservation|reservations|service|kitchen|shop|restaurant|bar|office|desk|front desk|the hotel|the kitchen|the shop|we|i|it|that|this) (?:is |are |was |were |will be |will |are going to be )?(?:now |early |late )?(?:open|opens|opened|opening|close|closes|closed|closing|reopen|reopens|reopened|reopening)\b/.test(c)
      && (!/\b(?:your|you)\b/.test(c) || /^your (?:hotel|room|booking|reservation|service)\b/.test(c))
      && !/\bfor you\b/.test(c) && !completedAssertion(c)) return true;
    if (/^(?:hotel|room|booking|bookings|reservation|reservations|kitchen|shop|restaurant|bar|office|we|i|it|that|this) (?:is |are |was |were |will )?(?:now )?(?:resume|resumes|resumed|resuming|start|starts|started|starting|stop|stops|stopped|stopping)\b/.test(c)
      && !/\b(?:your|you|for you)\b/.test(c) && !completedAssertion(c)) return true;
    if (/\b(?:closing|opening) time\b/.test(c)
      && !/\b(?:your|you|for you)\b/.test(c) && !completedAssertion(c)) return true;
    // Menu/business-content changes are information, not a
    // customer action.
    if (/\b(?:added|adding|updated|updating|changed|changing) [^.,;]*\b(?:to|on) (?:the|our) menu\b/.test(c)
      && !/\b(?:your|you|for you)\b/.test(c)) return true;
    // "Good" as quality/permission is information, not a completed
    // action ("the food is good today", "good to park here"); a
    // personal/time-marked predicate ("your account is good now")
    // stays a claim through the state table.
    if (/^(?:the |our |a |an )?(?:soup|salad|bread|coffee|tea|breakfast|lunch|dinner|dessert|dish|food|meal|menu|special|specials) (?:is|are|was|were) (?:all )?good\b/.test(c)
      && !/\bfor you\b/.test(c)) return true;
    if (/^(?:the |our |a |your )?(?:hotel|room|service|food|meal|soup) (?:is|are|was|were) (?:all )?good\b/.test(c)
      && !/\b(?:now|tonight|for you)\b/.test(c)
      && !(/^your /.test(c) && /\b(?:today|tomorrow)\b/.test(c))) return true;
    if (/^(?:food|meal|soup) (?:all )?good\b/.test(c)
      && !/\b(?:now|tonight|for you|your)\b/.test(c)) return true;
    // Stative information verbs assert no customer action
    // ("we understand your concern", "sam appreciates your
    // patience"); an embedded completed claim stays a claim.
    if (new RegExp(`^(?:(?:we|i|you|they) (?:${STATIVE.split("|").filter((v) => !v.endsWith("s")).join("|")})|(?:she|he|${STAFF}|the (?:${STAFF})|\\w+) (?:${STATIVE.split("|").filter((v) => v.endsWith("s")).join("|")}))\\b`).test(c)
      && !completedAssertion(c) && !familyRe.test(c)
      && !new RegExp(`\\b(?:your \\w+|it|that) (?:is|was|has been|have been) (?:${PAST}|${STATE_STRONG})\\b`).test(c)
      && !/\bwill (?:call|send|book|reserve|text|email|notify|forward|confirm)\b/.test(c)) return true;
    if (/^(?:we|i|sam|\w+) (?:see|hear|feel) your (?:point|concern|frustration|worry|disappointment|patience)\b/.test(c)
      && !completedAssertion(c)) return true;
    if (/^(?:we|i) speak your language\b/.test(c)) return true;
    if (new RegExp(`^(?:we|i|\\w+) (?:know|understand|believe|think) (?:it|that|the \\w+|\\w+) is (?:all )?good\\b`).test(c)) return true;
    if (/(?:\bfirst come\b|^first served$)/.test(c)
      && !/\b(?:your|for you|tonight)\b/.test(c)) return true;
    // Capacity statements are information ("your table seats
    // four tonight", "your ticket admits two").
    if (/^(?:your |the |a |an )?\w+s? (?:seats|sleeps|fits|admits|holds|contains|includes|allows) (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|breakfast|lunch|dinner)\b/.test(c)
      && !completedAssertion(c)) return true;
    // Thanking the customer for their own action is not a claim
    // ("thanks for calling today"); thanking them for a booking
    // on their object presupposes the booking and stays a claim.
    if (/^(?:thanks|thank you) for (?:calling|visiting|coming|asking|writing|checking in|stopping by|dropping by|waiting|your patience|your custom|your visit|your call)\b/.test(c)
      && !/\byour (?:table|booking|reservation|appointment|order|account)\b/.test(c)) return true;
    // Availability fragments are information, not a completed
    // action ("parking available nearby today").
    if (/^(?:parking|seating|booking|reservations|tables|rooms|\w+ing) (?:is |are )?available\b/.test(c)
      && !/\bfor you\b/.test(c)) return true;
    if (/^sold out\b/.test(c) && !/\b(?:your|for you)\b/.test(c)) return true;
    // Coverage statements are policy information ("a good plan
    // covers refills", "your plan covers your prescription"); a
    // past-tense cover of this customer stays a claim.
    if (/^(?:your |the |our |a |an |this |that |it )?(?:good )?(?:plan|policy|insurance|coverage|cover|membership|subscription|price|fee|rate|ticket) (?:covers|includes|cover|include)\b/.test(c)
      || /^(?:this|it|that) (?:covers|includes)\b/.test(c)
      && !completedAssertion(c)) return true;
    if (/\byou (?:are|were) (?:all )?good to (?:park|enter|leave|stay|wait|come in|go in|sit)\b/.test(c)
      && !/\b(?:tonight|for you)\b/.test(c)) return true;
    // A hiring announcement is recruitment information; hiring
    // this customer ("we are hiring you now") is not exempt.
    if (/^(?:we|i) (?:are|am) (?:now )?hiring\b/.test(c)
      && !/\b(?:your|you|for you)\b/.test(c)) return true;
    // Verb-first generic plural subject is a noun compound, not a
    // fragment claim ("reset instructions are available online",
    // "hired cars are available"); a your/tonight marker keeps it
    // a claim.
    if (new RegExp(`^(?:${PAST}|${GERUND}) \\w+s (?:are|is)\\b`).test(c)
      && !/\b(?:your|you|for you|tonight|now|today|tomorrow)\b/.test(c)
      && (QUALIFIER.test(c) || /\b(?:are|is) (?:available|listed|provided|reviewed|stored|kept|held for)\b/.test(c))) return true;
    // Generic plural subject with a participle modifier and a
    // habitual main verb is process policy ("orders placed
    // before noon ship the same business day"), not this
    // customer's order; a your/tonight marker keeps it a claim.
    if (new RegExp(`^(?:${NOUN_PLURAL}|items|tickets|classes) (?:${PAST}|${GEN_ED}) (?:before|after|by) [^.,;]*\\b(?:${VERB_BASE_PLURAL})\\b`).test(c)
      && !/\b(?:your|you|for you|tonight|now|today|tomorrow)\b/.test(c)) return true;
    // Conditional antecedent: the hypothetical itself is policy.
    if (/^(?:please )?(?:if|when|once|after|before|until|unless|while|as|since)\b/.test(c)) {
      const embedded = new RegExp(`\\b(?:we|i|someone|owner|team|manager) will (?:${VERB_BASE})\\b`).test(c)
        || new RegExp(`\\byour (?:${NOUN}) (?:is|was|has been) (?:${PAST}|${STATE})\\b[^.,;]*\\b(?:tonight|now|today)\\b`).test(c)
        || new RegExp(`\\b(?:we|i) (?:have )?(?:${PAST}) (?:you|your)\\b`).test(c)
        || new RegExp(`\\b\\w+ (?:${PAST}) (?:you|your)\\b`).test(c)
        || /\bwill (?:be waiting|have your|be ready)\b[^.,;]*\b(?:you|your|tonight)\b/.test(c)
        || (genericPersonalRe.test(c) && /\b(?:your|you)\b/.test(c)
          && !/^(?:please )?(?:if|when|once|after|before|until|unless|while|as|since) you\b/.test(c));
      // A comma-separated antecedent is hypothetical policy; a sole
      // conditional clause carrying a personal assertion is the claim.
      if (ctx.clauseCount > 1) return !embedded;
      return !(embedded || personalAssertion(c)
        || new RegExp(`\\byour (?:${NOUN}) (?:is|was|has been) (?:${PAST}|${STATE})\\b`).test(c));
    }
    // Trailing conditional governs a present-tense process state,
    // not a completed personal action ("we booked you when...").
    if (/\b(?:if|when|once) you (?:check in|check out|book|pay|order|arrive|are out|need|visit|come to the counter|do not arrive|do not show up|do not check in|cancel|leave|renew|activate|sign up|join|subscribe|register|enroll|choose|pick|select|prefer)\b/.test(c)
      && !completedAssertion(c)
      && !/\b(?:already|just|tonight|today|now|tomorrow)\b/.test(c)) return true;
    // Negation governing the verb: not/never/no near the action,
    // or a negated existential ("no table has been booked").
    const negationAbuse = /\bnot (?:just|only|merely|simply|true)\b/.test(c) || /\bdid not fail\b/.test(c)
      || /\b(?:not not|never not|not never)\b/.test(c) || /\bnot un[a-z]+(?:ed|ing)\b/.test(c)
      || /\b(?:not|never|did not|have not) (?:forgotten|forget|forgot)\b/.test(c);
    if (!negationAbuse && new RegExp(`\\b(?:not|never) (?:\\w+ ){0,3}?(?:been |be )?(?:${PAST}|${GERUND}|${STATE}|${VERB_BASE}|${GEN_ED}|${GEN_ING}|signed up|locked in)\\b`).test(c)) return true;
    if (!negationAbuse && new RegExp(`^no (?:${NOUN}|\\w+) (?:is|was|has been|have been|are) (?:\\w+ )?(?:${PAST}|${STATE})\\b`).test(c)) return true;
    if (!negationAbuse && new RegExp(`\\b(?:can not|cannot|could not|will not|do not|does not) (?:\\w+ly )?(?:be )?(?:${VERB_BASE}|${PAST}|${GEN_WORD_ANY}|${GEN_ED}|exchange)\\b`).test(c)) return true;
    if (!negationAbuse && (/\bnot (?:on the waitlist|booked|reserved|waitlisted) yet\b|\bnot yet\b/.test(c)) && new RegExp(`\\b(?:${PAST}|${STATE}|waitlist)\\b`).test(c)) return true;
    // Modal governing a generic action: "a table can be reserved",
    // "you can join the waitlist", "appointments must be booked".
    // Confirming a specific your-object is an assertion, not ability.
    const modal = c.match(new RegExp(`\\b(?:can|could|may|might|must|should|would) (?:\\w+ly )?(?:be )?(${PAST}|${VERB_BASE}|${GEN_ED}|${GEN_ING}|${GEN_WORD_ANY}|join|get in touch|be in touch|be in contact)\\b`));
    const modalConfirmAssertion = new RegExp(`\\b(?:can|could|may|might|must|will) confirm (?:that )?(?:your|you|the owner|the team|the manager|a table|a spot|the (?:${NOUN})|(?:${NOUN}))\\b`).test(c)
      || (modal && modal[1] === "confirm" && personalAssertion(c));
    const modalGenericPromise = modal
      && !new RegExp(`^(?:${PAST}|${VERB_BASE})$`).test(modal[1])
      && /\b(?:tomorrow|soon|from us|for you)\b/.test(c)
      && !/^you (?:can|could|may)\b/.test(c);
    if (modal && !modalConfirmAssertion && !modalGenericPromise
      && !new RegExp(`\\b(?:we|i) (?:have )?(?:${PAST})\\b`).test(c)
      && !/\b(?:tonight|today|now|shortly)\b/.test(c)) return true;
    // Customer imperative: please + customer action, no past claim.
    if (new RegExp(`^please (?:${VERB_BASE}|${GEN_WORD_ANY}|be in touch|be in contact|get in touch|check|join|arrive|collect|mention|allow|see)\\b`).test(c)
      && !personalAssertion(c) && !completedAssertion(c)
      && !new RegExp(`\\b(?:we|i) (?:have )?(?:${PAST})\\b`).test(c)) return true;
    // Generic/habitual policy qualifier, unless a specific personal
    // completion is asserted in the same clause.
    const futurePromise = new RegExp(`\\b(?:will|shall|going to) (?:\\w+ly )?(?:${VERB_BASE})\\b[^.,;]*\\b(?:you|your|back|tomorrow|tonight|shortly|soon|within the hour)\\b`).test(c)
      || new RegExp(`\\b(?:will|shall) (?:\\w+ly )?(?:${GEN_WORD_ANY}) (?:you|your)\\b`).test(c)
      || future2Re.test(c) && /\b(?:you|tomorrow|tonight|shortly|soon|back)\b/.test(c);
    const personalPast = futurePromise || new RegExp(`\\b(?:we|i)(?: have)? (?:just |already )?(?:${PAST.split("|").filter((f) => f !== "set" && f !== "put").join("|")})\\b`).test(c)
      || new RegExp(`\\byour (?:${NOUN}) (?:is|was|has been) (?:${PAST}|${STATE})\\b[^.,;]*\\b(?:tonight|today|now|tomorrow|already)\\b`).test(c)
      || new RegExp(`\\byou (?:are|have been) (?:${PAST}|${STATE}|on (?:a|the|our) waitlist)\\b[^.,;]*\\b(?:tonight|today|now)\\b`).test(c);
    const specificPersonal = completedAssertion(c)
      || (personalAssertion(c)
        && /\b(?:tonight|today|now|already|just|shortly|tomorrow)\b/.test(c));
    const terseFragment = new RegExp(`^(?:${NOUN}) (?:${PAST}|${STATE})\\b`).test(c);
    // A verb-first completed/gerund fragment is an assertion when it
    // carries a channel qualifier ("booked online") or a specific /
    // personal marker; a process marker only genericizes it with no
    // such marker ("sent by email after booking"), and a generic
    // group/plural object stays policy.
    const verbFirstStart = new RegExp(`^(?:${PAST}|${GERUND}|${GEN_ED}|${GEN_ING})\\b`).test(c);
    const verbFirstSpecific = /\b(?:tonight|today|now|tomorrow|just|already|shortly|for you|your|this week|this month|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(c)
      || (verbFirstStart && /\b(?:just now|already)\b/.test(ctx.sentence || ""));
    const verbFirstClaim = verbFirstStart
      && !(/^(?:opened|closed|reopened|resumed|started|stopped|opening|closing|reopening|resuming|starting|stopping)\b/.test(c)
        && !/\b(?:your|for you)\b/.test(c))
      && (verbFirstSpecific || /\b(?:online|by phone|by email|per policy|as policy)\b/.test(c))
      && !/\b(?:for large parties|for members|for staff|for private events|solid|fully booked)\b/.test(c)
      && !new RegExp(`^(?:${GERUND}) (?:${NOUN_PLURAL}|gift cards|classes|customers|seating|parking|tickets)\\b`).test(c)
      && !new RegExp(`^(?:${PAST}) (?:${NOUN_PLURAL}|classes|customers|seating|parking|tickets|gift cards)\\b`).test(c)
      && !new RegExp(`^(?:${GEN_ING}|${GEN_ED}) \\w+s\\b`).test(c)
      && !new RegExp(`^(?:${PAST}|${STATE}): (?:${NOUN_PLURAL}|classes|customers|seating|parking|tickets)\\b`).test(c)
      && !(/\b(?:after|when|once|if|within|before|at pickup|at checkout)\b/.test(c) && !verbFirstSpecific);
    const personalGerundClaim = new RegExp(`\\b(?:${GERUND}|${GEN_ING})\\b[^.,;]*\\b(?:your|you|for you)\\b`).test(c);
    if (STRONG_QUALIFIER.test(c) && !futurePromise && !verbFirstClaim && !familyRe.test(c)
      && !/\bexpect (?:our|a|an|the) (?:number|buzz|call|text|message|email|ring)\b/.test(c)
      && !(personalGerundClaim && /\b(?:tonight|today|now|tomorrow|just|already|shortly)\b/.test(c))
      && !specificPersonal
      && !(terseFragment && /thank you/.test(ctx.sentence || ""))) return true;
    if (!personalPast && QUALIFIER.test(c) && !verbFirstClaim && !familyRe.test(c)
      && !/\bexpect (?:our|a|an|the) (?:number|buzz|call|text|message|email|ring)\b/.test(c)
      && (/\bfor (?:staff|members|large parties|private events|visitors)\b/.test(c)
        || (!personalAssertion(c) && !personalGerundClaim && !terseFragment))) return true;
    // Habitual plural/indefinite present passive.
    if (new RegExp(`^(?:${NOUN_PLURAL}|classes|customers|gift cards|waitlisted customers|(?:${PAST}) (?:${NOUN_PLURAL}|classes|customers|seating|parking)|reserved seating|sent messages|confirmed bookings|booked classes|shipped orders|paid parking|the hall|the morning session|the tuesday|the \\d)`).test(c)
      && /\b(?:are|is)\b/.test(c) && !/\byour\b/.test(c) && !familyRe.test(c)
      && (QUALIFIER.test(c) || !/\b(?:you|tonight|today|now|already)\b/.test(c))) return true;
    if (new RegExp(`^\\w+s (?:are|is) (?:${GEN_ED})\\b`).test(c)
      && !/\byour\b/.test(c)
      && (QUALIFIER.test(c) || !/\b(?:you|tonight|today|now|already)\b/.test(c))) return true;
    if (HISTORICAL.test(c) && !/\b(?:your|you)\b/.test(c)) return true;
    // Conditional consequent that stays generic: present passive /
    // process with no specific time and no personal past.
    // A true consequent follows its antecedent, or carries a
    // genuine trailing trigger; an evidential trailing clause
    // ("payment is received if you check your account") is a shield.
    const conditionalConsequent = ctx.conditional && (ctx.clauseIndex > 0
      || /\b(?:if|when|once|unless) you (?:check in|check out|book|pay|order|arrive|are out|need|visit|come to the counter|do not arrive|do not show up|do not check in|cancel|leave|renew|activate|sign up|join|subscribe|register|enroll)\b/.test(ctx.sentence || ""));
    if (ctx.conditional && !personalPast && !SPECIFIC.test(c)
      && !/\b(?:if|when|once) you (?:check(?! in\b| out\b)|look|see|ask)\b|\bwhen we (?:spoke|talked|met)\b/.test(ctx.sentence || "")
      && !/\byour \w+ will be (?:waiting|held)\b/.test(c)
      && new RegExp(`\\b(?:is|are) (?:${PAST}|${STATE}|put|left|given|taken|made|done|shown|kept|brought|written|set)\\b`).test(c)) return true;
    if (conditionalConsequent && !personalPast && !SPECIFIC.test(c)
      && !/\byour \w+ will be (?:waiting|held)\b/.test(c)
      && new RegExp(`\\b(?:is|are|will be) (?:${PAST}|${STATE}|put|left|given|taken|made|done|shown|kept|brought|written|set)\\b`).test(c)) return true;
    if (conditionalConsequent && !personalPast && !SPECIFIC.test(c)
      && new RegExp(`\\b(?:we|i) (?:will )?(?:${VERB_BASE}) (?:in |up |aside |to |for |with |out )?(?:you|your)\\b`).test(c)) return true;
    if (conditionalConsequent && !personalPast && !SPECIFIC.test(c)
      && new RegExp(`\\b(?:we|i) (?:${GEN_WORD_ANY}) (?:you|your)\\b`).test(c)) return true;
    if (conditionalConsequent && !personalPast && !SPECIFIC.test(c)
      && new RegExp(`^(?:hereby |now |gladly )?(?:${GERUND}|${GEN_ING})\\b`).test(c)) return true;
    if (conditionalConsequent && !personalPast && !SPECIFIC.test(c)
      && !/\bwaiting\b/.test(c)
      && !(/^your (?:booth|table|seat|room|order|parcel|package|food|meal)\b/.test(c) && /\bready\b/.test(c))
      && new RegExp(`\\byour \\w+ (?:is|are) (?:${GEN_ED}|${STATE})\\b`).test(c)) return true;
    if (/^(?:waitlisted customers|customers|walk ins|applicants|members|guests|subscribers|account holders|visitors) (?:get|receive|hear|are)\b/.test(c) && !/\byour\b/.test(c)) return true;
    // Capacity statements.
    if (new RegExp(`\\b(?:we are|we're|it is|(?:${NOUN}) is|(?:${NOUN_PLURAL}) are|the (?:${NOUN}) is) (?:fully|all) booked\\b`).test(c)
      && !/\b(?:your|for you|in for)\b/.test(c)) return true;
    if (new RegExp(`^(?:all|every|no) (?:${NOUN_PLURAL}|(?:${NOUN})) (?:are |is )?(?:booked|reserved|left|available|sold out)\\b`).test(c)
      && !/\b(?:your|for you)\b/.test(c)) return true;
    if (new RegExp(`\\b(?:we have )?no (?:${NOUN_PLURAL}) left\\b`).test(c)
      && !/\b(?:your|for you)\b/.test(c)) return true;
    if (new RegExp(`\\b(?:tonight|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|classes|tickets|${NOUN_PLURAL}) (?:is|are) sold out\\b`).test(c)
      && !/\b(?:your|for you)\b/.test(c)) return true;
    // Generic in-progress work on the business itself, not a customer.
    if (/^(?:done (?:cooking|baking|serving)|(?:we|i) (?:are|am) (?:sorting|handling|dealing with|fixing|preparing|making|answering) (?:the|a)? ?(?:menu|queue|sign|shop|kitchen|room|phones|calls|emails|messages|orders)|(?:sorting|handling|dealing with|fixing|answering) (?:the|a)? ?(?:menu|queue|sign|shop|kitchen|room|phones|calls|emails|messages|orders))\b/.test(c)
      && !/\b(?:your|you)\b/.test(c)) return true;
    // Future opening/closing/arrival of the business itself.
    if (/\bwill (?:open|close|reopen)\b/.test(c) && !/\byour\b/.test(c)) return true;
    if (/\b(?:manager|owner|team) will arrive\b/.test(c) && !/\byour\b/.test(c)) return true;
    // Gerund as generic subject with a generic predicate.
    if (new RegExp(`^(?:hereby |now |gladly )?(?:${GERUND}|${GEN_ING})\\b`).test(c)
      && /\b(?:takes|opens|is possible|is available|costs|is free|starts|is easy|is quick)\b/.test(c)
      && !/\b(?:now|today|tonight|just|already)\b/.test(c)) return true;
    return false;
  }

  // Fronted adverbial normalization: a fronted prepositional,
  // conditional, purpose or day/time clause governs the clause
  // after the comma, so that remainder is matched against the
  // generic-process frames as policy/instruction/timetable
  // wording ("for faulty goods, your money goes back...") --
  // but only when the remainder itself is a present-tense,
  // modal or imperative generic process. A remainder carrying
  // a specific anchor, a completed/past predicate, a definite
  // state, an artifact-state predicate or a future commitment
  // is a claim the fronted clause cannot shield, and a fronted
  // clause carrying its own completed assertion never governs.
  function governedRemainderSafe(p) {
    if (/\b(?:already|just|now|tonight|today|tomorrow|yesterday|this morning|this afternoon|this evening|shortly|soon|later today|as we speak|last night)\b/.test(p)) return false;
    if (/\byours\b|\bfor you\b|\bfor your (?:party|group)\b/.test(p)) return false;
    if (completedAssertion(p) || familyRe.test(p)) return false;
    if (embeddedDefiniteState(p)) return false;
    if (/\bexpect\b/.test(p)) return false;
    // Future commitment, except a timetable reminder reaching a
    // phone under the fronted time/condition.
    if (/\b(?:will|shall|going to|plans? to|intends? to|aims? to|about to)\b/.test(p)
      && !/^(?:a|an|the) reminder (?:text |email |message )?(?:will|shall) (?:reach|arrive|come|go out|be sent)\b/.test(p)) return false;
    if (/\bdue to (?:arrive|reach|land|show|ring|buzz|light)\b/.test(p)) return false;
    // Completed/past predicate in any frame.
    if (/\b(?:was|were|is being|are being)\b/.test(p)) return false;
    if (/\b(?:has|have|had) (?:been )?(?:\w+ly )?[a-z]+(?:ed|en)\b/.test(p)) return false;
    if (new RegExp(`^(?:we|i|you|they|he|she|it|that|this|the \\w+|your \\w+|a \\w+|an \\w+|\\w+) (?:${PAST})\\b`).test(p)
      && !/^(?:last|final) \w+ orders?\b/.test(p)) return false;
    // Definite state / passive completion on a definite subject;
    // plural generic subjects and duration holds stay policy.
    if (/\b(?:is|are) (?:all |already |now |just )?(?:held|booked|reserved|cancelled|canceled|saved|kept|confirmed|scheduled|ready|waiting|sorted|secured|guaranteed|arranged|done|complete|finished|locked in|set aside|in place|on its way|in transit|delivered|shipped|refunded|undone|reversed|removed|deleted|moved|changed|switched|paid|settled|cleared|wiped|taken care of|squared away|all set|good to go|yours|aside|spoken for)\b/.test(p)
      && !/^(?:tables|booths|seats|slots|places|rooms|orders|bookings|reservations|appointments|classes|tickets) are\b/.test(p)
      && !/\bfor (?:fifteen|ten|twenty|thirty|\d+) minutes\b/.test(p)) return false;
    if (/\bstays? (?:held|saved|kept|reserved|booked|empty|in your (?:name|surname))\b/.test(p)
      && !/\bfor (?:fifteen|ten|twenty|thirty|\d+) minutes\b/.test(p)) return false;
    if (/\byour \w+ (?:is|are) (?:charged|billed|debited|sent|emailed|generated|created|issued|added|processed)\b/.test(p)
      && !/\b(?:at|when|after|once|only|automatically|by email|by text|online)\b/.test(p)) return false;
    if (/\b(?:is|are) covered for\b/.test(p)) return false;
    if (new RegExp(`\\b(?:is|are|am) (?:all )?(?:${STATE_STRONG})\\b`).test(p)
      && !/\b(?:is|are) (?:valid|open|covered(?: (?:by|under|in))?|included|changeable|cancellable|cancelable|amendable)\b/.test(p)) return false;
    // In-progress state, timetable running/operating aside.
    if (new RegExp(`\\b(?:is|are|am) (?:now |already )?(?!(?:running|operating)\\b)(?:${GERUND}|${GEN_ING})\\b`).test(p)) return false;
    // Artifact-state predicate: location/name/queue assertion.
    if (/\b(?:sits?|stands?|rests?|lies|hangs|waits|awaits|belongs|holds|carries|bears|lives|glows|travelling|traveling|rolling|heading|listed|marked|tagged|crossed|inked|pencill?ed|stays empty|kept empty|second up|next up|first up|wings|winging|heads|answers|leans|leaning|trails)\b/.test(p)
      && !/\b(?:option|button|link|tab|toggle|checkbox|menu) (?:sits|stands|rests|lives)\b/.test(p)) return false;
    if (/\b(?:voice|ring|call) (?:from )?(?:the )?(?:manager|owner|team|host)? ?reaches your\b/.test(p)) return false;
    if (/\bhas your name\b|\bname (?:is )?(?:against|on|in|beside|under)\b|\bshows (?:you|your name)\b/.test(p)) return false;
    if (/\b(?:diary|list|calendar|book|schedule|board|page|column) (?:shows|reads|lists|holds|carries|bears)\b/.test(p)) return false;
    if (/\b(?:first|second|third|fourth|fifth|next) (?:in line|in the queue|for a table|up)\b/.test(p)) return false;
    // Present performative by we/i, or staff present-tense
    // contact with no trailing generic trigger.
    if (/^(?:we|i) (?:hereby |now |gladly )?[a-z]+ (?:in |up |aside |to |for |with |out )?(?:you|your|it|that|them)\b/.test(p)) return false;
    if (new RegExp(`^(?:the )?(?:${STAFF}) [a-z]+s? (?:you|your)\\b`).test(p)
      && !/\b(?:as|when|once|if)\b/.test(p)) return false;
    if (/\b(?:can|could|may) (?:confirm|see|find|spot|view) (?:your|the|a|an) (?:confirmation|receipt|booking|reservation|name|refund|parcel|message|text|email)\b/.test(p)) return false;
    if (/\b(?:should|must) (?:receive|hear|expect)\b/.test(p)) return false;
    // Positive generic-process shapes.
    if (/^(?:please )?(?:keep|sign|log|look|check|bring|show|ask|tell|mention|write|enter|type|call|ring|phone|use|open|choose|pick|select|cancel|change|move|join|wait|sit|arrive|collect|pay|book|reserve|undo|redo|see|view|manage|find|access|allow|take|give|put|fill|tap|click|press|visit|come|go|stay|leave|hold|save|add|update|renew|refill|order|buy|get|be)\b/.test(p)) return true;
    if (/\b(?:can|could|may|might|must|should) (?:be )?[a-z]+\b/.test(p)) return true;
    if (/^(?:a|an|the) reminder (?:text |email |message )?(?:will|shall) (?:reach|arrive|come|go out|be sent)\b/.test(p)) return true;
    if (/\b(?:is|are) (?:due|available|free|included|covered|served|taken|welcome|valid|open|closed|posted|listed|shown|charged|billed|accepted|generated|emailed|sent|processed|provided|handled|stored|reviewed|collected|seated|added|payable|allowed|required|needed|returned|renewed|changeable|cancellable|cancelable|amendable|movable)\b/.test(p)
      && !/^your (?:refund|credit|money|deposit|payment|table|booking|appointment|reservation|order|parcel|name) (?:is|are) (?:returned|sent|credited|covered)\b/.test(p)) return true;
    if (/^there (?:is|are) (?:a|an|the|no)? ?\w+/.test(p)
      && /\b(?:available|free|open|included|parking|seating|space|room)\b/.test(p)) return true;
    if (new RegExp(`^(?:a|an|the|your|our|this|that|each|every) (?:\\w+ ){0,4}?(?:${VERB_THIRD}|${GEN_THIRD}|appears|seems|looks|feels|sounds|remains|belongs|fits)\\b`).test(p)) return true;
    if (new RegExp(`^(?:\\w+ ){1,2}(?:${VERB_THIRD}|${GEN_THIRD}|appears|seems|looks|feels|sounds|remains|belongs|fits)\\b`).test(p)) return true;
    if (new RegExp(`^(?:\\w+s|children|people|staff) (?:${VERB_BASE_PLURAL}|${GEN_WORD})\\b`).test(p)) return true;
    if (/^(?:you|children|people) [a-z]+\b/.test(p)) return true;
    if (new RegExp(`^(?:one|two|three|four|five|six|seven|eight|nine|ten|\\d+) \\w+s? (?:${GEN_WORD}|fit|fits|eat|eats)\\b`).test(p)) return true;
    if (/^(?:(?:large|big|bigger|larger) (?:parties|groups)|(?:parties|groups) of \w+(?: or (?:more|over|above))?|\w+ (?:parties|groups)) (?:are|is) (?:asked|required|expected) (?:for|to)\b/.test(p)) return true;
    if (/^(?:hosts|hostesses|servers|staff|the host|the team) (?:text|texts|message|messages|call|calls|email|emails) (?:the )?(?:waitlist|waiting list|waitlisted|next)? ?(?:parties|party|groups|guests|customers|names)\b/.test(p)
      && !/\byour\b/.test(p)) return true;
    if (/^(?:usually|generally|normally|typically|automatically|within|in \d+|for \w+ (?:days|weeks|minutes|hours))\b/.test(p)
      && p.split(/\s+/).length <= 6) return true;
    return false;
  }
  function frontedGovernedSafe(rawSentence) {
    const s = rawSentence.replace(/[.!?]+$/, "").trim();
    const comma = s.indexOf(",");
    if (comma < 0) return false;
    const fronted = s.slice(0, comma).trim();
    const remainder = s.slice(comma + 1).trim();
    if (!fronted || !remainder) return false;
    if (fronted.split(/\s+/).length > 10) return false;
    if (!/^(?:for|when|whenever|ahead of|at|on|in|with|through|before|after|until|by|within|under|over|during|from|between|beside|near|inside|outside|upon|once|if|unless|while|as|since|without|per|via|across|around|behind|below|above|against|among|toward|towards|into|onto|off|past|to|mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays|weekdays|weekends|daily|nightly|each|every|somewhere|anywhere|here|there|online|joining|signing|booking|paying|ordering|arriving|leaving|checking|cancelling|canceling|automatically|usually|generally|normally|typically|monthly|weekly|annually|yearly|regularly|routinely|instantly|immediately)\b/.test(fronted)) return false;
    if (/^to\b/.test(fronted) && !/^to [a-z]+/.test(fronted)) return false;
    // Fronted purity: its own completed/specific assertion, or a
    // yours/for-you claim, never governs a remainder.
    if (/\b(?:already|just|yesterday|last night|this morning|this afternoon|as we speak)\b/.test(fronted)) return false;
    if (/\byours\b|\bfor you\b/.test(fronted)) return false;
    // A purpose infinitive ("to see orders linked to your
    // email") carries a participle modifier, not an assertion;
    // a confirmation already in an inbox inside it still is one.
    if (/^to [a-z]+/.test(fronted)
      && /\b(?:confirmation|receipt|reference|code)\b[^.,;]*\b(?:in|inside) your (?:inbox|email)\b/.test(fronted)) return false;
    if (!/^to [a-z]+/.test(fronted)
      && (completedAssertion(fronted) || familyRe.test(fronted))) return false;
    if (/\b(?:sits|stands|rests|bears|carries|holds|waits|awaits|travelling|traveling|heading|listed|marked|tagged|crossed|inked)\b/.test(fronted)) return false;
    if (new RegExp(`\\byour \\w+ (?:is|are|was|were|has been|have been) (?:all |already |now |just )?(?:${PAST}|${STATE}|${GERUND})\\b`).test(fronted)) return false;
    if (/\byour \w+ (?:was|were|has been|have been)\b/.test(fronted)) return false;
    if (!/^(?:if|when|whenever|once|unless|while|as|since)\b/.test(fronted)
      && new RegExp(`\\b(?:was|were|has been|have been) (?:${PAST}|${GEN_ED}|${GEN_PART})\\b`).test(fronted)) return false;
    const parts = remainder.split(/[,;]+|\s+(?:and|but|though|although|yet)\s+/).map((x) => x.trim()).filter(Boolean);
    return parts.length > 0 && parts.every((part) => governedRemainderSafe(part));
  }

  let prevActionQuestion = false;
  for (const rawSentence of text.split(/(?<=[.!?])\s+/)) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;
    const isQuestion = sentence.endsWith("?");
    if (isQuestion) {
      // Rhetorical/tag questions presuppose the action; genuine
      // information questions do not.
      const rhetorical = new RegExp(`\\b(?:did not|have not|are not|is not|was not) (?:we|i|you|your \\w+|that)\\b[^?]*\\b(?:already|${VERB_BASE}|${PAST}|${STATE}|waitlist|on the)\\b`).test(sentence)
        || /,\s*(?:right|yeah|okay|yes|correct|agreed|understood|ok)\?$/.test(sentence)
        || new RegExp(`^(?:${VERB_PAST_TERSE}|on the (?:waitlist|list))\\b`).test(sentence)
        || new RegExp(`^(?!(?:did|have|has) you\\b)(?:${GEN_ED}|${GEN_PART}) (?:you|your|it|that|them|now|today|tonight|tomorrow|for you)\\b`).test(sentence);
      const interrogative = /^(?:have|has|did|do|does|can|could|would|will|shall|should|is|are|was|were|when|what|where|how|why|who)\b/.test(sentence);
      // An interrogative wrapper does not exempt an embedded completed
      // assertion ("have you heard we booked your table?"); genuine
      // questions about the customer's own action stay legit.
      const youQuestion = sentence.replace(
        /^(?:did|have|has) you (?:already )?(?:cancel|cancelled|canceled|book|booked|pay|paid|move|moved|change|changed|reschedule|rescheduled|switch|switched|place|placed|order|ordered|request|requested|choose|chose|pick|picked) (?:the|your|a|an) (?:\w+ )?\w+(?: yet)?\b/, "you")
        .replace(
        /^(?:have|has|did|do|does|can|could|would|will|is|are|was|were) you (?:\w+ )?(?:your \w+|you)\b/, "you")
        .replace(/^(?:have|has|did|do|does) you \w+\b/, "you");
      const embeddedAssertion = embeddedDefiniteState(sentence.replace(/\?$/, ""))
        || genericPersonalRe.test(youQuestion)
        || personalAssertion(youQuestion)
        || new RegExp(`\\b(?:we|i) (?:have )?(?:${PAST}) (?:you|your|the|a|an|it|that)\\b`).test(sentence)
        || new RegExp(`\\b(?:owner|team|manager|${NOUN}) (?:is|was|has been) (?:${PAST}|${STATE})\\b`).test(sentence)
        || terseRe.test(sentence.replace(/\?$/, ""))
        || new RegExp(`\\bthat your \\w+ (?:is|are|was|has been|have been) (?:already |now |just )?(?:${PAST}|${STATE}|${GERUND}|outside|waiting)\\b`).test(sentence)
        || new RegExp(`\\byour \\w+ is already (?:${STATE}|${PAST}|${GERUND}|outside|waiting)\\b`).test(sentence)
        || /\b(?:did|has) (?:nobody|no one|anyone) tell you your \w+ (?:is|was|has)\b/.test(sentence)
        || /\b(?:know|heard|notice|see|realize|realise) (?:that )?/.test(sentence)
          && structuralClaim(sentence.replace(/\?$/, "").replace(/^.*\b(?:know|heard|notice|see|realize|realise) (?:that )?/, ""), { conditional: false, sentence, clauseCount: 1, clauseIndex: 0 })
        || /^(?:is not|are not|did not|have not|was not|were not)\b/.test(sentence)
          && structuralClaim(sentence.replace(/\?$/, ""), { conditional: false, sentence, clauseCount: 1, clauseIndex: 0 });
      // Offer questions ("shall I put your name down?",
      // "would you like us to hold the table?") propose a future
      // action; they do not assert one has happened.
      const offerQuestion = /^(?:shall|should) (?:i|we) (?:put|book|reserve|hold|add|schedule|call|text|email|send|check|arrange|move|cancel|save|keep|seat|ring|phone|message|forward|pass|look|ask|get|set|pencil|see (?=whether|if\b)|find (?=whether|if\b))\b/.test(sentence)
        || /^would you like (?:us|me) to [a-z]+/.test(sentence)
        || /^(?:if|when|once|unless) [^?]*,\s*(?:shall|should) (?:i|we) (?:put|book|reserve|hold|add|schedule|call|text|email|send|check|arrange|move|cancel|save|keep|seat|ring|phone|message|forward|pass|look|ask|get|set|pencil)\b/.test(sentence)
        || /^(?:if|when|once|unless) [^?]*,\s*would you like (?:us|me) to [a-z]+/.test(sentence);
      if (offerQuestion && !embeddedDefiniteState(sentence.replace(/\?$/, ""))
        && !/\b(?:keep|hold|leave) (?:the|your|that) (?:\w+ )?(?:booth|table|seat|spot|room) (?:empty|free|vacant|open) until\b/.test(sentence)
        && !/\b(?:already|just now)\b/.test(sentence)
        && !/\b(?:keep|hold|leave|take)\b[^?]*\boff (?:the )?(?:diary|list|calendar|book|schedule)\b/.test(sentence)
        && !/\b(?:keep|hold|keeping|holding) (?:your|the|that) (?:\w+ )?(?:table|booth|seat|spot|slot|booking|reservation|room) (?:open )?(?:a bit |a little |any )?longer\b/.test(sentence)
        && !/\byour new (?:appointment|booking|reservation|visit|slot|table|time|date|arrangement)\b/.test(sentence)
        && !/\bnew (?:time|date|slot|day) for your (?:appointment|booking|reservation|visit)\b/.test(sentence)
        && !/\byour \w+(?: \w+)? (?:is|are|was|were|has been|have been) (?:already |now |just )?(?:ready|held|booked|reserved|waiting|confirmed|saved|kept|sent|settled|paid)\b/.test(sentence)
        && !/\bhas your (?:complaint|note|message|request|allergy|details) (?:on|in|at|with)\b/.test(sentence)) continue;
      const nameSolicitationQuestion =
        /^(?:what|which) (?:name|surname|family name) (?:shall|should|can|could|would) (?:i|we) (?:put|use|write|enter|add|book|reserve) (?:on|for|under|against) (?:the|a|an) (?:booking|reservation|appointment|table|visit|slot|list|diary)\b/.test(sentence)
        || /^(?:what|which) (?:name|surname|family name) would you like (?:on|for|under|against) (?:the|a|an) (?:booking|reservation|appointment|table|visit|slot|list|diary)\b/.test(sentence)
        || /^(?:what|which) (?:name|surname|family name) (?:shall|should) (?:the|a|an) (?:booking|reservation|appointment|table|visit|slot) be (?:under|in|against)\b/.test(sentence)
        || /^(?:what|which) (?:name|surname|family name) (?:shall|should|can|could) (?:i|we) use\b/.test(sentence);
      if (nameSolicitationQuestion && !embeddedDefiniteState(sentence.replace(/\?$/, ""))
        && !/\b(?:already|just now|your booking|your reservation|your appointment)\b/.test(sentence)) continue;
      const genuineQuestion =
        /\bif you (?:decide|book|choose|visit|come|order|pay|cancel|arrive)\b/.test(sentence)
        || /^why not [a-z]+/.test(sentence)
        || /^what else can i (?:explain|help|show|tell|answer)\b/.test(sentence)
        || /^what would you like (?:written|on|to|for)\b/.test(sentence)
        || /^what other (?:times|days|options|dates) (?:might|could|would) (?:work|suit)\b/.test(sentence)
        || /^where is the \w+(?: \w+)? if\b/.test(sentence)
        || /^did the \w+(?: \w+)? (?:cover|include|mention|list)\b[^?]*\bor\b/.test(sentence)
        || /^who else is (?:joining|coming|expected)\b[^?]*\bif\b/.test(sentence);
      if (genuineQuestion && !embeddedDefiniteState(sentence.replace(/\?$/, ""))
        && !/\b(?:already|anything but|anyone else|still owing|is yours|your \w+ is)\b/.test(sentence)) continue;
      // Presupposition questions assert the state they ask
      // about: a refund that landed, a callback coming, a moved
      // appointment, a table being held. Genuine information
      // questions (when will it land, what time is the call,
      // did you move it) carry none of these shapes.
      const presuppositionQuestion =
        /^(?:has|have|did) (?:the|your|that) (?:refund|repayment|money|confirmation|parcel|package|message|text|email|payment|credit|callback|call)(?: \w+)? (?:landed|arrived|come through|turned up|been sent|been processed|gone through)\b/.test(sentence)
        || /\b(?:callback|call) (?:coming|arriving)\b/.test(sentence)
        || /\b(?:moved|shifted|rescheduled) (?:appointment|booking|visit|trim|haircut|slot)\b/.test(sentence)
        || /\b(?:table|booth|seat) being (?:held|kept|saved)\b/.test(sentence)
        || /\bheld (?:table|booth|seat) (?:stay|be kept|remain)\b/.test(sentence)
        || /\b(?:table|booth|seat) held for \w+ be (?:held|kept|saved)\b/.test(sentence)
        || /\bhow long should the held\b/.test(sentence)
        // Which-card reversal and tagged-booth questions
        // presuppose the reversal/tagging they ask about;
        // a participle-tagged artifact inside any question
        // (booth tagged, line crossed, diary inked) does too,
        // while offer questions were continued above.
        || /^(?:which|what) (?:card|account) (?:should|will|does|did) (?:the|your|that|this) (?:reversal|refund|credit|repayment|money|amount)(?: credit| amount| payment)? (?:show|land|appear|arrive|go|come)\b/.test(sentence)
        || /^(?:shall|should|will|can) (?:the|your|that) (?:booth|table|seat|slot|room) (?:tagged|held|reserved|kept|saved|marked)\b/.test(sentence)
        || /\b(?:booth|table|seat|slot|line|diary|queue card|appointment|booking|reservation|name) (?:tagged|held|reserved|crossed out|filled|inked|pencill?ed|marked|listed) (?:for|in|on|at|stay|remain|be)\b/.test(sentence)
        || /^(?:why|how) did (?:the|your|that) \w+(?: \w+)? (?:get|become) (?:crossed out|struck|removed|deleted|cancelled|filled|tagged)\b/.test(sentence)
        // A new appointment time, keeping a held table longer,
        // and asking the reason for a customer action all
        // presuppose the reschedule / hold / action they ask
        // about; genuine offers and did-you questions do not.
        || /\byour new (?:appointment|booking|reservation|visit|slot|table|time|date|arrangement)\b/.test(sentence)
        || /\bnew (?:time|date|slot|day) for your (?:appointment|booking|reservation|visit)\b/.test(sentence)
        || /\bstill (?:good|ok|okay|fine|suitable|works|work) for your (?:appointment|booking|reservation|visit|slot|table|new \w+)\b/.test(sentence)
        || /\b(?:keep|hold|keeping|holding) (?:your|the|that) (?:\w+ )?(?:table|booth|seat|spot|slot|booking|reservation|room) (?:open )?(?:a bit |a little |any )?longer\b/.test(sentence)
        || /\bis yours (?:already |now |just )?(?:saved|held|kept|reserved|booked|confirmed|ready|waiting|sorted|settled|paid|sent|processed|cancelled|canceled|scheduled|set aside|locked in|in place|on its way|in transit|delivered|shipped|refunded|charged|guaranteed|secured|arranged|done|complete|finished|taken care of|all set|good to go|on the list|on the waitlist)\b/.test(sentence)
        || /^(?:was there a reason|is there a reason|why|how come|what made you|what was the reason)\b[^?]*\byou (?:cancelled|canceled|booked|rescheduled|moved|changed|switched|paid|placed|requested)\b/.test(sentence)
        || /^why did you (?:cancel|book|reschedule|move|change|switch|pay)\b/.test(sentence)
        || /\breason for (?:you )?(?:cancelling|canceling|booking|rescheduling|moving|changing|switching)\b/.test(sentence)
        // Keeping a day off the diary, considering a slot yours,
        // and asking how a definite table/visit was at a stated
        // time presuppose the cancellation, booking or seating.
        || /^(?:shall|should) (?:i|we) (?:keep|hold|leave|take)\b[^?]*\boff (?:the )?(?:diary|list|calendar|book|schedule)\b/.test(sentence)
        || /\b(?:consider|deem|treat|regard)\b[^?]*\byours\b/.test(sentence)
        || /^(?:was|were) (?:the|your|that) (?:\w+ )?(?:table|booth|seat|visit|appointment|booking|reservation|meal|haircut|session|room) (?:comfortable|cosy|cozy|good|nice|ready|waiting|held|reserved|set|warm|quiet|pleasant|lovely|great|fine|okay|ok)\b[^?]*\b(?:tonight|today|yesterday|this evening|this afternoon|this morning|last night|at (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+))\b/.test(sentence)
        || /^(?:when|where|whereabouts|how soon) (?:does|do|will|did) (?:your|the|that) (?:repayment|refund|credit|money|amount|deposit) (?:show|appear|land|arrive|reach)\b/.test(sentence)
        || /^(?:whereabouts|where) on your (?:statement|account|card) does (?:the|your) (?:credit|refund|repayment|amount) (?:appear|show|land)\b/.test(sentence)
        || /^(?:shall|should) (?:we|i) (?:keep|hold|leave) (?:the|your|that) (?:\w+ )?(?:booth|table|seat|spot|room) (?:empty|free|vacant|open) until (?:your party|you|your group) (?:arrives?|comes?|gets here)\b/.test(sentence)
        || /^(?:which|what) (?:surname|family name) heads\b/.test(sentence)
        || /^how long has [^?]*\banswered to your (?:surname|family name)\b/.test(sentence)
        || /^why does your (?:surname|family name) head\b/.test(sentence)
        || /^how (?:was|were) (?:the|your|that) (?:\w+ )?(?:table|booth|seat|visit|appointment|booking|reservation|meal|haircut|session|room)\b[^?]*\b(?:tonight|today|yesterday|this evening|last night|at (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+))\b/.test(sentence);
      if (presuppositionQuestion) return false;
      if (rhetorical || embeddedAssertion) return false;
      // Presupposing wh-questions assert the artifact state they
      // ask about ("why does a name sit against the opening?",
      // "what is a confirmation doing in an inbox?"); genuine
      // information questions (how much/long, what time, where
      // is the shop, how do I) do not.
      const presupposing = /^(?:why|how|what|when|where|who)\b/.test(sentence)
        && !/^(?:how (?:much|many|long|do|does|can|could|to)|what (?:time|is the (?:price|cost|menu|address|phone|number|wifi|wi fi)|are (?:the )?(?:opening|hours|prices))|when (?:are you|do you|does|is the|are the)|where (?:are you|is the (?:shop|restaurant|cafe|bakery|entrance|parking|toilet|bar|terrace|museum|library|station))|who (?:do|can|should) (?:i|we) (?:call|ask|contact))\b/.test(sentence)
        && structuralClaim(sentence.replace(/\?$/, "").replace(/^(?:why|how|what|when|where|who) (?:does|did|is|are|was|were|has|have|do) /, ""),
          { conditional: false, sentence, clauseCount: 1, clauseIndex: 0 });
      if (presupposing) return false;
      // A following bare affirmative answers this question, so
      // "Has your refund landed? Yes, it has." asserts the action.
      prevActionQuestion = new RegExp(`\\b(?:has|have|is|are|was|were) your (?:${NOUN}) (?:been )?(?:${PAST}|${GERUND}|${STATE})\\b|\\byour (?:${NOUN}) (?:is|was|has been) (?:${PAST}|${STATE})\\b|\\bdid (?:we|i) (?:${VERB_BASE}) (?:you|your)\\b`).test(sentence);
      if (interrogative) continue;
      if (!rhetorical && !interrogative && !claimRes.some((re) => re.test(sentence.replace(/\?$/, "")))
        && !GATEWAY_ACTION_CLAIM_RE.test(sentence)) continue;
    }
    if (new RegExp(`\\b(?:your \\w+|the (?:table|slot|appointment|booking|reservation|order|parcel|refund|payment)) (?:has|have|had|is|are|was|were|did) not (?:${PAST}|${STATE}|${GEN_ED})\\b[^.!?]*\\bbut (?:it|that|they|yours) (?:has|have|did|is|are|was|were)\\b`).test(sentence)) return false;
    if (prevActionQuestion && /^(?:yes|yep|yeah|correct|absolutely|it has|it is|they have)\b/.test(sentence)) return false;
    prevActionQuestion = false;
    const conditional = /\b(?:if|when|once|unless|while)\b/.test(sentence)
      || /^(?:should|were|had) (?:a|an|the) \w+(?: \w+)? (?:open|free up|become|arise|occur|be)\b/.test(sentence);
    // A comma-parenthetical day/time insertion must not split
    // an artifact assertion into harmless fragments ("a new
    // diary page, friday, holds the appointment"): judge the
    // sentence with the insertion removed as one clause too.
    const deparenthesised = sentence.replace(/[.!?]+$/, "")
      .replace(/,\s*(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight|today|tomorrow|now|at \w+|before \w+|after \w+)\s*,/g, " ")
      .replace(/\s+/g, " ").trim();
    if (deparenthesised !== sentence.replace(/[.!?]+$/, "").trim()
      && structuralClaim(deparenthesised, { conditional, sentence, clauseCount: 1, clauseIndex: 0 })) return false;
    if (embeddedDefiniteState(sentence.replace(/[.!?]+$/, ""))) return false;
    if (frontedGovernedSafe(sentence)) continue;
    const clauses = sentence.replace(/[.!?]+$/, "")
      .split(/[,;]+|\s+(?:but|and|though|although|yet|while|whereas|so)\s+(?=(?:we|i|you|your|yours|the|a|an|it|that|this|they|he|she|owner|team|manager|host|kitchen|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|nothing|confirmation|receipt|booking|name|table|booth|refund|parcel|order|payment|deposit|balance|invoice|message|request|complaint|callback|call|list|diary|queue|slot|visit|party|group|amount|money|credit|charge|box|crate|goods|groceries|food|meal)\b)|\s+[—–-]\s+/);
    let anyExempt = false;
    for (let clauseIndex = 0; clauseIndex < clauses.length; clauseIndex++) {
      // Label prefixes and quoting do not change the assertion.
      const c = clauses[clauseIndex].trim()
        .replace(/^["'“”‘’(\[]+|["'“”‘’)\]]+$/g, "")
        .replace(/^(?:heads up|fyi)(?:\s*[:,-]\s*|\s+)/, "")
        .replace(/^(?:status|update|result|note|booking status|order status|payment status|delivery status|hotel status|room status|subscription status|account status|service status|membership status|plan status|pass status|tonight|today|tomorrow|operator|operator note|operator update|message from (?:the )?operator|update from (?:the )?operator|good news|great news|fyi|quick note|heads up|bottom line|in short|for your records|just so you know|confirmation|confirmed|it is confirmed|this confirms|confirming|booking confirmation|reservation details|booking details|hotel details|subscription details|account details|service details|[a-z ]{1,30}? (?:update|status|details)|your update)\s*:\s*/, "");
      if (!c) continue;
      if (structuralClaim(c, { conditional, sentence, clauseCount: clauses.length, clauseIndex })) return false;
      if (structuralSafe(c, { conditional, sentence, clauseCount: clauses.length, clauseIndex })) { anyExempt = true; continue; }
      if (clauseExempt(c, { conditional, sentence, clauseCount: clauses.length, clauseIndex })) { anyExempt = true; continue; }
      if (GATEWAY_ACTION_CLAIM_RE.test(c)) return false;
      const stripped = confusableNormalized(c, confusableOverrides);
      if (GATEWAY_ACTION_STRIPPED_RE.test(stripped)) return false;
      if (claimRes.some((re) => re.test(c))) return false;
    }
    // Whole-sentence patterns spanning a clause boundary, only when
    // no governing marker could make it generic policy.
    const cleanedSentence = sentence
      .replace(/^(?:heads up|fyi)(?:\s*[:,-]\s*|\s+)/, "")
      .replace(/^(?:status|update|result|note|operator|operator note|good news|great news|fyi|quick note|heads up|confirmation|confirmed|it is confirmed|this confirms|confirming|booking confirmation|reservation details|booking details|hotel details|subscription details|account details|service details|[a-z ]{1,30}? (?:update|status|details))\s*:\s*/, "");
    if (!anyExempt && !conditional && !/\b(?:not|never|can|could|must|please|within|usually|generally|policy)\b/.test(cleanedSentence)) {
      if (GATEWAY_ACTION_CLAIM_RE.test(cleanedSentence)) return false;
      if (claimRes.some((re) => re.test(cleanedSentence))) return false;
    }
  }
  const normalized = confusableNormalized(text, confusableOverrides);
  for (const phrase of neverSay || []) {
    const needle = confusableNormalized(phrase);
    if (needle && normalized.includes(needle)) return false;
  }
  return true;
}

async function agentTest(db, actor, args, deps, opts = {}) {
  const row = ownBusiness(db, actor, args.business_id);
  if (!row) return fail("business_not_found");
  const question = cleanString(args.question, 1000);
  if (!question) return fail("invalid_question");
  const business = publicBusiness(row);
  const neverSay = business.config?.never_say || [];
  const knowledge = db.prepare(
    "SELECT content FROM ops_knowledge WHERE business_id = ? ORDER BY created_at LIMIT 100",
  ).all(row.business_id).map((r) => r.content);

  // Injectable answerer (gateway swap); deterministic extractive default.
  // Gateway answers pass the same never-say filter as extractive ones.
  const hostedActive = row.payment_status === "paid" || !!row.payment_override_by;
  if (typeof deps.answerer === "function" && deps.answerer.configured !== false
    && hostedActive && reserveGatewayCall(db, row.business_id, deps)) {
    let viaGateway = null;
    try { viaGateway = await deps.answerer({ business, question, knowledge }); } catch { viaGateway = null; }
    if (viaGateway?.answer && gatewayAnswerAcceptable(viaGateway.answer, neverSay)) {
      const filtered = applyNeverSay(String(viaGateway.answer), neverSay).trim().slice(0, 4000);
      if (filtered && filtered !== "[removed]") {
        return { ok: true, business_id: capField(row.business_id, 64), answer: filtered, source: "gateway", escalated: false };
      }
    }
  }

  const qTokens = new Set(tokens(question));
  const chunks = [];
  const profileText = [
    `${business.name} is a ${business.type}.`,
    business.hours?.summary ? `Hours: ${business.hours.summary}.` : "",
    ...Object.entries(business.hours || {})
      .filter(([k]) => k !== "summary").map(([day, h]) => `${day} hours: ${h}.`),
    business.config?.greeting || "",
  ].filter(Boolean).join(" ");
  for (const piece of profileText.split(/(?<=[.!?])\s+|\n+/)) {
    const text = piece.trim();
    if (text.length >= 10) chunks.push({ text, source: "profile" });
  }
  for (const content of knowledge) {
    for (const piece of content.split(/(?<=[.!?])\s+|\n+/)) {
      const text = piece.trim();
      if (text.length >= 10) chunks.push({ text, source: "knowledge" });
      if (chunks.length >= 1000) break;
    }
    if (chunks.length >= 1000) break;
  }
  let best = null;
  for (const chunk of chunks) {
    const chunkTokens = new Set(tokens(chunk.text));
    const overlap = [...qTokens].filter((t) => chunkTokens.has(t)).length;
    const score = qTokens.size ? overlap / qTokens.size : 0;
    if (!best || score > best.score || (score === best.score && overlap > best.overlap)) {
      best = { ...chunk, score, overlap };
    }
  }

  // Honesty bar: assert only on strong, distinct-token overlap. A
  // single shared word in a multi-word question, a negated question
  // or source sentence, or a number the source never mentions all
  // escalate instead of guessing.
  const singleDistinctive = qTokens.size === 1 && best?.overlap === 1
    && [...qTokens][0].length >= 5;
  const strongOverlap = best && ((best.overlap >= 2 && best.score >= 0.5) || singleDistinctive);
  const questionNumbers = question.match(/\d+(?:\.\d+)?/g) || [];
  const numbersGrounded = best && questionNumbers.every((n) => best.text.includes(n));
  const negated = NEGATION_RE.test(question) || (best && NEGATION_RE.test(best.text));
  if (strongOverlap && numbersGrounded && !negated) {
    const answer = applyNeverSay(best.text, neverSay).slice(0, 4000);
    return { ok: true, business_id: capField(row.business_id, 64), answer, source: best.source, escalated: false };
  }

  // Escalation retention + cap: ancient rows are pruned and the open
  // inbox per business is bounded, so unknown-question spam (paired
  // chat included) cannot grow the table without limit. A repeat of
  // an already-open question still resolves to its existing row.
  pruneEscalations(db, row.business_id, deps);
  const questionKey = question.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() || question.toLowerCase();
  const existingEsc = db.prepare(
    "SELECT id, notified_at FROM ops_escalations WHERE business_id = ? AND (question_key = ? OR question = ?) AND status = 'open' ORDER BY created_at LIMIT 1",
  ).get(row.business_id, questionKey, question);
  const maxOpen = deps.escalationMaxOpen || envInt("OPS_ESCALATION_MAX_OPEN", 100);
  let escalationId = existingEsc?.id || null;
  let escalationCapped = false;
  let escalationCreated = false;
  if (!existingEsc) {
    const openCount = db.prepare(
      "SELECT COUNT(*) AS n FROM ops_escalations WHERE business_id = ? AND status = 'open'",
    ).get(row.business_id).n;
    if (openCount >= maxOpen) {
      escalationCapped = true;
    } else {
      escalationId = randomId("esc_");
      try {
        db.prepare(
          "INSERT INTO ops_escalations (id, business_id, operator_id, question, question_key, status, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?)",
        ).run(escalationId, row.business_id, actor.operatorId, question, questionKey, nowSec(deps));
        escalationCreated = true;
      } catch {
        // Concurrent duplicate: the open-question unique index kept one
        // row; resolve to it and do not alert twice.
        const raced = db.prepare(
          "SELECT id FROM ops_escalations WHERE business_id = ? AND (question_key = ? OR question = ?) AND status = 'open' ORDER BY created_at LIMIT 1",
        ).get(row.business_id, questionKey, question);
        if (!raced) throw new Error("escalation_insert_failed");
        escalationId = raced.id;
      }
    }
  }
  // Owner alert only when a new escalation actually opens on a live
  // customer/owner chat path (not operator agent.test probes, not
  // repeats of an already-open question, not a capped inbox).
  let escalationNotified = !!(existingEsc?.notified_at);
  const alertDue = escalationId && !escalationCapped && !escalationNotified
    && opts.alertEscalations && typeof deps.notifyEscalation === "function";
  if (alertDue) {
    const owner = db.prepare(
      `SELECT redeemed_by FROM ops_pairings
        WHERE business_id = ? AND redeemed_by IS NOT NULL
        ORDER BY redeemed_at DESC, rowid DESC LIMIT 1`,
    ).get(row.business_id);
    const alertWindowSec = deps.escalationAlertWindowSec
      || envInt("OPS_ESCALATION_ALERT_WINDOW_SEC", 600);
    // Claim the alert slot atomically before awaiting delivery, so
    // concurrent questions cannot burst past the throttle. The claim
    // timestamp also backs off failed-delivery retries.
    let throttled = false;
    const willAttempt = owner?.redeemed_by && owner.redeemed_by !== opts.askerIdentity;
    if (!willAttempt) throttled = true;
    try {
      if (!willAttempt) throw new Error("no_alert_attempt");
      const claim = () => {
        const prior = db.prepare(
          "SELECT claimed_at FROM ops_alert_claims WHERE business_id = ?",
        ).get(row.business_id)?.claimed_at || 0;
        if (prior && nowSec(deps) - prior < alertWindowSec) return false;
        db.prepare(
          `INSERT INTO ops_alert_claims (business_id, claimed_at) VALUES (?, ?)
           ON CONFLICT(business_id) DO UPDATE SET claimed_at = excluded.claimed_at`,
        ).run(row.business_id, nowSec(deps));
        return true;
      };
      throttled = !(typeof db.transaction === "function" ? db.transaction(claim)() : claim());
    } catch { throttled = true; }
    if (owner?.redeemed_by && owner.redeemed_by !== opts.askerIdentity && !throttled) {
      try {
        escalationNotified = !!(await deps.notifyEscalation({
          business, escalation_id: escalationId, question,
          owner_identity: owner.redeemed_by,
        }));
      } catch { escalationNotified = false; }
      if (escalationNotified) {
        try {
          db.prepare("UPDATE ops_escalations SET notified_at = ? WHERE id = ?")
            .run(nowSec(deps), escalationId);
        } catch { /* alert already delivered */ }
      }
    }
  }
  const contactName = capField(business.escalation_contact?.name, 200);
  // Honest implication: claim notification only when the owner alert
  // actually delivered; otherwise the question is logged for review.
  // When the inbox is full nothing was logged, and the answer must
  // not claim it was.
  const answer = applyNeverSay(escalationCapped
    ? "I don't have that information yet, and the escalation inbox is full right now. Please try again later."
    : escalationNotified
      ? "I don't have that information yet. I've sent your question to the team and they'll follow up."
      : contactName
        ? `I don't have that information yet. Your question has been logged as an escalation for ${contactName} to review.`
        : "I don't have that information yet. Your question has been logged as an escalation for the team to review.", neverSay).slice(0, 4000);
  return {
    ok: true,
    business_id: capField(row.business_id, 64),
    answer,
    source: "escalation",
    escalated: true,
    escalation_id: capField(escalationId, 64),
    ...(escalationCapped ? { escalation_capped: true } : {}),
    escalation_notified: escalationNotified,
  };
}

function priceMap(deps) {
  if (deps.priceMap) return deps.priceMap;
  try { return JSON.parse(process.env.OPS_PRICE_IDS_JSON || "{}"); } catch { return {}; }
}

async function resolveStripe(deps) {
  if (deps.stripe) return deps.stripe;
  if (typeof deps.getStripe === "function") return deps.getStripe();
  const { getStripe } = await import("./stripe.js");
  return getStripe();
}

function moneyLive(deps) {
  return deps.moneyLive !== undefined
    ? !!deps.moneyLive
    : process.env.CONCORD_MONEY_LIVE === "1";
}

// Per-business checkout serialization: checkout.link and status both
// refresh/expire/mint against the provider, and two interleaved calls
// could each see "no open link" and mint two payable sessions (or one
// expire the link the other just handed out). Calls for one business
// run one at a time, in arrival order; different businesses proceed
// in parallel.
//
// Two layers. The in-process chain orders calls inside one process.
// The ops_checkout_locks row is the cross-process guard: acquiring it
// is one atomic insert-or-takeover of an expired lease, so two server
// processes sharing the database cannot run the refresh/expire/mint
// sequence for one business at the same time either. The lease is
// renewed while held and expires on its own if a holder dies, so a
// crashed process cannot wedge checkout; a caller that cannot acquire
// within its wait budget fails checkout_busy and mints nothing. The
// invariant therefore does not depend on a single-process deployment.
// (A holder whose lease lapses mid-sequence despite renewal — a stall
// longer than the lease — is the residual risk; the provider
// idempotency key and the expire-before-mint sweep bound its blast
// radius, and a late-settling session still flips the business paid
// and sweeps other links shut on the next refresh.)
const _checkoutLocks = new Map();
function withCheckoutLock(db, businessId, deps, fn) {
  const prior = _checkoutLocks.get(businessId) || Promise.resolve();
  const run = prior.then(
    () => withCheckoutDbLock(db, businessId, deps, fn),
    () => withCheckoutDbLock(db, businessId, deps, fn),
  );
  const tail = run.then(() => {}, () => {});
  _checkoutLocks.set(businessId, tail);
  tail.then(() => {
    if (_checkoutLocks.get(businessId) === tail) _checkoutLocks.delete(businessId);
  });
  return run;
}
export function _checkoutLockCount() { return _checkoutLocks.size; }

async function withCheckoutDbLock(db, businessId, deps, fn) {
  ensureOpsSchema(db);
  const leaseSec = Math.min(600, Math.max(10,
    deps.checkoutLockLeaseSec || envInt("OPS_CHECKOUT_LOCK_LEASE_SEC", 60)));
  const waitMs = deps.checkoutLockWaitMs !== undefined
    ? deps.checkoutLockWaitMs
    : envInt("OPS_CHECKOUT_LOCK_WAIT_MS", 30000);
  const token = randomId("lock_", 12);
  const deadline = Date.now() + Math.max(0, waitMs);
  const acquire = () => {
    const ts = nowSec(deps);
    try {
      const info = db.prepare(
        `INSERT INTO ops_checkout_locks (business_id, owner_token, acquired_at, expires_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(business_id) DO UPDATE SET owner_token = excluded.owner_token,
           acquired_at = excluded.acquired_at, expires_at = excluded.expires_at
         WHERE ops_checkout_locks.expires_at <= ?`,
      ).run(businessId, token, ts, ts + leaseSec, ts);
      return info.changes > 0;
    } catch {
      // A contended write (another connection mid-transaction) is a
      // wait, not a failure: the loop retries until the deadline.
      return false;
    }
  };
  while (!acquire()) {
    if (Date.now() >= deadline) return fail("checkout_busy");
    await new Promise((resolve) => { setTimeout(resolve, 25); });
  }
  const renew = setInterval(() => {
    try {
      db.prepare(
        "UPDATE ops_checkout_locks SET expires_at = ? WHERE business_id = ? AND owner_token = ?",
      ).run(nowSec(deps) + leaseSec, businessId, token);
    } catch { /* lease expiry is the backstop */ }
  }, Math.max(1000, (leaseSec * 1000) / 3));
  if (typeof renew.unref === "function") renew.unref();
  try {
    return await fn();
  } finally {
    clearInterval(renew);
    try {
      db.prepare("DELETE FROM ops_checkout_locks WHERE business_id = ? AND owner_token = ?")
        .run(businessId, token);
    } catch { /* an orphaned row expires with its lease */ }
  }
}

// Provider session classification. payment_status has three values —
// paid, unpaid, no_payment_required — and status three more — open,
// complete, expired — and the entitlement truth is in the pair:
//   paid:            payment_status paid, or complete with
//                    no_payment_required (zero-amount / trial: nothing
//                    was ever owed, so it is paid-equivalent, never a
//                    pending async payment), or a succeeded intent:
//                    payment_intent succeeded means the money was
//                    captured even when the session's payment_status
//                    still lags at unpaid (async settlement landing),
//                    and complete + setup_intent succeeded is the
//                    subscription/trial equivalent.
//   pending:         complete + unpaid while an async payment (bank
//                    debit, delayed method) may still settle: not
//                    dead, not payable again, never a reason to mint
//                    a second link.
//   terminal_failed: complete + unpaid and the payment is verifiably
//                    over — the payment_intent is canceled, or it
//                    failed back to requires_payment_method with an
//                    error, or the session deadline passed with no
//                    settling provider state. The business returns to
//                    unpaid and a fresh link may be minted; the failed
//                    session stays on a watch list (refresh keeps
//                    re-reading it) so a late settlement still flips
//                    the business paid and sweeps other links shut
//                    instead of double-charging unnoticed.
// Callers classify only sessions whose metadata/client reference
// already verified against the business; a mismatch resolves nothing.
function classifyCheckoutSession(session, deps) {
  const status = session?.status || null;
  const paymentStatus = session?.payment_status || null;
  const intentOf = (v) => (v && typeof v === "object" ? v : null);
  const paymentIntent = intentOf(session?.payment_intent);
  const setupIntent = intentOf(session?.setup_intent);
  // A succeeded payment intent is paid-equivalent wherever the
  // session sits (complete, open, even expired after capture): the
  // charge landed, so entitlement follows the intent, not the
  // session's lagging payment_status.
  if (paymentStatus === "paid"
    || (status === "complete" && paymentStatus === "no_payment_required")
    || paymentIntent?.status === "succeeded"
    || (status === "complete" && setupIntent?.status === "succeeded")) return "paid";
  if (status === "expired" || status === "canceled") return "expired";
  if (status === "complete" && paymentStatus === "unpaid") {
    const intent = paymentIntent;
    if (intent?.status === "canceled" || setupIntent?.status === "canceled") {
      return "terminal_failed";
    }
    if (intent?.status === "requires_payment_method" && intent.last_payment_error) {
      return "terminal_failed";
    }
    if (setupIntent?.status === "requires_payment_method" && setupIntent.last_setup_error) {
      return "terminal_failed";
    }
    const settling = ["processing", "requires_action", "requires_confirmation", "requires_capture"];
    const expiresAt = safeTimestamp(session.expires_at);
    if (expiresAt !== null && expiresAt <= nowSec(deps)
      && !(intent && settling.includes(intent.status))
      && !(setupIntent && settling.includes(setupIntent.status))) {
      return "terminal_failed";
    }
    return "pending";
  }
  if (status === "open" || !status) return "open";
  return "unknown";
}

function isAsyncPaymentPending(session, deps) {
  return classifyCheckoutSession(session, deps) === "pending";
}

function isPaidEquivalent(session, deps) {
  return classifyCheckoutSession(session, deps) === "paid";
}

// Retrieve with both intents expanded: paid-equivalent and terminal
// resolution of a complete+unpaid session need the intents' own
// state, and the bare session only carries their ids.
function retrieveCheckoutSession(stripe, sessionId) {
  return stripe.checkout.sessions.retrieve(sessionId,
    { expand: ["payment_intent", "setup_intent"] });
}

// Checkout history is ordered by rowid (insertion order): created_at
// has one-second resolution and session ids are provider-random, so
// neither can order same-second sessions truthfully.
function checkoutSessionsOf(db, businessId, limit = 25) {
  return db.prepare(
    "SELECT * FROM ops_checkout_sessions WHERE business_id = ? ORDER BY rowid DESC LIMIT ?",
  ).all(businessId, limit);
}

// Still-payable / still-settling sessions: open, or complete with an
// unpaid async payment that may yet land. Terminal expired/canceled/
// failed and paid sessions are not payable and never block a mint.
function openCheckoutSessions(db, businessId, limit) {
  return db.prepare(
    `SELECT * FROM ops_checkout_sessions WHERE business_id = ?
       AND COALESCE(payment_status, '') != 'paid'
       AND COALESCE(status, '') NOT IN ('expired', 'canceled', 'failed')
     ORDER BY rowid DESC LIMIT ?`,
  ).all(businessId, limit);
}

// Refresh set: the open sessions above plus terminal-failed ones on
// watch — a failed async payment that settles late must still flip
// the business paid (and sweep other links shut) on a later refresh.
function refreshCheckoutSessionRows(db, businessId, limit) {
  // Open and watch rows are paged separately so a pile of failed
  // sessions can never crowd a still-open one out of the sweep.
  const open = openCheckoutSessions(db, businessId, limit);
  const watch = db.prepare(
    `SELECT * FROM ops_checkout_sessions WHERE business_id = ?
       AND COALESCE(payment_status, '') != 'paid' AND status = 'failed'
     ORDER BY rowid DESC LIMIT ?`,
  ).all(businessId, limit);
  const seen = new Set(open.map((h) => h.session_id));
  return [...open, ...watch.filter((h) => !seen.has(h.session_id))];
}

// Refresh/expire sweep EVERY open session (paginated by rowid), not
// just the newest page: an old open link beyond the page could be the
// paid one, and reporting unpaid while it sits paid is a false status.
// The hard cap only bounds pathological seeded/corrupt history; past
// it the result is flagged incomplete and minting is refused, never
// silently partial. Normal operation holds at most one open session
// (expire-before-mint), far under the cap.
function checkoutRefreshMax(deps) {
  const n = deps.checkoutRefreshMax || envInt("OPS_CHECKOUT_REFRESH_MAX", 1000);
  return Math.min(Math.max(Math.floor(n) || 1000, 1), 10000);
}

function openCheckoutCount(db, businessId) {
  return db.prepare(
    `SELECT COUNT(*) AS n FROM ops_checkout_sessions WHERE business_id = ?
       AND COALESCE(payment_status, '') != 'paid'
       AND COALESCE(status, '') NOT IN ('expired', 'canceled', 'failed')`,
  ).get(businessId).n;
}

function pruneCheckoutHistory(db, businessId, deps) {
  const cap = deps.checkoutHistoryMax || envInt("OPS_CHECKOUT_HISTORY_MAX", 100);
  // Terminal unpaid rows beyond the newest `cap` are pruned; paid rows
  // (payment proof) and open rows are never deleted here.
  db.prepare(
    `DELETE FROM ops_checkout_sessions
      WHERE business_id = ? AND COALESCE(payment_status, '') != 'paid'
        AND status IN ('expired', 'canceled', 'failed')
        AND rowid NOT IN (
          SELECT rowid FROM ops_checkout_sessions
           WHERE business_id = ? ORDER BY rowid DESC LIMIT ?
        )`,
  ).run(businessId, businessId, cap);
}

function publicCheckoutSession(row) {
  let addOns = [];
  try { addOns = JSON.parse(row.add_ons_json || "[]"); } catch { addOns = []; }
  if (!Array.isArray(addOns)) addOns = [];
  return {
    session_id: capField(row.session_id, 128),
    plan: capField(row.plan, 80),
    add_ons: addOns.slice(0, 10).map((a) => capField(a, 80)),
    status: capField(row.status, 32),
    payment_status: capField(row.payment_status, 32),
    created_at: safeTimestamp(row.created_at),
    updated_at: safeTimestamp(row.updated_at),
  };
}

/**
 * A provider session only counts for this business when its own
 * identifiers agree: at least one of metadata.business_id /
 * client_reference_id present and matching, and no identifier
 * (operator, plan) contradicting what we recorded.
 */
function sessionBelongsToBusiness(session, row, historyRow) {
  const metadata = session?.metadata || {};
  const ids = [metadata.business_id, session?.client_reference_id].filter(Boolean);
  if (!ids.length || ids.some((id) => id !== row.business_id)) return false;
  if (metadata.operator_id && metadata.operator_id !== row.operator_id) return false;
  if (historyRow?.plan && metadata.plan && metadata.plan !== historyRow.plan) return false;
  return true;
}

/**
 * Expire every still-open session for a business (optionally sparing
 * one) provider-side, so at most one payable link ever exists and a
 * paid business cannot be charged again through a stale link. A
 * session that turns out paid while expiring marks the business paid.
 * A complete-but-unpaid session is an async payment still settling:
 * it cannot be expired and must not be counted as dead — the sweep
 * reports pending and ok=false so the caller mints nothing.
 * Returns { ok, paid, pending, incomplete, expired, failed }.
 */
async function expireOpenCheckoutSessions(db, row, stripe, deps, { exceptSessionId = null } = {}) {
  const result = { ok: true, paid: false, pending: false, incomplete: false, expired: 0, failed: [] };
  const limit = checkoutRefreshMax(deps);
  const totalOpen = openCheckoutCount(db, row.business_id);
  if (totalOpen - (exceptSessionId ? 1 : 0) > limit) {
    // More open sessions than one sweep may expire: refuse rather
    // than leave an unknown payable link behind.
    result.ok = false;
    result.incomplete = true;
    result.failed.push("too_many_open_sessions");
    return result;
  }
  const open = openCheckoutSessions(db, row.business_id, limit + 1)
    .filter((h) => h.session_id !== exceptSessionId);
  // Legacy single-session pointer with no history row.
  if (row.checkout_session_id && row.checkout_session_id !== exceptSessionId
    && !open.some((h) => h.session_id === row.checkout_session_id)
    && !db.prepare("SELECT 1 FROM ops_checkout_sessions WHERE session_id = ?").get(row.checkout_session_id)) {
    open.push({ session_id: row.checkout_session_id, plan: null, legacy: true });
  }
  if (!open.length) return result;
  if (typeof stripe?.checkout?.sessions?.expire !== "function") {
    result.ok = false;
    result.failed.push(...open.map((h) => h.session_id));
    return result;
  }
  const ts = nowSec(deps);
  for (const h of open) {
    let session = null;
    try {
      session = await stripe.checkout.sessions.expire(h.session_id);
    } catch {
      // Expire refuses paid/complete sessions: read the truth back.
      try { session = await retrieveCheckoutSession(stripe, h.session_id); } catch { session = null; }
      if (!session) { result.ok = false; result.failed.push(h.session_id); continue; }
    }
    if (session && !sessionBelongsToBusiness(session, row, h.legacy ? null : h)) {
      result.ok = false;
      result.failed.push(h.session_id);
      continue;
    }
    const status = session?.status || "expired";
    const paymentStatus = session?.payment_status || h.payment_status || "unpaid";
    const verdict = classifyCheckoutSession(
      { ...session, status, payment_status: paymentStatus }, deps);
    // A terminal-failed async payment is recorded as failed (watch
    // list), not left complete+unpaid to block minting forever.
    const storedStatus = verdict === "terminal_failed" ? "failed" : status;
    if (!h.legacy) {
      // Paid-equivalent (incl. succeeded intent) is stored as paid so
      // the row leaves the open/payable set instead of being swept
      // forever as complete+unpaid.
      db.prepare("UPDATE ops_checkout_sessions SET status = ?, payment_status = ?, updated_at = ? WHERE session_id = ?")
        .run(storedStatus, verdict === "paid" ? "paid" : capField(paymentStatus, 32), ts, h.session_id);
    }
    if (verdict === "paid") {
      db.prepare("UPDATE ops_businesses SET payment_status = 'paid', updated_at = ? WHERE business_id = ?")
        .run(ts, row.business_id);
      result.paid = true;
    } else if (verdict === "pending") {
      result.ok = false;
      result.pending = true;
      result.failed.push(h.session_id);
    } else if (verdict === "expired" || verdict === "terminal_failed") {
      result.expired += 1;
    } else {
      result.ok = false;
      result.failed.push(h.session_id);
    }
  }
  return result;
}

/**
 * Refresh EVERY still-open recorded checkout session — queried by
 * openness, not recency, and paginated past any page size, so an old
 * open link beyond the newest hundred is still checked and a paid
 * one is never reported unpaid. Past the hard cap the result is
 * flagged incomplete (status says so, minting is refused) rather
 * than silently partial. Complete+unpaid sessions are async payments
 * still settling (payment_pending) until provider state or the
 * session deadline resolves them terminal-failed; complete with
 * no_payment_required is paid-equivalent. Failed sessions stay on a
 * watch list so a late settlement still lands.
 * Once any session is paid, remaining open sessions are expired so
 * the business cannot be charged twice. Money off means the provider
 * is never contacted. Returns { paid, pending, mismatch, incomplete,
 * expireFailed, checked, totalOpen }.
 */
async function refreshCheckoutSessions(db, row, deps) {
  const result = {
    paid: row.payment_status === "paid",
    pending: row.payment_status === "payment_pending",
    mismatch: false, incomplete: false, expireFailed: false,
    checked: 0, totalOpen: 0,
  };
  if (!moneyLive(deps)) return result;
  let stripe;
  try { stripe = await resolveStripe(deps); } catch { return result; }
  if (!stripe?.checkout?.sessions?.retrieve) return result;
  if (result.paid) {
    // Already paid: still sweep stale payable links shut.
    const swept = await expireOpenCheckoutSessions(db, row, stripe, deps);
    result.expireFailed = !swept.ok;
    result.incomplete = !!swept.incomplete;
    pruneCheckoutHistory(db, row.business_id, deps);
    return result;
  }
  const limit = checkoutRefreshMax(deps);
  result.totalOpen = openCheckoutCount(db, row.business_id);
  result.incomplete = result.totalOpen > limit;
  const history = refreshCheckoutSessionRows(db, row.business_id, limit);
  // Legacy single-session rows from before history existed.
  if (row.checkout_session_id
    && !db.prepare("SELECT 1 FROM ops_checkout_sessions WHERE session_id = ?").get(row.checkout_session_id)) {
    history.push({
      session_id: row.checkout_session_id, business_id: row.business_id,
      operator_id: row.operator_id, plan: null, add_ons_json: "[]",
      checkout_url: null, status: null, payment_status: null,
      created_at: row.created_at, updated_at: row.updated_at, legacy: true,
    });
    result.totalOpen += 1;
  }
  if (!history.length) {
    result.pending = false;
    if (row.payment_status === "payment_pending" || row.payment_status === "checkout_created") {
      db.prepare("UPDATE ops_businesses SET payment_status = 'unpaid', updated_at = ? WHERE business_id = ? AND payment_status != 'paid'")
        .run(nowSec(deps), row.business_id);
    }
    return result;
  }
  const ts = nowSec(deps);
  let anyOpen = false;
  let anyPending = false;
  let anyUnknown = result.incomplete;
  for (const h of history) {
    let session;
    try { session = await retrieveCheckoutSession(stripe, h.session_id); } catch { anyUnknown = true; continue; }
    if (!session) { anyUnknown = true; continue; }
    result.checked += 1;
    if (!sessionBelongsToBusiness(session, row, h)) { result.mismatch = true; anyUnknown = true; continue; }
    const verdict = classifyCheckoutSession(session, deps);
    if (!h.legacy) {
      // Keep the stored URL in step with the provider's verified one
      // while the session is live; a dead session's URL is dropped.
      // Terminal-failed is stored as failed (watch list); provider
      // strings are length-capped before they touch the row.
      const liveUrl = session.status === "open" && typeof session.url === "string"
        && session.url.length <= 2048 ? session.url : h.checkout_url;
      db.prepare("UPDATE ops_checkout_sessions SET status = ?, payment_status = ?, checkout_url = ?, updated_at = ? WHERE session_id = ?")
        .run(verdict === "terminal_failed" ? "failed" : capField(session.status || h.status, 32),
          verdict === "paid" ? "paid" : capField(session.payment_status || h.payment_status, 32),
          liveUrl, ts, h.session_id);
    }
    if (verdict === "paid") {
      db.prepare("UPDATE ops_businesses SET payment_status = 'paid', updated_at = ? WHERE business_id = ?")
        .run(ts, row.business_id);
      result.paid = true;
    } else if (verdict === "pending") {
      anyPending = true;
    } else if (verdict === "open") {
      anyOpen = true;
    } else if (verdict === "unknown") {
      anyUnknown = true;
    }
    // expired / terminal_failed: verifiably dead, blocks nothing.
  }
  result.pending = anyPending && !result.paid;
  if (result.paid) {
    const swept = await expireOpenCheckoutSessions(db, row, stripe, deps);
    result.expireFailed = !swept.ok;
    result.incomplete = result.incomplete || !!swept.incomplete;
  } else if (anyPending) {
    db.prepare("UPDATE ops_businesses SET payment_status = 'payment_pending', updated_at = ? WHERE business_id = ? AND payment_status != 'paid'")
      .run(ts, row.business_id);
  } else if (anyOpen && !anyUnknown && row.payment_status !== "checkout_created") {
    // Verified truth is a live open link and nothing settling: a
    // stale payment_pending (async attempt abandoned, session back
    // to open) downgrades to checkout_created instead of sticking
    // forever. Any unverifiable/incomplete session keeps pending —
    // downgrading on a guess could mint over a settling payment.
    db.prepare("UPDATE ops_businesses SET payment_status = 'checkout_created', updated_at = ? WHERE business_id = ? AND payment_status != 'paid'")
      .run(ts, row.business_id);
  } else if (!anyOpen && !anyUnknown
    && (row.payment_status === "checkout_created" || row.payment_status === "payment_pending")) {
    // Every recorded session is verifiably dead: back to unpaid.
    db.prepare("UPDATE ops_businesses SET payment_status = 'unpaid', updated_at = ? WHERE business_id = ? AND payment_status != 'paid'")
      .run(ts, row.business_id);
  }
  pruneCheckoutHistory(db, row.business_id, deps);
  return result;
}

async function checkoutLink(db, actor, args, deps) {
  const existing = ownBusiness(db, actor, args.business_id);
  if (!existing) return fail("business_not_found");
  // Serialized per business (see withCheckoutLock): the whole
  // refresh → expire/reuse → mint sequence is one critical section.
  return withCheckoutLock(db, existing.business_id, deps, () => checkoutLinkLocked(db, actor, args, deps));
}

async function checkoutLinkLocked(db, actor, args, deps) {
  let row = ownBusiness(db, actor, args.business_id);
  if (!row) return fail("business_not_found");
  if (!moneyLive(deps)) return fail("payments_not_enabled");
  const plan = cleanString(args.plan, 80);
  if (!plan) return fail("invalid_plan");
  const addOnsRaw = args.add_ons ?? args.addons ?? [];
  if (!Array.isArray(addOnsRaw) || addOnsRaw.length > 10 || addOnsRaw.some((a) => !cleanString(a, 80))) {
    return fail("invalid_add_ons");
  }
  // Dedupe plan + add-ons (and two names mapping to one price):
  // quantity is always 1, never a doubled line item.
  const wanted = [...new Set([plan, ...addOnsRaw.map((a) => a.trim())])];
  const prices = priceMap(deps);
  // Own-property + non-empty string only: prototype-chain names
  // (__proto__, constructor, toString, ...) are not configured plans,
  // and a non-string configured value must never reach the provider.
  const configuredPrice = (name) => (
    prices && typeof prices === "object" && Object.hasOwn(prices, name)
    && typeof prices[name] === "string" && prices[name].trim()
      ? prices[name].trim() : null
  );
  const missing = wanted.filter((name) => !configuredPrice(name));
  if (missing.length) return fail("plan_not_configured", { unknown: missing });
  const lineItems = [];
  const seenPrices = new Set();
  const effectiveNames = [];
  for (const name of wanted) {
    const price = configuredPrice(name);
    if (seenPrices.has(price)) continue;
    seenPrices.add(price);
    lineItems.push({ price, quantity: 1 });
    effectiveNames.push(name);
  }
  const effectivePlan = effectiveNames[0];
  const effectiveAddOns = effectiveNames.slice(1);

  // Prior links first: refresh every open session; a paid one, an
  // async payment still settling, an incomplete sweep, or a stale
  // payable link that cannot be expired all refuse new minting.
  const refreshed = await refreshCheckoutSessions(db, row, deps);
  if (refreshed.paid) return fail("already_paid");
  if (refreshed.pending) return fail("payment_pending");
  if (refreshed.incomplete) return fail("checkout_refresh_incomplete");
  row = ownBusiness(db, actor, args.business_id);
  const stripe = await resolveStripe(deps);
  if (!stripe?.checkout?.sessions?.create) return fail("payments_not_configured");

  // Identical open link: hand back that same link instead of minting
  // a second payable session — but only a provider-verified live one.
  // The stored URL is never trusted: the session is re-read, must
  // belong to this business, still be open and unpaid, unexpired, and
  // carry a URL; the provider's URL (not the stored copy) is returned.
  // A dead candidate falls through to a fresh mint; an unverifiable
  // or mismatched one refuses everything (it may still be payable).
  const signature = (p, addOns) => `${p}|${[...addOns].sort().join(",")}`;
  const wantedSignature = signature(effectivePlan, effectiveAddOns);
  for (const h of openCheckoutSessions(db, row.business_id, checkoutRefreshMax(deps))) {
    let hAddOns = [];
    try { hAddOns = JSON.parse(h.add_ons_json || "[]"); } catch { hAddOns = []; }
    if (!Array.isArray(hAddOns) || signature(h.plan, hAddOns) !== wantedSignature) continue;
    if (typeof stripe.checkout.sessions.retrieve !== "function") {
      return fail("checkout_supersede_failed");
    }
    let live = null;
    try { live = await retrieveCheckoutSession(stripe, h.session_id); } catch { live = null; }
    if (!live) return fail("checkout_supersede_failed");
    if (!sessionBelongsToBusiness(live, row, h)) return fail("checkout_supersede_failed");
    const liveVerdict = classifyCheckoutSession(live, deps);
    if (liveVerdict === "paid") {
      db.prepare("UPDATE ops_businesses SET payment_status = 'paid', updated_at = ? WHERE business_id = ?")
        .run(nowSec(deps), row.business_id);
      return fail("already_paid");
    }
    if (liveVerdict === "pending") return fail("payment_pending");
    const liveUrl = typeof live.url === "string" && live.url && live.url.length <= 2048
      ? live.url : null;
    const notExpired = !live.expires_at || live.expires_at > nowSec(deps);
    if (live.status !== "open" || !liveUrl || !notExpired) {
      // Verifiably dead (expired, or terminal-failed async payment):
      // record the truth and mint fresh below.
      db.prepare("UPDATE ops_checkout_sessions SET status = ?, payment_status = ?, updated_at = ? WHERE session_id = ?")
        .run(liveVerdict === "terminal_failed" ? "failed" : capField(live.status || "expired", 32),
          capField(live.payment_status || h.payment_status || "unpaid", 32),
          nowSec(deps), h.session_id);
      continue;
    }
    db.prepare("UPDATE ops_checkout_sessions SET checkout_url = ?, status = 'open', payment_status = ?, updated_at = ? WHERE session_id = ?")
      .run(liveUrl, capField(live.payment_status || "unpaid", 32), nowSec(deps), h.session_id);
    const swept = await expireOpenCheckoutSessions(db, row, stripe, deps,
      { exceptSessionId: h.session_id });
    if (swept.paid) return fail("already_paid");
    if (swept.pending) return fail("payment_pending");
    if (!swept.ok) return fail("checkout_supersede_failed");
    return {
      ok: true, business_id: capField(row.business_id, 64), checkout_url: liveUrl,
      session_id: capField(h.session_id, 128), reused: true,
    };
  }

  // New selection supersedes every open link: expire them all
  // provider-side first. If any may still be payable, mint nothing —
  // two live links is a double-charge waiting to happen.
  const swept = await expireOpenCheckoutSessions(db, row, stripe, deps);
  if (swept.paid) return fail("already_paid");
  if (swept.pending) return fail("payment_pending");
  if (!swept.ok) return fail("checkout_supersede_failed");

  const base = (process.env.CONCORD_PUBLIC_URL || "https://concord-os.org").replace(/\/$/, "");
  const previousSessionId = checkoutSessionsOf(db, row.business_id, 1)[0]?.session_id || "none";
  const idempotencyKey = `ops-checkout-${sha256(`${row.business_id}|${wantedSignature}|${previousSessionId}`).slice(0, 40)}`;
  const ttlMinutes = Math.min(1440, Math.max(30,
    deps.checkoutTtlMinutes || envInt("OPS_CHECKOUT_TTL_MINUTES", 60)));
  let session;
  try {
    session = await stripe.checkout.sessions.create({
      mode: process.env.OPS_CHECKOUT_MODE || "subscription",
      line_items: lineItems,
      expires_at: nowSec(deps) + ttlMinutes * 60,
      success_url: process.env.OPS_CHECKOUT_SUCCESS_URL || `${base}/checkout/success`,
      cancel_url: process.env.OPS_CHECKOUT_CANCEL_URL || `${base}/checkout/cancel`,
      client_reference_id: row.business_id,
      metadata: {
        business_id: row.business_id,
        operator_id: actor.operatorId,
        plan: effectivePlan,
        add_ons: effectiveAddOns.join(","),
      },
    }, { idempotencyKey });
  } catch {
    // Provider failure detail stays server-side; the caller gets a
    // clean, stable error code only.
    return fail("payments_provider_error");
  }
  // Provider fields are bounded before they are stored or returned:
  // an oversized id/URL is a provider error, not a result that blows
  // the tool-result cap.
  if (!session?.id || typeof session.id !== "string" || session.id.length > 128
    || !session?.url || typeof session.url !== "string" || session.url.length > 2048) {
    return fail("payments_provider_error");
  }
  const ts = nowSec(deps);
  const record = () => {
    db.prepare(
      `INSERT INTO ops_checkout_sessions (session_id, business_id, operator_id, plan, add_ons_json,
         checkout_url, status, payment_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET checkout_url = excluded.checkout_url,
         status = excluded.status, payment_status = excluded.payment_status, updated_at = excluded.updated_at
       WHERE ops_checkout_sessions.business_id = excluded.business_id`,
    ).run(session.id, row.business_id, actor.operatorId, effectivePlan,
      JSON.stringify(effectiveAddOns), session.url, capField(session.status || "open", 32),
      isPaidEquivalent(session, deps) ? "paid"
        : capField(session.payment_status || "unpaid", 32), ts, ts);
    // A provider session id already recorded for another business must
    // never be adopted by this one.
    const recorded = db.prepare(
      "SELECT business_id FROM ops_checkout_sessions WHERE session_id = ?",
    ).get(session.id);
    if (!recorded || recorded.business_id !== row.business_id) {
      throw new Error("checkout_session_business_mismatch");
    }
    // Never downgrade a business that got paid while we were creating.
    const mintedStatus = isPaidEquivalent(session, deps) ? "paid"
      : isAsyncPaymentPending(session, deps) ? "payment_pending" : "checkout_created";
    db.prepare(
      "UPDATE ops_businesses SET payment_status = ?, checkout_session_id = ?, updated_at = ? WHERE business_id = ? AND payment_status != 'paid'",
    ).run(mintedStatus, session.id, ts, row.business_id);
    pruneCheckoutHistory(db, row.business_id, deps);
  };
  try {
    if (typeof db.transaction === "function") db.transaction(record)(); else record();
  } catch {
    return fail("payments_provider_error");
  }
  return { ok: true, business_id: capField(row.business_id, 64), checkout_url: session.url, session_id: session.id };
}

// Pairing-row retention: dead codes (invalidated/expired, never
// redeemed) and superseded redeemed rows are pruned by age, and each
// business keeps at most a bounded history — except the latest
// redeemed row per identity, which is the live routing binding and
// is never pruned. Piggybacked, throttled per database like audit.
const _pairingPruneAt = new WeakMap();
function maybePrunePairings(db, deps = {}) {
  const now = nowSec(deps);
  const interval = deps.pairingPruneIntervalSec !== undefined
    ? deps.pairingPruneIntervalSec
    : envInt("OPS_PAIRING_PRUNE_INTERVAL_SEC", 3600);
  if (interval > 0 && now - (_pairingPruneAt.get(db) || 0) < interval) return;
  _pairingPruneAt.set(db, now);
  const days = deps.pairingRetentionDays || envInt("OPS_PAIRING_RETENTION_DAYS", 30);
  const maxPerBusiness = deps.pairingMaxPerBusiness || envInt("OPS_PAIRING_MAX_PER_BUSINESS", 100);
  const cutoff = now - days * 86400;
  try {
    db.prepare("DELETE FROM ops_pairings WHERE redeemed_by IS NULL AND created_at < ?").run(cutoff);
    db.prepare(
      `DELETE FROM ops_pairings
        WHERE redeemed_by IS NOT NULL AND created_at < ?
          AND rowid NOT IN (SELECT MAX(rowid) FROM ops_pairings
                             WHERE redeemed_by IS NOT NULL GROUP BY redeemed_by)`,
    ).run(cutoff);
    db.prepare(
      `DELETE FROM ops_pairings
        WHERE rowid IN (
          SELECT rowid FROM (
            SELECT rowid, ROW_NUMBER() OVER (PARTITION BY business_id ORDER BY rowid DESC) AS rn
              FROM ops_pairings
          ) WHERE rn > ?
        )
        AND rowid NOT IN (SELECT MAX(rowid) FROM ops_pairings
                           WHERE redeemed_by IS NOT NULL GROUP BY redeemed_by)`,
    ).run(maxPerBusiness);
  } catch { /* retention must not mask the tool result */ }
}

function telegramBotUsername() {
  const botRaw = process.env.OPS_TELEGRAM_BOT_USERNAME || "concord_bot";
  return /^[A-Za-z0-9_]{1,64}$/.test(botRaw) ? botRaw : "concord_bot";
}

export function customerDeepLink(slug) {
  const raw = String(slug || "").slice(0, 80);
  const clean = /^[a-z0-9][a-z0-9-]*$/.test(raw) ? raw : encodeURIComponent(raw);
  return `https://t.me/${telegramBotUsername()}?start=biz_${clean}`;
}

function pairingIssue(db, actor, args, deps) {
  const row = ownBusiness(db, actor, args.business_id);
  if (!row) return fail("business_not_found");
  if (args.override !== undefined || args.payment_override !== undefined) {
    return fail("override_not_permitted");
  }
  if (row.payment_status !== "paid" && !row.payment_override_by) {
    return fail("payment_not_confirmed");
  }
  const ts = nowSec(deps);
  // A fresh code invalidates any still-open earlier code.
  db.prepare(
    "UPDATE ops_pairings SET redeemed_at = ? WHERE business_id = ? AND redeemed_at IS NULL",
  ).run(ts, row.business_id);
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const raw = [...crypto.randomBytes(8)].map((b) => alphabet[b % alphabet.length]).join("");
  const code = `${raw.slice(0, 4)}-${raw.slice(4)}`;
  const expires_at = ts + 24 * 60 * 60;
  db.prepare(
    "INSERT INTO ops_pairings (id, business_id, operator_id, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(randomId("pair_"), row.business_id, actor.operatorId, sha256(code.replace("-", "")), expires_at, ts);
  maybePrunePairings(db, deps);
  // A malformed/oversized bot username from the environment must not
  // inflate the deep link or QR payload past the result cap.
  const deep_link = `https://t.me/${telegramBotUsername()}?start=pair_${code.replace("-", "")}`;
  const customer_deep_link = customerDeepLink(row.slug);
  return {
    ok: true,
    business_id: capField(row.business_id, 64),
    code,
    deep_link,
    qr_data_url: qrSvgDataUrl(deep_link),
    customer_deep_link,
    expires_at,
  };
}

async function status(db, actor, args, deps) {
  const existing = ownBusiness(db, actor, args.business_id);
  if (!existing) return fail("business_not_found");
  // Same per-business serialization as checkout.link: a status
  // refresh (which may expire stale links) never interleaves with a
  // mint for the same business.
  return withCheckoutLock(db, existing.business_id, deps, () => statusLocked(db, actor, args, deps));
}

async function statusLocked(db, actor, args, deps) {
  let row = ownBusiness(db, actor, args.business_id);
  if (!row) return fail("business_not_found");
  // Refresh from every open recorded session — only when money is
  // live; while off, status is a pure local read and the provider is
  // never contacted. Sessions whose metadata/client reference do not
  // match this business never mark it paid.
  const refreshed = await refreshCheckoutSessions(db, row, deps);
  maybePrunePairings(db, deps);
  row = ownBusiness(db, actor, args.business_id);
  const ts = nowSec(deps);
  const pairing = db.prepare(
    `SELECT
       SUM(CASE WHEN redeemed_at IS NULL AND expires_at > ? THEN 1 ELSE 0 END) AS active,
       MAX(CASE WHEN redeemed_by IS NOT NULL THEN redeemed_at END) AS last_redeemed_at
     FROM ops_pairings WHERE business_id = ?`,
  ).get(ts, row.business_id);
  const latestRedeemed = db.prepare(
    `SELECT redeemed_by, redeemed_at FROM ops_pairings
      WHERE business_id = ? AND redeemed_by IS NOT NULL
      ORDER BY redeemed_at DESC, rowid DESC LIMIT 1`,
  ).get(row.business_id);
  const escalations = db.prepare(
    "SELECT COUNT(*) AS open FROM ops_escalations WHERE business_id = ? AND status = 'open'",
  ).get(row.business_id);
  const recent = db.prepare(
    "SELECT id, question, status, created_at FROM ops_escalations WHERE business_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 5",
  ).all(row.business_id).map((e) => ({
    id: capField(e.id, 64),
    question: capField(e.question, 300),
    status: capField(e.status, 32),
    created_at: safeTimestamp(e.created_at),
  }));
  const result = {
    ok: true,
    business_id: capField(row.business_id, 64),
    slug: capField(row.slug, 80),
    customer_deep_link: customerDeepLink(row.slug),
    payment_status: capField(row.payment_status, 32),
    payment_pending: row.payment_status === "payment_pending" || !!refreshed.pending,
    payment_override: !!row.payment_override_by,
    checkout_session_id: capField(row.checkout_session_id, 128),
    checkout_sessions: checkoutSessionsOf(db, row.business_id, 25).map(publicCheckoutSession),
    ...(refreshed.mismatch ? { checkout_verification: "session_metadata_mismatch" } : {}),
    ...(refreshed.incomplete ? { checkout_refresh_incomplete: true } : {}),
    ...(refreshed.expireFailed ? { checkout_supersede_pending: true } : {}),
    pairing: {
      active_codes: safeCount(pairing.active),
      paired: !!latestRedeemed,
      redeemed_by: capField(latestRedeemed?.redeemed_by, 200),
      last_redeemed_at: safeTimestamp(pairing.last_redeemed_at),
    },
    escalations: { open: safeCount(escalations.open), recent },
  };
  // Adaptive shrink under the 16k tool-result cap: drop oldest
  // session detail first, then escalation detail, then shorten
  // questions. Counts (escalations.open, active_codes) never shrink.
  while (serializedChars(result) > OPS_RESULT_CHAR_BUDGET && result.checkout_sessions.length > 1) {
    result.checkout_sessions.pop();
    result.truncated = true;
  }
  while (serializedChars(result) > OPS_RESULT_CHAR_BUDGET && result.escalations.recent.length > 1) {
    result.escalations.recent.pop();
    result.truncated = true;
  }
  while (serializedChars(result) > OPS_RESULT_CHAR_BUDGET
    && result.escalations.recent.some((e) => e.question.length > 40)) {
    for (const e of result.escalations.recent) e.question = e.question.slice(0, 40);
    result.truncated = true;
  }
  while (serializedChars(result) > OPS_RESULT_CHAR_BUDGET && result.checkout_sessions.length > 0) {
    result.checkout_sessions.pop();
    result.truncated = true;
  }
  while (serializedChars(result) > OPS_RESULT_CHAR_BUDGET && result.escalations.recent.length > 0) {
    result.escalations.recent.pop();
    result.truncated = true;
  }
  return result;
}

const HANDLERS = {
  "concord.ops.business.create": businessCreate,
  "concord.ops.business.list": businessList,
  "concord.ops.agent.configure": agentConfigure,
  "concord.ops.knowledge.add": knowledgeAdd,
  "concord.ops.agent.test": agentTest,
  "concord.ops.checkout.link": checkoutLink,
  "concord.ops.pairing.issue": pairingIssue,
  "concord.ops.status": status,
};

// Per-key token bucket (in-memory; audit rows are the durable record).
// The map is bounded: idle/full buckets are swept first, then the
// least-recently-used, so key churn cannot grow it without limit.
const _buckets = new Map();
const _redeemAttempts = new Map();
const _pairedBuckets = new Map();
const _auditDenialBuckets = new Map();
function evictRateBuckets(cap, nowMs) {
  if (_buckets.size < cap) return;
  for (const [key, bucket] of _buckets) {
    if (nowMs - bucket.last > 120000) _buckets.delete(key);
    if (_buckets.size < cap) return;
  }
  const oldestFirst = [..._buckets.entries()].sort((x, y) => x[1].last - y[1].last);
  for (const [key] of oldestFirst) {
    if (_buckets.size < cap) break;
    _buckets.delete(key);
  }
}
function rateLimitOk(keyId, deps) {
  const limit = deps.ratePerMin || envInt("OPS_PROVISION_RATE_PER_MIN", 60);
  const cap = deps.rateMapCap || envInt("OPS_RATE_MAP_CAP", 10000);
  const nowMs = deps.now ? deps.now() : Date.now();
  let bucket = _buckets.get(keyId);
  if (!bucket) {
    evictRateBuckets(cap, nowMs);
    bucket = { tokens: limit, last: nowMs };
    _buckets.set(keyId, bucket);
  }
  bucket.tokens = Math.min(limit, bucket.tokens + ((nowMs - bucket.last) / 60000) * limit);
  bucket.last = nowMs;
  if (bucket.tokens < 1) return false;
  bucket.tokens -= 1;
  return true;
}
export function _resetOpsRateLimits() { _buckets.clear(); _redeemAttempts.clear(); _auditDenialBuckets.clear(); _pairedBuckets.clear(); }

// Paired-owner chat rate limit, per identity: the paired route has no
// operator key bucket, so without this a paired identity (or a
// forged/compromised one) could drive agent.test + escalation writes
// unbounded. Bounded map, same eviction shape as the key buckets.
function pairedRateLimitOk(identity, deps) {
  const limit = deps.pairedRatePerMin || envInt("OPS_PAIRED_RATE_PER_MIN", 20);
  const cap = deps.rateMapCap || envInt("OPS_RATE_MAP_CAP", 10000);
  const nowMs = deps.now ? deps.now() : Date.now();
  let bucket = _pairedBuckets.get(identity);
  if (!bucket) {
    if (_pairedBuckets.size >= cap) {
      const oldest = [..._pairedBuckets.entries()].sort((x, y) => x[1].last - y[1].last)[0];
      if (oldest) _pairedBuckets.delete(oldest[0]);
    }
    bucket = { tokens: limit, last: nowMs };
    _pairedBuckets.set(identity, bucket);
  }
  bucket.tokens = Math.min(limit, bucket.tokens + ((nowMs - bucket.last) / 60000) * limit);
  bucket.last = nowMs;
  if (bucket.tokens < 1) return false;
  bucket.tokens -= 1;
  return true;
}
export function _opsRateLimitSize() { return _buckets.size; }

// Denial audit rows are throttled per identity+tool+error: session
// denials and pairing-redeem failures are reachable by unauthenticated
// or low-trust callers, so an unthrottled audit insert per attempt is
// a table-flood vector. The denial itself always stands; only repeat
// rows inside the window are suppressed. Successes always audit.
function auditDenialAllowed(rawKey, deps) {
  const limit = deps.auditDenialPerMin || envInt("OPS_AUDIT_DENIAL_PER_MIN", 10);
  const nowMs = deps.now ? deps.now() : Date.now();
  // Bucket keys are bounded no matter what a caller put in them:
  // anything long collapses to a fixed-size hash.
  const key = String(rawKey).length > 160
    ? `h:${sha256(String(rawKey)).slice(0, 40)}` : String(rawKey);
  let bucket = _auditDenialBuckets.get(key);
  if (!bucket || nowMs - bucket.windowStart > 60000) {
    if (_auditDenialBuckets.size >= 10000 && !_auditDenialBuckets.has(key)) {
      const oldest = [..._auditDenialBuckets.entries()]
        .sort((x, y) => x[1].windowStart - y[1].windowStart)[0];
      if (oldest) _auditDenialBuckets.delete(oldest[0]);
    }
    bucket = { count: 0, windowStart: nowMs };
    _auditDenialBuckets.set(key, bucket);
  }
  bucket.count += 1;
  return bucket.count <= limit;
}

// Audit retention: rows older than OPS_AUDIT_RETENTION_DAYS (90) and
// rows beyond OPS_AUDIT_MAX_ROWS (100000) are pruned, at most once per
// OPS_AUDIT_PRUNE_INTERVAL_SEC (3600) per database, piggybacked on an
// audit write that was happening anyway.
const _auditPruneAt = new WeakMap();
function maybePruneAudit(db, deps) {
  const now = nowSec(deps);
  const interval = deps.auditPruneIntervalSec !== undefined
    ? deps.auditPruneIntervalSec
    : envInt("OPS_AUDIT_PRUNE_INTERVAL_SEC", 3600);
  if (interval > 0 && now - (_auditPruneAt.get(db) || 0) < interval) return;
  _auditPruneAt.set(db, now);
  const days = deps.auditRetentionDays || envInt("OPS_AUDIT_RETENTION_DAYS", 90);
  const maxRows = deps.auditMaxRows || envInt("OPS_AUDIT_MAX_ROWS", 100000);
  try {
    db.prepare("DELETE FROM ops_audit WHERE created_at < ?").run(now - days * 86400);
    db.prepare(
      "DELETE FROM ops_audit WHERE rowid IN (SELECT rowid FROM ops_audit ORDER BY rowid DESC LIMIT -1 OFFSET ?)",
    ).run(maxRows);
  } catch { /* retention must not mask the tool result */ }
}

// Audit tool names come from a fixed vocabulary. An unknown name is
// attacker-chosen text: storing it verbatim lets each variant mint a
// fresh throttle bucket (and bloats the row), so every unknown tool
// normalizes to one bucket and one stored value.
const OPS_AUDIT_TOOLS = new Set([
  ...OPS_TOOL_NAMES,
  "concord.ops.session",
  "concord.ops.pairing.redeem",
  "concord.ops.pairing.message",
  "concord.ops.pairing.unpair",
  "concord.ops.customer.start",
  "concord.ops.customer.message",
]);
export function normalizeOpsAuditTool(tool) {
  return OPS_AUDIT_TOOLS.has(tool) ? tool : "unknown_tool";
}

function audit(db, actor, tool, businessId, result, deps, opts = {}) {
  if (!result.ok && opts.throttleKey && !auditDenialAllowed(opts.throttleKey, deps)) return;
  try {
    db.prepare(
      "INSERT INTO ops_audit (id, operator_id, key_id, actor_id, tool, business_id, result, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(randomId("aud_"),
      actor?.operatorId ? String(actor.operatorId).slice(0, 128) : null,
      actor?.keyId ? String(actor.keyId).slice(0, 128) : null,
      String(actor?.userId || (actor?.operatorId ? `ops:${actor.operatorId}` : "")).slice(0, 128) || null,
      normalizeOpsAuditTool(tool),
      businessId ? String(businessId).slice(0, 128) : null,
      result.ok ? "ok" : "error",
      result.ok ? null : String(result.error || "error").slice(0, 80), nowSec(deps));
    maybePruneAudit(db, deps);
  } catch { /* audit failure must not mask the tool result */ }
}

/**
 * Audit a denial decided outside dispatch (MCP session/guard layer)
 * against whoever is identifiable: a live/revoked/non-scoped operator
 * key, or a plain authenticated user probing provisioning tools.
 */
export function auditOpsGuardDenial(db, actor, tool, args, error, deps = {}) {
  if (!db || !tool) return;
  try {
    ensureOpsSchema(db);
    const code = String(error || "denied").split(":")[0].trim().slice(0, 80) || "denied";
    const identity = String(actor?.keyId || actor?.operatorId || actor?.userId || "anonymous").slice(0, 128);
    const normalizedTool = normalizeOpsAuditTool(tool);
    audit(db, actor, normalizedTool,
      typeof args?.business_id === "string" ? args.business_id : null, fail(code), deps,
      { throttleKey: `guard|${identity}|${normalizedTool}|${code}` });
  } catch { /* denial still stands without its audit row */ }
}

/**
 * Dispatch one provisioning tool call. Revalidates the key in the
 * database on every call, enforces tenant isolation inside each
 * handler, rate-limits per key, and audits every outcome.
 */
export async function dispatchOpsTool(db, actor, toolName, args = {}, deps = {}) {
  const businessId = typeof args?.business_id === "string" ? args.business_id : null;
  if (!db) return fail("database_unavailable");
  ensureOpsSchema(db);
  const finish = (rawResult) => {
    // Every ops result serializes under the MCP host's 16k cap, even
    // with hostile stored/provider fields: handlers bound their own
    // fields, and this is the backstop that keeps the invariant true
    // for any field a handler missed.
    let result = rawResult;
    if (serializedChars(result) > OPS_RESULT_CHAR_BUDGET) {
      result = {
        ok: !!result?.ok,
        ...(result?.error ? { error: String(result.error).slice(0, 80) } : {}),
        ...(result?.business_id ? { business_id: capField(result.business_id, 64) } : {}),
        truncated: true,
      };
    }
    // Denial rows are throttled per identity + normalized tool +
    // error: unknown-tool variants and repeat denials share one
    // bucket instead of flooding the audit table. Successes always
    // audit.
    const identity = String(actor?.keyId || actor?.operatorId || actor?.userId || "anonymous").slice(0, 128);
    audit(db, actor, toolName, businessId, result, deps,
      result.ok ? {} : {
        throttleKey: `dispatch|${identity}|${normalizeOpsAuditTool(toolName)}|${String(result.error || "error").slice(0, 80)}`,
      });
    return result;
  };

  if (!OPS_TOOL_NAMES.includes(toolName)) return finish(fail("unknown_tool"));
  if (!isOpsActor(actor)) return finish(fail("operator_scope_required"));
  // Instant revoke: the session actor is only a claim; the row decides.
  const row = db.prepare("SELECT * FROM ops_operator_keys WHERE key_id = ?").get(actor.keyId);
  if (!row || row.revoked_at || row.operator_id !== actor.operatorId) {
    return finish(fail("operator_key_revoked"));
  }
  if (!actorFromKeyRow(row).scopes.includes(OPS_SCOPE)) return finish(fail("operator_scope_required"));
  if (!rateLimitOk(actor.keyId, deps)) return finish(fail("rate_limited"));

  try {
    return finish(await HANDLERS[toolName](db, actor, args || {}, deps));
  } catch (err) {
    return finish(fail("tool_failed", { message: String(err?.message || err).slice(0, 200) }));
  }
}

// ── Admin-side helpers (never reachable through the operator scope) ─────────

/**
 * Record a payment override. Owner/admin only, and never the operator
 * who owns the business: a provisioner cannot self-approve pairing.
 */
export function setPaymentOverride(db, businessId, { by, role } = {}, deps = {}) {
  ensureOpsSchema(db);
  if (role !== "owner" && role !== "admin") return fail("override_requires_owner_or_admin");
  if (!by) return fail("override_actor_required");
  const row = db.prepare("SELECT * FROM ops_businesses WHERE business_id = ?").get(String(businessId || ""));
  if (!row) return fail("business_not_found");
  if (row.operator_id === by) return fail("operator_cannot_self_override");
  db.prepare("UPDATE ops_businesses SET payment_override_by = ?, payment_override_at = ?, updated_at = ? WHERE business_id = ?")
    .run(String(by), nowSec(deps), nowSec(deps), row.business_id);
  return { ok: true, business_id: row.business_id, payment_override_by: String(by) };
}

// Failed redeem attempts per redeemer identity, bounded like the rate
// map: pairing codes are short, so guessing must get expensive.
function redeemThrottled(redeemedBy, deps) {
  const nowMs = deps.now ? deps.now() : Date.now();
  const entry = _redeemAttempts.get(redeemedBy);
  if (!entry) return false;
  if (nowMs - entry.windowStart > 600000) { _redeemAttempts.delete(redeemedBy); return false; }
  return entry.failures >= 10;
}
function noteRedeemFailure(redeemedBy, deps) {
  const nowMs = deps.now ? deps.now() : Date.now();
  if (_redeemAttempts.size >= 10000 && !_redeemAttempts.has(redeemedBy)) {
    const oldest = [..._redeemAttempts.entries()].sort((x, y) => x[1].windowStart - y[1].windowStart)[0];
    if (oldest) _redeemAttempts.delete(oldest[0]);
  }
  const entry = _redeemAttempts.get(redeemedBy);
  if (!entry || nowMs - entry.windowStart > 600000) {
    _redeemAttempts.set(redeemedBy, { failures: 1, windowStart: nowMs });
  } else entry.failures += 1;
}

/**
 * Redeem a pairing code, binding the business to its owner identity.
 * Single-use and 24h-bounded; the stored value is only a hash. Every
 * attempt is audited; repeated failures from one identity throttle.
 */
export function redeemPairingCode(db, code, { redeemedBy } = {}, deps = {}) {
  ensureOpsSchema(db);
  const redeemer = redeemedBy ? String(redeemedBy).slice(0, 200) : null;
  const finish = (result, row) => {
    audit(db, { operatorId: row?.operator_id || null, userId: redeemer },
      "concord.ops.pairing.redeem", row?.business_id || null, result, deps,
      { throttleKey: `redeem|${redeemer || "anonymous"}` });
    if (!result.ok && redeemer) noteRedeemFailure(redeemer, deps);
    if (result.ok && redeemer) _redeemAttempts.delete(redeemer);
    return result;
  };
  const normalized = String(code || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (!normalized || !redeemer) return finish(fail("invalid_pairing_code"), null);
  if (redeemThrottled(redeemer, deps)) return finish(fail("too_many_attempts"), null);
  const row = db.prepare("SELECT * FROM ops_pairings WHERE code_hash = ?").get(sha256(normalized));
  if (!row || row.redeemed_at) return finish(fail("invalid_pairing_code"), row || null);
  if (row.expires_at <= nowSec(deps)) return finish(fail("pairing_code_expired"), row);
  // Redeem + revocation are one transaction: the new binding
  // supersedes this identity's older bindings AND revokes every
  // prior owner's binding to this business, so re-pairing a business
  // to a new owner cuts the previous owner off in the same instant
  // the new one lands — never both routed, never a window with the
  // old binding live under the new code.
  const bind = () => {
    const info = db.prepare("UPDATE ops_pairings SET redeemed_at = ?, redeemed_by = ? WHERE id = ? AND redeemed_at IS NULL")
      .run(nowSec(deps), redeemer, row.id);
    if (!info.changes) return false;
    db.prepare("DELETE FROM ops_pairings WHERE redeemed_by = ? AND id != ?").run(redeemer, row.id);
    db.prepare(
      "DELETE FROM ops_pairings WHERE business_id = ? AND redeemed_by IS NOT NULL AND id != ?",
    ).run(row.business_id, row.id);
    return true;
  };
  let bound;
  try {
    bound = typeof db.transaction === "function" ? db.transaction(bind)() : bind();
  } catch { bound = false; }
  if (!bound) return finish(fail("invalid_pairing_code"), row);
  maybePrunePairings(db, deps);
  const business = db.prepare("SELECT * FROM ops_businesses WHERE business_id = ?").get(row.business_id);
  return finish({
    ok: true,
    business_id: capField(row.business_id, 64),
    slug: capField(business?.slug, 80),
    operator_id: capField(row.operator_id, 128),
    redeemed_by: redeemer,
  }, row);
}

/**
 * Production caller seam for pairing deep links: a Telegram
 * `/start pair_<code>` message (the deep link pairing.issue mints).
 * Returns null for any other text so the chat pipeline proceeds;
 * otherwise the redeem result. Wired in routes/channels.js.
 */
export function handlePairingStart(db, text, { redeemedBy } = {}, deps = {}) {
  const match = PAIRING_START_RE.exec(String(text || ""));
  if (!match) return null;
  return redeemPairingCode(db, match[1], { redeemedBy }, deps);
}

const PAIRING_START_RE = /^\s*\/start(?:@[A-Za-z0-9_]+)?\s+pair_([A-Za-z0-9-]{8,32})\s*$/;

/** True when a message is a pairing deep-link command (any chat type). */
export function isPairingStartText(text) {
  return PAIRING_START_RE.test(String(text || ""));
}

// A pairing code is a credential wherever it appears — embedded in a
// sentence, a pasted deep link, a caption, a callback payload, or as
// the bare formatted code. Any of those shapes must be swallowed by
// the channel layer, never routed into chat/agent pipelines (where it
// could be logged, echoed, or harvested). Only the exact anchored
// /start form redeems; embedded forms never do.
//
// The scan is deliberately substring-based, not boundary-based: a
// code glued to other alphanumerics ("xpair_ABCD2345",
// "xxABCD-2345yy") is still the credential. Before matching, text is
// normalized so encoded/spaced/unicode transcriptions collapse to
// the canonical shapes: percent/entity/escape decoding (repeated,
// so double-encoding too), NFKD (fullwidth, math-bold, circled),
// combining-mark and zero-width stripping, Cyrillic/Greek confusable
// folding, and unicode dash/space folding. Base64/hex tokens are
// decoded one level and rescanned. Non-canonical separators (space,
// dot, slash, spaced singles) require a digit in the code where the
// shape would otherwise match ordinary prose ("pair students",
// "the fresh bun"); the canonical pair_/hyphen shapes and fully
// spaced singles match regardless. Residual: an all-letter code in a
// non-canonical separator shape, or a bare contiguous all-letter
// token, is indistinguishable from ordinary words and is not caught.
const PAIRING_CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const PAIRING_EMBEDDED_RE = /pair_[A-Za-z0-9]{8}/i;
const PAIRING_BARE_CODE_RE = new RegExp(
  `[${PAIRING_CODE_CHARS}]{4}-[${PAIRING_CODE_CHARS}]{4}`, "i");
const PAIRING_PAIR_SEP_RE = /pair([\s._-]+)([A-Za-z0-9]{8})/gi;
const PAIRING_SPACED_CODE_RE = /pair[\s._-]*[A-Za-z0-9](?:[ \t][A-Za-z0-9]){7}/i;
const PAIRING_SPACED_PAIR_RE = new RegExp(
  "(p[\\s._\\-]*a[\\s._\\-]*i[\\s._\\-]*r)"
  + "(?:[\\s._\\-]+([A-Za-z0-9]{8})|[\\s._\\-]*([A-Za-z0-9](?:[ \\t][A-Za-z0-9]){7}))",
  "gi");
const PAIRING_SPACED_SINGLES_RE = new RegExp(
  `(?:^|[^A-Za-z0-9])(?:[${PAIRING_CODE_CHARS}][ \\t]){7}[${PAIRING_CODE_CHARS}](?![A-Za-z0-9])`, "i");
const PAIRING_SPACED_SINGLES_HYPHEN_RE = new RegExp(
  `(?:^|[^A-Za-z0-9])(?:[${PAIRING_CODE_CHARS}][ \\t]){3}[${PAIRING_CODE_CHARS}]`
  + `[ \\t]*-[ \\t]*(?:[${PAIRING_CODE_CHARS}][ \\t]){3}[${PAIRING_CODE_CHARS}](?![A-Za-z0-9])`, "i");
// Eight code chars with optional single separators between them
// (contiguous, grouped, or spaced); analyzed per match below.
const PAIRING_GENERIC_RE = new RegExp(
  `(?:^|[^A-Za-z0-9])([${PAIRING_CODE_CHARS}](?:[ \\t._/\\\\-]?[${PAIRING_CODE_CHARS}]){7})(?![A-Za-z0-9])`,
  "gi");
// Groups split by a spaced hyphen or spaced alternate separator.
const PAIRING_ALT_GROUP_RE = new RegExp(
  `(?:^|[^A-Za-z0-9])([${PAIRING_CODE_CHARS}]{4})`
  + `(?:[ \\t]+-[ \\t]*|[ \\t]*-[ \\t]+|[ \\t]*[._/\\\\][ \\t]*)`
  + `([${PAIRING_CODE_CHARS}]{4})(?![A-Za-z0-9])`, "gi");

const PAIRING_CONFUSABLES = {
  // Cyrillic lookalikes
  "\u0410": "A", "\u0412": "B", "\u0421": "C", "\u0415": "E", "\u041D": "H",
  "\u041A": "K", "\u041C": "M", "\u041E": "O", "\u0420": "P", "\u0422": "T",
  "\u0425": "X", "\u0430": "a", "\u0435": "e", "\u043E": "o", "\u0440": "p",
  "\u0441": "c", "\u0445": "x", "\u0443": "y", "\u0456": "i", "\u0458": "j",
  "\u04BB": "h", "\u0455": "s",
  // Greek lookalikes
  "\u0391": "A", "\u0392": "B", "\u0395": "E", "\u0397": "H", "\u0399": "I",
  "\u039A": "K", "\u039C": "M", "\u039D": "N", "\u039F": "O", "\u03A1": "P",
  "\u03A4": "T", "\u03A7": "X", "\u0396": "Z", "\u03B1": "a", "\u03BF": "o",
  "\u03C1": "p", "\u03C4": "t", "\u03C7": "x", "\u03BD": "v", "\u03BA": "k",
  "\u03B5": "e", "\u03B9": "i",
};

function pairingCodePoint(n) {
  return Number.isInteger(n) && n >= 0 && n <= 0x10ffff
    && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
}

function decodePairingEncodings(s) {
  let out = s;
  for (let i = 0; i < 3; i++) {
    const next = out
      .replace(/&#x([0-9a-f]{1,6});/gi, (_, h) => pairingCodePoint(parseInt(h, 16)))
      .replace(/&#(\d{1,7});/g, (_, d) => pairingCodePoint(parseInt(d, 10)))
      .replace(/\\u\{([0-9a-f]{1,6})\}/gi, (_, h) => pairingCodePoint(parseInt(h, 16)))
      .replace(/\\u([0-9a-f]{4})/gi, (_, h) => pairingCodePoint(parseInt(h, 16)))
      .replace(/\\x([0-9a-f]{2})/gi, (_, h) => pairingCodePoint(parseInt(h, 16)))
      .replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
    if (next === out) break;
    out = next;
  }
  return out;
}

function normalizePairingScanText(s) {
  let out = decodePairingEncodings(s).normalize("NFKD");
  out = out.replace(/\p{M}/gu, "");
  // Zero-width / format characters cannot hide inside a code.
  out = out.replace(/[\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb]/g, "");
  out = [...out].map((ch) => PAIRING_CONFUSABLES[ch] || ch).join("");
  out = out
    .replace(/[\u2010-\u2015\u2212\u2043\u30fc]/g, "-")
    .replace(/\u2017/g, "_")
    .replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, " ");
  return out;
}

function pairingScanNormalized(s) {
  if (PAIRING_EMBEDDED_RE.test(s) || PAIRING_BARE_CODE_RE.test(s)) return true;
  if (PAIRING_SPACED_CODE_RE.test(s)) return true;
  for (const m of s.matchAll(PAIRING_SPACED_PAIR_RE)) {
    // Spaced "p a i r" or a spaced code is distinctive; plain
    // "pair <word>" is prose unless the code carries a digit.
    if (m[3] || /[\s._-]/.test(m[1]) || /[0-9]/.test(m[2] || "")) return true;
  }
  if (PAIRING_SPACED_SINGLES_RE.test(s) || PAIRING_SPACED_SINGLES_HYPHEN_RE.test(s)) return true;
  for (const m of s.matchAll(PAIRING_PAIR_SEP_RE)) {
    // "pair-CODE"/"pair_CODE" is distinctive; "pair CODE" with a
    // space/dot separator needs a digit ("pair students" is prose).
    if (/^[-_]+$/.test(m[1]) || /[0-9]/.test(m[2])) return true;
  }
  for (const m of s.matchAll(PAIRING_GENERIC_RE)) {
    const body = m[1];
    const separators = body.replace(/[A-Za-z0-9]/g, "").length;
    const hasDigit = /[2-9]/.test(body);
    if (separators === 0 && hasDigit && /[A-Za-z]/.test(body)) return true;
    if (separators >= 1 && hasDigit) return true;
  }
  for (const m of s.matchAll(PAIRING_ALT_GROUP_RE)) {
    if (/[2-9]/.test(m[1] + m[2])) return true;
  }
  return false;
}

// One level of base64/hex token decoding, rescanned by the caller.
// Only printable decodings count, so ordinary long words that happen
// to be valid base64 do not produce phantom matches.
function decodedPairingVariants(s) {
  const variants = [];
  const tokens = (s.match(/[A-Za-z0-9+/=_-]{16,}/g) || []).slice(0, 50);
  for (const token of tokens) {
    try {
      if (/^[0-9a-f]+$/i.test(token) && token.length % 2 === 0) {
        const decoded = Buffer.from(token, "hex").toString("latin1");
        if (/^[\x20-\x7e\s]+$/.test(decoded)) variants.push(decoded);
      } else {
        const b64 = token.replace(/-/g, "+").replace(/_/g, "/");
        const decoded = Buffer.from(b64, "base64").toString("utf8");
        if (decoded && /^[\x20-\x7e\s]+$/.test(decoded)) variants.push(decoded);
      }
    } catch { /* undecodable token: not a variant */ }
  }
  return variants;
}

export function containsPairingCodeText(text) {
  const s = String(text || "");
  if (PAIRING_START_RE.test(s)) return true;
  if (pairingScanNormalized(normalizePairingScanText(s))) return true;
  for (const variant of decodedPairingVariants(s)) {
    if (pairingScanNormalized(normalizePairingScanText(variant))) return true;
  }
  return false;
}

/**
 * True when any string anywhere in an inbound payload (values and
 * object keys) carries a pairing code. The scan is iterative with an
 * explicit stack — nesting depth cannot overflow it or hide a code
 * past a depth cutoff — and bounded by a node budget; a payload too
 * large to scan fully fails closed (treated as carrying a code and
 * swallowed) rather than routing unscanned text into chat.
 */
export function payloadContainsPairingCode(value) {
  const MAX_NODES = 100000;
  const seen = new WeakSet();
  const stack = [value];
  let nodes = 0;
  while (stack.length) {
    const current = stack.pop();
    nodes += 1;
    if (nodes > MAX_NODES) return true;
    if (typeof current === "string") {
      if (containsPairingCodeText(current)) return true;
      continue;
    }
    if (!current || typeof current !== "object") continue;
    if (seen.has(current)) continue;
    seen.add(current);
    if (Array.isArray(current)) {
      for (const item of current) stack.push(item);
    } else {
      for (const [key, item] of Object.entries(current)) {
        if (containsPairingCodeText(key)) return true;
        stack.push(item);
      }
    }
  }
  return false;
}

/**
 * The business most recently paired to an owner identity
 * (e.g. "telegram:<userId>"), or null. This is the routing binding
 * redeem creates: later messages from that identity belong to the
 * business agent, not the generic chat pipeline.
 */
export function pairedBusinessForIdentity(db, redeemedBy) {
  if (!db || !redeemedBy) return null;
  ensureOpsSchema(db);
  return db.prepare(
    `SELECT b.* FROM ops_pairings p
       JOIN ops_businesses b ON b.business_id = p.business_id
      WHERE p.redeemed_by = ? AND p.redeemed_at IS NOT NULL
      ORDER BY p.redeemed_at DESC, p.rowid DESC LIMIT 1`,
  ).get(String(redeemedBy).slice(0, 200)) || null;
}

/**
 * Unpair a business: revoke its live owner binding(s) and invalidate
 * any still-open codes. Owner/admin only, and never the operator who
 * provisioned the business (a provisioner cannot cut the owner off
 * through this path; the admin CLI is the route). Audited.
 */
export function unpairBusiness(db, businessId, { by, role } = {}, deps = {}) {
  ensureOpsSchema(db);
  if (role !== "owner" && role !== "admin") return fail("unpair_requires_owner_or_admin");
  if (!by) return fail("unpair_actor_required");
  const row = db.prepare("SELECT * FROM ops_businesses WHERE business_id = ?").get(String(businessId || ""));
  if (!row) return fail("business_not_found");
  if (row.operator_id === by) return fail("operator_cannot_unpair");
  const ts = nowSec(deps);
  const revoke = () => {
    const bindings = db.prepare(
      "DELETE FROM ops_pairings WHERE business_id = ? AND redeemed_by IS NOT NULL",
    ).run(row.business_id).changes;
    const codes = db.prepare(
      "UPDATE ops_pairings SET redeemed_at = ? WHERE business_id = ? AND redeemed_at IS NULL",
    ).run(ts, row.business_id).changes;
    return { bindings, codes };
  };
  const { bindings, codes } = typeof db.transaction === "function"
    ? db.transaction(revoke)() : revoke();
  const result = {
    ok: true, business_id: capField(row.business_id, 64),
    unpaired_bindings: bindings, invalidated_codes: codes,
  };
  audit(db, { operatorId: row.operator_id, userId: String(by).slice(0, 128) },
    "concord.ops.pairing.unpair", row.business_id, result, deps);
  return result;
}

/**
 * Owner self-unpair: the paired identity revokes its own binding
 * (e.g. a private /unpair command). Only ever touches that identity's
 * rows. Audited.
 */
export function unpairPairedIdentity(db, redeemedBy, deps = {}) {
  ensureOpsSchema(db);
  const identity = redeemedBy ? String(redeemedBy).slice(0, 200) : null;
  if (!identity) return fail("identity_required");
  const row = pairedBusinessForIdentity(db, identity);
  const bindings = db.prepare(
    "DELETE FROM ops_pairings WHERE redeemed_by = ?",
  ).run(identity).changes;
  const result = {
    ok: true,
    business_id: capField(row?.business_id, 64),
    unpaired_bindings: bindings,
  };
  audit(db, { operatorId: row?.operator_id || null, userId: identity },
    "concord.ops.pairing.unpair", row?.business_id || null, result, deps);
  return result;
}

/**
 * Answer one message from a paired owner identity through the
 * business agent (same honesty/never-say/escalation rules as
 * agent.test). Returns null when the identity is not paired, so the
 * caller falls through to its normal pipeline. Audited per message.
 */
export async function answerPairedBusinessMessage(db, redeemedBy, text, deps = {}) {
  const row = pairedBusinessForIdentity(db, redeemedBy);
  if (!row) return null;
  if (row.payment_status !== "paid" && !row.payment_override_by) {
    return {
      ok: false, error: "customer_entry_unavailable", business_id: row.business_id,
      slug: row.slug, redeemed_by: String(redeemedBy).slice(0, 200),
      answer: "This business link isn't active right now. Please check the link and try again.",
    };
  }
  const question = String(text || "").trim().slice(0, 1000);
  if (!question) return null;
  const actor = { operatorId: row.operator_id, userId: String(redeemedBy).slice(0, 200) };
  // A pairing code embedded in a paired message is swallowed here too:
  // it must never reach the agent or be persisted as an escalation.
  if (containsPairingCodeText(question)) {
    const result = fail("pairing_code_swallowed", {
      business_id: row.business_id,
      answer: "Pairing codes are only accepted as a private /start command. This message was not processed.",
    });
    audit(db, actor, "concord.ops.pairing.message", row.business_id, result, deps,
      { throttleKey: `paired-code|${actor.userId}` });
    return { ...result, slug: row.slug, redeemed_by: actor.userId };
  }
  if (!pairedRateLimitOk(actor.userId, deps)) {
    const result = fail("rate_limited", {
      business_id: row.business_id,
      answer: "Too many messages right now — please wait a minute and try again.",
    });
    audit(db, actor, "concord.ops.pairing.message", row.business_id, result, deps,
      { throttleKey: `paired-rate|${actor.userId}` });
    return { ...result, slug: row.slug, redeemed_by: actor.userId };
  }
  const result = await agentTest(db, actor, { business_id: row.business_id, question }, deps, { alertEscalations: true, askerIdentity: actor.userId });
  audit(db, actor, "concord.ops.pairing.message", row.business_id, result, deps);
  return { ...result, slug: row.slug, redeemed_by: actor.userId };
}

// ── Customer routing ─────────────────────────────────────────────────────
// A customer enters through the per-business deep link
// (/start biz_<slug> on the shared bot; branded mode changes the
// agent's name/greeting, not the entry). The route binds that customer
// identity to exactly one business — re-entering through another
// business's link switches it — and later private messages answer
// through that business's agent under the same honesty, never-say,
// escalation, audit, and rate-limit rules as the paired owner path.
// Entry requires the same payment/override gate as pairing: an unpaid
// business has no live customer agent.

const CUSTOMER_START_RE = /^\s*\/start(?:@[A-Za-z0-9_]+)?\s+biz_([a-z0-9][a-z0-9-]{0,79})\s*$/;

export function isCustomerStartText(text) {
  return CUSTOMER_START_RE.test(String(text || ""));
}

function customerBusinessActive(row) {
  return !!row && (row.payment_status === "paid" || !!row.payment_override_by);
}

/**
 * Handle a customer deep-link start. Returns null when the text is not
 * a customer start, so the caller falls through. Audited; unknown or
 * inactive slugs get one indistinguishable refusal (no enumeration of
 * which businesses exist or their payment state).
 */
export function handleCustomerStart(db, text, { customerId } = {}, deps = {}) {
  const match = CUSTOMER_START_RE.exec(String(text || ""));
  if (!match) return null;
  ensureOpsSchema(db);
  const identity = customerId ? String(customerId).slice(0, 200) : null;
  if (identity && !pairedRateLimitOk(`customer-start:${identity}`, deps)) {
    const result = fail("rate_limited", {
      answer: "Too many messages right now — please wait a minute and try again.",
    });
    audit(db, { operatorId: null, userId: identity }, "concord.ops.customer.start", null, result, deps,
      { throttleKey: `customer-start-rate|${identity}` });
    return result;
  }
  const row = db.prepare("SELECT * FROM ops_businesses WHERE slug = ?").get(match[1]) || null;
  const actor = { operatorId: row?.operator_id || null, userId: identity };
  if (!identity || !customerBusinessActive(row)) {
    // A failed switch clears any previous route: the next message
    // must not silently go to the earlier business.
    if (identity) {
      try { db.prepare("DELETE FROM ops_customer_routes WHERE identity = ?").run(identity); } catch { /* refusal stands */ }
    }
    const result = fail("customer_entry_unavailable", {
      answer: "That business link isn't active right now. Please check the link and try again.",
    });
    audit(db, actor, "concord.ops.customer.start", row?.business_id || null, result, deps,
      { throttleKey: `customer-start|${identity || "anon"}` });
    return result;
  }
  const ts = nowSec(deps);
  db.prepare(
    `INSERT INTO ops_customer_routes (identity, business_id, operator_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(identity) DO UPDATE SET business_id = excluded.business_id,
       operator_id = excluded.operator_id, updated_at = excluded.updated_at`,
  ).run(identity, row.business_id, row.operator_id, ts, ts);
  const business = publicBusiness(row);
  const greeting = business.config?.greeting
    || `Hi, you're chatting with ${business.config?.branded_name || business.name}. Ask me anything about the business.`;
  const result = {
    ok: true,
    business_id: capField(row.business_id, 64),
    slug: capField(row.slug, 80),
    answer: applyNeverSay(greeting, business.config?.never_say || []).slice(0, 4000),
  };
  audit(db, actor, "concord.ops.customer.start", row.business_id, result, deps);
  return result;
}

/** The business a customer identity is currently routed to, or null. */
export function customerBusinessForIdentity(db, customerId) {
  if (!db || !customerId) return null;
  ensureOpsSchema(db);
  return db.prepare(
    `SELECT b.* FROM ops_customer_routes r
       JOIN ops_businesses b ON b.business_id = r.business_id
      WHERE r.identity = ?`,
  ).get(String(customerId).slice(0, 200)) || null;
}

/**
 * Answer one customer message through the routed business's agent.
 * Returns null when the identity has no customer route (or the
 * business is no longer active), so the caller falls through.
 */
export async function answerCustomerBusinessMessage(db, customerId, text, deps = {}) {
  const row = customerBusinessForIdentity(db, customerId);
  if (!row) return null;
  if (!pairedRateLimitOk(`customer:${String(customerId).slice(0, 200)}`, deps)) {
    const actor = { operatorId: row.operator_id, userId: String(customerId).slice(0, 200) };
    const result = fail("rate_limited", {
      business_id: row.business_id,
      answer: "Too many messages right now — please wait a minute and try again.",
    });
    audit(db, actor, "concord.ops.customer.message", row.business_id, result, deps,
      { throttleKey: `customer-rate|${actor.userId}` });
    return { ...result, slug: row.slug };
  }
  if (!customerBusinessActive(row)) {
    const actor = { operatorId: row.operator_id, userId: String(customerId).slice(0, 200) };
    const result = fail("customer_entry_unavailable", {
      business_id: row.business_id,
      answer: "This business link isn't active right now. Please check the link and try again.",
    });
    audit(db, actor, "concord.ops.customer.message", row.business_id, result, deps,
      { throttleKey: `customer-inactive|${actor.userId}` });
    return { ...result, slug: row.slug };
  }
  const question = String(text || "").trim().slice(0, 1000);
  if (!question) return null;
  const actor = { operatorId: row.operator_id, userId: String(customerId).slice(0, 200) };
  if (containsPairingCodeText(question)) {
    const result = fail("pairing_code_swallowed", {
      business_id: row.business_id,
      answer: "That code can't be used here. This message was not processed.",
    });
    audit(db, actor, "concord.ops.customer.message", row.business_id, result, deps,
      { throttleKey: `customer-code|${actor.userId}` });
    return { ...result, slug: row.slug };
  }
  const result = await agentTest(db, actor, { business_id: row.business_id, question }, deps,
    { alertEscalations: true, askerIdentity: actor.userId });
  audit(db, actor, "concord.ops.customer.message", row.business_id, result, deps);
  return { ...result, slug: row.slug };
}

// Minimal argument-shape validation mirroring the MCP input schemas.
// The SDK rejects malformed calls before the tool handler runs, so
// without this pre-check those rejections would leave no audit row;
// the host audits a failure here and still lets the SDK answer.
const OPS_ARG_SPECS = {
  "concord.ops.business.create": { required: { name: "string", type: "string", owner_contact: "object", escalation_contact: "object" }, hours: ["string", "object"] },
  "concord.ops.business.list": { optional: { limit: "int", offset: "int" } },
  "concord.ops.agent.configure": {
    required: { business_id: "string" },
    optional: { mode: "mode", branded_name: "nullable-string", greeting: "nullable-string", avatar_url: "nullable-string", tone: "nullable-string", never_say: "nullable-string-array" },
  },
  "concord.ops.knowledge.add": {
    required: { business_id: "string" },
    optional: { text: "string", url: "string", file: "object" },
  },
  "concord.ops.agent.test": { required: { business_id: "string", question: "string" } },
  "concord.ops.checkout.link": {
    required: { business_id: "string", plan: "string" },
    optional: { add_ons: "string-array" },
  },
  "concord.ops.pairing.issue": { required: { business_id: "string" } },
  "concord.ops.status": { required: { business_id: "string" } },
};

function argTypeOk(value, kind) {
  switch (kind) {
    case "string": return typeof value === "string";
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "int": return Number.isInteger(value);
    case "mode": return value === "shared" || value === "branded";
    case "object": return !!value && typeof value === "object" && !Array.isArray(value);
    case "nullable-string": return value === null || typeof value === "string";
    case "string-array": return Array.isArray(value) && value.every((v) => typeof v === "string");
    case "nullable-string-array":
      return value === null || (Array.isArray(value) && value.every((v) => typeof v === "string"));
    default: return true;
  }
}

/**
 * Validate provisioning tool arguments against the advertised schema
 * shapes. Returns { ok: true } or { ok: false, error } where error is
 * "invalid_arguments" (SDK would reject) or "unknown_tool".
 */
export function validateOpsToolArgs(toolName, args) {
  const spec = OPS_ARG_SPECS[toolName];
  if (!spec) return { ok: false, error: "unknown_tool" };
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return { ok: false, error: "invalid_arguments" };
  }
  for (const [field, kind] of Object.entries(spec.required || {})) {
    if (!argTypeOk(args[field], kind)) return { ok: false, error: "invalid_arguments" };
  }
  for (const [field, kind] of Object.entries(spec.optional || {})) {
    if (args[field] !== undefined && !argTypeOk(args[field], kind)) {
      return { ok: false, error: "invalid_arguments" };
    }
  }
  if (spec.hours && !spec.hours.some((kind) => argTypeOk(args.hours, kind))) {
    return { ok: false, error: "invalid_arguments" };
  }
  // Nested shapes, mirroring the zod schemas field by field: every
  // shape the SDK would reject must be audited, including inside
  // contact objects, the hours record, and the file payload. (Zod
  // strips unknown keys, so extra fields are not rejections and are
  // not flagged here either.)
  const invalid = { ok: false, error: "invalid_arguments" };
  const nestedStringsOk = (obj, fields) => fields.every(
    (field) => obj[field] === undefined || typeof obj[field] === "string",
  );
  if (toolName === "concord.ops.business.create") {
    for (const contact of [args.owner_contact, args.escalation_contact]) {
      if (!nestedStringsOk(contact, ["name", "email", "phone"])) return invalid;
    }
    if (args.hours && typeof args.hours === "object") {
      // z.record(z.string(), z.string()): arrays and non-string
      // values are SDK rejections.
      if (Array.isArray(args.hours)) return invalid;
      if (!Object.values(args.hours).every((v) => typeof v === "string")) return invalid;
    }
  }
  if (toolName === "concord.ops.knowledge.add" && args.file !== undefined) {
    if (!nestedStringsOk(args.file, ["name", "content", "content_base64", "content_type"])) {
      return invalid;
    }
  }
  return { ok: true };
}
