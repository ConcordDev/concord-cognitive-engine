// server/lib/passphrase-seal.js
//
// Seal text with a person's passphrase: AES-256-GCM under a scrypt key, with
// a fresh salt and nonce each time. The authentication tag is what rejects a
// wrong passphrase, so nothing about the passphrase is stored.
//
// The passphrase does reach the server for the moment it is used, so this is
// encryption at rest, not end-to-end encryption. Screens must say so.

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

const VERSION = "s1";

export function sealWithPassphrase(text, passphrase) {
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", scryptSync(String(passphrase), salt, 32), nonce);
  const body = Buffer.concat([cipher.update(String(text), "utf8"), cipher.final()]);
  return [VERSION, salt, nonce, cipher.getAuthTag(), body]
    .map((part) => (Buffer.isBuffer(part) ? part.toString("base64") : part)).join(".");
}

export function isSealed(value) {
  return typeof value === "string" && value.startsWith(`${VERSION}.`);
}

/** The text, or null when the passphrase is wrong or the seal was altered. */
export function openWithPassphrase(sealed, passphrase) {
  if (!isSealed(sealed)) return null;
  try {
    const [salt, nonce, tag, body] = sealed.split(".").slice(1).map((part) => Buffer.from(part, "base64"));
    const decipher = createDecipheriv("aes-256-gcm", scryptSync(String(passphrase), salt, 32), nonce, { authTagLength: 16 });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
  } catch { return null; }
}
