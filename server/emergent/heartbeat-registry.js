// server/emergent/heartbeat-registry.js
//
// Runtime tick-scheduling registry. Heartbeat modules register a frequency
// and handler; the governor tick iterates registered modules and fires
// the ones whose `tickCount % frequency === 0`. After `spreadHeartbeats()`
// each job also has its own offset, so jobs with the same frequency take
// turns instead of all landing on the same tick.
//
// This is orthogonal to module-registry.js (which is auto-generated metadata
// describing the emergent module dependency graph). The runtime registry
// here lets new heartbeat modules slot in with a one-liner instead of
// editing governorTick() directly.
//
// Per the project invariant in CLAUDE.md: a module crash must never stop
// the tick. Every handler is wrapped in try/catch.
//
// Phase A — Modules are dispatched STRICTLY SEQUENTIALLY, one at a time,
// never Promise.all/concurrently (see the doc comment on
// `tickAllRegistered()` below for why). `serial: true` modules simply run
// after the default-flagged ones, in registration order — it is not an
// opt-in to a parallel default, both groups are sequential.
// Phase B — Each handler invocation is timed and observed into the
// `concord_heartbeat_block_ms` histogram (declared in server.js). Each
// handler races against a MODULE_TIMEOUT_MS timer via `Promise.race` so a
// hung module doesn't block the dispatcher indefinitely — but this only
// bounds handlers that actually yield the event loop (i.e. `await` at
// least once). A synchronous, CPU-bound handler runs the JS stack to
// completion before anything else — including the timeout's own
// `setTimeout` callback — can execute, so for a truly synchronous hang
// this is not real preemption/cancellation, only a best-effort bound on
// handlers that cooperate by awaiting.
// Phase C — Modules flagged `worker: true` route through the heartbeat
// worker pool instead of running inline on the main thread.
// Phase F — Modules flagged `scope: 'global'` only run on the parent
// process; default `scope: 'world'` modules run inside the world shard
// when CONCORD_SHARD_WORLDS is enabled (the shard manager owns the
// per-world dispatch).
// Track C (event-loop unblocking audit) — modules flagged `lowPriority:
// true` are genuinely deferrable maintenance/enrichment work (a codebase
// self-scan, a detector sweep — not anything gameplay- or request-critical)
// that skips its due tick entirely (not queued, not delayed-then-run) when
// `isUnderPressure()` reports the event loop already under real load. This
// is never a permanent loss — the module simply runs on its next due tick
// once pressure clears, exactly the same "harmless to skip a beat" property
// every heartbeat module already has by design (CLAUDE.md: "a module crash
// must never stop the tick" — skipping under pressure is the same
// tolerance, applied proactively instead of reactively).

import logger from "../logger.js";
import { isUnderPressure } from "../lib/event-loop-pressure.js";
import { noteHeartbeatStart, noteHeartbeatEnd } from "../lib/presence-idle.js";
import * as loopJobs from "../lib/loop-job-tracker.js";
import { backgroundAiLevel, runAsBackground } from "../lib/background-ai.js";
import { heartbeatGroupsOff, heartbeatJobHeld, heartbeatGroupOf } from "../lib/heartbeat-groups.js";
// Phase G — per-world flavor lookup. Used by the dispatcher to skip
// modules that loops.json has disabled for the current world (only
// meaningful when ctx.worldId is set, i.e. inside a world shard).
let _isLoopEnabledForWorld = null;
let _getLoopFrequencyForWorld = null;
try {
  const wf = await import("../lib/world-flavor.js");
  _isLoopEnabledForWorld = wf.isLoopEnabledForWorld;
  _getLoopFrequencyForWorld = wf.getLoopFrequencyForWorld;
} catch { /* flavor lib optional — pre-Phase-G builds fall back to "enabled" */ }

/**
 * @typedef {Object} RegistryEntry
 * @property {string} id
 * @property {number} frequency
 * @property {Function} handler
 * @property {boolean} [neverDisable]
 * @property {boolean} [serial]      Run serially after parallel batch (ordering-sensitive).
 * @property {boolean} [worker]      Route through heartbeat worker pool.
 * @property {'global'|'world'} [scope]  Phase-F sharding scope. Default 'world'.
 * @property {boolean} [lowPriority]  Track C: skip this tick (not delay it) when the event loop is under pressure.
 * @property {'db'|'llm'|'cpu'} [cost]  Resource class: db (default), llm, or cpu.
 */

