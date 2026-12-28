// @sync-fs-ok: append-only audit log requires synchronous write for compliance ordering
/**
 * @fileoverview Standalone audit-logging module for the Concord server.
 *
 * Provides structured audit logging with:
 *   - In-memory ring buffer (last 10,000 entries)
 *   - Append-only audit.log file on disk
 *   - Hash-chained entries (seq + prevHash + hash) so edits, deletions, or
 *     reordering of recorded entries are detectable with verifyAuditChain.
 *     The hash covers the exact serialized form of the entry (the entry is
 *     JSON round-tripped before hashing), so an entry verifies identically
 *     in memory and re-read from disk — undefined/Date/NaN metadata cannot
 *     drift between the two.
 *   - Truncation detection needs an anchor: a hash chain alone cannot
 *     detect head or tail truncation (any prefix / mid-chain slice is a
 *     valid chain). verifyAuditChain(entries, { anchor }) checks the last
 *     entry against a recorded head { seq, hash }, and
 *     { requireGenesis: true } checks the first entry is seq 1 chained to
 *     genesis. The current head is exposed via getAuditChainHead() and
 *     persisted to a sidecar anchor file (audit.log.head.json) on every
 *     write; record it somewhere the log writer cannot rewrite for real
 *     truncation evidence. On resume, if the sidecar is ahead of the log
 *     tail (tail truncated), the chain continues from the anchor so the
 *     gap stays detectable instead of silently forking.
 *   - Single-writer discipline: appends hold an exclusive lockfile
 *     (audit.log.lock) and re-read the on-disk tail under the lock, so
 *     concurrent processes extend one chain instead of forking it. The
 *     tail-resume window expands until a complete chained line is found,
 *     however large a single entry is.
 *     Entries written before chaining was introduced carry no hash and
 *     verify as "unchained_entry" — they are legacy records, not silently
 *     upgraded.
 *   - Query helpers: by actor, action type, time range, target
 *
 * Usage:
 *   import { logAudit, getAuditLog, getAuditLogForUser } from "../lib/audit-logger.js";
 *   logAudit("user-123", "dtu.delete", "dtu-456", { ip: req.ip, reason: "spam" });
 */

import fs from "fs";
import path from "path";
import crypto from "crypto";

// ── Ring buffer ────────────────────────────────────────────────────────────────
const RING_MAX = 10_000;
const ring = [];           // newest at the end
let nextSlot = 0;          // write cursor (once ring is full)
let ringFull = false;

// ── File log ───────────────────────────────────────────────────────────────────
const LOG_DIR  = process.env.AUDIT_LOG_DIR || path.resolve(process.cwd(), "data");
const LOG_FILE = path.join(LOG_DIR, "audit.log");
const ANCHOR_FILE = `${LOG_FILE}.head.json`;
const LOCK_FILE = `${LOG_FILE}.lock`;

function ensureDir() {
  if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
}

// ── Hash chain ───────────────────────────────────────────────────────────────
export const AUDIT_GENESIS_HASH = "0".repeat(64);
let _chainSeq = 0;
let _chainHead = AUDIT_GENESIS_HASH;
let _chainResumed = false;
let _lastFileSize = -1;

/**
 * Stable JSON with exact JSON.stringify semantics: object keys sorted,
 * undefined/function/symbol values dropped from objects and nulled in
 * arrays, Date (toJSON) honoured, NaN/Infinity nulled. Hashing this form
 * means the hash covers what actually lands on disk.
 */
