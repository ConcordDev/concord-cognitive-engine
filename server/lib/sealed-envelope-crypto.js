// server/lib/sealed-envelope-crypto.js
//
// Letters in the Sealed Envelope are locked with AES-256-GCM before they are
// stored. The key comes from the server's environment, never from the database,
// so a copy of the database alone can't be read. Without the key, locking is
// refused and nothing is saved. `about` ties a letter to its own envelope: moved
// into another one, it won't open.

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

/** Locks a letter. Null when there is no key. */
export function encryptWishes(plain, about, env = process.env) {
  if (plain == null) return null;
  const key = envelopeKey(env);
  if (!key) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(String(about)));
  const ct = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString("hex")}:${tag.toString("hex")}:${ct.toString("hex")}`;
}

/** Unlocks a letter. Null when the key, the envelope or the text is not the one it was locked with. */
export function decryptWishes(stored, about, env = process.env) {
  if (stored == null) return null;
  const s = String(stored);
  if (!s.startsWith(ENC_PREFIX)) return null; // plaintext is never accepted
  const key = envelopeKey(env);
  if (!key) return null;
  try {
    const [ivHex, tagHex, ctHex] = s.slice(ENC_PREFIX.length).split(":");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
    decipher.setAAD(Buffer.from(String(about)));
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    return Buffer.concat([decipher.update(Buffer.from(ctHex, "hex")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