/** @type {Map<string, RegistryEntry>} */
const REGISTRY = new Map();

// ── Job clocks ──────────────────────────────────────────────────────────────
// Every job used to be due when `tickCount % frequency === 0`, so they all lined
// up: 161 of 167 jobs landed on one tick, and about 130 on every hourly one, while
// most ticks had almost nothing to do. Each job now gets its own offset, picked so
// the busiest tick is as light as it can be. How often a job runs is unchanged.
//
// Off until spreadHeartbeats() is called (server.js, world-shard.js), so a caller
// that only wants the plain rule still gets it.

/** Every built-in frequency divides this, so one lap covers every combination. */
const CLOCK_LAP = 14_400;
/** Jobs that run once an hour or less stay out of the first five minutes after a start. */
const QUIET_START_TICKS = 20;
const SLOW_JOB_TICKS = 240;
/** Rough cost of one run, so two heavy jobs are kept further apart than two light ones. */
const COST_WEIGHT = { db: 1, llm: 3, cpu: 4 };

/** @type {Map<string, number>} */
const _phases = new Map();
let _spread = false;
let _clockLoad = null;

function _placeJob(entry) {
  const f = entry.frequency;
  const w = COST_WEIGHT[entry.cost] || 1;
  const lead = entry.sameTickAs ? REGISTRY.get(entry.sameTickAs) : null;
  let best = -1, bestPeak = Infinity, bestSum = Infinity;
  for (let p = 0; p < f; p++) {
    // Runs on the same ticks as the job whose output it reads.
    if (lead && f % lead.frequency === 0 && p % lead.frequency !== (_phases.get(lead.id) || 0)) continue;
    if (f >= SLOW_JOB_TICKS && p < QUIET_START_TICKS) continue;
    let peak = 0, sum = 0;
    for (let t = p; t < CLOCK_LAP; t += f) {
      const here = _clockLoad[t];
      if (here > peak) peak = here;
      // Neighbours count a little: a heavy tick can still be running when the next one starts.
      sum += here * 2 + _clockLoad[(t + 1) % CLOCK_LAP] + _clockLoad[(t + CLOCK_LAP - 1) % CLOCK_LAP];
      if (peak > bestPeak) break;
    }
    if (peak < bestPeak || (peak === bestPeak && sum < bestSum)) { best = p; bestPeak = peak; bestSum = sum; }
  }
  if (best < 0) best = 0;
  _phases.set(entry.id, best);
  for (let t = best; t < CLOCK_LAP; t += f) _clockLoad[t] += w;
}

/**
 * Give every registered job its own place on the clock. Call once, after the jobs are registered.
 * A job registered later is fitted in around the ones already placed.
 */
export function spreadHeartbeats() {
  _spread = true;
  _phases.clear();
  _clockLoad = new Uint16Array(CLOCK_LAP);
  const jobs = [...REGISTRY.values()]
    // Frequent jobs have the fewest places to go, so they choose first. A job that follows another waits for it.
    .sort((a, b) => a.frequency - b.frequency || Number(!!a.sameTickAs) - Number(!!b.sameTickAs) || (a.id < b.id ? -1 : 1));
  for (const entry of jobs) _placeJob(entry);
  return heartbeatClockSummary();
}

/** How evenly the jobs are spread: jobs due on the busiest tick, and on an average one. */
export function heartbeatClockSummary() {
  const perTick = new Uint16Array(CLOCK_LAP);
  for (const e of REGISTRY.values()) {
    for (let t = _phases.get(e.id) || 0; t < CLOCK_LAP; t += e.frequency) perTick[t]++;
  }
  let max = 0, total = 0;
  for (const n of perTick) { if (n > max) max = n; total += n; }
  return { spread: _spread, jobs: REGISTRY.size, busiestTick: max, averageTick: Math.round((total / CLOCK_LAP) * 10) / 10 };
}

function _moduleTimeoutMs() {
  // Read at call time so tests + admin overrides take effect without restart.
  const v = Number(process.env.CONCORD_HEARTBEAT_MODULE_TIMEOUT_MS);
  return Number.isFinite(v) && v > 0 ? v : 30_000;
}

