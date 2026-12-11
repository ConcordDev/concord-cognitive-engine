/**
 * Public share links for sounds in a user's Studio library.
 *
 * The owner of an audio DTU makes a link; anyone holding the link can listen
 * to and download that one file without a Concord account. The token is the
 * only access control: 18 random bytes (144 bits), one row per link, and the
 * owner can revoke it at any time. A link stops working if the DTU is gone,
 * changes owner, loses its file, or is put up for sale (a priced item is
 * shared through its Market page, never as a free file).
 *
 * Storage is a small store interface so the logic can be tested without
 * SQLite: createSqliteShareStore(db) for the server, createMemoryShareStore()
 * for tests.
 */

import crypto from "crypto";
import { artListingPrice, artOwnerId } from "./art-paywall.js";

export const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{22,64}$/;
/** How many live links one owner may hold, so the table can't be filled by one account. */
export const MAX_LINKS_PER_OWNER = 500;

export function newShareToken() {
  return crypto.randomBytes(18).toString("base64url");
}

const AUDIO_EXT = /\.(wav|wave|flac|mp3|ogg|oga|opus|m4a|aac|aif|aiff|mid|midi)$/i;

/** Why a DTU can't get a public link, or null when it can. */
export function shareBlocker(dtu) {
  const a = dtu?.artifact;
  if (!a || typeof a !== "object") return "no_file";
  const type = String(a.type || "").toLowerCase();
  const name = String(a.filename || "");
  const isAudio = type.startsWith("audio/") || type === "application/x-midi" || AUDIO_EXT.test(name);
  if (!isAudio) return "not_audio";
  if (artListingPrice(dtu) > 0) return "for_sale";
  return null;
}

const BLOCKER_TEXT = {
  no_file: "This sound has no file attached yet.",
  not_audio: "Only audio and MIDI files can be shared this way.",
  for_sale: "This sound is for sale, so share its store page instead of a free link.",
};

export function shareBlockerText(code) {
  return BLOCKER_TEXT[code] || "This sound can't be shared.";
}

function sameOwner(dtu, userId) {
  const owner = artOwnerId(dtu);
  return !!(owner && userId && String(owner) === String(userId));
}

// ── Stores ──────────────────────────────────────────────────────────────────

