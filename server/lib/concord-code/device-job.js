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
import fs from "node:fs";
import path from "node:path";

export const JOB_PAYLOAD_LIMIT = 256 * 1024; // same limit as pod-jobs
export const BLOB_LIMIT = 25 * 1024 * 1024;
export const JOB_TTL_SEC = 15 * 60;
const HASH_RE = /^[0-9a-f]{64}$/;

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

// ── blob store ──────────────────────────────────────────────────────────────
export function createBlobStore(dir) {
  if (typeof dir !== "string" || !dir) throw new TypeError("createBlobStore: dir required");
  const root = path.resolve(dir);
  const pathFor = (hash) => {
    if (!HASH_RE.test(hash)) throw Object.assign(new Error("bad blob address"), { code: "bad_hash" });
    return path.join(root, hash.slice(0, 2), hash);
  };
  return {
    /** Store bytes; returns their sha256 address. Idempotent. */
    put(bytes) {
      const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(String(bytes), "utf8");
      if (buf.length > BLOB_LIMIT) throw Object.assign(new Error("blob too large"), { code: "blob_too_large" });
      const hash = sha256(buf);
      const p = pathFor(hash);
      if (!fs.existsSync(p)) {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        const tmp = `${p}.${process.pid}.${crypto.randomUUID()}.tmp`;
        fs.writeFileSync(tmp, buf, { flag: "wx" });
        fs.renameSync(tmp, p);
      }
      return { hash, size: buf.length };
    },
    /** Read by address; refuses a blob whose bytes no longer hash to it. */
    get(hash) {
      const p = pathFor(hash);
      if (!fs.existsSync(p)) return { ok: false, reason: "blob_missing" };
      const buf = fs.readFileSync(p);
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
export function createDeviceJobStore({ now = () => Math.floor(Date.now() / 1000), ttlSec = JOB_TTL_SEC } = {}) {
  const jobs = new Map();
  return {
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
      jobs.set(id, { id, userId, ...body, tokenHash: sha256(token), createdAt, expiresAt: createdAt + ttlSec, redeemedAt: null });
      return { ok: true, job: { id, ...body, expiresAt: createdAt + ttlSec }, token };
    },
    /** One use, by its owner, before expiry. */
    redeem(id, token, userId) {
      const j = jobs.get(id);
      if (!j) return { ok: false, reason: "no_job" };
      if (j.userId !== userId) return { ok: false, reason: "not_owner" };
      const a = Buffer.from(sha256(String(token ?? "")), "hex");
      const b = Buffer.from(j.tokenHash, "hex");
      if (!crypto.timingSafeEqual(a, b)) return { ok: false, reason: "bad_token" };
      if (j.redeemedAt !== null) return { ok: false, reason: "token_used" };
      if (now() >= j.expiresAt) return { ok: false, reason: "expired" };
      j.redeemedAt = now();
      const { tokenHash: _t, ...job } = j;
      return { ok: true, job };
    },
    /** Drop expired jobs; returns how many. */
    sweep() {
      let n = 0;
      for (const [id, j] of jobs) if (now() >= j.expiresAt) { jobs.delete(id); n++; }
      return n;
    },
    size: () => jobs.size,
  };
}