let _heartbeatPool = null;
/**
 * Inject the heartbeat worker pool. Called once at boot from server.js.
 * Pool must expose `exec(moduleId, ctxSnapshot) → Promise<{ok, sideEffects?}>`.
 */
export function setHeartbeatPool(pool) { _heartbeatPool = pool; }

/**
 * Register a heartbeat module.
 * @param {string} id - Stable identifier (used in logs and disable lists).
 * @param {object} opts
 * @param {number} opts.frequency - Run on every Nth tick (1 = every tick).
 * @param {(ctx: { state: object, db: object, tickCount: number, reason: string }) => Promise<void>|void} opts.handler
 * @param {boolean} [opts.neverDisable] - If true, runs even when STATE.settings.disabledHeartbeats includes id.
 * @param {boolean} [opts.serial] - If true, runs after the parallel batch in registration order.
 * @param {boolean} [opts.worker] - If true, routes through the heartbeat worker pool.
 * @param {'global'|'world'} [opts.scope] - 'global' runs on parent only, 'world' (default) inside world shards.
 * @param {string} [opts.sameTickAs] - Id of a job whose output this one reads in the same tick. Its frequency must divide this one's.
 * @param {boolean} [opts.lowPriority] - Track C: genuinely deferrable work (codebase scans, detector sweeps) — skips its due tick under event-loop pressure instead of running.
 */
const VALID_COSTS = new Set(["db", "llm", "cpu"]);

export function registerHeartbeat(id, { frequency, handler, neverDisable = false, serial = false, worker = false, scope = "world", lowPriority = false, cost = "db", sameTickAs = null }) {
  if (!id || typeof id !== "string") throw new Error("registerHeartbeat: id required");
  if (!Number.isInteger(frequency) || frequency < 1) {
    throw new Error(`registerHeartbeat(${id}): frequency must be a positive integer`);
  }
  if (typeof handler !== "function") throw new Error(`registerHeartbeat(${id}): handler must be a function`);
  if (scope !== "global" && scope !== "world") {
    throw new Error(`registerHeartbeat(${id}): scope must be 'global' or 'world'`);
  }
  if (!VALID_COSTS.has(cost)) {
    throw new Error(`registerHeartbeat(${id}): cost must be one of ${[...VALID_COSTS].join("|")}`);
  }
  const known = REGISTRY.get(id);
  REGISTRY.set(id, { id, frequency, handler, neverDisable, serial, worker, scope, lowPriority, cost, sameTickAs });
  if (_spread && known?.frequency !== frequency) _placeJob(REGISTRY.get(id));
}

/**
 * Iterate all registered modules and run those whose tick is due.
 *
 * Strictly sequential — no two modules EVER execute concurrently, even when
 * their frequencies collide on the same tickCount (a real, common case: many
 * modules share frequency values like 4/5/8/20/60, so a naive concurrent
 * batch would pile several handlers' synchronous work onto the event loop at
 * the same instant, causing the request-latency spikes this was built to
 * avoid). Each due module still runs at its own configured cadence — this
 * changes CONCURRENCY, not FREQUENCY. `serial: true` modules still run after
 * the default-flagged ones, in registration order, preserving the existing
 * same-tick write-visibility guarantee (e.g. social-npc-bridge must complete
 * before npc-knowledge-bridge reads its writes) — that ordering already
 * implied sequential execution between the two groups; this just makes
 * execution sequential WITHIN each group too. Each handler is independently
 * try/caught and timed; each is raced against MODULE_TIMEOUT_MS via
 * `Promise.race` so the dispatcher can move on rather than wait forever.
 * That race can only resolve early for handlers that actually yield the
 * event loop (i.e. `await` somewhere) — a synchronous, CPU-bound handler
 * runs to completion before the timeout's own callback can fire, so this
 * is a bound on cooperative handlers, not real preemption of a genuine
 * synchronous hang.
 *
 * @param {{ state: object, db: object, tickCount: number, reason?: string, scope?: 'global'|'world'|'all' }} ctx
 */