function canonical(value) {
  if (value !== null && typeof value === "object" && typeof value.toJSON === "function") {
    return canonical(value.toJSON());
  }
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value); // undefined for undefined/function/symbol
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonical(v) ?? "null").join(",")}]`;
  }
  const parts = [];
  for (const k of Object.keys(value).sort()) {
    const c = canonical(value[k]);
    if (c !== undefined) parts.push(`${JSON.stringify(k)}:${c}`);
  }
  return `{${parts.join(",")}}`;
}

function entryHash(entry) {
  const { hash: _hash, ...rest } = entry;
  return crypto.createHash("sha256").update(`${entry.prevHash}\n${canonical(rest)}`).digest("hex");
}

/** Last chained entry in the file, expanding the tail window as needed. */
function readTailEntry() {
  let stat;
  try {
    stat = fs.statSync(LOG_FILE);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.size === 0) return null;
  let window = Math.min(stat.size, 256 * 1024);
  for (;;) {
    const buf = Buffer.alloc(window);
    const fd = fs.openSync(LOG_FILE, "r");
    try { fs.readSync(fd, buf, 0, window, stat.size - window); } finally { fs.closeSync(fd); }
    const lines = buf.toString("utf8").split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i]) continue;
      try {
        const last = JSON.parse(lines[i]);
        if (last && typeof last.hash === "string" && Number.isInteger(last.seq)) {
          return last;
        }
      } catch { /* partial line; keep walking */ }
    }
    if (window >= stat.size) return null;
    window = Math.min(stat.size, window * 4);
  }
}

function readAnchor() {
  try {
    const anchor = JSON.parse(fs.readFileSync(ANCHOR_FILE, "utf8"));
    if (anchor && Number.isInteger(anchor.seq) && typeof anchor.hash === "string") return anchor;
  } catch { /* no anchor yet */ }
  return null;
}

/** Persisted chain head anchor (audit.log.head.json), or null. */
export function getAuditAnchor() {
  return readAnchor();
}

function writeAnchor(seq, hash) {
  try {
    const tmp = `${ANCHOR_FILE}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify({ seq, hash }));
    fs.renameSync(tmp, ANCHOR_FILE);
  } catch (err) {
    console.error("[audit-logger] could not write anchor:", err.message);
  }
}

/**
 * Adopt the on-disk chain head. Called under the write lock before every
 * append when the file changed since our last write, so a second process
 * extending the log is continued, never forked. If the anchor sidecar is
 * ahead of the log tail, the tail was truncated: continue from the
 * anchor so the missing entries remain a detectable gap.
 */
function syncChainFromDisk() {
  let size = 0;
  try { size = fs.statSync(LOG_FILE).size; } catch { size = 0; }
  if (_chainResumed && size === _lastFileSize) return;
  _chainResumed = true;
  const tail = readTailEntry();
  const anchor = readAnchor();
  if (anchor && (!tail || anchor.seq > tail.seq)) {
    _chainSeq = anchor.seq;
    _chainHead = anchor.hash;
  } else if (tail) {
    _chainSeq = tail.seq;
    _chainHead = tail.hash;
  } else if (_lastFileSize === -1) {
    _chainSeq = 0;
    _chainHead = AUDIT_GENESIS_HASH;
  }
  _lastFileSize = size;
}

// ── Single-writer lock ───────────────────────────────────────────────────────
// Exclusive lockfile around tail-sync + append + anchor update. Synchronous
// spin with a bounded wait. Ownership (audit R3): the lockfile carries
// "pid:token"; release unlinks only when the token is still ours, so a
// writer whose lock was stolen can never delete the new owner's lock.
// A lock is stolen only when it is stale AND its owner pid is dead (or
// unparseable) — a live writer stalled on disk keeps its lock — and the
// steal is an atomic rename whose contents are re-verified before the
// lock is dropped, so two stealers cannot both win and a fresh lock
// that raced in is restored, not deleted. On timeout the caller gets a
// degraded, explicitly-unpersisted entry (logAudit) instead of a throw
// into the request path; the chain is never forked to make progress.
const LOCK_STALE_MS = 30_000;

