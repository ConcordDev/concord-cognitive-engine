// server/lib/ip-address.js
//
// Reading an IP address, with no packages needed. Kept apart from trusted-client-ip.js,
// which loads the metrics package: the feed code reaches this file, and the website's
// tests load the feed code where the server's packages are not installed.

import net from "node:net";

/** @param {string} raw */
export function normalizeIp(raw) {
  if (raw == null) return "";
  let s = String(raw).trim();
  if (!s) return "";
  if (s.startsWith("[") && s.includes("]")) s = s.slice(1, s.indexOf("]"));
  const zone = s.indexOf("%");
  if (zone !== -1) s = s.slice(0, zone);
  s = s.toLowerCase();
  if (s.startsWith("::ffff:")) {
    const v4 = s.slice("::ffff:".length);
    if (net.isIP(v4) === 4) return v4;
  }
  return s;
}

/** @param {string} ip */
export function isLoopbackAddress(ip) {
  const s = normalizeIp(ip);
  if (s === "::1") return true;
  if (net.isIP(s) !== 4) return false;
  const n = Number(s.split(".")[0]);
  return n === 127;
}