export async function tickAllRegistered(ctx) {
  const dispatchStartNs = process.hrtime.bigint();
  const tickCount = Number.isInteger(ctx?.tickCount) ? ctx.tickCount : 0;
  const reason = ctx?.reason ?? "heartbeat";
  const filterScope = ctx?.scope ?? "all";
  const disabled = new Set(ctx?.state?.settings?.disabledHeartbeats ?? []);
  const skipCosts = new Set(ctx?.skipCosts ?? []);
  const skipIds = new Set(ctx?.skipIds ?? []);
  const groupsOff = heartbeatGroupsOff(ctx?.state?.settings);

  const due = [];
  const dueSerial = [];
  _skipStats.lastSkipped = [];

  const worldId = ctx?.worldId ?? null;
  for (const entry of REGISTRY.values()) {
    // Phase G — per-world frequency override (loops.json#loops.<id>.frequency).
    const effectiveFreq = (worldId && _getLoopFrequencyForWorld)
      ? (_getLoopFrequencyForWorld(worldId, entry.id) ?? entry.frequency)
      : entry.frequency;
    const phase = _spread ? (_phases.get(entry.id) || 0) % effectiveFreq : 0;
    if ((tickCount - phase) % effectiveFreq !== 0) continue;
    if (!entry.neverDisable && disabled.has(entry.id)) continue;
    if (heartbeatJobHeld(entry.id, groupsOff)) continue;
    if (filterScope !== "all" && entry.scope !== filterScope) continue;
    // Phase G — per-world enable flag.
    if (worldId && _isLoopEnabledForWorld && !_isLoopEnabledForWorld(worldId, entry.id)) continue;
    // Track C — genuinely deferrable work backs off under real event-loop
    // pressure. Checked once per due entry (not once per tick) so a module
    // that goes lowPriority mid-session picks this up immediately, and so
    // pressure clearing between two due lowPriority entries in the same
    // tick lets the later one still run.
    if (entry.lowPriority && isUnderPressure()) {
      try { globalThis._concordPromMetrics?.heartbeatLowPrioritySkipped?.inc({ module: entry.id }); } catch { /* prom best-effort */ }
      continue;
    }
    if (skipCosts.has(entry.cost)) {
      _skipStats.byReason.set(`cost:${entry.cost}`, (_skipStats.byReason.get(`cost:${entry.cost}`) || 0) + 1);
      _skipStats.lastSkipped.push(entry.id);
      continue;
    }
    if (skipIds.has(entry.id)) {
      _skipStats.byReason.set("id", (_skipStats.byReason.get("id") || 0) + 1);
      _skipStats.lastSkipped.push(entry.id);
      continue;
    }
    (entry.serial ? dueSerial : due).push({ entry, phase });
  }

  // A job is told the tick minus its own offset, so a job that also counts ticks
  // itself ("every 100th") still sees multiples of its frequency.
  const moduleCtx = (phase) => ({ state: ctx.state, db: ctx.db, tickCount: tickCount - phase, reason });

  // One at a time, always — never Promise.all. See doc comment above.
  for (const { entry, phase } of due) {
    await _runOne(entry, moduleCtx(phase));
    await _yieldToEventLoop();
  }
  for (const { entry, phase } of dueSerial) {
    await _runOne(entry, moduleCtx(phase));
    await _yieldToEventLoop();
  }

  // TK-F1 remainder: record the dispatch itself as a real measured
  // duration (see getLastTickDispatch above). Runs on every pass —
  // even when no module was due — so the tick lens always has a
  // fresh duration to show.
  try {
    const dispatchMs = Number(process.hrtime.bigint() - dispatchStartNs) / 1e6;
    if (dispatchMs > 0) _lastTickDispatch = { ms: dispatchMs, at: Date.now() };
  } catch { /* timing best-effort */ }
}

