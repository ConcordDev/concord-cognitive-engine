// Fair turns: with a line, whoever has used the least lately goes next; with
// no line, the heaviest user still gets everything. (lib/fair-share.js, and
// its two uses: the AI queue and the engine host's line.)
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createFairShare, createFairGate } from "../lib/fair-share.js";
import { createLLMQueue, PRIORITY } from "../lib/llm-queue.js";
import { runAsAiCaller } from "../lib/ai-caller.js";

const clock = (t = 1_000_000) => { const now = () => t; now.add = (ms) => { t += ms; }; return now; };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const as = (userId, fn) => runAsAiCaller({ userId }, fn);

test("use rises while calls run, fades by half a minute, and clears after 30 quiet seconds", () => {
  const now = clock(), f = createFairShare({ now, idleResetMs: 90_000 });
  assert.equal(f.score("a"), 0);
  const done = f.start("a");
  assert.equal(f.score("a"), 1000, "a call counts the moment it starts");
  now.add(9000); assert.equal(f.score("a"), 10_000);
  done(); done();
  assert.equal(f.score("a"), 10_000, "ending it twice charges it once");
  now.add(60_000); assert.equal(Math.round(f.score("a")), 5000);

  const g = createFairShare({ now });
  g.start("b")(); now.add(29_999); assert.ok(g.score("b") > 0);
  now.add(1); assert.equal(g.score("b"), 0);
  g.start("c"); now.add(600_000); assert.ok(g.score("c") > 600_000, "still running is never quiet");
});

test("the line: least used first, then arrival order; the heaviest gives way when it's too long", () => {
  const now = clock(), f = createFairShare({ now });
  f.start("heavy"); now.add(5000);
  const line = [{ person: "heavy" }, { person: "heavy" }, { person: "b" }, { person: "c" }];
  assert.equal(f.next(line), 2);
  assert.equal(f.next([{ person: "b" }, { person: "c" }]), 0);
  assert.equal(f.last(line), 1, "the heavy user's newest place, not c's");
  assert.equal(f.next([{ person: null }, { person: "heavy" }]), 0, "work without a person shares one turn of its own");
});

test("memory of people is bounded", () => {
  const now = clock(), f = createFairShare({ now, maxPeople: 10 });
  for (let i = 0; i < 100; i++) { f.start(`p${i}`)(); now.add(30_000); }
  assert.ok(f.snapshot().people <= 10);
  assert.ok(!JSON.stringify(f.snapshot()).includes("p9"), "counts only, never who");
});

test("AI queue: one person's pile of calls doesn't keep the next person waiting", async () => {
  const q = createLLMQueue({ concurrency: 1 }), order = [];
  const ask = (who, n) => as(who, () => q.enqueue(async () => { order.push(`${who}${n}`); await wait(5); }, PRIORITY.CRITICAL));
  const all = [1, 2, 3, 4, 5, 6].map((n) => ask("heavy", n));
  await wait(1);
  all.push(ask("newcomer", 1));
  assert.equal(as("newcomer", () => q.estimatePosition(PRIORITY.CRITICAL)).position, 2);
  await Promise.all(all);
  assert.deepEqual(order.slice(0, 3), ["heavy1", "newcomer1", "heavy2"]);
  assert.equal(q.getMetrics().fairTurns.servedOutOfTurn, 1);
});

test("AI queue: with nobody else in line the heavy user uses every slot, and priority still comes first", async () => {
  const q = createLLMQueue({ concurrency: 4, reserveForCritical: 0 });
  let now = 0, most = 0;
  await Promise.all(Array.from({ length: 12 }, () => as("heavy", () => q.enqueue(async () => { most = Math.max(most, ++now); await wait(5); now--; }))));
  assert.equal(most, 4);

  const one = createLLMQueue({ concurrency: 1 }), order = [];
  const hold = as("heavy", () => one.enqueue(() => wait(10), PRIORITY.CRITICAL));
  const low = as("light", () => one.enqueue(async () => { order.push("light, background"); }, PRIORITY.LOW));
  const chat = as("heavy", () => one.enqueue(async () => { order.push("heavy, chat"); }, PRIORITY.CRITICAL));
  await Promise.all([hold, low, chat]);
  assert.deepEqual(order, ["heavy, chat", "light, background"]);
});

