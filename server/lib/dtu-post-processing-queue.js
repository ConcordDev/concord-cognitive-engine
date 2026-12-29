// server/lib/dtu-post-processing-queue.js
//
// Serial, bounded, in-process queue for DTU create post-processing: the
// enrichment steps that scan existing records (pattern promotion, decay,
// world-model update, tier budgets) and do not change whether the new
// record persists. The create path persists and responds first; these
// steps run afterwards, one job at a time, yielding to request traffic
// between jobs.
//
// Semantics:
//   - Jobs run in enqueue order, never concurrently with each other.
//   - A job that throws is reported through onError and never stops the
//     queue or rolls back the persisted record it was enriching.
//   - The queue is bounded, and backpressure sheds instead of blocking:
//     when full, enqueue() drops the job, reports it through onDrop,
//     and still returns true. The caller must never run a shed job
//     inline — that put the whole scan back on the request path exactly
//     when the box was busiest (a latency cliff under load). Shed
//     enrichment is best-effort work; the periodic backstop pass in
//     server.js re-runs the idempotent steps (shadow promotion, tier
//     maintenance) over recent records, and the non-idempotent steps
//     (decay, world-model reinforcement, institutional record) are
//     honestly lost for that record rather than replayed.
//   - enqueue(job, { key }) coalesces: while a job with the same key is
//     still pending, a later enqueue with that key moves the pending
//     copy to the tail (with the newest run closure) instead of adding
//     a second copy. Moving to the tail matters: the pending copy was
//     scheduled before work enqueued behind it, so running it in place
//     would let it skip that work entirely. Use this for whole-store
//     maintenance that only needs to run once per burst, after the
//     burst. A key enqueued while its job is running schedules a rerun.
//   - Jobs are not durable. A graceful shutdown drains the queue (see
//     drain({ timeoutMs }) and the shutdown callback in server.js); a
//     hard kill loses pending enrichment, covered as above.

import { yieldToTraffic } from "./background-yield.js";

const DEFAULT_MAX_PENDING = 1000;
const MAX_PENDING_CAP = 10000;

export function parsePostQueueMax(env = process.env) {
  const raw = env?.CONCORD_DTU_POST_QUEUE_MAX;
  if (raw === undefined || raw === "") return DEFAULT_MAX_PENDING;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return DEFAULT_MAX_PENDING;
  return Math.min(n, MAX_PENDING_CAP);
}

export function createPostProcessingQueue({
  maxPending = DEFAULT_MAX_PENDING,
  yieldBetween = () => yieldToTraffic(),
  onError = null,
  onDrop = null,
} = {}) {
  const bound = Math.max(1, Math.min(Math.floor(maxPending) || DEFAULT_MAX_PENDING, MAX_PENDING_CAP));
  const pending = [];
  const drainWaiters = [];
  let running = false;
  let scheduled = false;
  let closing = false;
  const stats = { enqueued: 0, coalesced: 0, dropped: 0, completed: 0, failed: 0 };

  function notifyDrain() {
    if (running || pending.length > 0) return;
    while (drainWaiters.length > 0) drainWaiters.shift()();
  }

  async function pump() {
    scheduled = false;
    if (running) return;
    running = true;
    try {
      while (pending.length > 0) {
        const job = pending.shift();
        // Yield before every job, including the first: the response
        // that enqueued it flushes first, and enrichment steps aside
        // while requests are in flight. On shutdown there is no traffic
        // left to protect and the drain budget is short, so skip it.
        if (!closing) {
          try { await yieldBetween(); } catch { /* yielding is best-effort */ }
        }
        try {
          await job.run();
          stats.completed++;
        } catch (err) {
          stats.failed++;
          try { onError?.(err, job.label); } catch { /* reporting must not stop the queue */ }
        }
      }
    } finally {
      running = false;
      notifyDrain();
    }
  }

  function schedule() {
    if (running || scheduled) return;
    scheduled = true;
    // setImmediate, not a microtask: the response that enqueued the job
    // gets to flush before enrichment starts competing for the loop.
    setImmediate(() => { void pump(); });
  }

  return {
    /**
     * Queue a job. Returns true when accepted, coalesced, or shed under
     * backpressure (reported through onDrop); false only for a
     * non-function job. Callers never run a shed job inline.
     */
    enqueue(run, { key = null, label = "dtu-post-processing" } = {}) {
      if (typeof run !== "function") return false;
      if (key) {
        const existing = pending.findIndex((job) => job.key === key);
        if (existing >= 0) {
          // Rerun-after-burst: move the coalesced job behind everything
          // enqueued since it was first scheduled.
          pending.splice(existing, 1);
          pending.push({ run, key, label });
          stats.coalesced++;
          schedule();
          return true;
        }
      }
      if (closing || pending.length >= bound) {
        stats.dropped++;
        try { onDrop?.(label, closing ? "shutting_down" : "queue_full"); } catch { /* reporting must not throw */ }
        return true;
      }
      pending.push({ run, key, label });
      stats.enqueued++;
      schedule();
      return true;
    },

    /**
     * Resolves { drained, pending, running } when no job is running or
     * pending, or after timeoutMs (drained: false) when one is given.
     * A timed drain is the shutdown path: it stops yielding to traffic
     * and sheds new enqueues so the queue can actually empty.
     */
    drain({ timeoutMs = null } = {}) {
      if (timeoutMs != null) {
        closing = true;
        schedule();
      }
      const snapshot = () => ({
        drained: !running && pending.length === 0,
        pending: pending.length,
        running,
      });
      if (!running && pending.length === 0) return Promise.resolve(snapshot());
      const drained = new Promise((resolve) => { drainWaiters.push(resolve); })
        .then(snapshot);
      if (timeoutMs == null) return drained;
      let timer = null;
      const timedOut = new Promise((resolve) => {
        timer = setTimeout(() => resolve(snapshot()), Math.max(0, timeoutMs));
        timer?.unref?.();
      });
      return Promise.race([drained, timedOut]).finally(() => clearTimeout(timer));
    },

    stats() {
      return { ...stats, pending: pending.length, running, closing, maxPending: bound };
    },
  };
}