/**
 * Return control to the event loop's poll/check phase between modules.
 *
 * WHY (2026-07-28, measured): `await` on a handler whose body is synchronous
 * CPU work does NOT let pending I/O run. `await` drains the MICROTASK queue,
 * but an inbound HTTP request is a MACROTASK — it can only be serviced when
 * the loop reaches the poll phase. So a chain of `await _runOne(...)` over
 * sync-bodied modules holds the loop for the WHOLE tick, and every request
 * that arrives meanwhile waits for all of them.
 *
 * Proven with a real http.Server and a real request landing mid-tick, over
 * 8 x 100ms sync "modules":
 *     without this yield:  tick 801ms, request served at +805ms (tick end)
 *     with this yield:     tick 803ms, request served at +303ms (mid-tick)
 *
 * That mattered because `lib/request-admission.js` sheds requests with an
 * immediate 503+Retry-After once event-loop lag passes 300ms. Polling one
 * trivial endpoint every 2s for 110s against a real server produced NINE shed
 * windows recurring at ~15s — governorTick's cadence. Users saw that as
 * intermittent "connection drops": the server 503ing healthy traffic once per
 * tick, purely because the tick never let the poll phase run.
 *
 * `setImmediate` (check phase) rather than `setTimeout(…, 0)`: it fires after
 * the poll phase completes, so pending I/O callbacks are serviced first, which
 * is exactly the goal. Cost is one macrotask per module per tick — negligible
 * against the modules themselves.
 *
 * SEMANTIC NOTE, stated because it is a real change: a tick is no longer
 * atomic with respect to HTTP handlers — request handlers can now interleave
 * BETWEEN modules. This does not affect module ORDERING (still strictly
 * sequential, `serial` group still last, so same-tick write-visibility between
 * e.g. social-npc-bridge and npc-knowledge-bridge is preserved), and modules
 * were never able to assume atomicity ACROSS ticks anyway — interleaving
 * between modules is the same exposure as interleaving between ticks. Kill
 * switch: CONCORD_HEARTBEAT_YIELD=0 restores the old blocking behaviour.
 */
function _yieldToEventLoop() {
  if (process.env.CONCORD_HEARTBEAT_YIELD === "0") return Promise.resolve();
  return new Promise((resolve) => { setImmediate(resolve); });
}

async function _runOne(entry, moduleCtx) {
  const startNs = process.hrtime.bigint();
  // INC-100c: main-thread modules stamp a span so event_loop_lag_spike can name
  // the heartbeat that was running when the loop stalled.
  const _onMain = !(entry.worker && _heartbeatPool && typeof _heartbeatPool.exec === "function");
  if (_onMain) { try { noteHeartbeatStart(entry.id); } catch { /* attribution best-effort */ } }
  // INC-150: also open a loop job so event_loop_block (which reads only the
  // loop-job tracker) names the registry heartbeat instead of logging jobs:[].
  let _loopJobToken = null;
  if (_onMain) { try { _loopJobToken = loopJobs.beginJob(`heartbeat:${entry.id}`); } catch { /* attribution best-effort */ } }
  let timedOut = false;
  let timeoutHandle = null;
  let result;
  // FIX-world-observatory-001 return (B6): _runOne must report its real
  // outcome. It used to return nothing while runHeartbeatModuleNow
  // reported ok:true unconditionally — so a failed module read as a
  // success to every caller (the liveness loop stamped a full cadence
  // window for a run that never healed, and repair-remediation stamped
  // a failed apply as "applied"). The catch still swallows the throw
  // (a module must never stop the tick); the outcome is returned.
  let failure = null;
  try {
    const timeoutPromise = new Promise((_resolve, reject) => {
      timeoutHandle = setTimeout(() => {
        timedOut = true;
        reject(new Error(`heartbeat_module_timeout:${entry.id}`));
      }, _moduleTimeoutMs());
    });

    let workPromise;
    if (entry.worker && _heartbeatPool && typeof _heartbeatPool.exec === "function") {
      workPromise = _heartbeatPool.exec(entry.id, _snapshotForWorker(moduleCtx));
    } else {
      workPromise = Promise.resolve().then(() => runAsBackground(entry.id, () => entry.handler(moduleCtx)));
    }

    result = await Promise.race([workPromise, timeoutPromise]);
  } catch (err) {
    failure = err;
    const tag = timedOut ? "module_timeout" : "module_failed";
    try {
      logger.warn("heartbeat-registry", `${tag}:${entry.id}`, {
        tickCount: moduleCtx.tickCount,
        frequency: entry.frequency,
        worker: !!entry.worker,
        error: err?.message ?? String(err),
      });
    } catch { /* logging best-effort — tick must continue */ }
    if (timedOut) {
      try { globalThis._concordPromMetrics?.heartbeatModuleTimeout?.inc({ module: entry.id }); } catch { /* prom best-effort */ }
    } else {
      try { globalThis._concordPromMetrics?.heartbeatModuleErrors?.inc({ module: entry.id }); } catch { /* prom best-effort */ }
    }
    try { _recordError(entry.id); } catch { /* timing best-effort */ }
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    if (_onMain) { try { noteHeartbeatEnd(entry.id); } catch { /* attribution best-effort */ } }
    if (_loopJobToken) { try { loopJobs.endJob(_loopJobToken); } catch { /* attribution best-effort */ } }
    const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;
    try { globalThis._concordPromMetrics?.heartbeatBlockMs?.observe({ module: entry.id }, elapsedMs); } catch { /* prom best-effort */ }
    try { _recordTiming(entry.id, elapsedMs); } catch { /* timing best-effort */ }
  }
  if (failure) return { ok: false, error: failure?.message ?? String(failure), timedOut };
  return { ok: true, result };
}

