// server/lib/byo-crypto.js
//
// AES-GCM-256 wrapping for bring-your-own provider API keys.
//
// The wrapping key is PBKDF2-HMAC-SHA256 over `JWT_SECRET + ":" + userId`,
// with a salt of the first 16 bytes of SHA-256(`byo-salt:${userId}`).
// The salt is per-user, not per-row; the IV is the per-row freshness.
// Two users with the same plaintext therefore produce different ciphertexts,
// and, without a BYOK keyring (see below), rotating JWT_SECRET makes stored
// keys unreadable until they are re-wrapped (docs/BYOK_KEY_ROTATION.md).
//
// Ciphertext versions (the blob stored in user_brain_overrides.encrypted_key):
//   v1 (legacy, untagged):  iv(12) || aes-gcm ciphertext
//       PBKDF2 iterations = 10_000. Every row written before the version
//       tag has this shape. The reader must keep using 10_000 for it.
//   v2:                     "BYOv2:" || iv(12) || aes-gcm ciphertext
//       PBKDF2 iterations = 600_000 (SHA-256). New writes only.
//
// v1 rows are left as-is after a successful read. Rewriting them would
// require a database handle on the decrypt path (inference, video-gen,
// connection test), and a failed write there must not risk the stored key.
//
// Production (NODE_ENV=production) refuses to derive a key when JWT_SECRET
// is missing, shorter than 32 characters, a known placeholder, or the
// retired hard-coded pepper. The server calls assertByoCryptoReady() at
// boot and exits; encrypt/decrypt throw the same error if that gate is
// skipped. Dev and test, when JWT_SECRET is unset, use a labelled
// test-only fallback. That fallback is never consulted in production.
//
// Decrypt of a tampered or wrong-user blob returns null. Callers fall
// back to the default brain. A secret-policy failure is not that case:
// it throws, so a misconfigured production process cannot silently
// treat every stored key as undecryptable.
//
// Key material and plaintext API keys are never logged.
//
// Versioned master keys (v3, 2026-12-03). An operator can give BYOK its own
// keyring, separate from JWT_SECRET, so rotating either never silently
// destroys saved keys (runbook: docs/BYOK_KEY_ROTATION.md):
//   CONCORD_BYOK_KEYS           "kid1:secret1,kid2:secret2"  (every key still needed to read)
//   CONCORD_BYOK_ACTIVE_KEY_ID  "kid2"                        (the key new writes use)
//   v3:  "BYOv3:" || len(kid)(1) || kid || iv(12) || aes-gcm ciphertext
//        PBKDF2 600_000 over `secret + ":" + userId`, same per-user salt.
// The key id travels inside the blob (and in user_brain_overrides.key_id),
// so old rows keep decrypting with their own key while new writes use the
// active one; scripts/byok-rotate.mjs re-wraps old rows onto the active key.
// With no keyring configured, writes stay v2 under JWT_SECRET, exactly as
// before. v1/v2 rows (key id "jwt") are read with JWT_SECRET, and, if the
// operator already rotated it, with CONCORD_BYOK_LEGACY_JWT_SECRET (the old
// value) too, so a rotation can be recovered without re-pasting keys.

import { webcrypto, pbkdf2Sync, createHash, randomBytes, createCipheriv, createDecipheriv } from "node:crypto";

const V1_ITERATIONS = 10_000;
const V2_ITERATIONS = 600_000;
const KEY_LENGTH_BITS = 256;
const IV_LENGTH_BYTES = 12;
const SALT_LENGTH_BYTES = 16;
const MIN_SECRET_LENGTH = 32;
const V2_MAGIC_TEXT = "BYOv2:";
const V2_MAGIC = Buffer.from(V2_MAGIC_TEXT);
const V3_MAGIC_TEXT = "BYOv3:";
const V3_MAGIC = Buffer.from(V3_MAGIC_TEXT);
const KID_RE = /^[A-Za-z0-9._-]{1,32}$/;
export const LEGACY_KEY_ID = "jwt";