function lockTimeoutMs() {
  const n = Number(process.env.AUDIT_LOCK_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 10_000;
}

function parseLockContent(raw) {
  const m = /^(\d+)(?::([A-Za-z0-9-]+))?$/.exec(String(raw || "").trim());
  if (!m) return { pid: null, token: null };
  return { pid: Number(m[1]), token: m[2] || null };
}

function pidAlive(pid) {
  if (!pid || pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM"; // exists but not ours to signal
  }
}

/** Atomically steal a stale, dead-owner lock. True when the way is clear. */
function tryStealStaleLock() {
  let stat;
  let content;
  try {
    stat = fs.statSync(LOCK_FILE);
    content = fs.readFileSync(LOCK_FILE, "utf8");
  } catch {
    return true; // vanished; retry acquire
  }
  if (Date.now() - stat.mtimeMs <= LOCK_STALE_MS) return false;
  const { pid } = parseLockContent(content);
  if (pid && pidAlive(pid)) return false; // live writer, however slow
  const trash = `${LOCK_FILE}.stale-${process.pid}-${crypto.randomUUID()}`;
  try {
    fs.renameSync(LOCK_FILE, trash); // atomic: exactly one stealer wins
  } catch {
    return true; // someone else moved it; retry acquire
  }
  // Re-verify what we actually moved: if a fresh lock raced in between
  // our stat and the rename, put it back instead of deleting it.
  try {
    const movedStat = fs.statSync(trash);
    const moved = parseLockContent(fs.readFileSync(trash, "utf8"));
    const stillStale = Date.now() - movedStat.mtimeMs > LOCK_STALE_MS;
    if (!stillStale || (moved.pid && pidAlive(moved.pid))) {
      try { fs.linkSync(trash, LOCK_FILE); } catch { /* a newer lock exists */ }
      try { fs.unlinkSync(trash); } catch { /* already gone */ }
      return false;
    }
  } catch { /* trash unreadable; dropping it is the steal */ }
  try { fs.unlinkSync(trash); } catch { /* already gone */ }
  return true;
}

function acquireLock() {
  ensureDir();
  const deadline = Date.now() + lockTimeoutMs();
  const token = crypto.randomUUID();
  for (;;) {
    try {
      const fd = fs.openSync(LOCK_FILE, "wx");
      fs.writeSync(fd, `${process.pid}:${token}`);
      return { fd, token };
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      if (tryStealStaleLock()) continue;
      if (Date.now() >= deadline) {
        const timeout = new Error("[audit-logger] timed out waiting for audit log write lock");
        timeout.code = "AUDIT_LOCK_TIMEOUT";
        throw timeout;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
}

function releaseLock(held) {
  if (!held) return;
  try { fs.closeSync(held.fd); } catch { /* already closed */ }
  // Ownership: only unlink when the lockfile still carries our token.
  try {
    const { token } = parseLockContent(fs.readFileSync(LOCK_FILE, "utf8"));
    if (token && token === held.token) fs.unlinkSync(LOCK_FILE);
  } catch { /* already gone */ }
}

/** Test seam (codebase idiom): lock ownership/stale/timeout pins. */
export const __lockInternalsForTests = { acquireLock, releaseLock, LOCK_FILE };

/**
 * Verify a sequence of audit entries (chronological order) against the
 * hash chain. Returns { ok:true, checked } or { ok:false, reason, index }.
 * The first entry may start mid-chain (its prevHash is taken as given);
 * every later entry must link to its predecessor, and every entry's hash
 * must recompute from its contents.
 *
 * Truncation is only detectable against something outside the slice:
 * pass { anchor: { seq, hash } } (a previously recorded head, e.g. from
 * getAuditChainHead()/getAuditAnchor()) to detect tail truncation, and
 * { requireGenesis: true } to detect head truncation of a full log.
 * Without them, a truncated log verifies as a valid shorter chain — that
 * is a property of hash chains, not a bug this function can paper over.
 */
export function verifyAuditChain(entries, opts = {}) {
  const list = Array.isArray(entries) ? entries : [];
  if (opts.requireGenesis) {
    const first = list[0];
    if (!first || first.seq !== 1 || first.prevHash !== AUDIT_GENESIS_HASH) {
      return { ok: false, reason: "missing_genesis", index: 0, checked: 0 };
    }
  }
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!e || typeof e.hash !== "string" || typeof e.prevHash !== "string") {
      return { ok: false, reason: "unchained_entry", index: i, checked: i };
    }
    if (i > 0 && e.prevHash !== list[i - 1].hash) {
      return { ok: false, reason: "broken_link", index: i, checked: i };
    }
    if (i > 0 && Number.isInteger(e.seq) && Number.isInteger(list[i - 1].seq)
        && e.seq !== list[i - 1].seq + 1) {
      return { ok: false, reason: "sequence_gap", index: i, checked: i };
    }
    if (entryHash(e) !== e.hash) {
      return { ok: false, reason: "hash_mismatch", index: i, checked: i };
    }
  }
  if (opts.anchor) {
    const last = list[list.length - 1];
    if (!last || last.seq !== opts.anchor.seq || last.hash !== opts.anchor.hash) {
      return { ok: false, reason: "head_mismatch", index: list.length - 1, checked: list.length };
    }
  }
  return { ok: true, checked: list.length };
}

/** Current chain head (seq + hash) for status surfaces / anchoring. */
export function getAuditChainHead() {
  let held;
  try {
    held = acquireLock();
  } catch (err) {
    if (err.code === "AUDIT_LOCK_TIMEOUT") {
      return { seq: _chainSeq, hash: _chainHead, degraded: "audit_lock_timeout" };
    }
    throw err;
  }
  try {
    syncChainFromDisk();
    return { seq: _chainSeq, hash: _chainHead };
  } finally {
    releaseLock(held);
  }
}

// ── Core API ───────────────────────────────────────────────────────────────────

/**
 * Record an audit event.
 *
 * @param {string}  actor    - User ID or system identifier that performed the action.
 * @param {string}  action   - Dot-namespaced action (e.g. "dtu.delete", "auth.login", "economy.transfer").
 * @param {string}  target   - The entity the action was performed on (DTU ID, user ID, etc.).
 * @param {object}  [metadata={}] - Arbitrary extra context (ip, userAgent, reason, amount, ...).
 * @returns {object} The audit entry that was stored (exact serialized form).
 */
function ringInsert(entry) {
  if (!ringFull) {
    ring.push(entry);
    if (ring.length >= RING_MAX) ringFull = true;
  } else {
    ring[nextSlot] = entry;
    nextSlot = (nextSlot + 1) % RING_MAX;
  }
}

export function logAudit(actor, action, target, metadata = {}) {
  let held;
  try {
    held = acquireLock();
  } catch (err) {
    if (err.code !== "AUDIT_LOCK_TIMEOUT") throw err;
    // Degrade explicitly (audit R3): never throw into the caller, never
    // fork the chain. The entry is ring-buffered and marked
    // unpersisted so the loss is visible, not silent.
    const degraded = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      actor: actor ?? "system",
      action,
      target: target ?? null,
      metadata: { ...metadata },
      ip: metadata.ip || null,
      persisted: false,
      degraded: "audit_lock_timeout",
    };
    console.error("[audit-logger] lock timeout — entry not persisted:", action);
    ringInsert(degraded);
    return degraded;
  }
  let entry;
  try {
    syncChainFromDisk();
    // JSON round-trip BEFORE hashing: the hash covers the exact form that
    // lands on disk, so undefined/Date/NaN metadata cannot make the
    // in-memory entry verify while the disk entry fails.
    entry = JSON.parse(JSON.stringify({
      id:        crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      actor:     actor ?? "system",
      action,
      target:    target ?? null,
      metadata:  { ...metadata },
      ip:        metadata.ip || null,
      seq:       _chainSeq + 1,
      prevHash:  _chainHead,
    }));
    entry.hash = entryHash(entry);
    fs.appendFileSync(LOG_FILE, `${JSON.stringify(entry)}\n`, "utf8");
    _chainSeq = entry.seq;
    _chainHead = entry.hash;
    try { _lastFileSize = fs.statSync(LOG_FILE).size; } catch { _lastFileSize = -1; }
    writeAnchor(entry.seq, entry.hash);
  } finally {
    releaseLock(held);
  }

  ringInsert(entry);
  return entry;
}

/**
 * Query audit entries from the ring buffer.
 *
 * @param {object}  [filters={}]
 * @param {string}  [filters.actor]      - Exact match on actor.
 * @param {string}  [filters.action]     - Exact match on action (e.g. "dtu.delete").
 * @param {string}  [filters.target]     - Exact match on target.
 * @param {string}  [filters.startDate]  - ISO date; entries >= this timestamp.
 * @param {string}  [filters.endDate]    - ISO date; entries <= this timestamp.
 * @param {number}  [filters.limit=50]   - Max entries to return.
 * @param {number}  [filters.offset=0]   - Entries to skip (for pagination).
 * @returns {{ entries: object[], total: number, limit: number, offset: number }}
 */
export function getAuditLog(filters = {}) {
  const { actor, action, target, startDate, endDate, limit = 50, offset = 0 } = filters;
  let ordered;
  if (!ringFull) {
    ordered = ring;
  } else {
    ordered = ring.slice(nextSlot).concat(ring.slice(0, nextSlot));
  }
  const matches = [];
  for (let i = ordered.length - 1; i >= 0; i--) {
    const e = ordered[i];
    if (actor    && e.actor  !== actor)  continue;
    if (action   && e.action !== action) continue;
    if (target   && e.target !== target) continue;
    if (startDate && e.timestamp < startDate) continue;
    if (endDate   && e.timestamp > endDate)   continue;
    matches.push(e);
  }
  const total = matches.length;
  const page  = matches.slice(offset, offset + limit);
  return { entries: page, total, limit, offset };
}

/**
 * Convenience wrapper: return all audit entries where the actor is `userId`.
 *
 * @param {string} userId
 * @param {object} [opts]          - Same filter/pagination fields as getAuditLog (minus actor).
 * @returns {{ entries: object[], total: number, limit: number, offset: number }}
 */
export function getAuditLogForUser(userId, opts = {}) {
  return getAuditLog({ ...opts, actor: userId });
}