// ── In-process rolling timing ring (last N samples per module) ──────────────
// Powers /api/admin/heartbeat-stats without depending on a Prometheus
// scrape. Cap per-module retention so memory stays bounded.

const TIMING_HISTORY_LIMIT = Number(process.env.CONCORD_HEARTBEAT_TIMING_HISTORY) || 60;
/** @type {Map<string, number[]>} */
const _timingHistory = new Map();
/** @type {Map<string, { lastMs: number, lastAt: number, totalRuns: number, totalErrors: number }>} */
const _timingMeta = new Map();
/** Latest governor-tick dispatch duration ({ ms, at } | null) — see
 * getLastTickDispatch below. Declared with the timing state it sits
 * beside; reset alongside it in _resetHeartbeatRegistry. */
let _lastTickDispatch = null;

// Module-level skip accounting for optional cost/id filtering (PR-5 remote orchestration).
const _skipStats = { byReason: new Map(), lastSkipped: [] };

/** Expose skip counts from the most recent `tickAllRegistered` call. */
export function getRegistrySkipStats() {
  return {
    byReason: Object.fromEntries(_skipStats.byReason),
    lastSkipped: [..._skipStats.lastSkipped],
  };
}

function _recordTiming(moduleId, ms) {
  let arr = _timingHistory.get(moduleId);
  if (!arr) { arr = []; _timingHistory.set(moduleId, arr); }
  arr.push(ms);
  if (arr.length > TIMING_HISTORY_LIMIT) arr.shift();
  let meta = _timingMeta.get(moduleId);
  if (!meta) { meta = { lastMs: 0, lastAt: 0, totalRuns: 0, totalErrors: 0 }; _timingMeta.set(moduleId, meta); }
  meta.lastMs = ms;
  meta.lastAt = Date.now();
  meta.totalRuns += 1;
}

// OP1 (Repair Cortex operator console) — `totalErrors` existed on the meta
// shape but was never incremented anywhere, so `/api/admin/heartbeat-stats`
// silently reported 0 errors for every module regardless of real failures.
// `_runOne`'s catch block (both the thrown-handler and timed-out paths) now
// calls this so the drift/health strip can show a real per-module error
// count instead of a field that always read zero.
function _recordError(moduleId) {
  let meta = _timingMeta.get(moduleId);
  if (!meta) { meta = { lastMs: 0, lastAt: 0, totalRuns: 0, totalErrors: 0 }; _timingMeta.set(moduleId, meta); }
  meta.totalErrors += 1;
}

/** Latest governor-tick dispatch duration ({ ms, at } | null).
 * TK-F1 remainder: the tick dispatch itself is a real measured
 * duration, recorded on every tickAllRegistered pass. The
 * per-module timing pool is empty in a real deployment when no
 * module has run since restart (modules run rarely — hours to
 * days per run) — the dispatch runs every tick, so this is the
 * duration source that is actually present when the lens asks. */
export function getLastTickDispatch() {
  return _lastTickDispatch ? { ..._lastTickDispatch } : null;
}

/** Pooled raw timing samples across every registered module. */
export function getHeartbeatTimingSamples() {
  const out = [];
  for (const arr of _timingHistory.values()) {
    for (const ms of arr) {
      if (Number.isFinite(ms) && ms > 0) out.push(ms);
    }
  }
  return out;
}

