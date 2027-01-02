// server/lib/private-caller.js
//
// "Is this one of our own machines?" for the doors between them: the heartbeat worker's
// (routes/heartbeat-worker.js) and the feed collector's (workers/feed-collector.js).

import crypto from "node:crypto";
import { isLoopbackAddress, normalizeIp } from "./trusted-client-ip.js";

/** Loopback, or the private mesh ranges (100.64.0.0/10 and fd7a:115c:a1e0::/48). */
export function isPrivateCaller(ip) {
  const s = normalizeIp(ip);
  if (isLoopbackAddress(s) || s.startsWith("fd7a:115c:a1e0:")) return true;
  const [a, b] = s.split(".").map(Number);
  return a === 100 && b >= 64 && b <= 127;
}

/** Every hop must be private: the public site reaches this server through a local proxy too. */
export function callerIsPrivate(req) {
  const h = req.headers;
  const hops = [h["x-forwarded-for"], h["cf-connecting-ip"], h["x-real-ip"]].flatMap((v) => String(v || "").split(",")).map((v) => v.trim()).filter(Boolean);
  return !h.forwarded && [req.socket?.remoteAddress, ...hops].every((ip) => isPrivateCaller(ip));
}

/** Compare a shared secret without leaking how much of it matched. */
export function tokenMatches(given, want) {
  const hash = (v) => crypto.createHash("sha256").update(String(v)).digest();
  return crypto.timingSafeEqual(hash(given), hash(want));
}

/** Shorter shared secrets are treated as none. */
export const MIN_SHARED_TOKEN = 24;
