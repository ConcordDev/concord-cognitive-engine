
// MU-02 anti-cheat basics. Server-side speed/teleport/rate
// checks layered on WF-10 validateMove. DEFAULT LOG-ONLY:
// violations are recorded, moves still accepted, nobody is
// punished by this module. Enforcement (reject) requires BOTH
// enabled and enforce true (flag-gated; cf.net.antiCheat OFF).
// False-positive guards: first sample has no prev (no speed
// check), server-issued respawn/teleport token skips speed
// check once, lag slack in WF-10 bound, non-positive dt is a
// clock-skew note not a violation. Rate bound tuning-pending.
import { validateMove } from "./concordia-movement-authority.js";
export const ANTICHEAT_TUNING = Object.freeze({
  maxMovesPerSecond: 30, tuningPending: true });
export function createAntiCheat({ enabled = false, enforce = false,
    tuning = ANTICHEAT_TUNING } = {}) {
  const log = []; const lastSeq = new Map(); const moveTimes = new Map();
  const tokens = new Set();
  return {
    mode: !enabled ? "off" : enforce ? "enforcing" : "log-only",
    issueTeleportToken(userId) { tokens.add(userId);
      return { ok: true, userId, note: "server-issued; skips one speed check" }; },
    checkMove({ userId, prev, next, dtMs, seq, nowMs = 0 } = {}) {
      if (!enabled) return { ok: true, mode: "off", accepted: next };
      const violations = [];
      const times = (moveTimes.get(userId) ?? [])
        .filter((t) => nowMs - t < 1000);
      if (times.length >= tuning.maxMovesPerSecond)
        {violations.push("move-rate-exceeded");}
      times.push(nowMs); moveTimes.set(userId, times);
      let r;
      if (tokens.has(userId)) { tokens.delete(userId);
        r = { ok: true, mode: "teleport-token", accepted: next }; }
      else if (!prev) {r = { ok: true, mode: "first-sample-guard",
        accepted: next };}
      else if (!(dtMs > 0)) {r = { ok: true, mode: "clock-skew-guard",
        accepted: next, note: "non-positive dt not counted as violation" };}
      else {r = validateMove({ prev, next, dtMs, seq,
        lastSeq: lastSeq.get(userId) ?? -1, enabled: true });}
      if (!r.ok) violations.push(r.reason);
      if (Number.isInteger(seq)) lastSeq.set(userId, seq);
      if (violations.length) {log.push(Object.freeze({ userId,
        violations, atMs: nowMs, enforced: enforce }));}
      if (violations.length && enforce)
        {return { ok: false, mode: "enforcing", violations,
          reason: violations[0] };}
      return { ok: true, mode: r.mode && r.mode !== "server-authoritative"
          ? r.mode : (enforce ? "enforcing" : "log-only"),
        accepted: next, violations,
        note: violations.length ? "logged only; not punished" : undefined };
    },
    violations: () => log.slice(),
  };
}
