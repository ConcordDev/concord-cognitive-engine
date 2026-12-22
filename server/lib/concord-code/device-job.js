// CC-SBX-02 under Dutch's overlay: the "job" goes to the member's browser, not
// to a host agent. What the server owns:
//   - a content-addressed blob store for the code a run needs (sha256 address,
//     re-hashed on every read, so a swapped or corrupted blob is refused);
//   - a job record that names the blob by hash, with a one-time job token
//     (stored only as its hash; constant-time check; expiry; owner check);
//   - a hard rule that no credential ever rides in a job payload: GitHub
//     tokens, bearer tokens, API keys and "authorization"/"token"-like keys
//     are refused before a job is created.
// The browser fetches the job, fetches the blob by hash, checks the hash
// itself, and runs it in the isolated runner. Nothing here executes code.
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";

export const JOB_PAYLOAD_LIMIT = 256 * 1024; // same limit as pod-jobs
export const BLOB_LIMIT = 25 * 1024 * 1024;
export const JOB_TTL_SEC = 15 * 60;
const HASH_RE = /^[0-9a-f]{64}$/;

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

// ── blob store ──────────────────────────────────────────────────────────────
async function exists(p) {
  try { await fsp.access(p); return true; } catch { return false; }
}
export function createBlobStore(dir) {
  if (typeof dir !== "string" || !dir) throw new TypeError("createBlobStore: dir required");
  const root = path.resolve(dir);
  const pathFor = (hash) => {
    if (!HASH_RE.test(hash)) throw Object.assign(new Error("bad blob address"), { code: "bad_hash" });
    return path.join(root, hash.slice(0, 2), hash);
  };
  return {
    /** Store bytes; returns their sha256 address. Idempotent. Async so a
     *  25 MB blob never blocks the event loop. */
    async put(bytes) {
      const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(String(bytes), "utf8");
      if (buf.length > BLOB_LIMIT) throw Object.assign(new Error("blob too large"), { code: "blob_too_large" });
      const hash = sha256(buf);
      const p = pathFor(hash);
      if (!(await exists(p))) {
        await fsp.mkdir(path.dirname(p), { recursive: true });
        const tmp = `${p}.${process.pid}.${crypto.randomUUID()}.tmp`;
        await fsp.writeFile(tmp, buf, { flag: "wx" });
        await fsp.rename(tmp, p);
      }
      return { hash, size: buf.length };
    },
    /** Read by address; refuses a blob whose bytes no longer hash to it. */
    async get(hash) {
      const p = pathFor(hash);
      let buf;
      try { buf = await fsp.readFile(p); } catch (e) {
        if (e?.code === "ENOENT") return { ok: false, reason: "blob_missing" };
        throw e;
      }
      if (sha256(buf) !== hash) return { ok: false, reason: "blob_hash_mismatch" };
      return { ok: true, bytes: buf };
    },
  };
}