// Dev/test only, and only when JWT_SECRET is unset. The retired pepper
// ("concord-default-byo-pepper-not-for-prod") is intentionally absent
// from this path; it remains in KNOWN_WEAK_SECRETS so production rejects
// it if an operator pastes it into JWT_SECRET.
const TEST_ONLY_FALLBACK_SECRET = "TEST-ONLY-byo-pepper-not-for-production";

// Same placeholder predicate as scripts/verify-prod-env.mjs.
const PLACEHOLDER_RE = /^(your-|change-?me|replace_?me|xxx|placeholder|sk_replace|whsec_replace|price_replace|example)/i;

// Exact secrets that must never wrap keys in production. Lowercased.
// These are denylist entries, not key material: nothing derives from them.
const KNOWN_WEAK_SECRETS = new Set([
  "concord-default-byo-pepper-not-for-prod",
  "test-only-byo-pepper-not-for-production",
  "dev_secret",
  "dev-secret",
  "secret",
  "password",
  "changeme",
  "change-me",
]);

const DERIVED_KEY_CACHE_MAX = 64;
const derivedKeyCache = new Map();

/**
 * Why production must not derive a BYOK wrapping key, or null when the
 * secret is acceptable. Non-production always returns null (dev/test
 * may use the labelled fallback). The reason never includes the secret.
 * @param {string} [secret]
 * @returns {string|null}
 */
export function byoSecretRefusal(secret = process.env.JWT_SECRET) {
  if (process.env.NODE_ENV !== "production") return null;
  if (typeof secret !== "string" || secret.trim() === "") {
    return "JWT_SECRET is not set. Refusing to derive a BYOK wrapping key. Generate one with: openssl rand -hex 64";
  }
  const trimmed = secret.trim();
  if (KNOWN_WEAK_SECRETS.has(trimmed.toLowerCase()) || PLACEHOLDER_RE.test(trimmed)) {
    return "JWT_SECRET is a known default or unedited placeholder. Refusing to derive a BYOK wrapping key. Generate one with: openssl rand -hex 64";
  }
  if (secret.length < MIN_SECRET_LENGTH) {
    return `JWT_SECRET is shorter than ${MIN_SECRET_LENGTH} characters. Refusing to derive a BYOK wrapping key. Generate one with: openssl rand -hex 64`;
  }
  return null;
}

/**
 * Boot and first-use gate. Throws BYO_SECRET_REFUSED in production when
 * JWT_SECRET cannot wrap provider keys. No-op in dev/test.
 */
export function assertByoCryptoReady() {
  const reason = byoSecretRefusal();
  if (!reason) return;
  const err = new Error(`BYOK encryption refused: ${reason}`);
  err.code = "BYO_SECRET_REFUSED";
  throw err;
}

function wrappingSecret() {
  assertByoCryptoReady();
  const set = process.env.JWT_SECRET;
  if (typeof set === "string" && set.length > 0) return set;
  return TEST_ONLY_FALLBACK_SECRET;
}

/**
 * The configured BYOK keyring. Throws BYO_SECRET_REFUSED on a malformed
 * keyring, an active id that is not in it, or (production) a weak secret.
 * The error never includes a secret.
 * @returns {{ keys: Map<string,string>, active: string|null }}
 */
export function byoKeyring(env = process.env) {
  const keys = new Map();
  const raw = String(env.CONCORD_BYOK_KEYS || "").trim();
  const refuse = (why) => { const e = new Error(`BYOK keyring refused: ${why}`); e.code = "BYO_SECRET_REFUSED"; throw e; };
  if (raw) {
    for (const part of raw.split(",")) {
      const i = part.indexOf(":");
      const kid = (i > 0 ? part.slice(0, i) : "").trim();
      const secret = i > 0 ? part.slice(i + 1).trim() : "";
      if (!KID_RE.test(kid) || kid === LEGACY_KEY_ID) refuse("each entry must be <kid>:<secret> with kid [A-Za-z0-9._-]{1,32}, not \"jwt\"");
      if (!secret) refuse(`key ${kid} has no secret`);
      if (keys.has(kid)) refuse(`key ${kid} is listed twice`);
      const why = byoSecretRefusal(secret);
      if (why) refuse(`key ${kid}: ${why.replace(/^JWT_SECRET/, "the secret")}`);
      keys.set(kid, secret);
    }
  }
  const active = String(env.CONCORD_BYOK_ACTIVE_KEY_ID || "").trim() || null;
  if (active && !keys.has(active)) refuse(`CONCORD_BYOK_ACTIVE_KEY_ID ${active} is not in CONCORD_BYOK_KEYS`);
  if (!active && keys.size) refuse("CONCORD_BYOK_KEYS is set but CONCORD_BYOK_ACTIVE_KEY_ID is not");
  return { keys, active };
}

