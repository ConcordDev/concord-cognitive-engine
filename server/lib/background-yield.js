/**
 * background-yield — background work steps aside while people are using the server.
 *
 * Measured 2026-11-29 (60k DTUs, mixed load, local CPU embedder): with the
 * semantic embedding backfill running, the slowest request on every route
 * reached 2.4-2.9 s against 0.25-0.46 s with it off. The embedder runs in its
 * own process, but on a small box it takes the cores the server's main thread
 * needs, and each vector it hands back is written on the main thread.
 *
 * A background loop calls `await yieldToTraffic()` before each unit of work.
 * While a user request is in flight, or finished in the last `quietMs`, or the
 * event loop is lagging, it waits (backing off up to `maxWaitMs` in total) and
 * then lets one unit through, so background work still makes progress under
 * constant load instead of starving.
 *
 * Tunables: CONCORD_BG_YIELD=0 turns it off; CONCORD_BG_YIELD_QUIET_MS (300),
 * CONCORD_BG_YIELD_MAX_WAIT_MS (5000), CONCORD_BG_YIELD_LAG_MS (40).
 */

const SKIP = /^\/(?:health|ready|metrics)(?:\/|$)|^\/api\/metrics\/vitals|^\/socket\.io|\/stream(?:\/|$)/;
const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) >= 0 && v !== "" && v != null ? Number(v) : d);

const S = { inflight: 0, lastUserAt: 0, lagMs: 0, timer: null, waits: 0, waitedMs: 0, units: 0 };

function startLagProbe() {
  if (S.timer) return;
  const every = 100;
  let expected = Date.now() + every;
  S.timer = setInterval(() => {
    const now = Date.now();
    const drift = Math.max(0, now - expected);
    expected = now + every;
    // Fast attack, slow release: one stall counts at once, recovery takes ~1 s.
    S.lagMs = drift > S.lagMs ? drift : S.lagMs * 0.9 + drift * 0.1;
  }, every);
  S.timer.unref?.();
}

/**
 * Note a user request starting. Returns the function to call when it ends
 * (pass it to res.once("close")). Health checks, metrics, beacons and streams
 * don't count: they aren't someone waiting on a page.
 */
export function noteUserRequest(path) {
  if (typeof path !== "string" || SKIP.test(path)) return () => {};
  startLagProbe();
  S.inflight++;
  S.lastUserAt = Date.now();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    S.inflight = Math.max(0, S.inflight - 1);
    S.lastUserAt = Date.now();
  };
}

export function trafficState(now = Date.now(), env = process.env) {
  const quietMs = num(env.CONCORD_BG_YIELD_QUIET_MS, 300);
  const lagLimit = num(env.CONCORD_BG_YIELD_LAG_MS, 40);
  const reason = S.inflight > 0 ? "requests_in_flight"
    : now - S.lastUserAt < quietMs ? "recent_request"
    : S.lagMs > lagLimit ? "event_loop_lag"
    : null;
  return { busy: reason !== null, reason, inflight: S.inflight, lagMs: Math.round(S.lagMs) };
}

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); }); // ref'd: at most 1 s, and a caller is awaiting it
const tick = () => new Promise((r) => { setImmediate(r); });

/**
 * Wait until no one is using the server, or until `maxWaitMs` has passed.
 * Resolves to { waitedMs, reason } (reason: what it waited for, or null).
 */
export async function yieldToTraffic({ env = process.env, now = Date.now, maxWaitMs } = {}) {
  await tick();
  S.units++;
  if (env.CONCORD_BG_YIELD === "0") return { waitedMs: 0, reason: null };
  const cap = maxWaitMs ?? num(env.CONCORD_BG_YIELD_MAX_WAIT_MS, 5000);
  const start = now();
  let step = 50;
  let first = null;
  for (;;) {
    const st = trafficState(now(), env);
    if (!st.busy) break;
    first ??= st.reason;
    const left = cap - (now() - start);
    if (left <= 0) break;
    await sleep(Math.min(step, left));
    step = Math.min(step * 2, 1000);
  }
  const waitedMs = now() - start;
  if (waitedMs > 0) { S.waits++; S.waitedMs += waitedMs; }
  return { waitedMs, reason: first };
}

export function backgroundYieldStats() {
  return { inflight: S.inflight, lagMs: Math.round(S.lagMs), units: S.units, waits: S.waits, waitedMs: S.waitedMs };
}

export function _resetBackgroundYieldForTest({ inflight = 0, lastUserAt = 0, lagMs = 0 } = {}) {
  S.inflight = inflight; S.lastUserAt = lastUserAt; S.lagMs = lagMs; S.waits = 0; S.waitedMs = 0; S.units = 0;
}