test("AI queue: when it is full, the heaviest user's newest call is the one dropped", async () => {
  const q = createLLMQueue({ concurrency: 1, maxQueueDepth: 3 });
  const running = as("heavy", () => q.enqueue(() => wait(20), PRIORITY.CRITICAL));
  const low = (who) => as(who, () => q.enqueue(async () => who, PRIORITY.LOW)).catch((e) => e.message);
  const waiting = [low("light"), low("heavy"), low("light")];
  await wait(1);
  const chat = as("light", () => q.enqueue(async () => "chat", PRIORITY.CRITICAL));
  assert.deepEqual(await Promise.all(waiting), ["light", "llm_queue_shed", "light"]);
  assert.equal(await chat, "chat"); await running;
});

test("gate: too long a line or too long a wait is refused by name, and a failed call frees its place", async () => {
  const g = createFairGate({ limit: 1, maxWaiting: 1 });
  const first = g.run(() => wait(60));
  const second = g.run(async () => "never", { maxWaitMs: 15 });
  await assert.rejects(g.run(async () => 1), { code: "FAIR_GATE_FULL" });
  await assert.rejects(second, (e) => e.code === "FAIR_GATE_WAIT" && e.waitedMs >= 10);
  assert.equal(g.waiting(), 0);
  await first;
  await assert.rejects(g.run(async () => { throw new Error("broke"); }), /broke/);
  assert.equal(await g.run(async () => "ok"), "ok");
});

test("engine host: a second person's solve goes ahead of the first person's pile, two calls at a time", async () => {
  const { runRemoteEngine } = await import("../lib/conkay/engines/rpc.js");
  const { defineEngine } = await import("../lib/conkay/engines/manifest.js");
  defineEngine({ id: "fair-fixture", version: "1", licence: "MIT", linkMode: "process", envVar: "FAIR_BIN", defaultPath: "/nowhere", healthOp: "health",
    ops: ["health", "s"], kernel: "/nowhere.py", installHint: "test", footprint: { threads: 1 } });
  const order = [], budgets = []; let now = 0, most = 0;
  const host = createServer((req, res) => {
    let body = ""; req.on("data", (d) => { body += d; });
    req.on("end", async () => {
      const call = JSON.parse(body); order.push(call.request.tag); budgets.push(call.queueTimeoutMs);
      most = Math.max(most, ++now); await wait(20); now--;
      res.end(JSON.stringify({ status: "PASS", outputs: {} }));
    });
  });
  await new Promise((r) => { host.listen(0, "127.0.0.1", r); });
  try {
    const env = { CONKAY_ENGINE_RPC_URL: `http://127.0.0.1:${host.address().port}/run`, CONKAY_ENGINE_RPC_TOKEN: "t" };
    const solve = (who, n) => as(who, () => runRemoteEngine("fair-fixture", "s", { tag: `${who}${n}` }, { env, queueTimeoutMs: 5000 }));
    const all = [1, 2, 3, 4, 5].map((n) => solve("heavy", n));
    all.push(solve("newcomer", 1));
    assert.ok((await Promise.all(all)).every((r) => r.status === "PASS"));
    assert.equal(most, 2);
    // Two places free up together, so the newcomer reaches the host third or fourth. First come first served would be sixth.
    assert.ok(order.indexOf("newcomer1") <= 3, order.join(" "));
    assert.ok(budgets.at(-1) < 5000, "time spent in line comes out of the same budget");
  } finally { await new Promise((r) => { host.closeAllConnections(); host.close(r); }); }
});
