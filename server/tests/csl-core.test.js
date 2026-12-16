// csl-core — ConcordSoSRuntime turn locking and input handling.
//
// docs/SPRINT-38-PROOFS-BLOCKING.md cites this file (and csl-lock.test.js)
// as the proof of these rules, but neither file was ever committed. This
// pins the rules against the real runtime, with a stub runMacro:
//   - executeTurn never throws, even for null / wrong-typed input;
//   - sibling calls sharing a turnId both run, neither waits on the other;
//   - a macro that synchronously re-enters itself for the same turnId gets
//     macro_reentrance instead of deadlocking;
//   - a different turnId waits for the holder to finish;
//   - the wait and the call are bounded by the lock timeout, read from
//     CONCORD_CSL_MACRO_LOCK_TIMEOUT_MS or CONCORD_CSL_MACRO_TIMEOUT_MS.
import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { ConcordSoSRuntime } from "../lib/csl-core.js";

const ENV = ["CONCORD_CSL_MACRO_LOCK_TIMEOUT_MS", "CONCORD_CSL_MACRO_TIMEOUT_MS"];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const runtimes = [];
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  for (const r of runtimes.splice(0)) r.stopLockSweep();
});

function runtime(runMacro) {
  const r = new ConcordSoSRuntime({ db: null, runMacro, lensActions: new Map() });
  runtimes.push(r);
  return r;
}
const sleep = (ms) => new Promise((res) => { setTimeout(res, ms); });

describe("executeTurn input handling", () => {
  for (const bad of [null, undefined, 42, "text", []]) {
    it(`never throws for ${JSON.stringify(bad) ?? "undefined"}`, async () => {
      const r = runtime(async () => ({ ok: true }));
      const out = await r.executeTurn(bad);
      assert.equal(typeof out, "object");
      assert.equal(typeof out.ok, "boolean");
    });
  }
});

describe("_lockedRunMacro", () => {
  it("sibling calls with the same turnId both run without waiting on each other", async () => {
    const log = [];
    const r = runtime(async (d, m, input) => { log.push(`start:${input.n}`); await sleep(40); log.push(`end:${input.n}`); return { ok: true, n: input.n }; });
    const [a, b] = await Promise.all([
      r._lockedRunMacro("dom", "mac", { n: 1 }, "turn-1"),
      r._lockedRunMacro("dom", "mac", { n: 2 }, "turn-1"),
    ]);
    assert.deepEqual([a, b], [{ ok: true, n: 1 }, { ok: true, n: 2 }]);
    assert.deepEqual(log.slice(0, 2), ["start:1", "start:2"], "the second started before the first finished");
  });

  it("a macro that synchronously calls itself for the same turnId fails fast with macro_reentrance", async () => {
    let r;
    let inner = null;
    r = runtime((d, m, input) => {
      if (!input.nested) inner = r._lockedRunMacro("dom", "mac", { nested: true }, "turn-1");
      return Promise.resolve({ ok: true });
    });
    const outer = await r._lockedRunMacro("dom", "mac", {}, "turn-1");
    assert.deepEqual(outer, { ok: true });
    const nested = await inner;
    assert.equal(nested.ok, false);
    assert.equal(nested.reason, "macro_reentrance");
    assert.equal(r.getLockMetrics().reentrants, 1);
  });

  it("a different turnId waits for the holder to finish before running", async () => {
    const log = [];
    const r = runtime(async (d, m, input) => { log.push(`start:${input.n}`); await sleep(60); log.push(`end:${input.n}`); return { ok: true }; });
    await Promise.all([
      r._lockedRunMacro("dom", "mac", { n: 1 }, "turn-A"),
      r._lockedRunMacro("dom", "mac", { n: 2 }, "turn-B"),
    ]);
    assert.deepEqual(log, ["start:1", "end:1", "start:2", "end:2"]);
  });

  it("different macros never wait on each other", async () => {
    const log = [];
    const r = runtime(async (d, m) => { log.push(`start:${m}`); await sleep(40); log.push(`end:${m}`); return { ok: true }; });
    await Promise.all([
      r._lockedRunMacro("dom", "one", {}, "turn-A"),
      r._lockedRunMacro("dom", "two", {}, "turn-B"),
    ]);
    assert.deepEqual(log.slice(0, 2), ["start:one", "start:two"]);
  });

  for (const name of ENV) {
    it(`a hung macro returns macro_lock_timeout, bounded by ${name}`, async () => {
      for (const k of ENV) delete process.env[k];
      process.env[name] = "80";
      const r = runtime(() => new Promise(() => {}));
      const t0 = Date.now();
      const out = await r._lockedRunMacro("dom", "hang", {}, "turn-1");
      assert.deepEqual(out, { ok: false, reason: "macro_lock_timeout" });
      assert.ok(Date.now() - t0 < 2000, "must honour the short timeout, not the 30s default");
      assert.equal(r.getLockMetrics().timeouts, 1);
    });
  }

  it("a waiter gives up on a hung holder after the timeout and then runs", async () => {
    process.env.CONCORD_CSL_MACRO_LOCK_TIMEOUT_MS = "80";
    let calls = 0;
    const r = runtime(() => { calls++; return calls === 1 ? new Promise(() => {}) : Promise.resolve({ ok: true, second: true }); });
    const [first, second] = await Promise.all([
      r._lockedRunMacro("dom", "mac", {}, "turn-A"),
      r._lockedRunMacro("dom", "mac", {}, "turn-B"),
    ]);
    assert.equal(first.reason, "macro_lock_timeout");
    assert.deepEqual(second, { ok: true, second: true });
  });

  it("a macro that throws returns macro_error and releases the lock", async () => {
    const r = runtime(async (d, m, input) => { if (input.fail) throw new Error("boom"); return { ok: true }; });
    const bad = await r._lockedRunMacro("dom", "mac", { fail: true }, "turn-A");
    assert.deepEqual(bad, { ok: false, reason: "macro_error", error: "boom" });
    assert.equal(r.getLockMetrics().inFlightCount, 0);
    assert.deepEqual(await r._lockedRunMacro("dom", "mac", {}, "turn-B"), { ok: true });
  });
});

describe("lock timers", () => {
  it("a finished call leaves no timer running", async () => {
    delete process.env.CONCORD_CSL_MACRO_LOCK_TIMEOUT_MS;
    process.env.CONCORD_CSL_MACRO_TIMEOUT_MS = "600000";
    const before = process.getActiveResourcesInfo().filter((x) => x === "Timeout").length;
    const r = runtime(async () => { await sleep(5); return { ok: true }; });
    await Promise.all([
      r._lockedRunMacro("dom", "mac", {}, "turn-A"),
      r._lockedRunMacro("dom", "mac", {}, "turn-B"), // waits on A: exercises the wait timer too
    ]);
    r.stopLockSweep();
    const after = process.getActiveResourcesInfo().filter((x) => x === "Timeout").length;
    assert.ok(after <= before, `timers left running: before ${before}, after ${after}`);
  });
});