export function createSqliteShareStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS route_studio_shares (
      token       TEXT PRIMARY KEY,
      dtu_id      TEXT NOT NULL,
      owner_id    TEXT NOT NULL,
      created_at  TEXT NOT NULL,
      revoked_at  TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_route_studio_shares_owner ON route_studio_shares (owner_id, dtu_id);
  `);
  const q = {
    active: db.prepare("SELECT token, dtu_id, owner_id, created_at, revoked_at FROM route_studio_shares WHERE dtu_id = ? AND owner_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1"),
    insert: db.prepare("INSERT INTO route_studio_shares (token, dtu_id, owner_id, created_at) VALUES (?, ?, ?, ?)"),
    get: db.prepare("SELECT token, dtu_id, owner_id, created_at, revoked_at FROM route_studio_shares WHERE token = ?"),
    revoke: db.prepare("UPDATE route_studio_shares SET revoked_at = ? WHERE token = ? AND owner_id = ? AND revoked_at IS NULL"),
    list: db.prepare("SELECT token, dtu_id, owner_id, created_at, revoked_at FROM route_studio_shares WHERE owner_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT ?"),
    count: db.prepare("SELECT COUNT(*) AS n FROM route_studio_shares WHERE owner_id = ? AND revoked_at IS NULL"),
  };
  return {
    findActive: (dtuId, ownerId) => q.active.get(dtuId, ownerId) || null,
    insert: (row) => { q.insert.run(row.token, row.dtu_id, row.owner_id, row.created_at); },
    get: (token) => q.get.get(token) || null,
    revoke: (token, ownerId, at) => q.revoke.run(at, token, ownerId).changes > 0,
    listActive: (ownerId, limit = MAX_LINKS_PER_OWNER) => q.list.all(ownerId, limit),
    countActive: (ownerId) => Number(q.count.get(ownerId)?.n || 0),
  };
}

export function createMemoryShareStore() {
  const rows = new Map();
  const live = (r) => !r.revoked_at;
  return {
    rows,
    findActive: (dtuId, ownerId) => [...rows.values()].filter((r) => r.dtu_id === dtuId && r.owner_id === ownerId && live(r)).at(-1) || null,
    insert: (row) => { rows.set(row.token, { ...row, revoked_at: null }); },
    get: (token) => rows.get(token) || null,
    revoke: (token, ownerId, at) => {
      const r = rows.get(token);
      if (!r || r.owner_id !== ownerId || !live(r)) return false;
      r.revoked_at = at;
      return true;
    },
    listActive: (ownerId, limit = MAX_LINKS_PER_OWNER) => [...rows.values()].filter((r) => r.owner_id === ownerId && live(r)).reverse().slice(0, limit),
    countActive: (ownerId) => [...rows.values()].filter((r) => r.owner_id === ownerId && live(r)).length,
  };
}

// ── Operations ─────────────────────────────────────────────────────────────

/**
 * Make (or return the existing) public link for one of the caller's sounds.
 * A DTU the caller doesn't own answers like a missing one, so an id can't be probed.
 */
export function createShareLink(store, { dtu, userId, now = () => new Date(), makeToken = newShareToken }) {
  if (!userId) return { ok: false, status: 401, error: "sign_in_required" };
  if (!dtu || !sameOwner(dtu, userId)) return { ok: false, status: 404, error: "not_found" };
  const blocker = shareBlocker(dtu);
  if (blocker) return { ok: false, status: 409, error: blocker, message: shareBlockerText(blocker) };
  const existing = store.findActive(String(dtu.id), String(userId));
  if (existing) return { ok: true, status: 200, token: existing.token, createdAt: existing.created_at, existing: true };
  if (store.countActive(String(userId)) >= MAX_LINKS_PER_OWNER) {
    return { ok: false, status: 429, error: "too_many_links", message: `You have ${MAX_LINKS_PER_OWNER} live links. Stop sharing some first.` };
  }
  const row = { token: makeToken(), dtu_id: String(dtu.id), owner_id: String(userId), created_at: now().toISOString() };
  store.insert(row);
  return { ok: true, status: 201, token: row.token, createdAt: row.created_at, existing: false };
}

/** Stop a link. Only its owner can; anyone else gets the same 404 as a wrong token. */
export function revokeShareLink(store, { token, userId, now = () => new Date() }) {
  if (!userId) return { ok: false, status: 401, error: "sign_in_required" };
  if (!SHARE_TOKEN_RE.test(String(token || ""))) return { ok: false, status: 404, error: "not_found" };
  const done = store.revoke(String(token), String(userId), now().toISOString());
  return done ? { ok: true, status: 200 } : { ok: false, status: 404, error: "not_found" };
}

/** The caller's live links, as { token, dtuId, createdAt }. */
export function listShareLinks(store, { userId }) {
  if (!userId) return { ok: false, status: 401, error: "sign_in_required" };
  const links = store.listActive(String(userId)).map((r) => ({ token: r.token, dtuId: r.dtu_id, createdAt: r.created_at }));
  return { ok: true, status: 200, links };
}

/**
 * Look a token up for an anonymous visitor. Returns the DTU only while the
 * link is live and the sound is still the owner's, still has its file and is
 * still free. A revoked link answers 410 so the page can say so plainly.
 */
export function resolveShareLink(store, token, { getDtu, isShadow = () => false }) {
  if (!SHARE_TOKEN_RE.test(String(token || ""))) return { ok: false, status: 404, error: "link_not_found" };
  const row = store.get(String(token));
  if (!row) return { ok: false, status: 404, error: "link_not_found" };
  if (row.revoked_at) return { ok: false, status: 410, error: "link_revoked" };
  const dtu = getDtu(row.dtu_id);
  if (!dtu || isShadow(dtu) || !sameOwner(dtu, row.owner_id) || shareBlocker(dtu)) {
    return { ok: false, status: 410, error: "sound_unavailable" };
  }
  return { ok: true, status: 200, dtu, row };
}

function firstNumber(...vals) {
  for (const v of vals) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

/** What the public page may see: title and musical facts, never the owner id or server paths. */
export function publicShareView(dtu, row) {
  const a = dtu.artifact || {};
  const meta = dtu.meta || {};
  const data = dtu.data || {};
  const base = `/api/studio/shared/${encodeURIComponent(row.token)}`;
  const tags = Array.isArray(dtu.tags) ? dtu.tags.filter((t) => typeof t === "string").slice(0, 12) : [];
  const key = [data.key || meta.key, data.scale || meta.scale].filter((x) => typeof x === "string" && x).join(" ") || null;
  return {
    title: String(dtu.title || a.filename || "Untitled sound").slice(0, 200),
    mimeType: String(a.type || "application/octet-stream"),
    sizeBytes: Number.isFinite(Number(a.sizeBytes)) ? Number(a.sizeBytes) : null,
    durationSec: firstNumber(a.durationSec, a.duration, data.durationSec, meta.durationSec),
    bpm: firstNumber(data.bpm, meta.bpm),
    key,
    tags,
    sharedAt: row.created_at,
    audioUrl: `${base}/audio`,
    downloadUrl: `${base}/audio?download=1`,
  };
}

/**
 * Parse one HTTP byte range ("bytes=0-1023", "bytes=500-", "bytes=-500").
 * Returns { start, end } (inclusive), null for no or multi-part ranges, or
 * "unsatisfiable" for a range outside the file.
 */
export function parseByteRange(header, size) {
  if (!header || !Number.isFinite(size) || size <= 0) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!m) return null;
  const [, a, b] = m;
  if (a === "" && b === "") return null;
  let start;
  let end;
  if (a === "") {
    const suffix = Number(b);
    if (suffix <= 0) return "unsatisfiable";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(a);
    end = b === "" ? size - 1 : Math.min(Number(b), size - 1);
  }
  if (start >= size || start > end) return "unsatisfiable";
  return { start, end };
}

/** A filename safe for Content-Disposition (ASCII fallback plus RFC 5987 UTF-8). */
export function contentDisposition(kind, filename) {
  const name = String(filename || "sound").replace(/[\r\n"\\/]/g, "_").slice(0, 180) || "sound";
  const ascii = name.replace(/[^\x20-\x7e]/g, "_");
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
