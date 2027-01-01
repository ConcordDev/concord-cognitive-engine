// Touch ID for the founder's actions (WebAuthn), with node:crypto and nothing else.
//
// The browser proves two things: the founder's own device is there, and a fingerprint, face or
// device passcode was just given. We keep only the device's public key. No attestation is asked
// for: a device is trusted because of who added it (password and two-step code, or an earlier
// device), not because of its maker.
import crypto from "node:crypto";

const ES256 = -7, RS256 = -257;
const PRESENT = 0x01, VERIFIED = 0x04, HAS_KEY = 0x40;

const sha256 = (data) => crypto.createHash("sha256").update(data).digest();
const bytes = (text, max = 4096) => {
  if (typeof text !== "string" || !text || text.length > max || !/^[A-Za-z0-9_-]+$/.test(text)) throw new Error("malformed");
  return Buffer.from(text, "base64url");
};
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);

export const newChallenge = () => crypto.randomBytes(32).toString("base64url");
export const hashOf = (challenge) => sha256(challenge).toString("hex");

/** The part both checks share: right page, right moment, right site, and a person who proved it's them. */
function checkCeremony(response, { type, challengeHash, origins }) {
  const clientData = bytes(response?.clientDataJSON, 8192);
  const said = JSON.parse(clientData.toString("utf8"));
  if (said.type !== type) throw new Error("wrong_kind");
  if (typeof said.challenge !== "string" || !same(Buffer.from(hashOf(said.challenge)), Buffer.from(String(challengeHash)))) throw new Error("wrong_challenge");
  if (!origins.includes(said.origin) || said.crossOrigin === true) throw new Error("wrong_site");
  const auth = bytes(response.authenticatorData, 8192);
  if (auth.length < 37 || !same(auth.subarray(0, 32), sha256(new URL(said.origin).hostname))) throw new Error("wrong_site");
  const flags = auth[32];
  if (!(flags & PRESENT) || !(flags & VERIFIED)) throw new Error("not_verified");
  return { clientData, auth, flags, count: auth.readUInt32BE(33) };
}

/** Check a new device. Returns what to keep about it; throws when anything is off. */
export function checkNewDevice(credential, expected) {
  const { auth, flags, count } = checkCeremony(credential?.response, { ...expected, type: "webauthn.create" });
  const id = bytes(credential.id, 2048);
  const length = flags & HAS_KEY && auth.length > 55 ? auth.readUInt16BE(53) : 0;
  if (!length || !same(auth.subarray(55, 55 + length), id)) throw new Error("wrong_device");
  const alg = Number(credential.response.publicKeyAlgorithm);
  const spki = bytes(credential.response.publicKey);
  const key = crypto.createPublicKey({ key: spki, format: "der", type: "spki" });
  const jwk = key.export({ format: "jwk" });
  const rest = auth.subarray(55 + length);
  // The key handed to us must be the one the device wrote into its own record.
  const inside = (part) => rest.includes(Buffer.from(part, "base64url"));
  const ok = alg === ES256 ? jwk.kty === "EC" && jwk.crv === "P-256" && inside(jwk.x) && inside(jwk.y)
    : alg === RS256 ? jwk.kty === "RSA" && key.asymmetricKeyDetails.modulusLength >= 2048 && inside(jwk.n) : false;
  if (!ok) throw new Error("wrong_key");
  return { id: id.toString("base64url"), public_key: spki.toString("base64url"), count };
}

/** Check a touch from a device we know. Returns its new counter; throws when anything is off. */
export function checkTouch(credential, device, expected) {
  const { clientData, auth, count } = checkCeremony(credential?.response, { ...expected, type: "webauthn.get" });
  const key = crypto.createPublicKey({ key: Buffer.from(device.public_key, "base64url"), format: "der", type: "spki" });
  if (!crypto.verify("sha256", Buffer.concat([auth, sha256(clientData)]), key, bytes(credential.response.signature))) throw new Error("wrong_signature");
  // Devices that count only ever go up. One that doesn't is a copy. Apple's always say 0.
  if ((count || device.count) && count <= device.count) throw new Error("copied_device");
  return count;
}

const DEV_ORIGINS = ["http://localhost:3000"];
/** The pages a touch may come from. Only the real site, plus a local one outside production. */
export function touchOrigins(siteUrl, env = process.env) {
  const own = String(env.CONCORD_FOUNDER_ORIGINS || "").split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);
  let site = null;
  try { site = new URL(siteUrl).origin; } catch { /* the list below is all there is */ }
  return [...new Set([...own, ...(site ? [site] : []), ...(env.NODE_ENV === "production" ? [] : DEV_ORIGINS)])];
}
