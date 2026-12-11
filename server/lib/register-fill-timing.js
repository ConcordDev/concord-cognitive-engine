// lib/register-fill-timing.js — how long a person took to fill the signup form.
//
// Preferred signal: `_elapsed`, measured by the browser on its own monotonic
// clock (performance.now()), so no two clocks are compared. The fallback `_t`
// is the client's wall-clock page-load time compared with the server's clock;
// a device clock running 1–2 s ahead made a real 3 s fill look like <2 s and
// silently rejected a real person. `_t` is used only when `_elapsed` is absent
// (an older cached page). Returns null when there is no usable signal.

export const MIN_FILL_MS = 2000;

export function registerFillElapsedMs(body = {}, now = Date.now()) {
  const raw = body?._elapsed;
  const elapsed = raw === undefined || raw === null || raw === "" ? NaN : Number(raw);
  if (Number.isFinite(elapsed) && elapsed >= 0) return elapsed;
  const loadedAt = Number(body?._t) || 0;
  return loadedAt > 0 ? now - loadedAt : null;
}

// True only for a non-negative fill time under the minimum. A negative value
// (a skewed `_t`) falls through to the other defenses (honeypot, IP cap).
export function isTooFastFill(elapsedMs) {
  return elapsedMs !== null && elapsedMs >= 0 && elapsedMs < MIN_FILL_MS;
}
