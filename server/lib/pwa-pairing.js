import crypto from "node:crypto";

export const PWA_PAIR_TTL_MS = 5 * 60 * 1000;
export const PWA_PAIR_ISSUE_LIMIT = 5;
export const PWA_PAIR_CLAIM_LIMIT = 10;

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const records = new Map();
let issued = [];
let claims = [];

const normalizeCode = (code) =>
  String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const hash = (code) => crypto.createHash("sha256").update(normalizeCode(code)).digest("hex");

function codeFor() {
  return Array.from(
    { length: 12 },
    () => ALPHABET[crypto.randomInt(ALPHABET.length)],
  ).join("").replace(/(.{4})(.{4})(.{4})/, "$1-$2-$3");
}

function genericRefusal() {
  return {
    ok: false,
    status: 401,
    code: "invalid_pairing_code",
    error: "That pairing code is invalid or expired. Get a fresh code and try again.",
  };
}

export function issuePwaPairing({ userId, now = Date.now() } = {}) {
  if (!userId) {
    return { ok: false, status: 401, code: "auth_required", error: "Sign in to pair another browser." };
  }
  issued = issued.filter((entry) => now - entry.at < 60_000);
  const recent = issued.filter((entry) => entry.userId === String(userId)).length;
  if (recent >= PWA_PAIR_ISSUE_LIMIT) {
    return {
      ok: false,
      status: 429,
      code: "pairing_rate_limited",
      error: "Too many sign-in codes were created. Wait a minute and try again.",
    };
  }

  for (const [key, record] of records) {
    if (record.userId === String(userId) || record.expiresAt <= now) records.delete(key);
  }
  let code = codeFor();
  while (records.has(hash(code))) code = codeFor();
  const expiresAt = now + PWA_PAIR_TTL_MS;
  records.set(hash(code), { userId: String(userId), expiresAt });
  issued.push({ userId: String(userId), at: now });
  return { ok: true, code, expiresAt };
}

export function consumePwaPairing({ code, source = "unknown", now = Date.now() } = {}) {
  claims = claims.filter((entry) => now - entry.at < 60_000);
  const sourceKey = String(source || "unknown");
  const failures = claims.filter((entry) => entry.source === sourceKey).length;
  const key = hash(code);
  const record = records.get(key);
  if (!record) {
    if (failures >= PWA_PAIR_CLAIM_LIMIT) {
      return { ...genericRefusal(), status: 429, code: "too_many_attempts" };
    }
    claims.push({ source: sourceKey, at: now });
    return genericRefusal();
  }

  records.delete(key);
  if (record.expiresAt <= now) {
    claims.push({ source: sourceKey, at: now });
    return genericRefusal();
  }
  claims = claims.filter((entry) => entry.source !== sourceKey);
  return { ok: true, userId: record.userId };
}

export function _resetPwaPairingForTests() {
  records.clear();
  issued = [];
  claims = [];
}
