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
//   - The queue is bounded. enqueue() returns false when full so the
//     caller can run the job inline instead of dropping it.
//   - enqueue(job, { key }) coalesces: while a job with the same key is
//     still pending, later enqueues with that key are accepted as
//     already-scheduled and do not add a second copy. Use this for
//     whole-store maintenance that only needs to run once per burst.
//   - Jobs are not durable. A process exit before the queue drains loses
//     pending enrichment; the periodic maintenance passes that already
//     cover these steps remain the backstop.

import { yieldToTraffic } from "./background-yield.js";

const DEFAULT_MAX_PENDING = 1000;

export function parsePostQueueMax(env = process.env) {
  const raw = env?.CONCORD_DTU_POST_QUEUE_MAX;
  if (raw === undefined || raw === "") return DEFAULT_MAX_PENDING;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return DEFAULT_MAX_PENDING;
  return n;
}

export function createPostProcessingQueue({
  maxPending = DEFAULT_MAX_PENDING,
  yieldBetween = () => yieldToTraffic(),
  onError = null,
} = {}) {
  const pending = [];
  const pendingKeys = new Set();
  const drainWaiters = [];
  let running = false;
  let scheduled = false;
  const stats = { enqueued: 0, coalesced: 0, rejectedFull: 0, completed: 0, failed: 0 };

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
        if (job.key) pendingKeys.delete(job.key);
        // Yield before every job, including the first: the response
        // that enqueued it flushes first, and enrichment steps aside
        // while requests are in flight.
        try { await yieldBetween(); } catch { /* yielding is best-effort */ }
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
     * Queue a job. Returns true when accepted (including coalesced),
     * false when the queue is full and the caller should run it inline.
     */
    enqueue(run, { key = null, label = "dtu-post-processing" } = {}) {
      if (typeof run !== "function") return false;
      if (key && pendingKeys.has(key)) {
        stats.coalesced++;
        return true;
      }
      if (pending.length >= maxPending) {
        stats.rejectedFull++;
        return false;
      }
      pending.push({ run, key, label });
      if (key) pendingKeys.add(key);
      stats.enqueued++;
      schedule();
      return true;
    },

    /** Resolves when no job is running or pending. For tests/shutdown. */
    drain() {
      if (!running && pending.length === 0) return Promise.resolve();
      return new Promise((resolve) => { drainWaiters.push(resolve); });
    },

    stats() {
      return { ...stats, pending: pending.length, running, maxPending };
    },
  };
}