/** Sorted-array quantile helper (q in [0,1]). */
function _quantile(sortedArr, q) {
  if (!sortedArr.length) return 0;
  const idx = Math.min(sortedArr.length - 1, Math.max(0, Math.floor(q * (sortedArr.length - 1))));
  return sortedArr[idx];
}

/** Snapshot of timing history per module, with p50/p90/p99 derived. */
export function getHeartbeatTimingStats() {
  const out = [];
  for (const entry of REGISTRY.values()) {
    const samples = (_timingHistory.get(entry.id) || []).slice().sort((a, b) => a - b);
    const meta = _timingMeta.get(entry.id) || { lastMs: 0, lastAt: 0, totalRuns: 0, totalErrors: 0 };
    out.push({
      id: entry.id,
      frequency: entry.frequency,
      scope: entry.scope,
      cost: entry.cost,
      serial: !!entry.serial,
      worker: !!entry.worker,
      sampleCount: samples.length,
      p50: _quantile(samples, 0.5),
      p90: _quantile(samples, 0.9),
      p99: _quantile(samples, 0.99),
      max: samples.length ? samples[samples.length - 1] : 0,
      lastMs: meta.lastMs,
      lastAt: meta.lastAt,
      totalRuns: meta.totalRuns,
      totalErrors: meta.totalErrors || 0,
    });
  }
  out.sort((a, b) => b.p99 - a.p99);
  return out;
}

/**
 * For worker-routed modules — main thread sends a small, serializable
 * snapshot instead of the live STATE/DB references.
 */
function _snapshotForWorker(moduleCtx) {
  const settings = moduleCtx?.state?.settings ?? {};
  return {
    tickCount: moduleCtx.tickCount,
    reason: moduleCtx.reason,
    backgroundAi: backgroundAiLevel(), // a worker can't see who is online
    // Forward env-derived knobs the workers might need.
    settings: {
      heartbeatMs: settings.heartbeatMs ?? 60_000,
    },
  };
}

/** Return a snapshot of registered modules — used by health/observability endpoints. */
export function listHeartbeatModules() {
  return Array.from(REGISTRY.values()).map((e) => ({
    id: e.id,
    frequency: e.frequency,
    neverDisable: !!e.neverDisable,
    serial: !!e.serial,
    worker: !!e.worker,
    scope: e.scope,
    lowPriority: !!e.lowPriority,
    cost: e.cost,
    group: heartbeatGroupOf(e.id),
    phase: _phases.get(e.id) || 0,
  }));
}

/**
 * Schedule health summary: how many modules have run, are on schedule,
 * or are late relative to their configured frequency and the tick interval.
 *
 * @param {{ tickMs: number, now?: number }} opts
 */
export function getRegistryScheduleSummary({ tickMs, now = Date.now() }) {
  const intervalMs = Number(tickMs) || 0;
  const summary = {
    modules: 0,
    ran: 0,
    neverRan: 0,
    onSchedule: 0,
    late: 0,
    lateIds: [],
    tickMs: intervalMs,
  };
  for (const entry of REGISTRY.values()) {
    summary.modules++;
    const meta = _timingMeta.get(entry.id);
    const totalRuns = meta?.totalRuns || 0;
    if (totalRuns > 0) {
      summary.ran++;
      const expectedMs = entry.frequency * intervalMs;
      const onSchedule = (now - meta.lastAt) <= 2 * expectedMs + intervalMs;
      if (onSchedule) {
        summary.onSchedule++;
      } else {
        summary.late++;
        summary.lateIds.push(entry.id);
      }
    } else {
      summary.neverRan++;
    }
  }
  if (summary.lateIds.length > 20) summary.lateIds.length = 20;
  return summary;
}

/**
 * Manually invoke a single registered module immediately, out-of-band from
 * the governor tick clock. Backs the Heartbeat Monitor lens's admin-only
 * "trigger" control (`tick.heartbeatControl`, op: 'trigger') — without this,
 * clicking "trigger" only recorded operator intent and never actually ran
 * anything, a fabricated-success gap. Reuses `_runOne` so a manual trigger
 * gets the same timeout / try-catch / metrics handling as a normal tick;
 * it can never throw or hang the caller.
 * @param {string} id - Registered module id.
 * @param {{ state: object, db: object, reason?: string }} ctx
 * @returns {Promise<{ ok: boolean, error?: string }>}
 */