/** The key id new writes use ("jwt" when no keyring is configured). */
export function activeByoKeyId(env = process.env) {
  return byoKeyring(env).active || LEGACY_KEY_ID;
}

/** Secrets that may open a v1/v2 ("jwt") row: the current JWT_SECRET, then the legacy one if set. */
function legacySecrets() {
  const out = [wrappingSecret()];
  const old = String(process.env.CONCORD_BYOK_LEGACY_JWT_SECRET || "");
  if (old && !out.includes(old)) out.push(old);
  return out;
}

/** Split a v3 blob into { kid, body } (body = iv || ciphertext), or null. */
function parseV3(u8) {
  if (!startsWith(u8, V3_MAGIC) || u8.length < V3_MAGIC.length + 2) return null;
  const n = u8[V3_MAGIC.length];
  const start = V3_MAGIC.length + 1;
  if (n < 1 || n > 32 || u8.length <= start + n + IV_LENGTH_BYTES) return null;
  const kid = Buffer.from(u8.slice(start, start + n)).toString("utf8");
  if (!KID_RE.test(kid)) return null;
  return { kid, body: u8.slice(start + n) };
}

function v3Header(kid) {
  const k = Buffer.from(kid, "utf8");
  return Buffer.concat([V3_MAGIC, Buffer.from([k.length]), k]);
}

function startsWith(u8, magic) {
  if (u8.length < magic.length) return false;
  for (let i = 0; i < magic.length; i++) if (u8[i] !== magic[i]) return false;
  return true;
}

/** The key id a stored blob was written under ("jwt" for v1/v2), or null. */
export function keyIdOf(encrypted) {
  if (!encrypted) return null;
  let u8;
  try { u8 = toU8(encrypted); } catch { return null; }
  if (startsWith(u8, V3_MAGIC)) return parseV3(u8)?.kid || null;
  return LEGACY_KEY_ID;
}

function touchCache(id, value) {
  derivedKeyCache.delete(id);
  derivedKeyCache.set(id, value);
  while (derivedKeyCache.size > DERIVED_KEY_CACHE_MAX) {
    const oldest = derivedKeyCache.keys().next().value;
    derivedKeyCache.delete(oldest);
  }
}

async function deriveKey(userId, iterations, secret = wrappingSecret()) {
  const enc = new TextEncoder();
  // Cache id is a digest of the secret, not the secret itself.
  const fpBuf = await webcrypto.subtle.digest("SHA-256", enc.encode(secret));
  const cacheId = `${iterations}\0${userId}\0${Buffer.from(fpBuf).toString("hex")}`;
  const hit = derivedKeyCache.get(cacheId);
  if (hit) {
    touchCache(cacheId, hit);
    return hit;
  }

  const pw = secret + ":" + userId;
  const baseKey = await webcrypto.subtle.importKey(
    "raw",
    enc.encode(pw),
    { name: "PBKDF2" },
    false,
    ["deriveKey"],
  );
  const saltSrc = await webcrypto.subtle.digest(
    "SHA-256",
    enc.encode(`byo-salt:${userId}`),
  );
  const salt = new Uint8Array(saltSrc).slice(0, SALT_LENGTH_BYTES);
  const key = await webcrypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: KEY_LENGTH_BITS },
    false,
    ["encrypt", "decrypt"],
  );
  touchCache(cacheId, key);
  return key;
}

function hasMagic(u8) {
  return startsWith(u8, V2_MAGIC);
}

function toU8(encrypted) {
  if (encrypted instanceof Uint8Array) return encrypted;
  return new Uint8Array(encrypted);
}

