// Shared TEST kit for the bring-your-agent examples.
//
// Concord's real receipt signing lives in server/lib/receipts/attest.js:
// Ed25519 over sorted-json-v1 canonical bytes, key from the operator's
// CONCORD_RECEIPT_SIGNING_KEY env var. That module never generates a
// throwaway key — with no key configured a receipt comes back unsigned
// with `reason: "no_signing_key"`.
//
// These examples run offline with no secrets, so this kit generates an
// EPHEMERAL Ed25519 keypair at runtime, hands the private half to the
// real attest module through the same env var an operator would use,
// and restores the environment afterwards. The key exists only for the
// life of the process, is never written to disk, and a receipt signed
// here proves the signing/verification mechanics — it is NOT signed by
// Concord's production key and must never be presented as one.

import crypto from "node:crypto";
import {
  attestReceipt,
  verifyAttestation,
  resetSigningKeyCache,
  keyIdForRawPublic,
} from "../../server/lib/receipts/attest.js";
import { verifyReceiptOffline } from "../../scripts/verify-receipt.mjs";

/**
 * Sign `receiptBody` with a fresh ephemeral TEST key using the real
 * attestReceipt(). Returns { signed, publicKeys } where publicKeys is
 * the { keyId: base64RawPublicKey } map a verifier needs — the same
 * shape GET /.well-known/concord-receipt-keys.json publishes.
 */
export function signWithEphemeralTestKey(receiptBody) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  const pem = privateKey.export({ format: "pem", type: "pkcs8" });
  const der = publicKey.export({ format: "der", type: "spki" });
  const raw = Buffer.from(der.subarray(der.length - 32));
  const keyId = keyIdForRawPublic(raw);

  const previous = process.env.CONCORD_RECEIPT_SIGNING_KEY;
  process.env.CONCORD_RECEIPT_SIGNING_KEY = pem;
  resetSigningKeyCache();
  try {
    const signed = attestReceipt(receiptBody);
    if (!signed.signature?.signature) {
      throw new Error(`expected a signed receipt, got reason=${signed.signature?.reason}`);
    }
    if (signed.signature.keyId !== keyId) {
      throw new Error("signing keyId does not match the ephemeral test key");
    }
    return { signed, publicKeys: { [keyId]: raw.toString("base64") }, keyId };
  } finally {
    if (previous === undefined) delete process.env.CONCORD_RECEIPT_SIGNING_KEY;
    else process.env.CONCORD_RECEIPT_SIGNING_KEY = previous;
    resetSigningKeyCache();
  }
}

/**
 * Verify a signed receipt two independent ways:
 *  1. the server's own verifyAttestation()
 *  2. scripts/verify-receipt.mjs — the offline verifier (node:crypto
 *     only, no repo imports) an external agent would run on its own box
 * Both must agree. Returns { server, offline }.
 */
export function verifySignedReceipt(signed, publicKeys) {
  const server = verifyAttestation(signed, publicKeys);
  const offline = verifyReceiptOffline(signed, { keys: publicKeys });
  return { server, offline };
}

/** Deep-copy a receipt and change one signed number, to prove tampering is caught. */
export function tamperReceipt(signed) {
  const copy = JSON.parse(JSON.stringify(signed));
  const walk = (v) => {
    if (typeof v === "number" && Number.isFinite(v) && v !== 0) return v + 1;
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) {
        const next = walk(v[i]);
        if (next !== v[i]) { v[i] = next; return v; }
      }
    } else if (v && typeof v === "object") {
      for (const k of Object.keys(v)) {
        if (k === "signature") continue;
        const next = walk(v[k]);
        if (next !== v[k]) { v[k] = next; return v; }
      }
    }
    return v;
  };
  walk(copy);
  return copy;
}
