// DTU post-processing queue: serial order, coalescing, bound, isolation.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createPostProcessingQueue,
  parsePostQueueMax,
} from "../lib/dtu-post-processing-queue.js";

const noYield = async () => {};

describe("dtu post-processing queue", () => {
  it("runs jobs serially in enqueue order, after the current turn", async () => {
    const q = createPostProcessingQueue({ yieldBetween: noYield });
    const order = [];
    q.enqueue(async () => { order.push("a-start"); await new Promise((r) => setImmediate(r)); order.push("a-end"); });
    q.enqueue(() => { order.push("b"); });
    assert.deepEqual(order, [], "job must not run synchronously inside enqueue");
    await q.drain();
    assert.deepEqual(order, ["a-start", "a-end", "b"]);
    assert.equal(q.stats().completed, 2);
  });

  it("coalesces a pending key into one run", async () => {
    const q = createPostProcessingQueue({ yieldBetween: noYield });
    let runs = 0;
    assert.equal(q.enqueue(() => { runs++; }, { key: "maintenance" }), true);
    assert.equal(q.enqueue(() => { runs++; }, { key: "maintenance" }), true);
    assert.equal(q.enqueue(() => { runs++; }, { key: "maintenance" }), true);
    await q.drain();
    assert.equal(runs, 1);
    assert.equal(q.stats().coalesced, 2);
    // Once drained, the same key may be scheduled again.
    q.enqueue(() => { runs++; }, { key: "maintenance" });
    await q.drain();
    assert.equal(runs, 2);
  });

  it("sheds with onDrop when full instead of running inline on the caller", async () => {
    const dropped = [];
    const q = createPostProcessingQueue({
      maxPending: 1,
      yieldBetween: noYield,
      onDrop: (label, reason) => dropped.push([label, reason]),
    });
    let release;
    const gate = new Promise((r) => { release = r; });
    let shedRan = false;
    assert.equal(q.enqueue(async () => { await gate; }), true);
    // Let the first job start running, then fill the one pending slot.
    await new Promise((r) => setImmediate(r));
    assert.equal(q.enqueue(() => {}), true);
    // Full: accepted-as-shed (true), never run inline, reported once.
    assert.equal(q.enqueue(() => { shedRan = true; }, { label: "shed-job" }), true);
    assert.equal(shedRan, false);
    assert.deepEqual(dropped, [["shed-job", "queue_full"]]);
    assert.equal(q.stats().dropped, 1);
    release();
    await q.drain();
    assert.equal(shedRan, false, "shed job does not run later either");
  });

  it("coalesced maintenance reruns after work enqueued behind it", async () => {
    const q = createPostProcessingQueue({ yieldBetween: noYield });
    const order = [];
    let release;
    const gate = new Promise((r) => { release = r; });
    q.enqueue(async () => { await gate; order.push("gate"); });
    await new Promise((r) => setImmediate(r));
    q.enqueue(() => { order.push("maintenance"); }, { key: "maintenance" });
    q.enqueue(() => { order.push("enrichment-b"); });
    // Coalescing must move maintenance behind enrichment-b: the pending
    // copy predates b, so running it in place would skip b entirely.
    q.enqueue(() => { order.push("maintenance"); }, { key: "maintenance" });
    release();
    await q.drain();
    assert.deepEqual(order, ["gate", "enrichment-b", "maintenance"]);
  });

  it("drain with a timeout reports undrained work and skips yielding", async () => {
    let yields = 0;
    const q = createPostProcessingQueue({ yieldBetween: async () => { yields++; } });
    let release;
    const gate = new Promise((r) => { release = r; });
    q.enqueue(async () => { await gate; });
    q.enqueue(() => {});
    const timedOut = await Promise.race([
      q.drain({ timeoutMs: 20 }),
      new Promise((r) => setTimeout(() => r({ drained: "hung" }), 500)),
    ]);
    assert.equal(timedOut.drained, false);
    assert.equal(timedOut.pending, 1);
    release();
    const done = await q.drain({ timeoutMs: 1000 });
    assert.equal(done.drained, true);
    assert.equal(done.pending, 0);
  });

  it("a throwing job is reported and does not stop the queue", async () => {
    const errors = [];
    const q = createPostProcessingQueue({
      yieldBetween: noYield,
      onError: (err, label) => errors.push([err.message, label]),
    });
    const order = [];
    q.enqueue(() => { throw new Error("boom"); }, { label: "bad" });
    q.enqueue(() => { order.push("after"); });
    await q.drain();
    assert.deepEqual(errors, [["boom", "bad"]]);
    assert.deepEqual(order, ["after"]);
    assert.equal(q.stats().failed, 1);
  });

  it("parsePostQueueMax falls back on invalid values", () => {
    assert.equal(parsePostQueueMax({}), 1000);
    assert.equal(parsePostQueueMax({ CONCORD_DTU_POST_QUEUE_MAX: "25" }), 25);
    assert.equal(parsePostQueueMax({ CONCORD_DTU_POST_QUEUE_MAX: "0" }), 1000);
    assert.equal(parsePostQueueMax({ CONCORD_DTU_POST_QUEUE_MAX: "nope" }), 1000);
    assert.equal(parsePostQueueMax({ CONCORD_DTU_POST_QUEUE_MAX: "999999999" }), 10000);
  });
});