/**
 * @param {Buffer|Uint8Array|null} encrypted
 * @returns {1|2|3|null} 1 = legacy untagged blob, 2 = BYOv2 framing, 3 = BYOv3 (key id)
 */
export function ciphertextVersion(encrypted) {
  if (!encrypted) return null;
  try {
    const u8 = toU8(encrypted);
    if (startsWith(u8, V3_MAGIC)) return 3;
    return hasMagic(u8) ? 2 : 1;
  } catch {
    return null;
  }
}

/**
 * Encrypt a plaintext API key for a given user.
 * New rows are always version 2 (600_000 PBKDF2 iterations).
 * @param {string} userId
 * @param {string} plaintextKey
 * @returns {Promise<Buffer>}
 */
export async function encryptKey(userId, plaintextKey) {
  assertByoCryptoReady();
  if (!userId || !plaintextKey) throw new Error("missing inputs");
  const ring = byoKeyring();
  const key = await deriveKey(userId, V2_ITERATIONS, ring.active ? ring.keys.get(ring.active) : wrappingSecret());
  const iv = webcrypto.getRandomValues(new Uint8Array(IV_LENGTH_BYTES));
  const cipher = new Uint8Array(await webcrypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintextKey),
  ));
  const header = ring.active ? v3Header(ring.active) : V2_MAGIC;
  return Buffer.concat([header, Buffer.from(iv), Buffer.from(cipher)]);
}

/**
 * Decrypt an encrypted API key for a given user.
 * Returns null on tampering, a wrong user, or a truncated blob.
 * Throws BYO_SECRET_REFUSED in production when JWT_SECRET is unfit
 * (that error is not swallowed: it is a deployment failure).
 * @param {string} userId
 * @param {Buffer|Uint8Array} encrypted
 * @returns {Promise<string|null>}
 */
export async function decryptKey(userId, encrypted) {
  assertByoCryptoReady();
  if (!userId || !encrypted) return null;
  let u8;
  try {
    u8 = toU8(encrypted);
  } catch {
    return null;
  }
  const plan = decryptPlan(u8);
  if (!plan) return null;
  const iv = plan.body.slice(0, IV_LENGTH_BYTES);
  const cipher = plan.body.slice(IV_LENGTH_BYTES);
  for (const secret of plan.secrets) {
    try {
      const key = await deriveKey(userId, plan.iterations, secret);
      const plainBuf = await webcrypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
      return new TextDecoder().decode(plainBuf);
    } catch (err) {
      if (err && err.code === "BYO_SECRET_REFUSED") throw err;
    }
  }
  noteUndecryptable(plan.kid);
  return null;
}

/**
 * Which secrets and iterations can open this blob, or null when it is
 * malformed. A v3 blob whose key id is not in the keyring yields no secret.
 */
function decryptPlan(u8) {
  if (startsWith(u8, V3_MAGIC)) {
    const v3 = parseV3(u8);
    if (!v3) return null;
    const secret = byoKeyring().keys.get(v3.kid);
    return { kid: v3.kid, iterations: V2_ITERATIONS, secrets: secret ? [secret] : [], body: v3.body };
  }
  const versioned = hasMagic(u8);
  const header = versioned ? V2_MAGIC.length : 0;
  if (u8.length <= header + IV_LENGTH_BYTES) return null;
  return { kid: LEGACY_KEY_ID, iterations: versioned ? V2_ITERATIONS : V1_ITERATIONS, secrets: legacySecrets(), body: u8.slice(header) };
}

// Counts of blobs that failed to open, by key id. No user id, no key
// material. Read by the rotation script and tests so a lost key is visible
// instead of silently dropping users to the default brain.
const undecryptableByKeyId = new Map();
function noteUndecryptable(kid) {
  undecryptableByKeyId.set(kid, (undecryptableByKeyId.get(kid) || 0) + 1);
}
export function byoUndecryptableCounts() {
  return Object.fromEntries(undecryptableByKeyId);
}