// ── credential guard ────────────────────────────────────────────────────────
const SECRET_VALUE_RE = /(ghp_|gho_|ghu_|ghs_|ghr_)[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|x-access-token:|Bearer\s+[A-Za-z0-9\-._~+/]{8,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.|sk-(?:ant-)?[A-Za-z0-9_-]{16,}|AIza[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const SECRET_KEY_RE = /^(authorization|cookie|password|passwd|secret|client_secret|api[_-]?key|access[_-]?token|refresh[_-]?token|token|github[_-]?token|gh[_-]?token|private[_-]?key)$/i;

/** Returns the JSON path of the first credential-looking key or value, or null. */
export function findCredential(value, at = "$") {
  if (typeof value === "string") return SECRET_VALUE_RE.test(value) ? at : null;
  if (!value || typeof value !== "object") return null;
  for (const [k, v] of Object.entries(value)) {
    const here = Array.isArray(value) ? `${at}[${k}]` : `${at}.${k}`;
    if (!Array.isArray(value) && SECRET_KEY_RE.test(k)) return here;
    const hit = findCredential(v, here);
    if (hit) return hit;
  }
  return null;
}

// ── jobs ────────────────────────────────────────────────────────────────────
// A job, its token state (the token's sha256 only) and the server's own copy of
// what it issued (the patch, gate and owner a receipt is checked against). With
// a `db` holding cc_device_jobs (migration 535) all of it is a row, so a backend
// restart between issuing a job and its receipt loses nothing. Without that
// table it is kept in memory, as before.
const hasJobsTable = (db) => {
  try { return !!db?.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'cc_device_jobs'").get(); }
  catch { return false; }
};

function memoryRows() {
  const rows = new Map();
  return {
    durable: false,
    insert: (r) => { rows.set(r.id, { ...r }); },
    get: (id) => { const r = rows.get(id); return r ? { ...r } : null; },
    setRedeemed: (id, at) => { const r = rows.get(id); if (!r || r.redeemedAt !== null) return false; r.redeemedAt = at; return true; },
    setIssued: (id, issued) => { const r = rows.get(id); if (r) r.issued = issued; },
    setReceipted: (id) => { const r = rows.get(id); if (!r || r.receipted) return false; r.receipted = true; return true; },
    sweep: (t) => { let n = 0; for (const [id, r] of rows) if (t >= r.expiresAt) { rows.delete(id); n++; } return n; },
    openIssued: () => { let n = 0; for (const r of rows.values()) if (r.issued) n++; return n; },
    size: () => rows.size,
  };
}

function sqliteRows(db) {
  const ins = db.prepare(`INSERT INTO cc_device_jobs (id, user_id, ticket_id, blob_hash, pin_path, language, payload_json, token_hash, created_at, expires_at)
    VALUES (@id, @userId, @ticketId, @blobHash, @pinPath, @language, @payloadJson, @tokenHash, @createdAt, @expiresAt)`);
  const sel = db.prepare("SELECT * FROM cc_device_jobs WHERE id = ?");
  const redeem = db.prepare("UPDATE cc_device_jobs SET redeemed_at = ? WHERE id = ? AND redeemed_at IS NULL");
  const issue = db.prepare("UPDATE cc_device_jobs SET issued_json = ? WHERE id = ?");
  const receipt = db.prepare("UPDATE cc_device_jobs SET receipted = 1 WHERE id = ? AND receipted = 0");
  const del = db.prepare("DELETE FROM cc_device_jobs WHERE expires_at <= ?");
  const open = db.prepare("SELECT COUNT(*) AS n FROM cc_device_jobs WHERE issued_json IS NOT NULL");
  const count = db.prepare("SELECT COUNT(*) AS n FROM cc_device_jobs");
  const parse = (t) => { try { return t == null ? null : JSON.parse(t); } catch { return null; } };
  return {
    durable: true,
    insert: (r) => ins.run({ id: r.id, userId: r.userId, ticketId: r.ticketId, blobHash: r.blobHash, pinPath: r.pinPath, language: r.language, payloadJson: JSON.stringify(r.payload ?? {}), tokenHash: r.tokenHash, createdAt: r.createdAt, expiresAt: r.expiresAt }),
    get: (id) => {
      const r = sel.get(id);
      if (!r) return null;
      return { id: r.id, userId: r.user_id, ticketId: r.ticket_id, blobHash: r.blob_hash, pinPath: r.pin_path, language: r.language, payload: parse(r.payload_json) ?? {}, tokenHash: r.token_hash, createdAt: r.created_at, expiresAt: r.expires_at, redeemedAt: r.redeemed_at, issued: parse(r.issued_json), receipted: r.receipted === 1 };
    },
    setRedeemed: (id, at) => redeem.run(at, id).changes === 1,
    setIssued: (id, issued) => { issue.run(JSON.stringify(issued), id); },
    setReceipted: (id) => receipt.run(id).changes === 1,
    sweep: (t) => del.run(t).changes,
    openIssued: () => open.get().n,
    size: () => count.get().n,
  };
}

export function createDeviceJobStore({ now = () => Math.floor(Date.now() / 1000), ttlSec = JOB_TTL_SEC, db = null } = {}) {
  const rows = hasJobsTable(db) ? sqliteRows(db) : memoryRows();
  return {
    /** True when jobs survive a restart (cc_device_jobs is present). */
    durable: rows.durable,
    /**
     * Create a job for one member's browser. Returns the job and the raw token
     * (shown once; only its hash is kept).
     */
    create({ userId, ticketId, blobHash, pinPath = null, language, payload = {} }) {
      if (typeof userId !== "string" || !userId) return { ok: false, reason: "no_user" };
      if (!HASH_RE.test(String(blobHash))) return { ok: false, reason: "bad_hash" };
      const body = { ticketId: ticketId ?? null, blobHash, pinPath, language: language ?? null, payload };
      const leaked = findCredential(body);
      if (leaked) return { ok: false, reason: "credential_in_payload", at: leaked };
      const size = Buffer.byteLength(JSON.stringify(body));
      if (size > JOB_PAYLOAD_LIMIT) return { ok: false, reason: "payload_too_large", size };
      const id = `ccjob_${crypto.randomUUID()}`;
      const token = crypto.randomBytes(32).toString("base64url");
      const createdAt = now();
      rows.insert({ id, userId, ...body, tokenHash: sha256(token), createdAt, expiresAt: createdAt + ttlSec, redeemedAt: null, issued: null, receipted: false });
      return { ok: true, job: { id, ...body, expiresAt: createdAt + ttlSec }, token };
    },
    /** One use, by its owner, before expiry. */
    redeem(id, token, userId) {
      const j = rows.get(id);
      if (!j) return { ok: false, reason: "no_job" };
      if (j.userId !== userId) return { ok: false, reason: "not_owner" };
      const a = Buffer.from(sha256(String(token ?? "")), "hex");
      const b = Buffer.from(j.tokenHash, "hex");
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: "bad_token" };
      if (j.redeemedAt !== null) return { ok: false, reason: "token_used" };
      if (now() >= j.expiresAt) return { ok: false, reason: "expired" };
      const at = now();
      if (!rows.setRedeemed(id, at)) return { ok: false, reason: "token_used" };
      const { tokenHash: _t, issued: _i, receipted: _r, ...job } = j;
      return { ok: true, job: { ...job, redeemedAt: at } };
    },
    /** Keep the server's copy of what a job was issued for (checked at receipt time). */
    setIssued(id, issued) { rows.setIssued(id, issued); },
    /** The server's copy for a live job, with its receipted flag; null when gone or expired. */
    issued(id) {
      const j = rows.get(String(id));
      if (!j || !j.issued || now() >= j.expiresAt) return null;
      return { ...j.issued, userId: j.userId, expiresAt: j.expiresAt, receipted: j.receipted };
    },
    /** Claim a job's one receipt. False when it was already taken. */
    markReceipted(id) { return rows.setReceipted(String(id)); },
    /** Jobs with an issued copy still held (the open-jobs cap). */
    openIssued: () => rows.openIssued(),
    /** Drop expired jobs; returns how many. */
    sweep() { return rows.sweep(now()); },
    size: () => rows.size(),
  };
}
