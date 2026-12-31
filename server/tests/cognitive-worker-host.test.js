// The cognitive worker's keeper: one worker, one restart per crash, no copying for a busy worker.
//   cd server && node --test tests/cognitive-worker-host.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Worker } from "node:worker_threads";
import { createCognitiveWorkerHost, COGNITIVE_GAP_MS, COGNITIVE_STUCK_MS } from "../lib/cognitive-worker-host.js";

class FakeWorker extends EventEmitter {
  sent = [];
  postMessage(m) { this.sent.push(m); }
  terminate() { this.emit("exit", 1); return Promise.resolve(1); }
}

function setup(o = {}) {
  const t = { now: 1_000_000, workers: [], timers: [], results: [] };
  t.host = createCognitiveWorkerHost({
    create: () => { const w = new FakeWorker(); t.workers.push(w); return w; },
    onResults: (r) => { t.results.push(r); },
    now: () => t.now,
    setTimer: (fn, ms) => { t.timers.push({ fn, ms }); return { unref() {} }; },
    ...o,
  });
  t.fire = () => { const due = t.timers.splice(0); for (const x of due) x.fn(); return due.map((x) => x.ms); };
  return t;
}
const settle = () => new Promise((r) => { setImmediate(r); });

test("a crash that fires both error and exit is restarted once", () => {
  const t = setup();
  t.host.start();
  for (let i = 0; i < 6; i++) {
    const w = t.workers.at(-1);
    w.emit("error", new Error("out of memory"));
    w.emit("exit", 1);
    assert.equal(t.timers.length, 1, "one restart per crash");
    t.fire();
  }
  assert.equal(t.workers.length, 7, "6 crashes, 6 replacements");
});

test("a real worker that runs out of memory never has two replacements running at once", async () => {
  let alive = 0, most = 0, started = 0;
  const host = createCognitiveWorkerHost({
    create: () => {
      started++; alive++; most = Math.max(most, alive);
      const w = new Worker("const a=[];setTimeout(()=>{for(;;)a.push(new Array(1e5).fill(Math.random()))},5)", { eval: true, resourceLimits: { maxOldGenerationSizeMb: 24 } });
      w.on("exit", () => { alive--; });
      return w;
    },
    onResults() {},
    setTimer: (fn) => setTimeout(fn, 20),
  });
  host.start();
  const end = Date.now() + 20_000;
  while (started < 5 && Date.now() < end) await new Promise((r) => { setTimeout(r, 50); });
  await host.stop({ graceMs: 200 });
  assert.ok(started >= 5, `restarted ${started} times`);
  assert.equal(most, 1);
});

test("nothing is copied while the worker is starting, busy or resting", async () => {
  const t = setup();
  let copies = 0;
  const build = () => ({ type: "tick", n: ++copies });
  assert.equal(t.host.tick(build), "starting");
  assert.equal(t.host.tick(build), "starting");
  const w = t.workers[0];
  w.emit("message", { type: "ready" });
  assert.equal(t.host.tick(build), "sent");
  for (let i = 0; i < 20; i++) { t.now += 15_000; assert.equal(t.host.tick(build), "busy"); }
  assert.equal(copies, 1, "20 ticks with a busy worker used to be 20 copies of the knowledge base");
  w.emit("message", { type: "tick-result", results: { ok: 1 } });
  await settle();
  assert.deepEqual(t.results, [{ ok: 1 }]);
  assert.equal(t.host.tick(build), "sent", "it has rested long enough");
  w.emit("message", { type: "tick-result", results: {} });
  await settle();
  t.now += COGNITIVE_GAP_MS - 1;
  assert.equal(t.host.tick(build), "resting");
  t.now += 1;
  assert.equal(t.host.tick(build), "sent");
});

test("a stuck worker is stopped and replaced", () => {
  const t = setup();
  t.host.start();
  t.workers[0].emit("message", { type: "ready" });
  assert.equal(t.host.tick(() => ({})), "sent");
  t.now += COGNITIVE_STUCK_MS + 1;
  assert.equal(t.host.tick(() => ({})), "stuck");
  assert.equal(t.timers.length, 1);
  t.fire();
  assert.equal(t.workers.length, 2);
});

test("restarts slow down while it keeps crashing, and a long healthy run starts the count again", () => {
  const t = setup();
  t.host.start();
  const waits = [];
  for (let i = 0; i < 8; i++) { t.workers.at(-1).emit("exit", 1); waits.push(...t.fire()); }
  assert.deepEqual(waits, [5000, 10000, 20000, 40000, 80000, 160000, 300000, 300000]);
  t.now += 61_000;
  t.workers.at(-1).emit("exit", 1);
  assert.deepEqual(t.fire(), [5000]);
});

test("it owns the thinking while a crashed worker waits to restart, and never starts on a small host", async () => {
  const t = setup();
  assert.equal(t.host.owns(), false);
  t.host.start();
  assert.equal(t.host.owns(), true);
  t.workers[0].emit("exit", 1);
  assert.equal(t.host.owns(), true, "so the main thread doesn't pick the work up");
  await t.host.stop();
  assert.equal(t.host.start(), false);

  const small = setup({ mayRun: () => false });
  assert.equal(small.host.start(), false);
  assert.equal(small.host.tick(() => ({})), "paused");
  assert.equal(small.workers.length, 0);
});