export async function runHeartbeatModuleNow(id, { state, db, reason = "manual-trigger" } = {}) {
  const entry = REGISTRY.get(id);
  if (!entry) return { ok: false, error: `unknown_heartbeat_module:${id}` };
  // FIX-world-observatory-001 return (B6): return _runOne's real outcome.
  // This used to return { ok: true } unconditionally, so a failed module
  // read as a success to the liveness loop (which then stamped a full
  // cadence window for a run that never healed) and to repair-remediation
  // (which stamped a failed apply as "applied").
  return _runOne(entry, { state, db, tickCount: -1, reason });
}

// FIX-world-observatory-001 — essential liveness (B6).
//
// On a paused host the governor returns early on every non-boot tick
// (idle room, or the low-memory profile on a ≤16 GiB box) BEFORE the tick
// counter advances and BEFORE tickAllRegistered dispatches — so the
// counter sits at the boot tick's 1 and no module with frequency > 1 is
// ever due. world-health-monitor (freq 960, ~4h) and faction-strategy-cycle
// (freq 200, ~50min) starve forever: faction next_move_at froze ~901h ago
// live and the monitor never heals the stuck rows. The lens faithfully
// reports the frozen state; the defect is the starved dispatch, not the
// display.
//
// These two modules are cheap, bounded, and the only writers that heal
// stuck schedulers / advance faction clocks, so they run here on
// wall-clock cadence whenever a tick is attempted — including paused
// ticks. The registry's full dispatch (when it runs) is untouched and
// both modules are idempotent, so a double-run is harmless. Never throws.
export const ESSENTIAL_LIVENESS_MODULES = [
  { id: "world-health-monitor", cadenceMs: 4 * 3600_000 },
  { id: "faction-strategy-cycle", cadenceMs: 50 * 60_000 },
];

const _essentialLastRun = new Map();

// FIX-world-observatory-001 return (B6): a failed liveness attempt must
// not consume the cadence window. The first cure stamped _essentialLastRun
// BEFORE the run, so the boot attempt's silent failure locked the monitor
// out for 4h and the cycle for 50min while B9's walk still showed 93 stuck
// schedulers. Retry a failed module on a short backoff instead.
const ESSENTIAL_LIVENESS_RETRY_MS = 60_000;

export async function runEssentialLivenessIfDue({ state, db, now = Date.now() } = {}) {
  const ran = [];
  const groupsOff = heartbeatGroupsOff(state?.settings);
  for (const m of ESSENTIAL_LIVENESS_MODULES) {
    if (heartbeatJobHeld(m.id, groupsOff)) continue;
    const last = _essentialLastRun.get(m.id) ?? 0;
    if (now - last < m.cadenceMs) continue;
    const r = await runHeartbeatModuleNow(m.id, { state, db, reason: "essential-liveness" });
    if (r.ok) {
      // Stamp only a run that really happened — a success consumes the
      // cadence; a failure retries on the next tick instead of locking
      // the module out for hours.
      _essentialLastRun.set(m.id, now);
    } else {
      _essentialLastRun.set(m.id, now - m.cadenceMs + ESSENTIAL_LIVENESS_RETRY_MS);
    }
    const entry = { id: m.id, ok: r.ok, error: r.error ?? null };
    // Carry the monitor's healed count so the caller (and the desk's
    // verification) can see the heal happened, not just that the module ran.
    if (r.ok && r.result && typeof r.result.healed === "number") entry.healed = r.result.healed;
    ran.push(entry);
  }
  return ran;
}

/** Test-only helper: clear the wall-clock last-run map between tests. */
export function _resetEssentialLivenessForTest() { _essentialLastRun.clear(); }

/** Test-only helper: clear the registry between tests. */
export function _resetHeartbeatRegistry() {
  REGISTRY.clear();
  _phases.clear();
  _spread = false;
  _clockLoad = null;
  _timingHistory.clear();
  _timingMeta.clear();
  _lastTickDispatch = null;
}
