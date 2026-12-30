/**
 * Pre-launch traffic protection: capacity gate, waitlist capture, and
 * founder sign-up / return-visit counts.
 *
 * The capacity gate is OFF unless CONCORD_CAPACITY_GATE is exactly "1".
 * When on, anonymous account creation is routed to /packed; signed-in
 * users are never blocked by it. Waitlist rows are the only new data:
 * a contact the visitor typed, its kind, a hashed IP for rate limiting,
 * and timestamps. No email is sent by this module and nothing here
 * claims otherwise.
 */
import { createHmac, randomBytes } from "node:crypto";

// Short shared-cache lifetime for public previews: if a track stops
// being public or unpriced, a cached preview copy ages out within the
// hour even when no purge endpoint is configured (see below).
export const PUBLIC_AUDIO_CACHE_CONTROL =
  "public, max-age=300, s-maxage=3600, stale-while-revalidate=300";
export const PRIVATE_CACHE_CONTROL = "private, no-store";
export const PREVIEW_CACHE_PURGE_URL_ENV = "CONCORD_PREVIEW_CACHE_PURGE_URL";

/**
 * Best-effort purge of one media preview URL from a shared cache.
 * No-op unless CONCORD_PREVIEW_CACHE_PURGE_URL names an http(s)
 * endpoint; when set, it receives POST {"paths":["/api/media/<id>/preview"]}.
 * The request carries no credentials, so the operator must keep that
 * endpoint network-restricted or authenticated by other means; never
 * point it at a publicly reachable, unauthenticated purge route.
 * Never rejects and never blocks the caller for long: failures are
 * logged and reported in the result, the short cache lifetime above
 * is the fallback.
 */
export async function purgePreviewCache(mediaId, { env = process.env, fetchImpl = globalThis.fetch, logger = console } = {}) {
  const warn = (message, details) => {
    try { logger?.warn?.(message, details); } catch { /* a broken logger must not break the purge */ }
  };
  let endpoint;
  try {
    endpoint = env?.[PREVIEW_CACHE_PURGE_URL_ENV];
  } catch (err) {
    warn("[preview-cache] purge endpoint unreadable", { err: err?.message });
    return { ok: false, skipped: false, error: "invalid purge endpoint" };
  }
  if (!mediaId || !endpoint) return { ok: true, skipped: true };
  let url;
  try {
    url = new URL(endpoint);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("unsupported protocol");
  } catch (err) {
    warn("[preview-cache] purge endpoint invalid", { err: err?.message });
    return { ok: false, skipped: false, error: "invalid purge endpoint" };
  }
  try {
    const res = await fetchImpl(url.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paths: [`/api/media/${encodeURIComponent(mediaId)}/preview`] }),
      signal: AbortSignal.timeout(2000),
    });
    if (res && res.ok === false) throw new Error(`purge endpoint answered ${res.status}`);
    return { ok: true, skipped: false };
  } catch (err) {
    warn("[preview-cache] purge failed", { mediaId, err: err?.message });
    return { ok: false, skipped: false, error: err?.message || "purge failed" };
  }
}
export const CAPACITY_GATE_ENV = "CONCORD_CAPACITY_GATE";
export const WAITLIST_PATH = "/packed";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const HANDLE_RE = /^@?[a-zA-Z0-9_.-]{2,40}$/;
export const WAITLIST_RATE_LIMIT_PER_HOUR = 10;

export function capacityGateEnabled(env = process.env) {
  return env?.[CAPACITY_GATE_ENV] === "1";
}

/** True when this request is a new anonymous sign-up the gate should route. */
export function capacityGateBlocks(req, env = process.env) {
  return capacityGateEnabled(env) && !req?.user?.id;
}

export function normalizeWaitlistContact(raw) {
  if (typeof raw !== "string") return null;
  const contact = raw.trim();
  if (!contact || contact.length > 254) return null;
  if (EMAIL_RE.test(contact)) {
    return { contact: contact.toLowerCase(), kind: "email" };
  }
  if (HANDLE_RE.test(contact) && !contact.includes("..")) {
    return { contact: `@${contact.replace(/^@/, "").toLowerCase()}`, kind: "handle" };
  }
  return null;
}

// Salted HMAC, never a bare hash: an unsalted SHA-256 of an IPv4
// address is reversible by enumeration. The salt comes from
// CONCORD_WAITLIST_IP_SALT when set (stable rate buckets across
// restarts); otherwise a per-process random salt, which resets rate
// buckets on restart but never stores a reversible IP.
const _processIpSalt = randomBytes(32);
function hashIp(ip, env = process.env) {
  const salt = env?.CONCORD_WAITLIST_IP_SALT || _processIpSalt;
  return createHmac("sha256", salt).update(String(ip || "unknown")).digest("hex");
}

