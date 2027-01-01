// server/lib/cognitive-worker-host.js
//
// Keeps exactly one cognitive worker (workers/cognitive-worker.js) and hands it work only when
// it is free. This used to be inline in server.js and clogged the server in three ways:
//
//   1. A worker that runs out of memory fires "error" AND "exit". Both restarted it, so each
//      crash left two workers, then four, then eight, each with its own copy of the knowledge base.
//   2. Every 15 s the main thread copied the whole knowledge base to the worker, busy or not. The
//      worker threw most of the copies away ("tick_skipped_already_running").
//   3. While a crashed worker was restarting, its work ran on the main thread instead.
//
// Now: one death, one restart; nothing is copied for a busy worker; no work moves to the main thread.

const FIRST_WAIT_MS = 5_000;
const LONGEST_WAIT_MS = 300_000;
const STABLE_MS = 60_000;

/** The least time between two handoffs. The worker does one phase per handoff and each phase asks a model. */
export const COGNITIVE_GAP_MS = 120_000;
/** A worker that hasn't answered for this long is stuck: stop it and start a new one. */
export const COGNITIVE_STUCK_MS = 20 * 60_000;

/**
 * @param {object} p
 * @param {() => import("node:worker_threads").Worker} p.create
 * @param {(results: object) => Promise<void>|void} p.onResults
 * @param {() => boolean} [p.mayRun]   false keeps it from starting (a low-memory host)
 */
export function createCognitiveWorkerHost({
  create, onResults, mayRun = () => true, log = () => {}, now = Date.now, setTimer = setTimeout,
  gapMs = COGNITIVE_GAP_MS, stuckMs = COGNITIVE_STUCK_MS,
}) {
  let worker = null, ready = false, startedAt = 0;
  let sentAt = -Infinity, busy = false;
  let crashes = 0, timer = null, stopped = false;
  const counts = { started: 0, crashed: 0, handedOver: 0, heldBack: 0 };

  function start() {
    if (worker || timer || stopped || !mayRun()) return false;
    let w;
    try { w = create(); } catch (err) { log("error", "cognitive_worker_start_failed", { error: err?.message }); restartLater(); return false; }
    worker = w;
    ready = false; busy = false; startedAt = now();
    counts.started++;

    let gone = false;
    const died = (why) => {
      if (gone) return; // "error" and "exit" both arrive for one crash
      gone = true;
      if (worker !== w) return;
      worker = null; ready = false; busy = false;
      if (stopped) return;
      counts.crashed++;
      crashes = now() - startedAt > STABLE_MS ? 1 : crashes + 1;
      log("error", "cognitive_worker_died", { why, crashes });
      restartLater();
    };

    w.on("message", async (msg) => {
      if (worker !== w) return;
      if (msg?.type === "ready") { ready = true; return; }
      if (msg?.type !== "tick-result") return;
      try { await onResults(msg.results); }
      catch (err) { log("error", "cognitive_results_failed", { error: err?.message }); }
      finally { if (worker === w) busy = false; }
    });
    w.on("error", (err) => died(err?.message || "error"));
    w.on("exit", (code) => died(`exit ${code}`));
    return true;
  }

  function restartLater() {
    if (timer || stopped) return;
    const wait = Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** Math.max(0, crashes - 1));
    timer = setTimer(() => { timer = null; start(); }, wait);
    timer?.unref?.();
  }

  /** Hand over one piece of work. `build` makes the copy, and is only called when the worker will take it. */
  function tick(build) {
    if (stopped || !mayRun()) return "paused";
    if (!worker) { start(); return "starting"; }
    if (!ready) return "starting";
    const waited = now() - sentAt;
    if (busy && waited > stuckMs) {
      log("error", "cognitive_worker_stuck", { waitedMs: waited });
      busy = false;
      Promise.resolve(worker.terminate()).catch(() => {});
      return "stuck";
    }
    if (busy || waited < gapMs) { counts.heldBack++; return busy ? "busy" : "resting"; }
    const msg = build();
    if (!msg) return "nothing";
    worker.postMessage(msg);
    busy = true; sentAt = now(); counts.handedOver++;
    return "sent";
  }

  /** Stop for good, and wait until the thread is gone, or for `graceMs` if it never answers. */
  async function stop({ graceMs = 2000 } = {}) {
    stopped = true;
    if (timer) { clearTimeout(timer); timer = null; }
    const w = worker;
    worker = null; ready = false; busy = false;
    if (!w) return;
    await new Promise((resolve) => {
      // Finishes whatever terminate() does: a thread that never answers must not hold up a shutdown.
      const t = setTimeout(() => {
        try { Promise.resolve(w.terminate()).catch(() => {}); } catch { /* already gone */ }
        resolve();
      }, graceMs);
      w.ref?.();
      w.once("exit", () => { clearTimeout(t); resolve(); });
      try { w.postMessage({ type: "shutdown" }); } catch { clearTimeout(t); resolve(); }
    });
  }

  return {
    start, tick, stop,
    /** True while this host owns the thinking, including while a crashed worker is waiting to restart. */
    owns: () => Boolean(worker || timer),
    status: () => ({ running: Boolean(worker), ready, busy, restarting: Boolean(timer), crashes, ...counts }),
  };
}
