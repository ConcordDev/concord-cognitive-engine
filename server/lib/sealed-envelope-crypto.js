// server/lib/sealed-envelope-crypto.js
//
// Sealed wishes encryption for the Death Insurance (Sealed Envelope) lens.
// Same construction as finance-plaid.js: AES-256-GCM, key derived from a
// server-env secret, FAIL CLOSED — without CONCORD_ENVELOPE_ENCRYPTION_KEY
// sealing is refused rather than storing wishes in plaintext. The key
// never reaches the client and is never logged. Plaintext wishes are
// never accepted back from storage: only enc:env1: payloads decrypt.

import crypto from "node:crypto";

export const ENVELOPE_ENCRYPTION_ENV = "CONCORD_ENVELOPE_ENCRYPTION_KEY";
const ENC_PREFIX = "enc:env1:";

function envelopeKey(env = process.env) {
  const raw = String(env[ENVELOPE_ENCRYPTION_ENV] || "");
  if (!raw) return null;
  return crypto.createHash("sha256").update(raw).digest(); // 32 bytes
}

export function envelopeEncryptionConfigured(env = process.env) {
  return envelopeKey(env) !== null;
}

/** Encrypt wishes text. Returns null (fail closed) with no key. */
export function encryptWishes(plain, env = process.env) {
  if (plain == null) return null;
  const key = envelopeKey(env);
  if (!key) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString("hex")}:${tag.toString("hex")}:${ct.toString("hex")}`;
}

export function decryptWishes(stored, env = process.env) {
  if (stored == null) return null;
  const s = String(stored);
  if (!s.startsWith(ENC_PREFIX)) return null; // plaintext is never accepted
  const key = envelopeKey(env);
  if (!key) return null;
  try {
    const [ivHex, tagHex, ctHex] = s.slice(ENC_PREFIX.length).split(":");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    return Buffer.concat([decipher.update(Buffer.from(ctHex, "hex")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