export function ensureWaitlistTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS launch_waitlist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      contact TEXT NOT NULL UNIQUE,
      contact_kind TEXT NOT NULL CHECK (contact_kind IN ('email', 'handle')),
      ip_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_launch_waitlist_ip_created
      ON launch_waitlist (ip_hash, created_at);
  `);
}

/**
 * Capture one waitlist contact. Idempotent per normalized contact: a
 * repeat join answers already:true and writes nothing. Rate limited per
 * hashed IP per rolling hour; repeat joins of an existing contact do
 * not consume the budget.
 */
export function joinWaitlist(db, { contact, ip, now = new Date() } = {}) {
  const normalized = normalizeWaitlistContact(contact);
  if (!normalized) {
    return { ok: false, status: 400, error: "Enter an email address or a handle." };
  }
  if (!db || typeof db.prepare !== "function") {
    return { ok: false, status: 503, error: "Waitlist is unavailable right now." };
  }
  ensureWaitlistTable(db);
  const ipHash = hashIp(ip);
  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
  // Check-and-insert in one immediate transaction so concurrent joins
  // cannot race past the rate limit or double-insert.
  const run = db.transaction(() => {
    // Rate limit BEFORE the existing-contact check: otherwise a caller
    // who fills their bucket can enumerate the list (existing -> 200,
    // absent -> 429). At the limit every join answers 429 alike.
    const recent = db.prepare(
      "SELECT COUNT(*) AS n FROM launch_waitlist WHERE ip_hash = ? AND created_at >= ?",
    ).get(ipHash, hourAgo);
    if (Number(recent?.n || 0) >= WAITLIST_RATE_LIMIT_PER_HOUR) {
      return { ok: false, status: 429, error: "Too many waitlist joins from this network. Try again later." };
    }
    const existing = db.prepare("SELECT id FROM launch_waitlist WHERE contact = ?").get(normalized.contact);
    if (existing) return { ok: true, status: 200, already: true };
    const inserted = db.prepare(
      "INSERT OR IGNORE INTO launch_waitlist (contact, contact_kind, ip_hash, created_at) VALUES (?, ?, ?, ?)",
    ).run(normalized.contact, normalized.kind, ipHash, now.toISOString());
    if (inserted.changes === 0) return { ok: true, status: 200, already: true };
    return { ok: true, status: 201, already: false };
  });
  return typeof run.immediate === "function" ? run.immediate() : run();
}

/**
 * Founder counts from the existing users/sessions tables, aggregated
 * in SQL so the page stays cheap during a traffic spike. Basis: UTC
 * calendar days; only rows with a parseable, non-future created_at
 * count in any bucket (today / 7d / all-time share that basis).
 * "Returning" means recorded activity (a session row or last_login_at)
 * on a later UTC calendar day than the sign-up day. Session rows are
 * pruned over time, so returning is a floor, not an exact lifetime
 * count — the basis string says so wherever it is shown. Agent
 * accounts are not sign-ups and are excluded when the column exists.
 */
export function founderStats(db, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const sevenDaysAgo = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000)
    .toISOString().slice(0, 10);
  const hasAgentCol = (() => {
    try {
      return db.prepare("PRAGMA table_info(users)").all().some((c) => c.name === "is_agent");
    } catch { return false; }
  })();
  const human = hasAgentCol ? "AND COALESCE(u.is_agent, 0) = 0" : "";
  const valid = "date(u.created_at) IS NOT NULL AND date(u.created_at) <= date(?)";
  const counts = db.prepare(`
    SELECT
      SUM(CASE WHEN date(u.created_at) = date(?) THEN 1 ELSE 0 END) AS today,
      SUM(CASE WHEN date(u.created_at) BETWEEN date(?) AND date(?) THEN 1 ELSE 0 END) AS last7,
      COUNT(*) AS all_time
    FROM users u WHERE ${valid} ${human}
  `).get(today, sevenDaysAgo, today, today);
  let returning = 0;
  try {
    returning = db.prepare(`
      SELECT COUNT(*) AS n FROM users u
      WHERE ${valid} ${human} AND (
        date(u.last_login_at) > date(u.created_at)
        OR EXISTS (
          SELECT 1 FROM sessions s
          WHERE s.user_id = u.id AND date(s.created_at) > date(u.created_at)
        )
      )
    `).get(today).n;
  } catch {
    returning = db.prepare(`
      SELECT COUNT(*) AS n FROM users u
      WHERE ${valid} ${human} AND date(u.last_login_at) > date(u.created_at)
    `).get(today).n;
  }
  return {
    basis: "UTC calendar days; activity from sessions.created_at and users.last_login_at",
    signups: {
      today: Number(counts?.today || 0),
      last7Days: Number(counts?.last7 || 0),
      allTime: Number(counts?.all_time || 0),
    },
    returningUsers: Number(returning || 0),
    generatedAt: now.toISOString(),
  };
}