// ── Synchronous twins (DBX-2) ──────────────────────────────────────────────
//
// Some consumers are synchronous by architecture (lens domain macros
// whose suites and dispatch call them without await). The twins below
// produce and consume the IDENTICAL BYOv2 byte format as the async
// functions above — same secret material, same PBKDF2 parameters, same
// salt, same framing — via node:crypto's sync primitives, so a blob
// written by either path opens with the other (pinned by cross-tests).
// Derived key bytes are cached under the same LRU discipline as
// deriveKey's CryptoKey cache. Prefer the async functions on any hot
// path: a 600k-iteration PBKDF2 derivation blocks the event loop for
// its duration on a cache miss, which is acceptable only on rare,
// user-initiated writes (e.g. saving a connection password).

const derivedBytesCache = new Map();

function deriveKeyBytesSync(userId, iterations, secret = wrappingSecret()) {
  const fp = createHash("sha256").update(secret).digest("hex");
  const cacheId = `${iterations}\0${userId}\0${fp}`;
  const hit = derivedBytesCache.get(cacheId);
  if (hit) {
    derivedBytesCache.delete(cacheId);
    derivedBytesCache.set(cacheId, hit);
    return hit;
  }
  const salt = createHash("sha256").update(`byo-salt:${userId}`).digest().subarray(0, SALT_LENGTH_BYTES);
  const key = pbkdf2Sync(`${secret}:${userId}`, salt, iterations, KEY_LENGTH_BITS / 8, "sha256");
  derivedBytesCache.set(cacheId, key);
  while (derivedBytesCache.size > DERIVED_KEY_CACHE_MAX) {
    derivedBytesCache.delete(derivedBytesCache.keys().next().value);
  }
  return key;
}

/** Synchronous encryptKey: same inputs, same BYOv2 output bytes. */
export function encryptKeySync(userId, plaintextKey) {
  assertByoCryptoReady();
  if (!userId || !plaintextKey) throw new Error("missing inputs");
  const ring = byoKeyring();
  const key = deriveKeyBytesSync(userId, V2_ITERATIONS, ring.active ? ring.keys.get(ring.active) : wrappingSecret());
  const iv = randomBytes(IV_LENGTH_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(String(plaintextKey), "utf8"), cipher.final()]);
  return Buffer.concat([ring.active ? v3Header(ring.active) : V2_MAGIC, iv, body, cipher.getAuthTag()]);
}

/** Synchronous decryptKey: null on tampering/wrong user, like the async form. */
export function decryptKeySync(userId, encrypted) {
  assertByoCryptoReady();
  if (!userId || !encrypted) return null;
  let u8;
  try { u8 = toU8(encrypted); } catch { return null; }
  const plan = decryptPlan(u8);
  if (!plan) return null;
  const iv = Buffer.from(plan.body.slice(0, IV_LENGTH_BYTES));
  const blob = Buffer.from(plan.body.slice(IV_LENGTH_BYTES));
  if (blob.length < 16) return null;
  for (const secret of plan.secrets) {
    try {
      const key = deriveKeyBytesSync(userId, plan.iterations, secret);
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(blob.subarray(blob.length - 16));
      return Buffer.concat([decipher.update(blob.subarray(0, blob.length - 16)), decipher.final()]).toString("utf8");
    } catch (err) {
      if (err && err.code === "BYO_SECRET_REFUSED") throw err;
    }
  }
  noteUndecryptable(plan.kid);
  return null;
}

/**
 * Produce a non-reversible preview suitable for displaying to the user.
 * The frontend never receives the full key after save — only this preview.
 */
export function previewOf(plaintextKey) {
  if (!plaintextKey || typeof plaintextKey !== "string") return "***";
  const s = plaintextKey.trim();
  if (s.length <= 8) return "•••";
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

export const BYO_CRYPTO_CONSTANTS = Object.freeze({
  V1_ITERATIONS,
  V2_ITERATIONS,
  // Iterations used for newly written rows.
  ITERATIONS: V2_ITERATIONS,
  KEY_LENGTH_BITS,
  IV_LENGTH_BYTES,
  SALT_LENGTH_BYTES,
  MIN_SECRET_LENGTH,
  V2_MAGIC: V2_MAGIC_TEXT,
  V3_MAGIC: V3_MAGIC_TEXT,
});
