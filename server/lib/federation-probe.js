// Asks a would-be peer for its public federation status.
//
// Any signed-in person can send an address here, so it goes through the
// shared SSRF guard: public http(s) hosts only, pinned to the address that
// was checked and re-checked on every redirect. The query and fragment are
// dropped so the path asked for is always /api/federation/status.

import { validateSafeFetchUrl, fetchWithPinnedIp } from "./ssrf-guard.js";

export async function probePeer(address) {
  let u;
  try { u = new URL(String(address)); } catch { return { ok: false, error: "url_invalid" }; }
  const base = `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
  try {
    const check = await validateSafeFetchUrl(`${base}/api/federation/status`);
    if (!check.ok) return { ok: false, error: check.error || "url_not_allowed" };
    const r = await fetchWithPinnedIp(check, {
      headers: { "User-Agent": "concord-federation-probe/1.0" },
      timeoutMs: 5_000,
      maxBytes: 64 * 1024,
    });
    if (!r.ok) return { ok: false, status: r.status };
    return { ok: true, peer: await r.json() };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}
